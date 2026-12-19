/**
 * ATS-211 -- mutation negative controls.
 *
 * A guard that cannot fail proves nothing. Each mutant removes ONE load-
 * bearing piece from a COPY (the repository tree is never modified) and the
 * corresponding check must turn RED, while the pristine source stays GREEN:
 *
 *   M1a  draft persistence wiring removed        -> structure check red
 *   M1b  persistDraft helper gutted              -> functional roundtrip red
 *   M2a  conflict handler silently overwrites    -> no-silent-overwrite red
 *   M2b  reload discards without backup          -> backup-before-discard red
 *   M3a  server review gate removed (real bridge)-> tokenless PUT succeeds,
 *        proving IT-211-05's REVIEW_REQUIRED assertion has discriminating power
 *   M3b  recovery save bypasses confirmSave      -> one-PUT-with-token red
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
const PAGE = path.join(root, 'apps', 'studio', 'app', 'page.tsx');
const pristine = fs.readFileSync(PAGE, 'utf8');

function fnBody(text, name) {
  const start = text.indexOf(`function ${name}(`);
  if (start < 0) return '';
  const rest = text.slice(start);
  const end = rest.search(/\n (?:async )?function |\n const |\n\/\//);
  return end > 0 ? rest.slice(0, end) : rest;
}
function extractHelpers(text) {
  const begin = text.indexOf('// ATS-211-DRAFT-HELPERS-BEGIN');
  const end = text.indexOf('// ATS-211-DRAFT-HELPERS-END');
  const block = text.slice(begin, end)
    .replaceAll(':DraftRecord|null', '').replaceAll(':DraftStorage', '')
    .replaceAll(':string', '').replaceAll(':void', '');
  // eslint-disable-next-line no-new-func
  return new Function(`${block}\nreturn {persistDraft,readDraft};`)();
}
function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}

// The predicates the UI structure test asserts (same wording, re-checked
// here against both the pristine and the mutant).
const checks = {
  persistenceWiring: (t) => t.includes('persistDraft(window.localStorage,active,selected.file,draft,source.hash);')
    && t.includes('},[active,selected,source,draft]);'),
  noSilentOverwrite: (t) => { const b = fnBody(t, 'enterConflict'); return b.length > 0 && !b.includes('setDraft('); },
  backupBeforeDiscard: (t) => {
    const b = fnBody(t, 'confirmReloadServer');
    const backupAt = b.indexOf('backupDraft(window.localStorage');
    const discardAt = b.indexOf('setDraft(conflict.serverContent)');
    return backupAt >= 0 && discardAt >= 0 && backupAt < discardAt;
  },
  onePutWithToken: (t) => {
    const puts = t.match(/'PUT'/g) ?? [];
    if (puts.length !== 1) return false;
    const at = t.indexOf("'PUT'");
    return t.slice(at - 200, at + 200).includes('confirmToken:review.token');
  },
};

test('M1a: removing the draft persistence wiring turns the structure check red', () => {
  const anchor = 'persistDraft(window.localStorage,active,selected.file,draft,source.hash);';
  assert.ok(pristine.includes(anchor), 'the mutation anchor must exist');
  assert.equal(checks.persistenceWiring(pristine), true, 'pristine must be green');
  const mutant = pristine.replace(anchor, '// MUTATION: draft persistence removed');
  assert.equal(checks.persistenceWiring(mutant), false, 'removing persistence MUST turn the check red');
});

test('M1b: gutting persistDraft makes the persistence roundtrip fail (draft lost on reopen)', () => {
  const anchor = "try{storage.setItem(draftKey(projectId,file),JSON.stringify({content,baseHash,savedAt:new Date().toISOString()}));}catch{/* quota / privacy mode: the editor must not crash */}";
  assert.ok(pristine.includes(anchor), 'the mutation anchor must exist');
  const good = extractHelpers(pristine);
  const s1 = fakeStorage();
  good.persistDraft(s1, 'p', 'f', 'draft', 'h');
  assert.equal(good.readDraft(s1, 'p', 'f').content, 'draft', 'pristine roundtrip must be green');
  const bad = extractHelpers(pristine.replace(anchor, '/* MUTATION: persistence gutted */'));
  const s2 = fakeStorage();
  bad.persistDraft(s2, 'p', 'f', 'draft', 'h');
  assert.equal(bad.readDraft(s2, 'p', 'f'), null, 'without persistence the draft is lost -- the UT must be able to see it');
});

