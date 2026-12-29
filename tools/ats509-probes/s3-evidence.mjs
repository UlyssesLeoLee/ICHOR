#!/usr/bin/env node
/**
 * ATS-509 real HTTP probe: loopback S3-compatible multipart endpoint,
 * interrupted part upload + resume, SHA-256 recompute, tenant isolation,
 * signed GET and lifecycle expiry (evidence only).
 * Evidence: docs/evidence/ATS-509/s3-evidence.json
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { freePort } from '../../tests/helpers/free-port.mjs';
import { createEvidenceStore } from '../../server/remote-runner/evidence-store.mjs';

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const parts = new Map();
const objects = new Map();
let injectedFailure = false;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
  const tenant = req.headers['x-ats-tenant'] || '';
  if (req.method === 'PUT' && url.pathname === '/object') {
    const partNumber = Number(url.searchParams.get('partNumber'));
    const uploadId = url.searchParams.get('uploadId');
    if (partNumber === 2 && !injectedFailure) { injectedFailure = true; return json(503, { error: 'TRANSIENT' }); }
    const digest = sha256(body);
    if (digest !== req.headers['x-ats-part-sha256']) return json(422, { error: 'DIGEST_MISMATCH' });
    parts.set(`${tenant}:${uploadId}:${partNumber}`, body);
    return json(200, { ok: true, etag: digest.slice(0, 16), sha256: digest });
  }
  if (req.method === 'POST' && url.pathname === '/complete') {
    const uploadId = url.searchParams.get('uploadId');
    const meta = JSON.parse(body.toString('utf8'));
    const blob = Buffer.concat(meta.parts.map((p) => parts.get(`${tenant}:${uploadId}:${p.partNumber}`) || Buffer.alloc(0)));
    const digest = sha256(blob);
    if (digest !== meta.expectedSha256) return json(422, { error: 'CHECKSUM_MISMATCH', sha256: digest });
    const key = meta.key || `${tenant}/completed/${uploadId}`;
    objects.set(key, blob);
    return json(200, { ok: true, sha256: digest, bytes: blob.length, key });
  }
  if (req.method === 'GET' && url.pathname === '/object') {
    const key = url.searchParams.get('key');
    if (!req.headers['x-ats-signed'] || !objects.has(key)) return json(404, { error: 'NOT_FOUND' });
    return json(200, { ok: true, body: objects.get(key).toString('base64') });
  }
  if (req.method === 'DELETE' && url.pathname === '/object') {
    const key = url.searchParams.get('key');
    const existed = objects.delete(key);
    return json(existed ? 200 : 404, { ok: existed });
  }
  return json(404, { error: 'NOT_FOUND' });
});
const port = await freePort();
await new Promise((r) => server.listen(port, '127.0.0.1', r));
const transport = async ({ method, url, headers, body }) => {
  const parsed = new URL(url);
  const target = method === 'POST' ? '/complete' : '/object';
  const r = await fetch(`http://127.0.0.1:${port}${target}${parsed.search}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: method === 'GET' ? undefined : (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
  });
  const data = await r.json();
  if (method === 'GET' && r.ok) return { ok: true, body: Buffer.from(data.body, 'base64') };
  return { ok: r.ok, ...data };
};

const checks = [];
const check = (name, pass, detail = {}) => { assert.ok(pass, name); checks.push({ name, pass: true, ...detail }); };
const caught = (fn) => { try { fn(); return { ok: false }; } catch (e) { return { ok: true, code: e.code }; } };

try {
  const store = createEvidenceStore({ transport, now: () => 1_800_000_000_000 });
  const blob = Buffer.concat([Buffer.alloc(70_000, 0x41), Buffer.alloc(12_000, 0x42)]);
  const digest = sha256(blob);
  const up = store.beginUpload({ tenantId: 'ten_a', runId: 'run_509', evidenceId: 'trace.zip', totalBytes: blob.length, sha256: digest, actor: 'alice@corp' });
  check('01 multipart upload planned with tenant-scoped key', up.ok && up.key === 'ten_a/runs/run_509/evidence/trace.zip' && up.totalParts === 2);
  await store.uploadPart({ uploadId: up.uploadId, partNumber: 1, bytes: blob.subarray(0, 65_536) });
  const failed = await store.uploadPart({ uploadId: up.uploadId, partNumber: 2, bytes: blob.subarray(65_536) }).then(() => null, (e) => e.code);
  check('02 transient part failure surfaced', failed === 'REMOTE_RUNNER_UNREACHABLE');
  const resume = store.resumeState(up.uploadId, 'ten_a');
  check('03 resume state reports uploaded parts', resume.present.length === 1 && resume.nextPart === 2);
  await store.uploadPart({ uploadId: up.uploadId, partNumber: 2, bytes: blob.subarray(65_536) });
  const complete = await store.completeUpload({ uploadId: up.uploadId, tenantId: 'ten_a' });
  check('04 server SHA-256 recomputation matches manifest', complete.ok && complete.object.sha256 === digest);
  const signed = store.signedGet({ tenantId: 'ten_a', key: up.key });
  const read = await store.readWithToken(signed.token);
  check('05 signed GET returns verified evidence bytes', read.ok && read.sha256 === digest && read.bytes === blob.length);
  check('06 foreign tenant cannot obtain evidence', caught(() => store.signedGet({ tenantId: 'ten_b', key: up.key })).code === 'REMOTE_RESOURCE_NOT_FOUND');
  const keep = await store.applyLifecycle({ retentionDays: 30, nowMs: 1_800_000_000_000 });
  const expired = await store.applyLifecycle({ retentionDays: 30, nowMs: 1_800_000_000_000 + 31 * 86_400_000 });
  check('07 lifecycle deletes only expired evidence, preserves Run metadata', keep.deleted.length === 0 && expired.deleted.includes(up.key) && expired.runMetadataPreserved === true);

  const out = { contract: 'ai-evidence-s3/v1', wbs: 'ATS-509', port, checks, pass: checks.length, fail: 0,
    scope: 'Windows 11 loopback S3-compatible endpoint; multipart resume, SHA-256, tenant isolation, lifecycle',
    unverified: ['real AWS S3/MinIO', 'cross-region replication', 'object lock'] };
  const dir = path.resolve('docs/evidence/ATS-509');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 's3-evidence.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`ATS-509 s3-evidence: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} finally {
  server.closeAllConnections?.();
  server.close(() => {});
}
