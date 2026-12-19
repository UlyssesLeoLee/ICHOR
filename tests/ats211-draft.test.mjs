/**
 * ATS-211 -- UT of the draft persistence / restore / backup logic.
 *
 * The helpers live in `apps/studio/app/page.tsx` between the
 * ATS-211-DRAFT-HELPERS markers. This reader extracts the block VERBATIM,
 * strips the simple TS annotations (the block deliberately uses only
 * `:string`, `:void`, `:DraftStorage`, `:DraftRecord|null`) and executes it
 * as plain JS against a FAKE storage -- the logic is tested without a
 * browser, and the test reads the REAL source, so a change to the shipped
 * helpers is a change to what is tested.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
export const PAGE = path.join(root, 'apps', 'studio', 'app', 'page.tsx');

export function extractHelpers(text) {
  const begin = text.indexOf('// ATS-211-DRAFT-HELPERS-BEGIN');
  const end = text.indexOf('// ATS-211-DRAFT-HELPERS-END');
  assert.ok(begin >= 0 && end > begin, 'the helper markers must exist in page.tsx');
  const block = text.slice(begin, end)
    .replaceAll(':DraftRecord|null', '')
    .replaceAll(':DraftStorage', '')
    .replaceAll(':string', '')
    .replaceAll(':void', '');
  // eslint-disable-next-line no-new-func
  return new Function(`${block}\nreturn {draftKey,backupKey,persistDraft,readDraft,clearDraft,backupDraft,readBackup,clearBackup,restoredDraft};`)();
}

export function fakeStorage() {
  const m = new Map();
  return {
    map: m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

const H = extractHelpers(fs.readFileSync(PAGE, 'utf8'));

test('UT-DRAFT-211-01: keys are per project AND per file, with stable prefixes', () => {
  const a = H.draftKey('p1', 'tests/a.spec.ts');
  const b = H.draftKey('p2', 'tests/a.spec.ts');
  const c = H.draftKey('p1', 'tests/b.spec.ts');
  assert.notEqual(a, b);
  assert.notEqual(a, c);
  assert.ok(a.startsWith('ats211.draft.'));
  assert.ok(H.backupKey('p1', 'tests/a.spec.ts').startsWith('ats211.backup.'));
  assert.notEqual(H.draftKey('p1', 'f'), H.backupKey('p1', 'f'));
});

test('UT-DRAFT-211-02: separator injection cannot collide two project/file pairs', () => {
  // encodeURIComponent escapes ':' and '/', so ('a::b','c') and ('a','b::c')
  // must not produce the same key.
  assert.notEqual(H.draftKey('a::b', 'c'), H.draftKey('a', 'b::c'));
  assert.notEqual(H.draftKey('p', 'x/y.spec.ts'), H.draftKey('p', 'x%2Fy.spec.ts'));
});

test('UT-DRAFT-211-03: persist/read roundtrip keeps content, baseHash and a timestamp', () => {
  const s = fakeStorage();
  H.persistDraft(s, 'p1', 'tests/a.spec.ts', 'my draft\n', 'h'.repeat(64));
  const r = H.readDraft(s, 'p1', 'tests/a.spec.ts');
  assert.equal(r.content, 'my draft\n');
  assert.equal(r.baseHash, 'h'.repeat(64));
  assert.ok(!Number.isNaN(Date.parse(r.savedAt)), 'savedAt must be a parseable date');
});

test('UT-DRAFT-211-04: missing, corrupt or wrong-shaped records restore nothing', () => {
  const s = fakeStorage();
  assert.equal(H.readDraft(s, 'p1', 'f'), null);
  s.setItem(H.draftKey('p1', 'f'), '{broken json');
  assert.equal(H.readDraft(s, 'p1', 'f'), null);
  s.setItem(H.draftKey('p1', 'f'), JSON.stringify({ content: 42 }));
  assert.equal(H.readDraft(s, 'p1', 'f'), null);
  s.setItem(H.draftKey('p1', 'f'), JSON.stringify({ content: 'x' }));
  assert.equal(H.readDraft(s, 'p1', 'f'), null, 'baseHash is required');
  s.setItem(H.draftKey('p1', 'f'), 'null');
  assert.equal(H.readDraft(s, 'p1', 'f'), null);
});

test('UT-DRAFT-211-05: clearDraft removes only its own record', () => {
  const s = fakeStorage();
  H.persistDraft(s, 'p1', 'f1', 'one', 'h1');
  H.persistDraft(s, 'p1', 'f2', 'two', 'h2');
  H.clearDraft(s, 'p1', 'f1');
  assert.equal(H.readDraft(s, 'p1', 'f1'), null);
  assert.equal(H.readDraft(s, 'p1', 'f2').content, 'two');
});

test('UT-DRAFT-211-06: the restore decision -- a differing persisted draft wins, an identical one does not', () => {
  const server = 'server content\n';
  const differing = { content: 'user draft\n', baseHash: 'h', savedAt: '' };
  const identical = { content: server, baseHash: 'h', savedAt: '' };
  const a = H.restoredDraft(server, 'sh', differing);
  assert.equal(a.restored, true);
  assert.equal(a.content, 'user draft\n');
  const b = H.restoredDraft(server, 'sh', identical);
  assert.equal(b.restored, false);
  assert.equal(b.content, server);
  const c = H.restoredDraft(server, 'sh', null);
  assert.equal(c.restored, false);
  assert.equal(c.content, server);
});

test('UT-DRAFT-211-07: an external server change does not take the persisted draft', () => {
  const s = fakeStorage();
  H.persistDraft(s, 'p1', 'f', 'user draft', 'base-h');
  // The server content changed externally; the draft record is untouched
  // and the restore decision still hands the draft back.
  const r = H.restoredDraft('EXTERNAL REWRITE', 'new-h', H.readDraft(s, 'p1', 'f'));
  assert.equal(r.restored, true);
  assert.equal(r.content, 'user draft');
});

test('UT-DRAFT-211-08: backup is independent of the draft slot and survives clearDraft (undo)', () => {
  const s = fakeStorage();
  H.persistDraft(s, 'p1', 'f', 'draft v1', 'h1');
  H.backupDraft(s, 'p1', 'f', 'draft v1', 'h1');
  H.clearDraft(s, 'p1', 'f'); // the confirmed reload clears the draft slot
  assert.equal(H.readDraft(s, 'p1', 'f'), null);
  const b = H.readBackup(s, 'p1', 'f');
  assert.equal(b.content, 'draft v1', 'the backup must survive so the reload can be undone');
  // undo = restore from backup, persist again, clear the backup
  H.persistDraft(s, 'p1', 'f', b.content, b.baseHash);
  H.clearBackup(s, 'p1', 'f');
  assert.equal(H.readDraft(s, 'p1', 'f').content, 'draft v1');
  assert.equal(H.readBackup(s, 'p1', 'f'), null);
});

test('UT-DRAFT-211-09: a throwing storage (quota / privacy mode) never crashes the helpers', () => {
  const broken = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('quota'); },
    removeItem: () => { throw new Error('denied'); },
  };
  assert.doesNotThrow(() => H.persistDraft(broken, 'p', 'f', 'x', 'h'));
  assert.doesNotThrow(() => H.backupDraft(broken, 'p', 'f', 'x', 'h'));
  assert.doesNotThrow(() => H.clearDraft(broken, 'p', 'f'));
  assert.doesNotThrow(() => H.clearBackup(broken, 'p', 'f'));
  assert.equal(H.readDraft(broken, 'p', 'f'), null);
  assert.equal(H.readBackup(broken, 'p', 'f'), null);
});

test('UT-DRAFT-211-10: two projects never see each other\'s drafts or backups', () => {
  const s = fakeStorage();
  H.persistDraft(s, 'pA', 'same.spec.ts', 'draft A', 'ha');
  H.persistDraft(s, 'pB', 'same.spec.ts', 'draft B', 'hb');
  H.backupDraft(s, 'pA', 'same.spec.ts', 'backup A', 'ha');
  assert.equal(H.readDraft(s, 'pA', 'same.spec.ts').content, 'draft A');
  assert.equal(H.readDraft(s, 'pB', 'same.spec.ts').content, 'draft B');
  assert.equal(H.readBackup(s, 'pB', 'same.spec.ts'), null);
  H.clearDraft(s, 'pA', 'same.spec.ts');
  assert.equal(H.readDraft(s, 'pB', 'same.spec.ts').content, 'draft B');
});