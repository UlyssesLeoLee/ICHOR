// ATS-509/510: S3 resumable evidence store and local-first sync conflicts.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createEvidenceStore, objectKey, assertTenantKey } from '../server/remote-runner/evidence-store.mjs';
import { createSyncReplica } from '../server/remote-runner/sync.mjs';

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

function memoryS3({ failPartOnce = 0 } = {}) {
  const parts = new Map();
  const completed = new Map();
  let failed = false;
  const transport = async (req) => {
    if (req.method === 'PUT') {
      const part = Number(new URL(req.url).searchParams.get('partNumber'));
      if (failPartOnce && part === failPartOnce && !failed) { failed = true; return { ok: false, status: 503 }; }
      const etag = sha256(req.body).slice(0, 16);
      parts.set(`${req.headers['X-ATS-Tenant']}:${part}`, Buffer.from(req.body));
      return { ok: true, etag, sha256: sha256(req.body) };
    }
    if (req.method === 'POST') {
      // Concatenate stored parts in order and expose the real digest.
      const tenant = req.headers['X-ATS-Tenant'];
      const all = [...parts.entries()].filter(([k]) => k.startsWith(`${tenant}:`))
        .sort(([a], [b]) => Number(a.split(':')[1]) - Number(b.split(':')[1]))
        .map(([, v]) => v);
      const blob = Buffer.concat(all);
      completed.set(tenant, blob);
      return { ok: true, sha256: sha256(blob) };
    }
    if (req.method === 'GET') return { ok: true, body: completed.get(req.headers['X-ATS-Signed'] ? 'ten_a' : '') || Buffer.alloc(0) };
    if (req.method === 'DELETE') return { ok: true };
    return { ok: false };
  };
  return { transport, parts, completed };
}

test('ATS-509-01: tenant object keys reject traversal and cross-tenant access', () => {
  assert.equal(objectKey({ tenantId: 'ten_a', runId: 'run_1', evidenceId: 'trace.zip' }), 'ten_a/runs/run_1/evidence/trace.zip');
  assert.throws(() => objectKey({ tenantId: 'ten_a', runId: '../etc', evidenceId: 'x' }), { code: 'REMOTE_PATH_FORBIDDEN' });
  assert.throws(() => assertTenantKey('ten_a', 'ten_b/runs/1/evidence/x'), { code: 'REMOTE_RESOURCE_NOT_FOUND' });
});

test('ATS-509-02: multipart resume after transient failure and SHA-256 recomputation', async () => {
  const blob = Buffer.from('A'.repeat(70_000) + 'B'.repeat(10_000));
  const expected = sha256(blob);
  const s3 = memoryS3({ failPartOnce: 2 });
  const store = createEvidenceStore({ transport: s3.transport, now: () => 1_800_000_000_000 });
  const up = store.beginUpload({ tenantId: 'ten_a', runId: 'run_1', evidenceId: 'archive.bin', totalBytes: blob.length, sha256: expected, actor: 'alice@corp' });
  assert.equal(up.totalParts, 2);
  const p1 = await store.uploadPart({ uploadId: up.uploadId, partNumber: 1, bytes: blob.subarray(0, 65_536) });
  assert.equal(p1.ok, true);
  const identical = await store.uploadPart({ uploadId: up.uploadId, partNumber: 1, bytes: blob.subarray(0, 65_536) });
  assert.equal(identical.replayed, true);
  await assert.rejects(() => store.uploadPart({ uploadId: up.uploadId, partNumber: 1, bytes: Buffer.from('different') }),
    { code: 'REMOTE_IDEMPOTENCY_CONFLICT' });
  await assert.rejects(() => store.uploadPart({ uploadId: up.uploadId, partNumber: 2, bytes: blob.subarray(65_536) }),
    { code: 'REMOTE_RUNNER_UNREACHABLE' });
  const state = store.resumeState(up.uploadId, 'ten_a');
  assert.deepEqual(state.present, [1]);
  assert.equal(state.nextPart, 2);
  await store.uploadPart({ uploadId: up.uploadId, partNumber: 2, bytes: blob.subarray(65_536) });
  const done = await store.completeUpload({ uploadId: up.uploadId, tenantId: 'ten_a' });
  assert.equal(done.object.sha256, expected);
  const signed = store.signedGet({ tenantId: 'ten_a', key: up.key });
  assert.equal(signed.ok, true);
  assert.equal((await store.readWithToken(signed.token)).sha256, expected);
  assert.throws(() => store.signedGet({ tenantId: 'ten_b', key: up.key }), { code: 'REMOTE_RESOURCE_NOT_FOUND' });
});

