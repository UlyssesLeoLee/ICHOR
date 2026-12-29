#!/usr/bin/env node
/**
 * ATS-513 real Chromium probe: renders team.html against a loopback control
 * plane fixture for Viewer and Admin sessions, checking role gating, runner
 * status, audit chain display, XSS escaping and zero page errors.
 * Evidence: docs/evidence/ATS-513/team-console.json
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { freePort } from '../../tests/helpers/free-port.mjs';
import { createAuditChain } from '../../server/control-plane/rbac.mjs';

// Use the Playwright version matching the locally installed Chromium binary
// (examples/real-browser-fixture pins 1.65.0 -> chromium_headless_shell-1254).
const require = createRequire(path.resolve('examples/real-browser-fixture/package.json'));
const { chromium } = require('@playwright/test');
const PUBLIC = path.resolve('apps/studio/public');
const chain = createAuditChain({ now: () => '2026-12-29T00:00:00.000Z' });
chain.append({ tenantId: 'ten_a', actor: 'alice@corp', role: 'Admin', action: 'project:create', outcome: 'allowed' });
chain.append({ tenantId: 'ten_a', actor: 'bob@corp', role: 'Viewer', action: 'POST projects', outcome: 'denied', reason: 'REMOTE_ROLE_FORBIDDEN' });

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const json = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (url.pathname === '/cp/v1/session') {
    const session = url.searchParams.get('session') || req.headers['x-ats-session'];
    const role = session === 'ses_admin' ? 'Admin' : 'Viewer';
    return json({ sessionId: session, subject: role === 'Admin' ? 'user-admin' : 'user-viewer', tenantId: 'ten_a', role, authMode: 'oidc' });
  }
  if (url.pathname === '/cp/v1/projects') return json({ projects: [
    { displayName: 'Team Alpha <img src=x onerror=alert(1)>', projectUid: 'prj_00000000-0000-0000-0000-000000000001', createdAt: '2026-12-29T00:00:00Z' },
  ] });
  if (url.pathname === '/cp/v1/audit') return json({ events: chain.list(), chainVerified: chain.verify() });
  if (url.pathname === '/cp/v1/remote/nodes') return json({ nodes: [
    { nodeId: 'nod_0123456789abcdef', platform: 'win32', status: 'online', tenantId: 'ten_a', lastSeenAt: '2026-12-29T00:00:00Z' },
  ], jobs: [{ jobId: 'job_00000000-0000-0000-0000-000000000001', state: 'queued', gitSha: 'a'.repeat(40), createdAt: '2026-12-29T00:00:00Z' }] });
  if (url.pathname === '/team.html' || url.pathname === '/team-console.mjs') {
    const ext = path.extname(url.pathname);
    res.writeHead(200, { 'Content-Type': ext === '.html' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8' });
    return fs.createReadStream(path.join(PUBLIC, url.pathname.slice(1))).pipe(res);
  }
  res.writeHead(404); res.end('not found');
});

const port = await freePort();
await new Promise((r) => server.listen(port, '127.0.0.1', r));
let browser;
const checks = [];
const check = (name, pass, detail = {}) => { assert.ok(pass, name); checks.push({ name, pass: true, ...detail }); };
try {
  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  const base = `http://127.0.0.1:${port}/team.html?api=http://127.0.0.1:${port}/cp/v1`;
  await page.goto(`${base}&session=ses_viewer`, { waitUntil: 'networkidle' });
  check('01 Viewer session rendered with role chip', (await page.textContent('#role-chip')) === 'role: Viewer');
  check('02 forbidden Viewer action disabled', await page.locator('button[data-action="project:create"]').isDisabled());
  check('03 runner online status and queue rendered',
    (await page.textContent('#runners')).includes('● online') && (await page.textContent('#queue')).includes('job_00000000'));
  check('04 audit hash chain verified and rendered',
    (await page.textContent('#chain-status')).includes('verified (2)') && (await page.textContent('#audit')).includes('alice@corp'));
  check('05 untrusted project name escaped (no injected img)',
    (await page.textContent('#workspace')).includes('<img src=x onerror=alert(1)>') && (await page.locator('#workspace img').count()) === 0);

  await page.goto(`${base}&session=ses_admin`, { waitUntil: 'networkidle' });
  check('06 Admin session enables privileged actions',
    (await page.textContent('#role-chip')) === 'role: Admin'
    && await page.locator('button[data-action="project:create"]').isEnabled()
    && await page.locator('button[data-action="node:bind"]').isEnabled());
  check('07 zero page/console errors', errors.length === 0, { errors });

  const out = { contract: 'ai-team-console/v1', wbs: 'ATS-513', port, checks, pass: checks.length, fail: 0,
    scope: 'Windows 11 real Chromium rendering against loopback control-plane fixture',
    unverified: ['real production multi-tenant data', 'real external OIDC login state'] };
  const dir = path.resolve('docs/evidence/ATS-513');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'team-console.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`ATS-513 team-console: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} finally {
  await browser?.close();
  server.closeAllConnections?.();
  server.close(() => {});
}