test('M2a: a conflict handler that silently overwrites the draft turns the guard red', () => {
  const anchor = 'setConflict({file,serverContent:s.content,serverHash:s.hash});';
  assert.ok(pristine.includes(anchor), 'the mutation anchor must exist');
  assert.equal(checks.noSilentOverwrite(pristine), true, 'pristine must be green');
  const mutant = pristine.replace(anchor, `setDraft(s.content);${anchor}`);
  assert.equal(checks.noSilentOverwrite(mutant), false, 'silently overwriting the draft MUST turn the guard red');
});

test('M2b: a reload that discards without a backup turns the order guard red', () => {
  const anchor = 'backupDraft(window.localStorage,active,conflict.file,draft,source.hash);';
  assert.ok(pristine.includes(anchor), 'the mutation anchor must exist');
  assert.equal(checks.backupBeforeDiscard(pristine), true, 'pristine must be green');
  const mutant = pristine.replace(anchor, '// MUTATION: backup removed');
  assert.equal(checks.backupBeforeDiscard(mutant), false, 'discarding without a backup MUST turn the guard red');
});

test('M3a: with the server review gate removed, a tokenless PUT writes -- the IT gate assertion has power', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats211-mut-'));
  const serverDir = path.join(dir, 'server');
  fs.cpSync(path.join(root, 'server'), serverDir, { recursive: true });
  // server/ai/triage.mjs imports the shared quality module by a relative
  // path out of server/ -- the copy needs it too, or the bridge cannot boot.
  fs.cpSync(path.join(root, 'apps', 'studio', 'public'), path.join(dir, 'apps', 'studio', 'public'), { recursive: true });
  const indexPath = path.join(serverDir, 'index.mjs');
  const text = fs.readFileSync(indexPath, 'utf8');
  const anchor = "    throw new Error('REVIEW_REQUIRED');";
  assert.ok(text.includes(anchor), 'the mutation anchor must exist');
  fs.writeFileSync(indexPath, text.replace(anchor, '    // MUTATION: review gate removed'), 'utf8');

  const fixture = path.join(dir, 'fixture');
  fs.mkdirSync(path.join(fixture, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(fixture, 'package.json'), '{}');
  fs.writeFileSync(path.join(fixture, 'playwright.config.ts'), 'export default {}');
  const specRel = 'tests/login.spec.ts';
  const original = 'test("login passes", async ({page}) => {});\n';
  fs.writeFileSync(path.join(fixture, specRel), original);

  const port = await freePort();
  const cp = spawn(process.execPath, [indexPath], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(dir, 'state') },
    stdio: 'ignore',
  });
  try {
    let up = false;
    for (let i = 0; i < 400 && !up; i++) {
      try { up = (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok; } catch { /* retry */ }
      if (!up) await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(up, 'the mutated bridge must boot');
    const call = async (endpoint, method = 'GET', payload, token) => {
      const r = await fetch(`http://127.0.0.1:${port}` + endpoint, {
        method, headers: { 'X-ATS-Token': token ?? '', 'Content-Type': 'application/json' },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      return [r.status, await r.json()];
    };
    const token = (await call('/api/session'))[1].token;
    const projectId = (await call('/api/projects', 'POST', { path: fixture }, token))[1].project.id;
    const baseHash = (await call(`/api/projects/${projectId}/source?file=${encodeURIComponent(specRel)}`, 'GET', undefined, token))[1].hash;
    // The exact request IT-211-05 makes. On the PRISTINE bridge it is 400
    // REVIEW_REQUIRED and nothing is written; on the mutant it must SUCCEED
    // -- otherwise the IT assertion would pass vacuously.
    const [status] = await call(`/api/projects/${projectId}/source`, 'PUT', { file: specRel, content: 'BYPASS WINS', baseHash }, token);
    assert.equal(status, 200, 'the mutant must let the tokenless write through');
    assert.equal(fs.readFileSync(path.join(fixture, specRel), 'utf8'), 'BYPASS WINS');
  } finally {
    cp.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M3b: a recovery save that bypasses confirmSave turns the one-PUT-with-token guard red', () => {
  const anchor = 'data-region="conflict-compare-save" disabled={!review} onClick={()=>void confirmSave()}';
  assert.ok(pristine.includes(anchor), 'the mutation anchor must exist');
  assert.equal(checks.onePutWithToken(pristine), true, 'pristine must be green');
  const mutant = pristine.replace(anchor,
    'data-region="conflict-compare-save" onClick={()=>void api(`/api/projects/${active}/source`,\'PUT\',{file:conflict.file,content:draft,baseHash:conflict.serverHash})}');
  assert.equal(checks.onePutWithToken(mutant), false, 'a direct tokenless PUT MUST turn the guard red');
});