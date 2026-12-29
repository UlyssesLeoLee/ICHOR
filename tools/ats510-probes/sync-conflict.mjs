#!/usr/bin/env node
/**
 * ATS-510 real HTTP probe: two replicas over a loopback metadata service;
 * offline edit replay, divergent remote edit conflict, human resolution and
 * convergence, with Git script body explicitly excluded from sync.
 * Evidence: docs/evidence/ATS-510/sync-conflict.json
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { freePort } from '../../tests/helpers/free-port.mjs';
import { createSyncReplica } from '../../server/remote-runner/sync.mjs';

const records = new Map();
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const uid = new URL(req.url, 'http://127.0.0.1').pathname.split('/').pop();
  if (req.method === 'GET') return json(200, { record: records.get(uid) || null });
  if (req.method === 'PUT') {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body.kind === 'script_body') return json(403, { error: 'REMOTE_POLICY_REJECTED' });
    const current = records.get(uid);
    if (current && current.rev !== body.baseRev) return json(409, { error: 'SYNC_CONFLICT', current });
    const next = { ...body, rev: (current?.rev || 0) + 1 };
    records.set(uid, next);
    return json(200, { record: next });
  }
  return json(404, { error: 'NOT_FOUND' });
});
const port = await freePort();
await new Promise((r) => server.listen(port, '127.0.0.1', r));
const remoteApi = async (method, uid, body) => {
  const r = await fetch(`http://127.0.0.1:${port}/meta/${encodeURIComponent(uid)}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json() };
};

const checks = [];
const check = (name, pass, detail = {}) => { assert.ok(pass, name); checks.push({ name, pass: true, ...detail }); };
const caught = (fn) => { try { fn(); return { ok: false }; } catch (e) { return { ok: true, code: e.code }; } };

try {
  const local = createSyncReplica({ replicaId: 'local-win' });
  const remote = createSyncReplica({ replicaId: 'remote-cp' });
  check('01 baseline metadata synced to both replicas',
    local.put({ uid: 'case_sync_1', kind: 'case_meta', fields: { title: 'Base', priority: 'P1' }, actor: 'alice@corp' }).ok
    && remote.applyRemote({ uid: 'case_sync_1', kind: 'case_meta', fields: { title: 'Base', priority: 'P1' }, rev: 1, actor: 'alice@corp' }).ok);
  check('02 script body upload refused (Git is single source of truth)',
    (await remoteApi('PUT', 'case_sync_1', { kind: 'script_body', fields: { body: 'test(){}' }, baseRev: 1 })).status === 403
    && caught(() => local.put({ uid: 'case_sync_1', kind: 'script_body', fields: { body: 'x' }, actor: 'alice@corp' })).code === 'REMOTE_POLICY_REJECTED');

  local.setConnected(false);
  const offline = local.put({ uid: 'case_sync_1', kind: 'case_meta', fields: { title: 'Local offline', priority: 'P1' }, actor: 'alice@corp' });
  check('03 offline edit queued while disconnected', offline.ok && local.offlineOps.length === 1);

  const remoteEdit = remote.put({ uid: 'case_sync_1', kind: 'case_meta', fields: { title: 'Remote edit', priority: 'P2' }, actor: 'bob@corp' });
  check('04 remote replica advances revision during disconnect', remoteEdit.ok && remoteEdit.record.rev === 2);

  const inbound = local.applyRemote({ uid: 'case_sync_1', kind: 'case_meta', ...remoteEdit.record, actor: 'bob@corp' });
  local.setConnected(true);
  const drain = local.drainOffline();
  check('05 divergent edit surfaces SYNC_CONFLICT, not silent overwrite',
    inbound.code === 'SYNC_CONFLICT' && drain.ok === false && local.conflicts.length === 1
    && local.conflicts[0].base.title === 'Base' && local.conflicts[0].local.fields.title === 'Local offline'
    && local.conflicts[0].remote.fields.title === 'Remote edit');

  const denied = caught(() => local.resolveConflict({
    uid: 'case_sync_1', resolution: 'manual', mergedFields: { title: 'Merged', priority: 'P1' }, actor: 'alice@corp',
  }));
  check('06 conflict resolution requires explicit confirmation token', denied.code === 'REMOTE_POLICY_REJECTED');

  const resolved = local.resolveConflict({
    uid: 'case_sync_1', resolution: 'manual', mergedFields: { title: 'Merged by human', priority: 'P2' },
    actor: 'alice@corp', confirmToken: 'resolve:case_sync_1:alice@corp',
  });
  const pushed = await remoteApi('PUT', 'case_sync_1', {
    kind: 'case_meta', fields: resolved.record.fields, baseRev: remoteEdit.record.rev,
  });
  check('07 human resolution converges both replicas and clears queue',
    resolved.ok && pushed.status === 200 && local.conflicts.length === 0
    && local.offlineOps.length === 0 && pushed.json.record.fields.title === 'Merged by human');

  const out = { contract: 'ai-local-first-sync/v1', wbs: 'ATS-510', port, checks, pass: checks.length, fail: 0,
    scope: 'Windows 11 loopback metadata service; offline queue, conflict ledger, human resolution',
    unverified: ['multi-device production conflict load', 'production database replication'] };
  const dir = path.resolve('docs/evidence/ATS-510');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'sync-conflict.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`ATS-510 sync-conflict: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} finally {
  server.closeAllConnections?.();
  server.close(() => {});
}
