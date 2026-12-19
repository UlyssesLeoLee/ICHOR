/**
 * ATS-411 -- MUTATION negative controls.
 *
 * A test that passes proves nothing unless it can fail. Each guard of the
 * diagnosis workbench is removed from a COPY of `server/ai/diagnosis.mjs`
 * and the mutated copy must let the forbidden thing happen -- i.e. the guard
 * really is what turns the negative control green:
 *
 *   M1  the EXPECTED-WRITE gate: without it, a verdict carrying an
 *       expected-value field is accepted (the real module refuses it).
 *   M2  the AUDIT gate: without the append, a verdict is reported as taken
 *       while the audit log stays EMPTY (the real module refuses to take
 *       effect when the append fails).
 *   M3  the TRANSITION gate: without the same-verdict rejection, an illegal
 *       transition (verdict -> the SAME verdict) is accepted (the real
 *       module refuses it).
 *
 * The repository source is never modified: the `server/ai` tree and the
 * `quality.mjs` dependency are copied into a temp directory and the mutated
 * copy is imported from there (same style as tests/ats112-mutation.test.mjs).
 *
 * Run: node --test tests/ats411-mutation.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createTriageEngine, caseKeyOf } from '../server/ai/triage.mjs';
import { createDiagnosisWorkbench } from '../server/ai/diagnosis.mjs';

const root = path.resolve(import.meta.dirname, '..');

/* ------------------------------------------------------------- fixtures */

const CASE = {
  title: 'login works', file: 'tests/login.spec.ts', line: 12, status: 'failed', duration: 5,
  error: 'AssertionError: expected 5 to be 3', attemptsCount: 1,
  attempts: [{ status: 'failed', retry: 0, duration: 5, error: 'AssertionError: expected 5 to be 3' }],
};
const RUN = {
  id: 'run_1_550e8400e29b41d4a7164466', uid: 'run_1_550e8400e29b41d4a7164466',
  status: 'failed', gitCommit: 'abc1234', runner: 'playwright',
  startedAt: '2026-11-18T00:00:00.000Z', finishedAt: '2026-11-18T00:01:00.000Z',
  summary: { passed: 0, failed: 1, skipped: 0, flaky: 0, total: 1, executions: 1, cases: [CASE] },
};
const CASE_KEY = caseKeyOf(CASE);

/** Copy server/ai + the quality.mjs dependency, apply a mutation, import. */
async function mutatedModule(anchor, replacement, { all = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats411-mut-'));
  fs.cpSync(path.join(root, 'server', 'ai'), path.join(dir, 'server', 'ai'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'apps', 'studio', 'public'), { recursive: true });
  fs.copyFileSync(path.join(root, 'apps', 'studio', 'public', 'quality.mjs'),
    path.join(dir, 'apps', 'studio', 'public', 'quality.mjs'));
  const file = path.join(dir, 'server', 'ai', 'diagnosis.mjs');
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes(anchor), 'the mutation anchor must exist in the source');
  fs.writeFileSync(file, all ? text.split(anchor).join(replacement) : text.replace(anchor, replacement), 'utf8');
  const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir };
}

function bench(factory, { appendAudit, log = [] } = {}) {
  const triageEngine = createTriageEngine({ readRun: (id) => (id === RUN.id ? RUN : null) });
  return factory({
    triageEngine,
    appendAudit: appendAudit ?? ((e) => { log.push(e); }),
    readAudit: () => log,
  });
}

async function refsOf() {
  const engine = createTriageEngine({ readRun: (id) => (id === RUN.id ? RUN : null) });
  const report = await engine.triage({ runId: RUN.id });
  return report.findings[0].evidenceRefs;
}

function request(refs, overrides = {}) {
  return {
    runId: RUN.id, caseKey: CASE_KEY, verdict: 'false-positive',
    operator: 'reviewer-a', reason: 'mutation control', evidenceRefs: refs, ...overrides,
  };
}

/* ------------------------------------------------------------ the tests */

test('M1: without the expected-write gate, an expected-value payload is accepted', async () => {
  const refs = await refsOf();
  const payload = request(refs, { expectedValue: 'expect(5).toBe(5)' });
  // The REAL module refuses it.
  const real = bench(createDiagnosisWorkbench);
  await assert.rejects(real.setVerdict(payload), (e) => e.code === 'DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN');
  // The MUTATED copy (gate removed) accepts it -- the guard is load-bearing.
  const { mod, dir } = await mutatedModule('refuseExpectedWrite(request);', '/* MUTATION: expected-write gate removed */', { all: true });
  const mutated = bench(mod.createDiagnosisWorkbench);
  const r = await mutated.setVerdict(payload);
  assert.equal(r.entry.to, 'false-positive', 'without the gate the forbidden payload must get through');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M2: without the audit append, a verdict is reported while the log stays empty', async () => {
  const refs = await refsOf();
  const failingAppend = () => { throw new Error('disk full'); };
  // The REAL module: the failed append means the verdict does NOT take effect.
  const realLog = [];
  const real = bench(createDiagnosisWorkbench, { appendAudit: failingAppend, log: realLog });
  await assert.rejects(real.setVerdict(request(refs)), (e) => e.code === 'DIAGNOSIS_AUDIT_UNAVAILABLE');
  assert.equal(realLog.length, 0);
  assert.deepEqual(real.stateOf(RUN.id).verdicts, []);
  // The MUTATED copy (append removed): the verdict is reported as taken, but
  // the audit log is EMPTY -- a verdict without a trail, exactly what the
  // acceptance forbids. The append is what makes the trail exist.
  const { mod, dir } = await mutatedModule('appendAudit(entry);', 'void entry; /* MUTATION: audit append removed */');
  const mutLog = [];
  const mutated = bench(mod.createDiagnosisWorkbench, { appendAudit: failingAppend, log: mutLog });
  const r = await mutated.setVerdict(request(refs));
  assert.equal(r.entry.to, 'false-positive');
  assert.equal(mutLog.length, 0, 'the mutated copy claims a verdict with no audit record');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M3: without the same-verdict rejection, an illegal transition is accepted', async () => {
  const refs = await refsOf();
  // The REAL module: verdict -> the SAME verdict is refused.
  const real = bench(createDiagnosisWorkbench);
  await real.setVerdict(request(refs));
  await assert.rejects(real.setVerdict(request(refs)), (e) => e.code === 'DIAGNOSIS_TRANSITION_INVALID');
  // The MUTATED copy (rejection removed): the illegal transition gets through.
  const { mod, dir } = await mutatedModule(
    'DIAGNOSIS_VERDICTS.includes(from) && from !== verdict',
    'DIAGNOSIS_VERDICTS.includes(from) /* MUTATION: same-verdict rejection removed */');
  const mutated = bench(mod.createDiagnosisWorkbench);
  await mutated.setVerdict(request(refs));
  const r = await mutated.setVerdict(request(refs));
  assert.equal(r.action, 'reclassify', 'without the gate the illegal same-verdict transition must get through');
  fs.rmSync(dir, { recursive: true, force: true });
});