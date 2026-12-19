import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateProjectPath, writeSource, artifactPath, sha } from '../server/core.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ats112-core-'));
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'runs', 'run_1_00000000000000000000000a'), { recursive: true });
process.env.ATS_DATA_DIR = data;

const fixture = path.join(root, 'fixture');
fs.mkdirSync(path.join(fixture, 'tests'), { recursive: true });
fs.writeFileSync(path.join(fixture, 'package.json'), '{}');
fs.writeFileSync(path.join(fixture, 'playwright.config.ts'), 'export default {}');
const spec = 'test("login passes", async ({page}) => {});\n';
const specFile = 'tests/login.spec.ts';
fs.writeFileSync(path.join(fixture, specFile), spec);
const project = { root: fs.realpathSync(fixture) };
const abs = path.join(project.root, specFile);

test('UT-CORE-112-01: a missing project path is a coded 400 error, not an escaped ENOENT', () => {
  const missing = path.join(root, 'no-such-dir');
  assert.throws(() => validateProjectPath(missing), (e) => {
    assert.equal(e.code, 'PROJECT_PATH_NOT_FOUND');
    assert.equal(e.message.includes(missing), false, 'the message must not carry the path');
    assert.equal(e.message.includes(root), false, 'the message must not carry the temporary root');
    return true;
  });
});

test('UT-CORE-112-02: a file that is not a directory keeps the stable code', () => {
  assert.throws(() => validateProjectPath(abs), (e) => e.message === 'NOT_A_DIRECTORY');
});

test('UT-CORE-112-03: a save is published by rename and leaves no temp file', () => {
  const next = spec.replace('passes', 'still passes');
  const r = writeSource(project, specFile, next, sha(spec));
  assert.deepEqual(r, { file: specFile, hash: sha(next), changed: true });
  assert.equal(fs.readFileSync(abs, 'utf8'), next);
  assert.equal(fs.readdirSync(path.dirname(abs)).some((n) => n.endsWith('.tmp')), false);

  const again = writeSource(project, specFile, next, sha(next));
  assert.equal(again.changed, false, 'an identical save must be a no-op');
  assert.equal(fs.readFileSync(abs, 'utf8'), next);
});

test('UT-CORE-112-04: a stale hash refuses the write and preserves the original bytes', () => {
  assert.throws(() => writeSource(project, specFile, 'overwritten', '0'.repeat(64)), /STALE_EDIT_CONFLICT/);
  assert.equal(fs.readFileSync(abs, 'utf8'), spec.replace('passes', 'still passes'));
  assert.equal(fs.readdirSync(path.dirname(abs)).some((n) => n.endsWith('.tmp')), false);
});

test('UT-CORE-112-05 (negative control): an external write between the two hash checks must win', () => {
  // Restore the original bytes, then patch readFileSync so the SECOND read of
  // the target (the commit-point recheck) observes an external writer. Without
  // that recheck the stale edit would be renamed over the external content.
  fs.writeFileSync(abs, spec, 'utf8');
  const original = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = function patched(file, ...args) {
    if (path.resolve(String(file)) === abs && ++reads === 2) fs.writeFileSync(abs, 'EXTERNAL WRITE\n', 'utf8');
    return original.call(this, file, ...args);
  };
  try {
    assert.throws(() => writeSource(project, specFile, 'STALE CONTENT', sha(spec)), /STALE_EDIT_CONFLICT/);
    assert.equal(fs.readFileSync(abs, 'utf8'), 'EXTERNAL WRITE\n', 'the external content must not be overwritten');
  } finally {
    fs.readFileSync = original;
  }
  assert.equal(fs.readdirSync(path.dirname(abs)).some((n) => n.endsWith('.tmp')), false);
});

test('UT-CORE-112-06: a missing artifact is a coded 404 error, not an escaped ENOENT', () => {
  const run = 'run_1_00000000000000000000000a';
  assert.throws(() => artifactPath(run, 'report.json'), (e) => {
    assert.equal(e.code, 'ARTIFACT_NOT_FOUND');
    assert.equal(e.message.includes(data), false, 'the message must not carry the data directory');
    return true;
  });
  fs.writeFileSync(path.join(data, 'runs', run, 'report.json'), '{}');
  assert.ok(artifactPath(run, 'report.json').endsWith('report.json'));
});
