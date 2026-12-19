/**
 * ATS-404 -- the MUTATION NEGATIVE CONTROL of the Planner.
 *
 * A test that passes proves nothing unless it can FAIL. This file mutates
 * a COPY of server/ai/planner.mjs in a temp directory (the repository's
 * own source is never touched) and asserts that the mutated module tells
 * the lie the clean module refuses to tell:
 *
 *   M1  the execution entry no longer refuses      -> a TestIntent can be
 *        "executed" directly;
 *   M2  the executable flag is flipped and the      -> an executable intent
 *       validation gate is removed                     passes validation;
 *   M3  the evidence requirement is dropped         -> an element without
 *                                                      evidence is accepted;
 *   M4  the digest check is dropped                 -> a tampered quote
 *                                                      digest is accepted.
 *
 * Each mutation also asserts the CLEAN module's correct behaviour, so a
 * mutation that silently fails to apply cannot masquerade as a pass.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  createPlanner, validateTestIntent, executeTestIntent,
} from '../server/ai/planner.mjs';

const root = path.resolve(import.meta.dirname, '..');
const SRC = path.join(root, 'server', 'ai', 'planner.mjs');
const AI_DIR_URL = pathToFileURL(path.join(root, 'server', 'ai')).href;

const REQUIREMENTS = [
  { requirementId: 'REQ-1', text: '用户登录后可以修改昵称。昵称长度最多 20 个字符。' },
];

/**
 * A copy of the planner with the given replacements applied. Relative
 * imports are rewritten to the REAL modules (absolute file URLs), so the
 * mutated copy still uses the untouched ATS-403 layers.
 */
async function mutated(pairs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats404-mut-'));
  let text = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n'); // CRLF checkout vs LF blob
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`the mutation anchor is not in the source: ${from}`);
    text = text.replace(from, to);
  }
  text = text.replace(/from '\.\//g, `from '${AI_DIR_URL}/`);
  const file = path.join(dir, 'planner.mjs');
  fs.writeFileSync(file, text, 'utf8');
  const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
  return mod;
}

test('M1: without the refusal, a TestIntent can be executed directly (must be red)', async () => {
  const mod = await mutated([[
    "  // Mutation anchor (M1): this refusal is load-bearing.\n  fail('PLANNER_INTENT_NOT_EXECUTABLE',",
    "  return { executed: true };\n  fail('PLANNER_INTENT_NOT_EXECUTABLE',",
  ]]);
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  // The mutated entry "executes" the intent.
  assert.deepEqual(mod.executeTestIntent(intent), { executed: true });
  // The clean entry refuses.
  assert.throws(() => executeTestIntent(intent), (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
});

test('M2: with the flag flipped and the gate removed, an executable intent passes validation (must be red)', async () => {
  const mod = await mutated([
    ['    executable: false,\n    createdAt: now(),', '    executable: true,\n    createdAt: now(),'],
    ['  if (intent.executable !== false) {', '  if (false && intent.executable !== false) {'],
  ]);
  const { intent } = await mod.createPlanner().plan({ requirements: REQUIREMENTS });
  assert.equal(intent.executable, true, 'the mutation did not flip the hard flag');
  // The mutated validator accepts the executable intent.
  const accepted = mod.validateTestIntent(structuredClone(intent), { requirements: REQUIREMENTS });
  assert.equal(accepted.executable, true);
  // The clean validator refuses it.
  assert.throws(() => validateTestIntent(structuredClone(intent), { requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
});

test('M3: without the evidence requirement, an element without evidence is accepted (must be red)', async () => {
  const mod = await mutated([[
    "  if (!Array.isArray(refs) || !refs.length) {\n    fail('PLANNER_EVIDENCE_REQUIRED', `${where} must cite at least one requirement evidence ref`);\n  }",
    "  if (!Array.isArray(refs) || !refs.length) { return []; }",
  ]]);
  const draft = {
    title: 't',
    preconditions: [],
    steps: [{ order: 1, intent: '无证据的步骤' }],
    boundaries: [],
    negativeCases: [],
  };
  // The mutated assembler accepts the evidence-free element.
  const intent = mod.assembleTestIntent(draft, REQUIREMENTS);
  assert.deepEqual(intent.steps[0].evidenceRefs, []);
  // The clean assembler refuses it.
  const clean = await import('../server/ai/planner.mjs');
  assert.throws(() => clean.assembleTestIntent(draft, REQUIREMENTS),
    (e) => e.code === 'PLANNER_EVIDENCE_REQUIRED');
});

test('M4: without the digest check, a tampered quote digest is accepted (must be red)', async () => {
  const mod = await mutated([[
    '  if (ref.sha256 !== undefined && ref.sha256 !== digest) {',
    '  if (false && ref.sha256 !== undefined && ref.sha256 !== digest) {',
  ]]);
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  const tampered = structuredClone(intent);
  tampered.steps[0].evidenceRefs[0].sha256 = '0'.repeat(64);
  // The mutated validator accepts the tampered digest.
  const accepted = mod.validateTestIntent(structuredClone(tampered), { requirements: REQUIREMENTS });
  assert.equal(accepted.steps[0].evidenceRefs[0].sha256, '0'.repeat(64));
  // The clean validator refuses it.
  assert.throws(() => validateTestIntent(tampered, { requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_EVIDENCE_DIGEST_MISMATCH');
});