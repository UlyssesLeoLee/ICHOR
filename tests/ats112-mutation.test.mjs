/**
 * ATS-112 -- mutation negative control for the commit-point optimistic lock.
 *
 * A test that passes proves nothing unless it can fail. `UT-CORE-112-05`
 * asserts that an external write landing between the first hash check and
 * the rename is NOT overwritten. This file removes that second check from a
 * COPY of `server/core.mjs` and asserts the stale edit now wins -- i.e. the
 * guard really is what turns the negative control green.
 *
 * The repository source is never modified: the whole `server/` tree is
 * copied into a temp directory and the mutated copy is imported from there.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const RECHECK = "    if(sha(fs.readFileSync(p,'utf8'))!==baseHash)throw new Error('STALE_EDIT_CONFLICT');";

test('M1: without the commit-point recheck, a stale edit overwrites the external write', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats112-mut-'));
  const serverDir = path.join(dir, 'server');
  fs.cpSync(path.join(root, 'server'), serverDir, { recursive: true });
  const corePath = path.join(serverDir, 'core.mjs');
  const text = fs.readFileSync(corePath, 'utf8');
  assert.ok(text.includes(RECHECK), 'the mutation anchor must exist in the source');
  fs.writeFileSync(corePath, text.replace(RECHECK, '    // MUTATION: commit-point recheck removed'), 'utf8');
  const mutated = await import(`${pathToFileURL(corePath).href}?v=${Date.now()}-${Math.random()}`);

  const fixture = path.join(dir, 'fixture');
  fs.mkdirSync(path.join(fixture, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(fixture, 'package.json'), '{}');
  fs.writeFileSync(path.join(fixture, 'playwright.config.ts'), 'export default {}');
  const specFile = 'tests/login.spec.ts';
  const original = 'test("login passes", async ({page}) => {});\n';
  const abs = path.join(fixture, specFile);
  fs.writeFileSync(abs, original, 'utf8');
  const projectRoot = fs.realpathSync(fixture);

  const readFileSync = fs.readFileSync;
  let reads = 0;
  fs.readFileSync = function patched(file, ...args) {
    if (path.resolve(String(file)) === abs && ++reads === 2) fs.writeFileSync(abs, 'EXTERNAL WRITE\n', 'utf8');
    return readFileSync.call(this, file, ...args);
  };
  try {
    // The mutated module has no second read, so no external write is injected;
    // the stale content is published over the original. The unmutated module
    // throws STALE_EDIT_CONFLICT here -- exactly the assertion in UT-CORE-112-05.
    const r = mutated.writeSource({ root: projectRoot }, specFile, 'STALE CONTENT', mutated.sha(original));
    assert.equal(r.changed, true);
  } finally {
    fs.readFileSync = readFileSync;
  }
  assert.equal(fs.readFileSync(abs, 'utf8'), 'STALE CONTENT',
    'removing the recheck must let the stale edit win; otherwise the guard is not under test');
  fs.rmSync(dir, { recursive: true, force: true });
});