test('ATS-509-03: lifecycle deletes evidence only and upload requires human actor', async () => {
  const blob = Buffer.from('short');
  const store = createEvidenceStore({ transport: memoryS3().transport, now: () => 1_800_000_000_000 });
  assert.throws(() => store.beginUpload({ tenantId: 'ten_a', runId: 'r', evidenceId: 'e', totalBytes: 5, sha256: sha256(blob), actor: 'ai:bot' }),
    { code: 'REMOTE_POLICY_REJECTED' });
  const up = store.beginUpload({ tenantId: 'ten_a', runId: 'r', evidenceId: 'e', totalBytes: 5, sha256: sha256(blob), actor: 'alice@corp' });
  await store.uploadPart({ uploadId: up.uploadId, partNumber: 1, bytes: blob });
  await store.completeUpload({ uploadId: up.uploadId });
  const fresh = await store.applyLifecycle({ retentionDays: 30, nowMs: 1_800_000_000_000 });
  assert.equal(fresh.deleted.length, 0);
  const expired = await store.applyLifecycle({ retentionDays: 30, nowMs: 1_800_000_000_000 + 31 * 86_400_000 });
  assert.deepEqual(expired.deleted, [up.key]);
  assert.equal(expired.runMetadataPreserved, true);
});

test('ATS-510-01: script body is never synced; offline edits replay on reconnect', () => {
  const local = createSyncReplica({ replicaId: 'replica-local' });
  assert.throws(() => local.put({ uid: 'case_1', kind: 'script_body', fields: { body: 'x' }, actor: 'alice@corp' }),
    { code: 'REMOTE_POLICY_REJECTED' });
  local.setConnected(false);
  assert.equal(local.put({ uid: 'case_1', kind: 'case_meta', fields: { title: 'Offline title' }, actor: 'alice@corp' }).ok, true);
  assert.equal(local.offlineOps.length, 1);
  local.setConnected(true);
  const replayed = [];
  const drain = local.drainOffline({ onRemote: (rec) => replayed.push(rec) });
  assert.equal(drain.ok, true);
  assert.equal(replayed.length, 1);
  assert.equal(replayed[0].fields.title, 'Offline title');
  assert.equal(local.offlineOps.length, 0);
});

test('ATS-510-02: divergent offline/remote edits surface SYNC_CONFLICT and need human token', () => {
  const local = createSyncReplica({ replicaId: 'replica-local' });
  const first = local.put({ uid: 'case_2', kind: 'case_meta', fields: { title: 'Base' }, actor: 'alice@corp' });
  assert.equal(first.ok, true);
  assert.throws(() => local.put({ uid: 'case_2', kind: 'case_meta', fields: { title: 'AI edit' }, baseRev: 1, actor: 'ai:planner' }),
    { code: 'REMOTE_POLICY_REJECTED' });

  local.setConnected(false);
  assert.equal(local.put({ uid: 'case_2', kind: 'case_meta', fields: { title: 'Local offline' }, actor: 'alice@corp' }).ok, true);
  // Remote advanced the same metadata while local was offline: conflict is
  // surfaced instead of clobbering the offline edit.
  const inbound = local.applyRemote({ uid: 'case_2', kind: 'case_meta', fields: { title: 'Remote edit' }, rev: 2, actor: 'bob@corp' });
  assert.equal(inbound.ok, false);
  assert.equal(inbound.code, 'SYNC_CONFLICT');
  local.setConnected(true);
  const drain = local.drainOffline();
  assert.equal(drain.ok, false);
  assert.equal(drain.failed[0].code, 'SYNC_CONFLICT');
  assert.equal(local.conflicts.length, 1);
  assert.equal(local.conflicts[0].base.title, 'Base');
  assert.equal(local.conflicts[0].local.fields.title, 'Local offline');
  assert.equal(local.conflicts[0].remote.fields.title, 'Remote edit');
  assert.throws(() => local.resolveConflict({ uid: 'case_2', resolution: 'manual', mergedFields: { title: 'Merged' }, actor: 'alice@corp' }),
    { code: 'REMOTE_POLICY_REJECTED' });
  const resolved = local.resolveConflict({
    uid: 'case_2', resolution: 'manual', mergedFields: { title: 'Merged by human' },
    actor: 'alice@corp', confirmToken: 'resolve:case_2:alice@corp',
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.record.fields.title, 'Merged by human');
  assert.equal(local.conflicts.length, 0);
  assert.equal(local.drainOffline().ok, true);
});
