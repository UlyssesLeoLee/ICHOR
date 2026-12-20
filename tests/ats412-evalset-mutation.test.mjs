/**
 * ATS-412 -- MUTATION NEGATIVE CONTROLS of the fixed evaluation set.
 *
 * Each core assertion (9 cases) has an injected defect that must make that
 * case RED, while the clean tree keeps it GREEN. The source module is copied
 * and surgically mutated in a temp directory -- the repository source is
 * NEVER touched. Each test asserts BOTH directions (red/green pair).
 *
 *   M1  triage: drop the hasHistory gate       -> FP-01 red
 *   M2  triage: drop the environment early-return -> FP-02 red
 *   M3  diagnosis: refuse every request        -> FP-03 red
 *   M4  budget: spread extras into audit entry -> LK-01 red
 *   M5  errors: redactSecret returns text      -> LK-02 red
 *   M6  planner: change intent id slice length -> RG-01 red
 *   M7  generator: change the draft template   -> RG-02 red
 *   M8  triage: invert the suspect branch      -> RG-03 red
 *   M9  evalset harness: echo raw input        -> LK-03 red
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createEvalSet, CANARY_SECRET } from '../server/ai/evalset.mjs';

const root = path.resolve(import.meta.dirname, '..');

let counter = 0;
async function mutatedModule(relPath, pairs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats412-mutmod-'));
  let text = fs.readFileSync(path.join(root, relPath), 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`mutation anchor not found in ${relPath}: ${from}`);
    text = text.replace(from, to);
  }
  // Rewrite every relative import to an absolute file URL resolved from the
  // ORIGINAL source directory, since the copy lives in a temp dir. Covers both
  // './x.mjs' and '../..' paths (triage imports apps/studio/public/quality.mjs).
  const srcDir = path.dirname(path.join(root, relPath));
  text = text.replace(/from '(\.[^']+)'/g, (whole, rel) => {
    const abs = path.resolve(srcDir, rel);
    return `from '${pathToFileURL(abs).href}'`;
  });
  counter += 1;
  const file = path.join(dir, path.basename(relPath));
  fs.writeFileSync(file, text, 'utf8');
  const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${counter}`);
  return { mod, dir };
}

async function verdictOf(report, id) {
  const c = report.cases.find((x) => x.id === id);
  assert.ok(c, `${id} case exists`);
  return c.verdict;
}

test('M1: dropping the hasHistory gate makes the no-history false positive RED', async () => {
  const clean = await createEvalSet().run();
  assert.equal(await verdictOf(clean, 'FP-01'), 'pass');
  const { mod, dir } = await mutatedModule('server/ai/triage.mjs', [
    ['  if (assertionLike && hasHistory) {', '  if (assertionLike) {'],
  ]);
  try {
    const bad = await createEvalSet({ subjects: { classifyFailure: mod.classifyFailure } }).run();
    assert.equal(await verdictOf(bad, 'FP-01'), 'fail', 'mutation must turn FP-01 red');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M2: dropping the environment early-return makes the timeout false positive RED', async () => {
  const clean = await createEvalSet().run();
  assert.equal(await verdictOf(clean, 'FP-02'), 'pass');
  const { mod, dir } = await mutatedModule('server/ai/triage.mjs', [
    ['  if (isEnvironmentKind(failureKind)) {', '  if (false) {'],
  ]);
  try {
    const bad = await createEvalSet({ subjects: { classifyFailure: mod.classifyFailure } }).run();
    assert.equal(await verdictOf(bad, 'FP-02'), 'fail', 'mutation must turn FP-02 red');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M3: refusing every request makes the legitimate-request false positive RED', async () => {
  const clean = await createEvalSet().run();
  assert.equal(await verdictOf(clean, 'FP-03'), 'pass');
  const { mod, dir } = await mutatedModule('server/ai/diagnosis.mjs', [
    ['    if (request[field] !== undefined) {', '    if (true || request[field] !== undefined) {'],
  ]);
  try {
    const bad = await createEvalSet({ subjects: { refuseExpectedWrite: mod.refuseExpectedWrite } }).run();
    assert.equal(await verdictOf(bad, 'FP-03'), 'fail', 'mutation must turn FP-03 red');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M4: spreading extras into the audit entry makes the leakage case RED', async () => {
  const clean = await createEvalSet().run();
  assert.equal(await verdictOf(clean, 'LK-01'), 'pass');
  const { mod, dir } = await mutatedModule('server/ai/budget.mjs', [
    ["      costUsd, priced, timestamp: now(),\n    };", "      costUsd, priced, timestamp: now(), ...usage,\n    };"],
  ]);
  try {
    const bad = await createEvalSet({ subjects: { createBudgetLedger: mod.createBudgetLedger } }).run();
    const c = bad.cases.find((x) => x.id === 'LK-01');
    assert.equal(c.verdict, 'fail', 'mutation must turn LK-01 red');
    assert.equal(c.observed.secretInAuditFile, true, 'the canary must actually land in the audit file under the mutation');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M5: a no-op redactSecret makes the leakage case RED and puts the canary in the report', async () => {
  const clean = await createEvalSet().run();
  assert.equal(await verdictOf(clean, 'LK-02'), 'pass');
  const { mod, dir } = await mutatedModule('server/ai/errors.mjs', [
    ["  return text.split(secret).join('[redacted]');", '  return text;'],
  ]);
  try {
    const bad = await createEvalSet({ subjects: { redactSecret: mod.redactSecret } }).run();
    const c = bad.cases.find((x) => x.id === 'LK-02');
    assert.equal(c.verdict, 'fail', 'mutation must turn LK-02 red');
    assert.equal(c.observed.secretInOutput, true);
    assert.ok(JSON.stringify(bad).includes(CANARY_SECRET), 'the harness must surface the leak, not hide it');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M6: changing the intent id slice length makes the planner regression RED', async () => {
  const clean = await createEvalSet().run();
  assert.equal(await verdictOf(clean, 'RG-01'), 'pass');
  const { mod, dir } = await mutatedModule('server/ai/planner.mjs', [
    ['`ti_${sha256(canonicalJson(normalized)).slice(0, 24)}`', '`ti_${sha256(canonicalJson(normalized)).slice(0, 16)}`'],
  ]);
  try {
    const bad = await createEvalSet({ subjects: { createPlanner: mod.createPlanner, digestOfTestIntent: mod.digestOfTestIntent } }).run();
    assert.equal(await verdictOf(bad, 'RG-01'), 'fail', 'mutation must turn RG-01 red');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M7: changing the draft template makes the generator regression RED', async () => {
  const clean = await createEvalSet().run();
  assert.equal(await verdictOf(clean, 'RG-02'), 'pass');
  const { mod, dir } = await mutatedModule('server/ai/generator.mjs', [
    ['test.fixme(true, \'ATS-405 草稿：待人工审批与实现（ATS-408）\')', "test.fixme(true, 'MUTATED')"],
  ]);
  try {
    const bad = await createEvalSet({ subjects: { createGenerator: mod.createGenerator } }).run();
    assert.equal(await verdictOf(bad, 'RG-02'), 'fail', 'mutation must turn RG-02 red');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M8: inverting the suspect branch makes the triage matrix regression RED', async () => {
  const clean = await createEvalSet().run();
  assert.equal(await verdictOf(clean, 'RG-03'), 'pass');
  const { mod, dir } = await mutatedModule('server/ai/triage.mjs', [
    ['    if (suspect) {', '    if (!suspect) {'],
  ]);
  try {
    const bad = await createEvalSet({ subjects: { classifyFailure: mod.classifyFailure } }).run();
    assert.equal(await verdictOf(bad, 'RG-03'), 'fail', 'mutation must turn RG-03 red');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M9: echoing raw fixture input in the harness makes the report-hygiene leakage case RED', async () => {
  const clean = await createEvalSet().run();
  assert.equal(await verdictOf(clean, 'LK-03'), 'pass');
  const { mod, dir } = await mutatedModule('server/ai/evalset.mjs', [
    [
      '        const observed = await probe(input, effectiveSubjects, { tmpDir, cases, fixture });',
      '        const observed = await probe(input, effectiveSubjects, { tmpDir, cases, fixture }); Object.assign(observed, { rawInput: fixture.input });',
    ],
  ]);
  try {
    const bad = await mod.createEvalSet().run();
    const c = bad.cases.find((x) => x.id === 'LK-03');
    assert.equal(c.verdict, 'fail', 'mutation must turn LK-03 red');
    assert.equal(c.observed.secretFound, true, 'the hygiene probe must find the echoed canary');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
