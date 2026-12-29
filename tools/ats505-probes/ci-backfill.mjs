#!/usr/bin/env node
/**
 * ATS-505 real HTTP probe: dispatch to a loopback GitHub-like endpoint and
 * backfill status via signed workflow_run webhooks with idempotent redelivery.
 * Evidence: docs/evidence/ATS-505/ci-backfill.json
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { freePort } from '../../tests/helpers/free-port.mjs';
import { createCiAdapter } from '../../server/remote-runner/ci-adapter.mjs';

const SECRET = 'ats505-webhook-secret-key-0123456789';
const SHA = 'b'.repeat(40);
const dispatches = [];
const gitHubLike = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
  dispatches.push({ url: req.url, body, auth: req.headers.authorization });
  res.writeHead(204);
  res.end();
});
const port = await freePort();
await new Promise((r) => gitHubLike.listen(port, '127.0.0.1', r));
// The adapter's host allowlist is injected: the loopback test endpoint is the
// stand-in for api.github.com and is never reachable by arbitrary URLs.
const transport = async ({ url, body }) => {
  const response = await fetch(`http://127.0.0.1:${port}${new URL(url).pathname}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: response.status };
};
const adapter = createCiAdapter({
  transport, secret: SECRET, allowedHosts: ['api.github.com', '127.0.0.1'],
});

const checks = [];
const check = (name, pass, detail = {}) => {
  assert.ok(pass, name);
  checks.push({ name, pass: true, ...detail });
};
const caught = (fn) => {
  try { fn(); return { ok: false }; } catch (e) { return { ok: true, code: e.code }; }
};

try {
  const first = await adapter.dispatch({
    owner: 'acme', repo: 'web', workflowId: 'ats-ci.yml', sha: SHA,
    jobId: 'job_aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb', actor: 'alice@corp', idempotencyKey: 'k-1',
  });
  check('01 dispatch accepted with exact commit SHA', first.ok && first.dispatch.sha === SHA && dispatches.length === 1);
  const replay = await adapter.dispatch({
    owner: 'acme', repo: 'web', workflowId: 'ats-ci.yml', sha: SHA,
    jobId: 'job_aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb', actor: 'alice@corp', idempotencyKey: 'k-1',
  });
  check('02 duplicate dispatch is idempotent', replay.ok && replay.replayed && dispatches.length === 1);
  check('03 non-allowlisted URL rejected', caught(() => adapter.assertUrl('https://evil.example.invalid/hook')).code === 'REMOTE_POLICY_REJECTED');

  const crypto = await import('node:crypto');
  const ts = Date.now();
  const delivery = 'delivery-1111-2222-3333-4444';
  const event = { workflow_run: { id: 987654, head_sha: SHA, status: 'in_progress', conclusion: null } };
  const rawBody = JSON.stringify(event);
  const sign = (body, t = ts) => 'sha256=' + crypto.createHmac('sha256', SECRET).update(`${t}.${body}`, 'utf8').digest('hex');
  const headers = {
    'x-github-event': 'workflow_run',
    'x-github-delivery': delivery,
    'x-github-event-timestamp': String(ts),
    'x-hub-signature-256': sign(rawBody),
  };
  const backfilled = adapter.handleWebhook({ headers, rawBody });
  check('04 signed webhook backfills runId ↔ jobId ↔ commit', backfilled.ok && backfilled.jobs?.[0]?.runId === '987654'
    && adapter.runOf('987654')?.jobId === 'job_aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb');

  const duplicate = adapter.handleWebhook({ headers, rawBody });
  check('05 duplicate webhook delivery safely ignored', duplicate.ok && duplicate.replayed && duplicate.ignored);
  const forged = caught(() => adapter.handleWebhook({ headers: { ...headers, 'x-github-delivery': 'delivery-9999-8888-7777-6666', 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) }, rawBody }));
  check('06 forged HMAC rejected', forged.ok && forged.code === 'REMOTE_POLICY_REJECTED');

  const completed = adapter.handleWebhook({
    headers: { ...headers, 'x-github-delivery': 'delivery-5555-6666-7777-8888', 'x-hub-signature-256': sign(JSON.stringify({ workflow_run: { id: 987654, head_sha: SHA, status: 'completed', conclusion: 'success' } })) },
    rawBody: JSON.stringify({ workflow_run: { id: 987654, head_sha: SHA, status: 'completed', conclusion: 'success' } }),
  });
  check('07 completion status mapped to succeeded', completed.ok && completed.state === 'succeeded'
    && adapter.statusOf('job_aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb', SHA).status === 'succeeded');

  const out = {
    contract: 'ai-ci-adapter/v1',
    wbs: 'ATS-505',
    checks, pass: checks.length, fail: 0,
    scope: 'Windows 11 loopback GitHub-like endpoint; dispatch idempotence, HMAC webhook, status backfill',
    unverified: ['real GitHub Actions', 'real repository token'],
  };
  const dir = path.resolve('docs/evidence/ATS-505');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ci-backfill.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`ATS-505 ci-backfill: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} finally {
  gitHubLike.closeAllConnections?.();
  gitHubLike.close(() => {});
}
