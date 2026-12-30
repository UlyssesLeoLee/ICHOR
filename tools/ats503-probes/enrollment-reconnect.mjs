#!/usr/bin/env node
/**
 * ATS-503 real HTTP probe: Ed25519 enrollment -> signed job -> disconnect ->
 * clock advance -> reconcile requeues leased job -> reconnect -> complete.
 * Evidence: docs/evidence/ATS-503/enrollment-reconnect.json
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { freePort } from '../../tests/helpers/free-port.mjs';
import { createNodeIdentity, createNodeRegistry, signRequest, signRotation } from '../../server/remote-runner/enrollment.mjs';
import { createRunnerAgent } from '../../server/remote-runner/agent.mjs';
import { JobQueue } from '../../server/queue.mjs';

const TENANT = 'ten_a';
const SHA = 'a'.repeat(40);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ats503-probe-'));
let clock = Date.now();
const registry = createNodeRegistry({ now: () => clock, heartbeatTimeoutMs: 5_000, nonceTtlMs: 60_000 });
const queue = new JobQueue({ file: path.join(scratch, 'queue.json'), now: () => clock });

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return {}; }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const p = url.pathname;
  try {
    if (p === '/api/remote/health') return json(res, 200, { ok: true, nodes: registry.store.size });
    const body = req.method === 'GET' ? {} : await readBody(req);
    const pre = p === '/api/remote/challenge' || p === '/api/remote/enroll';
    const auth = pre
      ? registry.verifyPreEnrollment({ headers: req.headers, method: req.method, path: p, body })
      : registry.verifyRequest({ headers: req.headers, method: req.method, path: req.url, body });
    if (!auth.ok) return json(res, 401, { error: auth.code, reason: auth.reason });
    const node = auth.node;
    if (p === '/api/remote/challenge' && req.method === 'POST') {
      const ch = registry.challenge(body.nodeId);
      return json(res, ch.ok ? 200 : 400, ch);
    }
    if (p === '/api/remote/enroll' && req.method === 'POST') {
      const en = registry.enroll(body);
      if (!en.ok) return json(res, 403, en);
      queue.bindNode(en.node.nodeId, en.node.tenantId);
      return json(res, 200, { ok: true, node: en.node, reconnected: en.reconnected });
    }
    const nm = /^\/api\/remote\/nodes\/([^/]+)\/heartbeat$/.exec(p);
    if (nm && req.method === 'POST') {
      const hb = registry.heartbeat(nm[1], { at: clock });
      return json(res, hb.ok ? 200 : 403, hb);
    }
    if (p === '/api/remote/jobs' && req.method === 'GET') {
      const jobs = queue.list({ tenantId: node.tenantId })
        .filter((j) => j.state === 'queued' || j.lease?.nodeId === node.nodeId)
        .map((j) => ({ ...j, nodeId: j.lease?.nodeId || node.nodeId }));
      return json(res, 200, { jobs, tenantId: node.tenantId });
    }
    if (p === '/api/remote/rotate' && req.method === 'POST') {
      const rot = registry.rotate({ ...body, actor: 'alice@corp', scheduler: queue });
      return json(res, rot.ok ? 200 : 403, rot.ok ? { ok: true, node: rot.node, previousNodeId: rot.previousNodeId } : rot);
    }
    const jm = /^\/api\/remote\/jobs\/(job_[0-9a-f-]{36})\/(lease|result)$/.exec(p);
    if (jm && req.method === 'POST') {
      const [, jobId, action] = jm;
      if (action === 'lease') {
        const out = queue.lease(jobId, { nodeId: node.nodeId, leaseMs: 10_000, claimedTenantId: node.tenantId });
        return json(res, 200, out);
      }
      const out = queue.result(jobId, { ...body, nodeId: node.nodeId, claimedTenantId: node.tenantId });
      return json(res, 200, out);
    }
    return json(res, 404, { error: 'REMOTE_RESOURCE_NOT_FOUND' });
  } catch (e) {
    return json(res, 409, { error: e.code || 'REMOTE_INTERNAL', reason: e.reason || e.message });
  }
});

const port = await freePort();
await new Promise((r) => server.listen(port, '127.0.0.1', r));
const base = `http://127.0.0.1:${port}`;
const transport = async ({ method, path: p, body, headers }) => {
  const r = await fetch(`${base}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
  const data = await r.json();
  return { ok: r.ok, status: r.status, json: data };
};

const checks = [];
const check = (name, cond, detail = {}) => {
  assert.ok(cond, name);
  checks.push({ name, pass: true, ...detail });
};

try {
  const identity = createNodeIdentity({ platform: 'win32' });
  const agent = createRunnerAgent({ identity, tenantId: TENANT, transport, executor: (job) => ({ jobId: job.jobId, sha: job.gitSha }) });

  const enrolled = await agent.enroll();
  check('01 Ed25519 challenge enrollment', enrolled && registry.store.get(identity.nodeId)?.status === 'online', { lastError: agent.state.lastError });

  // Tampered request must be rejected by signature verification.
  const tampered = await transport({
    method: 'POST', path: '/api/remote/challenge', body: { nodeId: identity.nodeId, publicKeyJwk: identity.publicKeyJwk },
    headers: { 'X-ATS-Node-Id': identity.nodeId, 'X-ATS-Node-Timestamp': String(Date.now()), 'X-ATS-Node-Nonce': 'deadbeefdeadbeef', 'X-ATS-Node-Signature': 'AA' },
  });
  check('02 unsigned/tampered request refused', !tampered.ok && tampered.json.error === 'REMOTE_UNAUTHENTICATED');

  queue.dispatch({ tenantId: TENANT, projectUid: 'prj_00000000-0000-0000-0000-000000000001', gitSha: SHA, idempotencyKey: 'idem-1' });
  const processedFirst = await agent.tick();
  const jobs = [...queue.jobs.values()];
  const job = jobs[0];
  check('03 authorized job leased and executed by signed node', processedFirst === 1 && agent.state.processed.length === 1, { jobId: job.jobId });

  // A second job is leased (in-flight) when the node loses its connection.
  queue.dispatch({ tenantId: TENANT, projectUid: 'prj_00000000-0000-0000-0000-000000000001', gitSha: SHA, idempotencyKey: 'idem-2' });
  const inflight = [...queue.jobs.values()].find((j) => j.jobId !== job.jobId);
  queue.lease(inflight.jobId, { nodeId: identity.nodeId, leaseMs: 10_000, claimedTenantId: TENANT });
  check('04 in-flight job holds active lease before disconnect', inflight.state === 'leased', { state: inflight.state });

  // Simulate disconnect: no heartbeat for > heartbeatTimeoutMs.
  clock += 10_000;
  const recon = registry.reconcile({ scheduler: queue, at: clock });
  const requeuedJob = queue.get(inflight.jobId, TENANT);
  check('05 disconnect detected and leased job requeued', recon.offline.includes(identity.nodeId) && recon.requeued.includes(inflight.jobId) && requeuedJob.state === 'queued', { state: requeuedJob.state });

  // Reconnect: new challenge + enrollment + consume requeued job.
  const reconnected = await agent.reconnect();
  check('06 reconnect enrollment accepted', reconnected && registry.store.get(identity.nodeId).reconnectCount === 1);
  const processedSecond = await agent.tick();
  const finalJob = queue.get(inflight.jobId, TENANT);
  check('07 queue consistent after reconnect and result accepted', processedSecond === 1 && finalJob.state === 'succeeded', { state: finalJob.state });

  // Dual-signed Ed25519 credential rotation over real HTTP.
  const newIdentity = createNodeIdentity({ platform: 'win32' });
  const chalRes = await transport({
    method: 'POST', path: '/api/remote/challenge', body: { nodeId: identity.nodeId, publicKeyJwk: identity.publicKeyJwk },
    ...{}, headers: signRequest(identity, {
      method: 'POST', path: '/api/remote/challenge',
      body: { nodeId: identity.nodeId, publicKeyJwk: identity.publicKeyJwk }, timestamp: Date.now(), nonce: 'a1'.repeat(16),
    }),
  });
  check('08 rotation challenge issued for enrolled node', chalRes.ok && typeof chalRes.json.nonce === 'string');

  const nonce = chalRes.json.nonce;
  const sigs = signRotation(identity, newIdentity, nonce);
  const bogus = createNodeIdentity({ platform: 'win32' });
  const forged = signRotation(identity, bogus, nonce);
  const rotateBody = {
    oldNodeId: identity.nodeId, newNodeId: newIdentity.nodeId, tenantId: TENANT,
    newPublicKeyJwk: newIdentity.publicKeyJwk, challengeNonce: nonce, ...sigs,
  };
  const forgedRes = await transport({
    method: 'POST', path: '/api/remote/rotate', body: { ...rotateBody, newSignature: forged.newSignature },
    headers: signRequest(identity, {
      method: 'POST', path: '/api/remote/rotate', body: { ...rotateBody, newSignature: forged.newSignature },
      timestamp: Date.now(), nonce: 'b2'.repeat(16),
    }),
  });
  check('09 forged new-key rotation proof refused', !forgedRes.ok);

  const rotRes = await transport({
    method: 'POST', path: '/api/remote/rotate', body: rotateBody,
    headers: signRequest(identity, {
      method: 'POST', path: '/api/remote/rotate', body: rotateBody, timestamp: Date.now(), nonce: 'c3'.repeat(16),
    }),
  });
  check('10 dual-signed rotation retires old key and binds tenant', rotRes.ok
    && registry.store.get(identity.nodeId).status === 'rotated'
    && registry.store.get(newIdentity.nodeId).tenantId === TENANT
    && registry.store.get(newIdentity.nodeId).rotationCount === 1);

  queue.dispatch({ tenantId: TENANT, projectUid: 'prj_00000000-0000-0000-0000-000000000001', gitSha: SHA, idempotencyKey: 'idem-3' });
  const rotatedAgent = createRunnerAgent({ identity: newIdentity, tenantId: TENANT, transport, executor: (j) => ({ jobId: j.jobId, sha: j.gitSha }) });
  const rotatedProcessed = await rotatedAgent.tick();
  check('11 rotated identity executes authorized job', rotatedProcessed === 1 && rotatedAgent.state.processed.length === 1);

  const out = {
    contract: 'ai-remote-node/v1',
    wbs: 'ATS-503',
    port,
    nodeId: identity.nodeId,
    checks,
    pass: checks.length,
    fail: 0,
    scope: 'Windows 11 local loopback; signed enrollment, disconnect/reconnect, lease reconciliation and dual-signed credential rotation',
    unverified: ['cross-host LAN/cloud node', 'hardware TPM attestation', 'Linux real host'],
  };
  const dir = path.resolve('docs/evidence/ATS-503');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'enrollment-reconnect.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`ATS-503 enrollment-reconnect: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} finally {
  server.closeAllConnections?.();
  server.close(() => {});
}
