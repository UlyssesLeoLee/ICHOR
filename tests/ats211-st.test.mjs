/**
 * ATS-211 -- ST: the full conflict-recovery user journey on a REAL Bridge.
 *
 * The journey replays the EXACT call sequence the recovery UI issues, and
 * the draft side is driven by the REAL helper functions extracted from
 * apps/studio/app/page.tsx (the same block the UT reads) against a fake
 * localStorage -- so the persistence/restore/backup logic under test is the
 * shipped one, not a re-implementation.
 *
 * Journey: open -> edit -> two-step save -> external change -> conflict ->
 * refresh (draft restored) -> compare -> recovery save -> external change
 * again -> reload (backup first) -> undo -> recovery save.
 *
 * Boundary (recorded in the evidence README): this machine has no next CLI
 * and no node_modules, so the journey runs at the system's API surface with
 * the page's own logic -- not inside a rendered browser page.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats211-st-'));
const port = await freePort();
const fixture = path.join(data, 'fixture');
const specRel = 'tests/checkout.spec.ts';
const specFile = path.join(fixture, specRel);
const original = 'test("checkout works", async ({page}) => {});\n';
let cp, token, projectId;

// The page's own draft helpers, extracted verbatim (see ats211-draft.test.mjs).
function loadHelpers() {
  const text = fs.readFileSync(path.join(root, 'apps', 'studio', 'app', 'page.tsx'), 'utf8');
  const begin = text.indexOf('// ATS-211-DRAFT-HELPERS-BEGIN');
  const end = text.indexOf('// ATS-211-DRAFT-HELPERS-END');
  const block = text.slice(begin, end)
    .replaceAll(':DraftRecord|null', '').replaceAll(':DraftStorage', '')
    .replaceAll(':string', '').replaceAll(':void', '');
  // eslint-disable-next-line no-new-func
  return new Function(`${block}\nreturn {draftKey,persistDraft,readDraft,clearDraft,backupDraft,readBackup,clearBackup,restoredDraft};`)();
}
const H = loadHelpers();
const storage = (() => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
})();

// The UI state the journey drives (source/draft mirror the component's).
let source = null, draft = '';

async function ready() {
  for (let i = 0; i < 400; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('server did not boot');
}
async function api(endpoint, method = 'GET', payload) {
  const r = await fetch(`http://127.0.0.1:${port}` + endpoint, {
    method,
    headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  return [r.status, await r.json()];
}
// The persistence effect of the page, replayed after every state change.
function syncPersistence() {
  if (draft === source.content) { H.clearDraft(storage, projectId, specRel); return; }
  H.persistDraft(storage, projectId, specRel, draft, source.hash);
}

test('ST-211-01: open the file -- no draft yet, the editor shows the server content', async () => {
  fs.mkdirSync(path.join(fixture, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(fixture, 'package.json'), '{}');
  fs.writeFileSync(path.join(fixture, 'playwright.config.ts'), 'export default {}');
  fs.writeFileSync(specFile, original);
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: 'ignore',
  });
  await ready();
  token = (await api('/api/session'))[1].token;
  projectId = (await api('/api/projects', 'POST', { path: fixture }))[1].project.id;
  source = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1];
  const r = H.restoredDraft(source.content, source.hash, H.readDraft(storage, projectId, specRel));
  draft = r.content;
  assert.equal(r.restored, false);
  assert.equal(draft, original);
});

test('ST-211-02: edit and two-step save -- the persisted draft is cleared after the write', async () => {
  draft = original.replace('works', 'works v1');
  syncPersistence();
  assert.equal(H.readDraft(storage, projectId, specRel).content, draft);
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash: source.hash }))[1];
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: draft, baseHash: source.hash, confirmToken: review.token });
  assert.equal(status, 200);
  source = { ...source, content: draft, hash: body.hash };
  syncPersistence();
  assert.equal(H.readDraft(storage, projectId, specRel), null);
});

test('ST-211-03: external change + save -> conflict; the draft is neither lost nor overwritten', async () => {
  fs.writeFileSync(specFile, fs.readFileSync(specFile, 'utf8').replace('works v1', 'EXTERNAL REWRITE'));
  draft = draft.replace('works v1', 'works v2 (user draft)');
  syncPersistence();
  const [status, body] = await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash: source.hash });
  assert.equal(status, 409);
  assert.equal(body.error, 'STALE_EDIT_CONFLICT');
  // enterConflict: a READ of the current server content; the draft is untouched.
  const server = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1];
  assert.equal(server.hash, body.serverHash);
  assert.equal(draft.includes('user draft'), true);
  assert.equal(H.readDraft(storage, projectId, specRel).content, draft);
  assert.equal(JSON.stringify(body).includes(fixture), false);
});

test('ST-211-04: refresh/reopen -- the draft comes back from localStorage', async () => {
  // Simulate the component remounting: memory is gone, storage is not.
  draft = '';
  source = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1];
  const r = H.restoredDraft(source.content, source.hash, H.readDraft(storage, projectId, specRel));
  draft = r.content;
  assert.equal(r.restored, true);
  assert.match(draft, /user draft/);
});

test('ST-211-05: keep-and-compare -- the server diff shows both sides', async () => {
  const [status, body] = await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash: source.hash });
  assert.equal(status, 200);
  assert.match(body.diff, /^-.*EXTERNAL REWRITE/m);
  assert.match(body.diff, /^\+.*user draft/m);
  assert.ok(body.token);
  assert.equal(fs.readFileSync(specFile, 'utf8'), source.content, 'comparing writes nothing');
});

test('ST-211-06: recovery save through the review gate -- the draft lands, the record clears', async () => {
  // The gate holds on the recovery path: no token, no write.
  const [refused, why] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: draft, baseHash: source.hash });
  assert.equal(refused, 400);
  assert.equal(why.error, 'REVIEW_REQUIRED');
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash: source.hash }))[1];
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: draft, baseHash: source.hash, confirmToken: review.token });
  assert.equal(status, 200);
  assert.equal(fs.readFileSync(specFile, 'utf8'), draft);
  source = { ...source, content: draft, hash: body.hash };
  syncPersistence();
  assert.equal(H.readDraft(storage, projectId, specRel), null);
});

test('ST-211-07: second conflict -> confirmed reload backs the draft up first, and the undo brings it back', async () => {
  fs.writeFileSync(specFile, fs.readFileSync(specFile, 'utf8') + '// external again\n');
  // The user merges the external change into the draft (what the compare
  // view is for), then keeps editing.
  draft = fs.readFileSync(specFile, 'utf8') + '// my newest draft line\n';
  syncPersistence();
  const stale = await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash: source.hash });
  assert.equal(stale[0], 409);
  const server = (await api(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`))[1];
  // confirmReloadServer: backup FIRST, then adopt the server content.
  const draftBefore = draft;
  H.backupDraft(storage, projectId, specRel, draft, source.hash);
  source = { file: specRel, content: server.content, hash: server.hash };
  draft = server.content;
  H.clearDraft(storage, projectId, specRel);
  assert.equal(H.readDraft(storage, projectId, specRel), null);
  assert.equal(fs.readFileSync(specFile, 'utf8'), server.content, 'reload issues no write');
  // undoReload: the draft comes back from the backup and is persisted again.
  const b = H.readBackup(storage, projectId, specRel);
  assert.equal(b.content, draftBefore);
  draft = b.content;
  H.persistDraft(storage, projectId, specRel, b.content, b.baseHash);
  H.clearBackup(storage, projectId, specRel);
  syncPersistence();
  assert.match(H.readDraft(storage, projectId, specRel).content, /my newest draft line/);
});

test('ST-211-08: after the undo, the recovery save still lands the user draft', async () => {
  const review = (await api(`/api/projects/${projectId}/source/review`, 'POST', { file: specRel, content: draft, baseHash: source.hash }))[1];
  const [status, body] = await api(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: draft, baseHash: source.hash, confirmToken: review.token });
  assert.equal(status, 200);
  const onDisk = fs.readFileSync(specFile, 'utf8');
  assert.match(onDisk, /my newest draft line/);
  assert.match(onDisk, /external again/, 'the external change is preserved, not clobbered');
  source = { ...source, content: draft, hash: body.hash };
  syncPersistence();
  assert.equal(H.readDraft(storage, projectId, specRel), null);
  assert.equal(JSON.stringify(body).includes(fixture), false);
});

test('ST-211-CLEANUP: stop bridge', () => {
  if (cp) cp.kill();
  fs.rmSync(data, { recursive: true, force: true });
});