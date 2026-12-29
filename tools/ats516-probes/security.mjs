#!/usr/bin/env node
/**
 * ATS-516 real adversarial security / isolation / dependency probe.
 * Evidence: docs/evidence/ATS-516/security-probe.json
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { freePort } from '../../tests/helpers/free-port.mjs';
import { createControlPlane } from '../../server/control-plane/app.mjs';
import { staticBearerAuthenticator } from '../../server/control-plane/auth.mjs';
import { authorize, createAuditChain } from '../../server/control-plane/rbac.mjs';
import { createNodeRegistry } from '../../server/remote-runner/enrollment.mjs';
import { assertContained } from '../../server/remote-runner/isolation.mjs';
import { createCiAdapter } from '../../server/remote-runner/ci-adapter.mjs';

const TOKEN_VIEWER = 'v'.repeat(32) + '-tenant-a';
const TOKEN_ADMIN = 'a'.repeat(32) + '-tenant-a';
const auth = (req) => {
  const h = String(req.headers.authorization || '');
  const token = /^Bearer (\S+)$/.exec(h)?.[1];
  if (token === TOKEN_VIEWER) return { ok: true, subject: 'user-viewer', tenantId: 'ten_a', role: 'Viewer' };
  if (token === TOKEN_ADMIN) return { ok: true, subject: 'user-admin', tenantId: 'ten_a', role: 'Admin' };
  return { ok: false, reason: 'unknown_token' };
};
const chain = createAuditChain();
const app = createControlPlane({ authenticate: auth, authMode: 'probe', authorize, auditChain: chain });
const server = http.createServer((req, res) => app.handler(req, res));
const port = await freePort();
await new Promise((r) => server.listen(port, '127.0.0.1', r));

function raw(method, target, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: target, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, json, text }); });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}
const jsonPost = (body, headers) => ({ 'Content-Type': 'application/json', ...headers });
const checks = [];
const check = (name, pass, detail = {}) => { assert.ok(pass, name); checks.push({ name, pass: true, ...detail }); };
const caught = (fn) => { try { fn(); return { ok: false }; } catch (e) { return { ok: true, code: e.code }; } };

try {
  // 1. Path traversal on the raw request target (no dot-segment normalisation).
  const trav = await raw('GET', '/cp/v1/../../../etc/passwd', { headers: { Authorization: `Bearer ${TOKEN_ADMIN}` } });
  check('01 raw path traversal rejected', [403, 422].includes(trav.status) && trav.json?.error === 'REMOTE_PATH_FORBIDDEN');

  // 2. Local Bridge credential is never accepted by the control plane.
  const localCred = await raw('GET', '/cp/v1/projects', { headers: { Authorization: `Bearer ${TOKEN_ADMIN}`, 'X-ATS-Token': 'a'.repeat(32) } });
  check('02 local Bridge token rejected on control plane', localCred.status === 401 && localCred.json?.error === 'REMOTE_UNAUTHENTICATED');

  // 3. RBAC escalation: Viewer cannot create projects.
  const escal = await raw('POST', '/cp/v1/projects', {
    headers: jsonPost({}, { Authorization: `Bearer ${TOKEN_VIEWER}`, 'X-ATS-Actor': 'viewer@corp' }),
    body: { displayName: 'Escalation' },
  });
  check('03 Viewer role escalation denied', escal.status === 403 && escal.json?.error === 'REMOTE_ROLE_FORBIDDEN');

  // 4. Client tenant hint cannot override server-derived tenant.
  const tenantHint = await raw('GET', '/cp/v1/projects?tenantId=ten_b', { headers: { Authorization: `Bearer ${TOKEN_ADMIN}` } });
  const tenantHeader = await raw('GET', '/cp/v1/projects', { headers: { Authorization: `Bearer ${TOKEN_ADMIN}`, 'X-ATS-Tenant': 'ten_b' } });
  check('04 tenant confusion rejected', tenantHint.status === 403 && tenantHeader.status === 403);

  // 5. AI identity cannot sign a mutation.
  const aiActor = await raw('POST', '/cp/v1/projects', {
    headers: jsonPost({}, { Authorization: `Bearer ${TOKEN_ADMIN}`, 'X-ATS-Actor': 'ai:planner' }),
    body: { displayName: 'AI mutation' },
  });
  check('05 AI actor mutation denied', aiActor.status === 403 && aiActor.json?.error === 'REMOTE_POLICY_REJECTED');

  // 6. Unsigned / tampered node request rejected by Ed25519 registry.
  const registry = createNodeRegistry({ now: () => 1_800_000_000_000 });
  const unsigned = registry.verifyRequest({
    headers: { 'X-ATS-Node-Id': 'nod_0123456789abcdef', 'X-ATS-Node-Timestamp': '1800000000000', 'X-ATS-Node-Nonce': 'a'.repeat(32), 'X-ATS-Node-Signature': 'AA' },
    method: 'POST', path: '/api/remote/jobs', body: {},
  });
  check('06 unsigned node request refused', !unsigned.ok && unsigned.code === 'REMOTE_UNAUTHENTICATED');

  // 7. Workspace path / symlink escape refused.
  const root = path.join(path.sep, 'tmp', 'ats516-root');
  const escape = caught(() => assertContained(root, path.join(root, '..', 'secret'), fs.realpathSync));
  const symEscape = caught(() => assertContained(root, path.join(root, 'worktrees', 'job_1'),
    (p) => (p === path.join(root, 'worktrees', 'job_1') ? path.join(path.sep, 'tmp', 'elsewhere') : p)));
  check('07 workspace path and symlink escapes denied', escape.code === 'REMOTE_PATH_FORBIDDEN' && symEscape.code === 'REMOTE_PATH_FORBIDDEN');

  // 8. Forged webhook signature rejected.
  const ci = createCiAdapter({ transport: async () => ({ status: 204 }), secret: 'ats516-webhook-secret-key-1234', now: () => 1_800_000_000_000 });
  const forged = caught(() => ci.handleWebhook({
    headers: { 'x-github-delivery': 'delivery-1111-2222-3333-4444', 'x-github-event-timestamp': '1800000000000', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) },
    rawBody: JSON.stringify({ workflow_run: { id: 1, head_sha: 'a'.repeat(40), status: 'completed', conclusion: 'success' } }),
  }));
  check('08 forged webhook signature denied', forged.code === 'REMOTE_POLICY_REJECTED');

  // 9. Egress host allowlist blocks arbitrary external hosts.
  const egress = caught(() => ci.assertUrl('https://attacker.example.invalid/exfil'));
  check('09 arbitrary egress host denied', egress.code === 'REMOTE_POLICY_REJECTED');

  // 10. Dependency manifest and SPDX SBOM license approval.
  const deps = execFileSync(process.execPath, ['tools/gen_dep_manifest.mjs', '--check'], { encoding: 'utf8' });
  const sbomPath = path.resolve('docs/evidence/RELEASE/sbom.spdx.json');
  const sbom = JSON.parse(fs.readFileSync(sbomPath, 'utf8'));
  const packages = sbom.packages || [];
  const unknown = packages.filter((p) => !p.licenseConcluded || p.licenseConcluded === 'NOASSERTION');
  check('10 dependency manifest and SPDX SBOM licenses pass', /RESULT: OK/.test(deps) && packages.length > 0 && unknown.length === 0,
    { packages: packages.length, unknownLicenses: unknown.length });

  // 11. Audit hash chain survived all adversarial attempts.
  const verified = chain.verify();
  check('11 audit hash chain intact after adversarial probes', verified.ok && verified.count > 0, { events: verified.count });

  const out = { contract: 'ai-security-probe/v1', wbs: 'ATS-516', port, checks, pass: checks.length, fail: 0,
    scope: 'Windows 11 local adversarial probes on real control-plane, runner and dependency surfaces',
    unverified: ['third-party authorised penetration test', 'real external attacker / production tenant data'] };
  const dir = path.resolve('docs/evidence/ATS-516');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'security-probe.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`ATS-516 security-probe: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} finally {
  server.closeAllConnections?.();
  server.close(() => {});
}
