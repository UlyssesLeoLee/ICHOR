/**
 * ATS-211 -- UT of the conflict decision and the recoverable error shape.
 *
 * `writeSource` (ATS-112) decides the conflict; `staleEditConflict`
 * (ATS-211) turns it into an error that carries the recovery info. These
 * tests pin both: the conflict never writes, and the recovery info is the
 * CURRENT server hash under a project-relative file -- never a host path.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeSource, readSource, sha, staleEditConflict, unifiedDiff } from '../server/core.mjs';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats211-core-'));
  const rootDir = path.join(dir, 'fixture');
  fs.mkdirSync(path.join(rootDir, 'tests'), { recursive: true });
  const rel = 'tests/login.spec.ts';
  const original = 'test("login passes", async ({page}) => {});\n';
  fs.writeFileSync(path.join(rootDir, rel), original);
  return { dir, project: { root: fs.realpathSync(rootDir) }, rel, original };
}

test('UT-CORE-211-01: a stale write throws STALE_EDIT_CONFLICT and the external bytes stay', () => {
  const { dir, project, rel, original } = fixture();
  const baseHash = sha(original);
  const external = original.replace('passes', 'EXTERNAL');
  fs.writeFileSync(path.join(project.root, rel), external);
  assert.throws(
    () => writeSource(project, rel, 'user draft', baseHash),
    (e) => e.message === 'STALE_EDIT_CONFLICT',
  );
  assert.equal(fs.readFileSync(path.join(project.root, rel), 'utf8'), external);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-CORE-211-02: staleEditConflict carries the CURRENT server hash and the relative file', () => {
  const { dir, project, rel, original } = fixture();
  const external = original + '// external note\n';
  fs.writeFileSync(path.join(project.root, rel), external);
  const e = staleEditConflict(project, rel);
  assert.equal(e.code, 'STALE_EDIT_CONFLICT');
  assert.equal(e.message, 'STALE_EDIT_CONFLICT');
  assert.equal(e.file, rel);
  assert.equal(e.serverHash, sha(external));
  assert.notEqual(e.serverHash, sha(original), 'the hash must be of the CURRENT content, not the base');
  // The recovery contract: GET /source (readSource) returns content whose
  // hash equals the conflict's serverHash.
  const s = readSource(project, rel);
  assert.equal(s.hash, e.serverHash);
  assert.equal(s.content, external);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-CORE-211-03: the recoverable error names no host path', () => {
  const { dir, project, rel } = fixture();
  const e = staleEditConflict(project, rel);
  const surfaced = JSON.stringify({ error: e.message, file: e.file, serverHash: e.serverHash });
  assert.equal(surfaced.includes(project.root), false);
  assert.equal(surfaced.includes(dir), false);
  assert.equal(path.isAbsolute(e.file), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-CORE-211-04: the recovery diff shows BOTH sides (server current vs user draft)', () => {
  const server = 'line1\nSERVER CHANGE\nline3\n';
  const draft = 'line1\nUSER DRAFT\nline3\n';
  const d = unifiedDiff(server, draft);
  assert.equal(d.changed, true);
  assert.match(d.diff, /^-SERVER CHANGE$/m);
  assert.match(d.diff, /^\+USER DRAFT$/m);
});

test('UT-CORE-211-05: a matching baseHash still writes (the conflict path is not over-eager)', () => {
  const { dir, project, rel, original } = fixture();
  const proposed = original.replace('passes', 'EDITED');
  const r = writeSource(project, rel, proposed, sha(original));
  assert.equal(r.changed, true);
  assert.equal(fs.readFileSync(path.join(project.root, rel), 'utf8'), proposed);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-CORE-211-06: a conflict leaves no temp file behind', () => {
  const { dir, project, rel, original } = fixture();
  fs.writeFileSync(path.join(project.root, rel), original + '// external\n');
  assert.throws(() => writeSource(project, rel, 'draft', sha(original)));
  const leftovers = fs.readdirSync(path.join(project.root, 'tests')).filter((n) => n.endsWith('.tmp'));
  assert.deepEqual(leftovers, []);
  fs.rmSync(dir, { recursive: true, force: true });
});