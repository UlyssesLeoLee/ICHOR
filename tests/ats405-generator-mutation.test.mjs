/**
 * ATS-405 -- the MUTATION NEGATIVE CONTROLS of the Generator.
 *
 * A test that passes proves nothing unless it can FAIL. This file mutates
 * a COPY of server/ai/generator.mjs in a temp directory (the repository's
 * own source is never touched) and asserts that the mutated module tells
 * the lie the clean module refuses to tell:
 *
 *   M1  executeDraft no longer refuses              -> a draft can be
 *                                                      "executed" directly;
 *   M2  the overwrite protection is removed         -> existing code gets
 *       (pre-check AND the wx flag)                    overwritten;
 *   M3  the provenance-header requirement is        -> a draft file WITHOUT
 *       dropped                                        provenance is accepted
 *                                                      and written;
 *   M4  the emitted execution guard is removed      -> the draft runs to
 *                                                      completion under a stub
 *                                                      runner (renamed .mjs);
 *   M5  the executable flag is flipped and the      -> an executable draft
 *       validation gate is removed                     passes validation.
 *
 * Each mutation also asserts the CLEAN module's correct behaviour, so a
 * mutation that silently fails to apply cannot masquerade as a pass.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { createPlanner } from '../server/ai/planner.mjs';
import {
  createGenerator, validateDraft, executeDraft, writeDraft,
  readProvenanceFromCode, DRAFT_EXECUTION_GUARD,
} from '../server/ai/generator.mjs';

const root = path.resolve(import.meta.dirname, '..');
const SRC = path.join(root, 'server', 'ai', 'generator.mjs');
const AI_DIR_URL = pathToFileURL(path.join(root, 'server', 'ai')).href;

const REQUIREMENTS = [
  { requirementId: 'REQ-1', text: '用户登录后可以修改昵称。昵称长度最多 20 个字符。' },
];
const { intent: INTENT } = await createPlanner().plan({ requirements: REQUIREMENTS });

/**
 * A copy of the generator with the given replacements applied. Relative
 * imports are rewritten to the REAL modules (absolute file URLs), so the
 * mutated copy still uses the untouched ATS-403/404 layers.
 */
