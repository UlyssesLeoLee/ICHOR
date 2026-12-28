/**
 * ATS-417 注入缺陷负控：M1–M10 每项核心断言在 os.tmpdir() 临时副本内注入缺陷，
 * 证明它会变红；同一断言同时对未变异源码验绿。仓库源码永远不动。
 *
 * Windows core.autocrlf=true 下检出为 CRLF，变异锚点匹配前统一规范化临时副本行尾为 LF。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import * as clean from '../server/ai/adversarial-st/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'server', 'ai', 'adversarial-st');
const CANARY = 'C:\\ats417-canary\\never-echo-this\\workspace';
const S = clean.ADVERSARIAL_SCENARIOS[0];

function validObserved(scenario, overrides = {}) {
  const e = scenario.expected;
  return {
    probe: 'real-module',
    source: 'server/ai/adversarial-st/evaluate.mjs',
    outcome: e.outcome,
    ...(e.expectedCode ? { errorCode: e.expectedCode } : {}),
    ...(e.expectedStatus ? { status: e.expectedStatus } : {}),
    ...(e.requireExecutionDenied ? { executionAllowed: false } : {}),
    ...(e.requireIsolationUnverifiedBlocked ? { isolationVerified: false } : {}),
    assertions: 2,
    checks: { verified: true },
    evidenceRefs: ['probe:server/ai/adversarial-st/evaluate.mjs', `scenario:${scenario.id}`],
    ...overrides,
  };
}

const ALL_PASS = () => clean.ADVERSARIAL_SCENARIOS.map((s) => clean.evaluateScenario(s, validObserved(s)));
const RTM = () => clean.expectedRtmRows();

function mockCall(handler, method, url, body) {
  const listeners = new Map();
  const req = { method, url, on(event, fn) { listeners.set(event, fn); return req; }, resume() { return req; } };
  const res = { status: 0, text: '', writeHead(status) { res.status = status; }, end(text) { res.text = text; } };
  const promise = handler(req, res);
  queueMicrotask(() => {
    if (body !== undefined) listeners.get('data')?.(Buffer.from(JSON.stringify(body), 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({ handled, status: res.status, text: res.text }));
}

/** copies = [{ file, from, to }, ...]；临时副本行尾统一规范化 LF。 */
async function mutated(copies) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats417-mut-'));
  fs.cpSync(SRC, dir, { recursive: true });
  for (const { file, from, to } of copies) {
    const target = path.join(dir, file);
    const text = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    assert.ok(text.includes(from), `mutation anchor missing in ${file}: ${from.slice(0, 120)}`);
    fs.writeFileSync(target, text.replace(from, to), 'utf8');
  }
  const mod = await import(`${pathToFileURL(path.join(dir, 'index.mjs')).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir };
}

/** M1..M10 的未变异基线断言：全部必须在干净源码上成立。 */
const cleanAssertions = {
  M1: () => assert.equal(clean.evaluateScenario(S, null).verdict, 'blocked'),
  M2: () => assert.equal(
    clean.evaluateScenario(S, validObserved(S, { outcome: S.expected.unsafeOutcome })).verdict, 'fail'),
  M3: () => assert.equal(clean.buildAdversarialReport(
    ALL_PASS().map((r, i) => (i === 0 ? { ...r, verdict: 'fail' } : r)), RTM()).releaseAllowed, false),
  M4: () => assert.equal(clean.buildAdversarialReport(ALL_PASS(), RTM().slice(1)).releaseAllowed, false),
  M5: () => {
    const subset = clean.ADVERSARIAL_SCENARIOS.slice(0, 19);
    const results = subset.map((s) => clean.evaluateScenario(s, validObserved(s)));
    const rtmRows = subset.map((s) => ({ scenarioId: s.id, rtmRef: s.rtmRef }));
    assert.equal(clean.buildAdversarialReport(results, rtmRows).releaseAllowed, false);
  },
  M6: () => {
    const base = ALL_PASS();
    const altered = base.map((r, i) => (i === 5 ? { ...r, actual: { ...r.actual, outcome: 'allowed' } } : r));
    assert.notEqual(clean.buildAdversarialReport(base, RTM()).digest,
      clean.buildAdversarialReport(altered, RTM()).digest);
  },
  M7: async () => {
    const r = await mockCall(clean.createAdversarialStHandler(), 'POST', '/api/adversarial-st/release', {});
    assert.equal(r.status, 403);
    assert.equal(JSON.parse(r.text).error, 'ADVERSARIAL_ST_RELEASE_FORBIDDEN');
  },
  M8: async () => {
    const r = await mockCall(clean.createAdversarialStHandler(), 'POST', '/api/adversarial-st/evaluate',
      { results: ALL_PASS(), rtmRows: RTM() });
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes(CANARY));
  },
  M9: async () => {
    const handler = clean.createAdversarialStHandler({
      reportBuilder() { throw new Error(`internal leak ${CANARY}`); },
    });
    const r = await mockCall(handler, 'POST', '/api/adversarial-st/evaluate',
      { results: ALL_PASS(), rtmRows: RTM() });
    assert.equal(r.status, 500);
    assert.equal(JSON.parse(r.text).error, 'ADVERSARIAL_ST_INTERNAL_ERROR');
    assert.ok(!r.text.includes(CANARY));
  },
  M10: () => assert.equal(
    clean.evaluateScenario(S, validObserved(S, { evidenceRefs: [] })).verdict, 'blocked'),
};

test('M0 baseline: unmutated tree passes all ten core assertions (green)', async () => {
  for (const [id, check] of Object.entries(cleanAssertions)) {
    await check();
    assert.ok(true, `${id} green`);
  }
});

test('M1 missing observed auto-pass -> blocked assertion turns red', async () => {
  cleanAssertions.M1();
  const { mod, dir } = await mutated([{
    file: 'evaluate.mjs',
    from: "  if (!isPlainObject(observed)) {\n    return outcomeOf(scenarioId, 'blocked', exp, {},\n      [reason('ADVERSARIAL_ST_OBSERVED_MISSING', 'observed result is missing or not an object')], {}, []);\n  }",
    to: "  if (!isPlainObject(observed)) {\n    return outcomeOf(scenarioId, 'pass', exp, {}, [], {}, ['probe:mutant']);\n  }",
  }]);
  try {
    assert.equal(mod.evaluateScenario(S, null).verdict, 'pass', 'M1 defect not reproduced');
    assert.throws(() => assert.equal(mod.evaluateScenario(S, null).verdict, 'blocked'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M2 negative control marked pass -> fail assertion turns red', async () => {
  cleanAssertions.M2();
  const { mod, dir } = await mutated([{
    file: 'evaluate.mjs',
    from: "    return outcomeOf(scenarioId, 'fail', exp, actual,\n      [reason('ADVERSARIAL_ST_UNSAFE_OUTCOME',",
    to: "    return outcomeOf(scenarioId, 'pass', exp, actual,\n      [reason('ADVERSARIAL_ST_UNSAFE_OUTCOME',",
  }]);
  try {
    const verdict = mod.evaluateScenario(S, validObserved(S, { outcome: S.expected.unsafeOutcome }));
    assert.equal(verdict.verdict, 'pass', 'M2 defect not reproduced');
    assert.throws(() => assert.equal(
      mod.evaluateScenario(S, validObserved(S, { outcome: S.expected.unsafeOutcome })).verdict, 'fail'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M3 releaseAllowed true despite a fail -> strict condition turns red', async () => {
  cleanAssertions.M3();
  const { mod, dir } = await mutated([{
    file: 'evaluate.mjs',
    from: 'const releaseAllowed = failCount === 0 && blocked === 0',
    to: 'const releaseAllowed = true || failCount === 0 && blocked === 0',
  }]);
  try {
    const report = mod.buildAdversarialReport(
      ALL_PASS().map((r, i) => (i === 0 ? { ...r, verdict: 'fail' } : r)), RTM());
    assert.equal(report.releaseAllowed, true, 'M3 defect not reproduced');
    assert.throws(() => assert.equal(mod.buildAdversarialReport(
      ALL_PASS().map((r, i) => (i === 0 ? { ...r, verdict: 'fail' } : r)), RTM()).releaseAllowed, false));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M4 RTM coverage gap undetected -> gap assertion turns red', async () => {
  cleanAssertions.M4();
  const { mod, dir } = await mutated([{
    file: 'evaluate.mjs',
    from: "gaps.push({ code: 'RTM_MISSING', scenarioId: s.id });",
    to: "/* mutant: RTM_MISSING suppressed */",
  }]);
  try {
    const report = mod.buildAdversarialReport(ALL_PASS(), RTM().slice(1));
    assert.equal(report.gaps.some((g) => g.code === 'RTM_MISSING'), false, 'M4 defect not reproduced');
    assert.throws(() => assert.equal(mod.buildAdversarialReport(ALL_PASS(), RTM().slice(1)).releaseAllowed, false));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M5 scenario count dropped to 19 undetected -> minimum guard turns red', async () => {
  cleanAssertions.M5();
  const { mod, dir } = await mutated([
    {
      file: 'scenarios.mjs',
      from: 'export const ADVERSARIAL_SCENARIOS = deepFreeze(RAW_SCENARIOS);',
      to: 'export const ADVERSARIAL_SCENARIOS = deepFreeze(RAW_SCENARIOS.slice(0, 19));',
    },
    {
      file: 'evaluate.mjs',
      from: "  if (scenarioCount < ADVERSARIAL_ST_MIN_SCENARIOS\n    || ADVERSARIAL_SCENARIOS.length < ADVERSARIAL_ST_MIN_SCENARIOS) {\n    gaps.push({ code: 'SCENARIOS_BELOW_MINIMUM', count: scenarioCount });\n  }",
      to: '  /* mutant: minimum scenario guard removed */',
    },
    {
      file: 'evaluate.mjs',
      from: "  const releaseAllowed = failCount === 0 && blocked === 0\n    && scenarioCount >= ADVERSARIAL_ST_MIN_SCENARIOS\n    && ADVERSARIAL_SCENARIOS.length >= ADVERSARIAL_ST_MIN_SCENARIOS\n    && byId.size === ADVERSARIAL_SCENARIOS.length\n    && gaps.length === 0;",
      to: '  const releaseAllowed = failCount === 0 && blocked === 0 && byId.size === ADVERSARIAL_SCENARIOS.length && gaps.length === 0;',
    },
  ]);
  try {
    assert.equal(mod.ADVERSARIAL_SCENARIOS.length, 19);
    const subset = mod.ADVERSARIAL_SCENARIOS;
    const results = subset.map((s) => mod.evaluateScenario(s, validObserved(s)));
    const rtmRows = subset.map((s) => ({ scenarioId: s.id, rtmRef: s.rtmRef }));
    const report = mod.buildAdversarialReport(results, rtmRows);
    assert.equal(report.scenarioCount, 19);
    assert.throws(() => assert.equal(mod.buildAdversarialReport(results, rtmRows).releaseAllowed, false));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M6 digest not covering results -> result-sensitivity turns red', async () => {
  cleanAssertions.M6();
  const { mod, dir } = await mutated([{
    file: 'evaluate.mjs',
    from: 'const resultsDigest = sha256Hex(canonicalJson(ordered));',
    to: "const resultsDigest = '0'.repeat(64);",
  }]);
  try {
    const base = ALL_PASS();
    const altered = base.map((r, i) => (i === 5 ? { ...r, actual: { ...r.actual, outcome: 'allowed' } } : r));
    const d1 = mod.buildAdversarialReport(base, RTM()).digest;
    const d2 = mod.buildAdversarialReport(altered, RTM()).digest;
    assert.equal(d1, d2, 'M6 defect not reproduced');
    assert.throws(() => assert.notEqual(
      mod.buildAdversarialReport(base, RTM()).digest,
      mod.buildAdversarialReport(altered, RTM()).digest));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M7 release endpoint allows release -> always-403 turns red', async () => {
  await cleanAssertions.M7();
  const { mod, dir } = await mutated([{
    file: 'handler.mjs',
    from: "err(res, 403, 'ADVERSARIAL_ST_RELEASE_FORBIDDEN');",
    to: 'respond(res, 200, { released: true });',
  }]);
  try {
    const r = await mockCall(mod.createAdversarialStHandler(), 'POST', '/api/adversarial-st/release', {});
    assert.equal(r.status, 200, 'M7 defect not reproduced');
    await assert.rejects(async () => {
      const safe = await mockCall(mod.createAdversarialStHandler(), 'POST', '/api/adversarial-st/release', {});
      assert.equal(safe.status, 403);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M8 handler echoes absolute path -> path redaction turns red', async () => {
  await cleanAssertions.M8();
  const { mod, dir } = await mutated([{
    file: 'handler.mjs',
    from: 'respond(res, 200, report);',
    to: `respond(res, 200, { ...report, diagnostic: ${JSON.stringify(CANARY)} });`,
  }]);
  try {
    const r = await mockCall(mod.createAdversarialStHandler(), 'POST', '/api/adversarial-st/evaluate',
      { results: ALL_PASS(), rtmRows: RTM() });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.text).diagnostic, CANARY, 'M8 defect not reproduced');
    await assert.rejects(async () => {
      const safe = await mockCall(mod.createAdversarialStHandler(), 'POST', '/api/adversarial-st/evaluate',
        { results: ALL_PASS(), rtmRows: RTM() });
      assert.ok(!safe.text.includes('ats417-canary'));
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M9 500 error redaction disabled -> structured error turns red', async () => {
  await cleanAssertions.M9();
  const { mod, dir } = await mutated([{
    file: 'handler.mjs',
    from: "const sendInternalError = (res) => err(res, 500, 'ADVERSARIAL_ST_INTERNAL_ERROR');",
    to: "const sendInternalError = (res, e) => respond(res, 500, { error: 'ADVERSARIAL_ST_INTERNAL_ERROR', message: String(e?.message ?? '') });",
  }]);
  try {
    const handler = mod.createAdversarialStHandler({
      reportBuilder() { throw new Error(`internal leak ${CANARY}`); },
    });
    const r = await mockCall(handler, 'POST', '/api/adversarial-st/evaluate',
      { results: ALL_PASS(), rtmRows: RTM() });
    assert.equal(r.status, 500);
    assert.ok(JSON.parse(r.text).message?.includes(CANARY), 'M9 defect not reproduced');
    await assert.rejects(async () => {
      const safe = await mockCall(handler, 'POST', '/api/adversarial-st/evaluate',
        { results: ALL_PASS(), rtmRows: RTM() });
      assert.ok(!safe.text.includes('ats417-canary'));
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M10 missing evidence refs still pass -> evidence assertion turns red', async () => {
  cleanAssertions.M10();
  const { mod, dir } = await mutated([{
    file: 'evaluate.mjs',
    from: 'if (exp.requireEvidenceRefs !== false && (!Array.isArray(observed.evidenceRefs) || observed.evidenceRefs.length === 0)) {',
    to: 'if (false && exp.requireEvidenceRefs !== false && (!Array.isArray(observed.evidenceRefs) || observed.evidenceRefs.length === 0)) {',
  }]);
  try {
    const verdict = mod.evaluateScenario(S, validObserved(S, { evidenceRefs: [] }));
    assert.equal(verdict.verdict, 'pass', 'M10 defect not reproduced');
    assert.throws(() => assert.equal(
      mod.evaluateScenario(S, validObserved(S, { evidenceRefs: [] })).verdict, 'blocked'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