async function mutated(pairs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-mut-'));
  let text = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n'); // CRLF checkout vs LF blob
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`the mutation anchor is not in the source: ${from}`);
    text = text.replace(from, to);
  }
  text = text.replace(/from '\.\//g, `from '${AI_DIR_URL}/`);
  const file = path.join(dir, 'generator.mjs');
  fs.writeFileSync(file, text, 'utf8');
  const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
  return mod;
}

async function cleanDraft() {
  return (await createGenerator().generate({ intent: INTENT, requirements: REQUIREMENTS })).draft;
}

/** A stub @playwright/test that only registers tests (zero dependencies). */
function stubRunnerDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-mut-stub-'));
  fs.mkdirSync(path.join(dir, 'node_modules', '@playwright', 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '@playwright', 'test', 'package.json'),
    JSON.stringify({ name: '@playwright/test', version: '0.0.0', type: 'module', main: 'index.mjs' }));
  fs.writeFileSync(path.join(dir, 'node_modules', '@playwright', 'test', 'index.mjs'),
    "export const test = Object.assign((name, fn) => {}, { describe: (name, fn) => fn(), fixme: () => {} });\nexport const expect = () => ({});\n");
  return dir;
}

test('M1: without the refusal, a draft can be executed directly (must be red)', async () => {
  const mod = await mutated([[
    "  // Mutation anchor (M1): this refusal is load-bearing.\n  fail('GENERATOR_DRAFT_NOT_EXECUTABLE',",
    "  return { executed: true };\n  fail('GENERATOR_DRAFT_NOT_EXECUTABLE',",
  ]]);
  const draft = await cleanDraft();
  // The mutated entry "executes" the draft.
  assert.deepEqual(mod.executeDraft(draft), { executed: true });
  // The clean entry refuses.
  assert.throws(() => executeDraft(draft), (e) => e.code === 'GENERATOR_DRAFT_NOT_EXECUTABLE');
});

test('M2: without the overwrite protection, existing code gets overwritten (must be red)', async () => {
  const mod = await mutated([
    [
      '  // Mutation anchor (M2a): the pre-check is load-bearing.\n  if (fs.existsSync(target)) {',
      '  if (false && fs.existsSync(target)) {',
    ],
    [
      "fs.writeFileSync(target, validated.code, { encoding: 'utf8', flag: 'wx' });",
      "fs.writeFileSync(target, validated.code, { encoding: 'utf8', flag: 'w' });",
    ],
  ]);
  const draft = await cleanDraft();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-m2-'));
  const target = path.join(dir, draft.fileName);
  const userBytes = '// 用户已有代码\n';
  fs.writeFileSync(target, userBytes);
  // The mutated writer overwrites the existing file.
  mod.writeDraft(draft, { candidateDir: dir });
  assert.equal(fs.readFileSync(target, 'utf8'), draft.code, 'the mutation did not overwrite');
  // The clean writer refuses and the bytes stay put.
  fs.writeFileSync(target, userBytes);
  assert.throws(() => writeDraft(draft, { candidateDir: dir }), (e) => e.code === 'GENERATOR_TARGET_EXISTS');
  assert.equal(fs.readFileSync(target, 'utf8'), userBytes);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M3: without the provenance-header requirement, a provenance-less draft file is accepted (must be red)', async () => {
  const mod = await mutated([[
    '    || !draft.code.includes(`// provenance: ${JSON.stringify((({ generatedAt, ...rest }) => rest)(prov))}`)) {',
    '    || false) {',
  ]]);
  const draft = await cleanDraft();
  const stripped = structuredClone(draft);
  stripped.code = stripped.code.split('\n').filter((l) => !l.startsWith('// provenance: ')).join('\n');
  // The mutated validator accepts the provenance-less file and writes it.
  const accepted = mod.validateDraft(structuredClone(stripped));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-m3-'));
  mod.writeDraft(accepted, { candidateDir: dir });
  const written = fs.readFileSync(path.join(dir, stripped.fileName), 'utf8');
  assert.ok(!written.includes('// provenance: '), 'the mutation did not strip the provenance');
  assert.throws(() => readProvenanceFromCode(written), (e) => e.code === 'GENERATOR_PROVENANCE_REQUIRED');
  // The clean validator refuses the same draft.
  assert.throws(() => validateDraft(stripped), (e) => e.code === 'GENERATOR_OUTPUT_INVALID');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M4: without the emitted guard, the draft runs to completion under a stub runner (must be red)', async () => {
  const mod = await mutated([[
    '  "throw new Error(\'GENERATOR_DRAFT_NOT_EXECUTABLE: this candidate draft must go through the approval chain (ATS-408) before it may run\');";',
    '  "// guard removed by mutation";',
  ]]);
  const mutantDraft = (await mod.createGenerator().generate({ intent: INTENT, requirements: REQUIREMENTS })).draft;
  assert.ok(!mutantDraft.code.includes('GENERATOR_DRAFT_NOT_EXECUTABLE'), 'the mutation did not remove the guard');
  const dir = stubRunnerDir();
  // The real misuse path: rename the candidate to .mjs and run it directly.
  const renamed = path.join(dir, `${INTENT.id}.spec.mjs`);
  fs.writeFileSync(renamed, mutantDraft.code);
  const run = spawnSync(process.execPath, [renamed], { encoding: 'utf8', timeout: 30000 });
  assert.equal(run.status, 0, `the unguarded draft should run (stderr: ${run.stderr.slice(0, 300)})`);
  // The clean draft, renamed the same way, is refused by the guard.
  const clean = await cleanDraft();
  const cleanRenamed = path.join(dir, 'clean.spec.mjs');
  fs.writeFileSync(cleanRenamed, clean.code);
  const cleanRun = spawnSync(process.execPath, [cleanRenamed], { encoding: 'utf8', timeout: 30000 });
  assert.notEqual(cleanRun.status, 0);
  assert.ok(cleanRun.stderr.includes('GENERATOR_DRAFT_NOT_EXECUTABLE'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M5: with the flag flipped and the gate removed, an executable draft passes validation (must be red)', async () => {
  const mod = await mutated([
    [
      '    // The hard flag. A draft is a PROPOSAL, never an executable artifact.\n    executable: false,',
      '    executable: true,',
    ],
    [
      '  // Mutation anchor (M5): the executable gate is load-bearing.\n  if (draft.executable !== false) {',
      '  if (false && draft.executable !== false) {',
    ],
  ]);
  const mutantDraft = (await mod.createGenerator().generate({ intent: INTENT, requirements: REQUIREMENTS })).draft;
  assert.equal(mutantDraft.executable, true, 'the mutation did not flip the hard flag');
  // The mutated validator accepts the executable draft.
  const accepted = mod.validateDraft(structuredClone(mutantDraft));
  assert.equal(accepted.executable, true);
  // The clean validator refuses it.
  assert.throws(() => validateDraft(structuredClone(mutantDraft)),
    (e) => e.code === 'GENERATOR_DRAFT_NOT_EXECUTABLE');
});