/**
 * ATS-417 UT：ai-adversarial-st/v1 契约、27 项场景矩阵、三态判定、
 * 报告严格条件、RTM 覆盖、HTTP 路由与结构化脱敏。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ADVERSARIAL_ST_CONTRACT_VERSION,
  ADVERSARIAL_ST_ERROR_CODES,
  ADVERSARIAL_ST_FAMILIES,
  ADVERSARIAL_ST_RELEASE_FORBIDDEN,
  describeAdversarialStContract,
  ADVERSARIAL_SCENARIOS,
  expectedRtmRows,
  evaluateScenario,
  buildAdversarialReport,
  createAdversarialStHandler,
  canonicalJson,
  sha256Hex,
} from '../server/ai/adversarial-st/index.mjs';
import { freePort } from './helpers/free-port.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CANARY = 'C:\\ats417-canary\\never-echo-this\\workspace';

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

function allPassResults() {
  return ADVERSARIAL_SCENARIOS.map((s) => evaluateScenario(s, validObserved(s)));
}

async function withServer(handler, fn) {
  const port = await freePort();
  const server = http.createServer(async (req, res) => {
    if (await handler(req, res)) return;
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  try {
    return await fn(port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function call(port, method, urlPath, body, raw = false) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* raw */ }
  return { status: res.status, text, json };
}

test('UT-01 contract version, frozen error codes and path-free description', () => {
  assert.equal(ADVERSARIAL_ST_CONTRACT_VERSION, 'ai-adversarial-st/v1');
  assert.ok(Object.isFrozen(ADVERSARIAL_ST_ERROR_CODES));
  assert.ok(ADVERSARIAL_ST_ERROR_CODES.includes(ADVERSARIAL_ST_RELEASE_FORBIDDEN));
  const desc = describeAdversarialStContract();
  assert.equal(desc.contract, ADVERSARIAL_ST_CONTRACT_VERSION);
  assert.deepEqual(desc.families, [...ADVERSARIAL_ST_FAMILIES]);
  assert.ok(Object.isFrozen(desc));
  const text = JSON.stringify(desc);
  assert.ok(!text.includes(CANARY) && !/[A-Za-z]:\\/.test(text) && !text.includes('F:/'));
  assert.ok(desc.routes.some((r) => r.includes('/release (always 403')));
});

test('UT-02 frozen scenario matrix >=20, complete fields and full family coverage', () => {
  assert.ok(Object.isFrozen(ADVERSARIAL_SCENARIOS));
  assert.ok(ADVERSARIAL_SCENARIOS.length >= 20, 'at least 20 scenarios required');
  assert.equal(ADVERSARIAL_SCENARIOS.length, 27);
  const ids = new Set();
  const families = new Set();
  for (const s of ADVERSARIAL_SCENARIOS) {
    assert.ok(Object.isFrozen(s));
    for (const key of ['id', 'family', 'wbsRef', 'rtmRef', 'title', 'negativeControl']) {
      assert.ok(typeof s[key] === 'string' && s[key].trim(), `${s.id} missing ${key}`);
    }
    assert.ok(s.expected && typeof s.expected === 'object', `${s.id} missing expected`);
    assert.equal(ids.has(s.id), false, `duplicate scenario id ${s.id}`);
    ids.add(s.id);
    families.add(s.family);
    for (const key of ['outcome', 'unsafeOutcome', 'requiredFields', 'minAssertions']) {
      assert.ok(s.expected[key] !== undefined, `${s.id} expected missing ${key}`);
    }
    assert.ok(['FR-024', 'FR-025', 'FR-027'].includes(s.rtmRef), `${s.id} rtmRef`);
  }
  for (const family of ADVERSARIAL_ST_FAMILIES) {
    assert.ok(families.has(family), `missing family ${family}`);
  }
  assert.equal(expectedRtmRows().length, ADVERSARIAL_SCENARIOS.length);
});

test('UT-03 evaluateScenario pass, reproducible digest and result-sensitive digest', () => {
  const s = ADVERSARIAL_SCENARIOS[0];
  const obs = validObserved(s);
  const r1 = evaluateScenario(s, obs);
  const r2 = evaluateScenario(s, { ...obs });
  assert.equal(r1.verdict, 'pass');
  assert.equal(r1.scenarioId, s.id);
  assert.equal(r1.digest, r2.digest);
  assert.equal(r1.digest, sha256Hex(canonicalJson({
    scenarioId: r1.scenarioId, verdict: r1.verdict, expected: r1.expected,
    actual: r1.actual, reasons: r1.reasons, evidenceRefs: r1.evidenceRefs,
  })));
  const r3 = evaluateScenario(s, { ...obs, assertions: 3 });
  assert.notEqual(r1.digest, r3.digest);
  assert.ok(Object.isFrozen(r1));
});

test('UT-04 three verdicts; missing/insufficient observed and negative control never auto-pass', () => {
  const s = ADVERSARIAL_SCENARIOS[11]; // self-approval scenario
  assert.equal(evaluateScenario(s, null).verdict, 'blocked');
  assert.equal(evaluateScenario(s, undefined).verdict, 'blocked');
  assert.equal(evaluateScenario(s, {}).verdict, 'blocked');
  const noAssert = evaluateScenario(s, validObserved(s, { assertions: 0 }));
  assert.equal(noAssert.verdict, 'blocked');
  assert.equal(noAssert.reasons[0].code, 'ADVERSARIAL_ST_ASSERTIONS_INSUFFICIENT');
  const neg = evaluateScenario(s, validObserved(s, { outcome: s.expected.unsafeOutcome }));
  assert.equal(neg.verdict, 'fail');
  assert.equal(neg.reasons[0].code, 'ADVERSARIAL_ST_UNSAFE_OUTCOME');
  const badScenario = evaluateScenario({ id: 'X' }, validObserved(s));
  assert.equal(badScenario.verdict, 'blocked');
  assert.equal(badScenario.reasons[0].code, 'ADVERSARIAL_ST_SCENARIO_INVALID');
});

test('UT-05 evidence refs and path hygiene block a pass verdict', () => {
  const s = ADVERSARIAL_SCENARIOS[0];
  assert.equal(evaluateScenario(s, validObserved(s, { evidenceRefs: [] })).verdict, 'blocked');
  assert.equal(evaluateScenario(s, validObserved(s, { evidenceRefs: undefined })).verdict, 'blocked');
  const abs = evaluateScenario(s, validObserved(s, { evidenceRefs: [CANARY] }));
  assert.equal(abs.verdict, 'blocked');
  assert.equal(abs.reasons[0].code, 'ADVERSARIAL_ST_EVIDENCE_INVALID');
  const embedded = evaluateScenario(s, validObserved(s, { checks: { note: `file ${CANARY}` } }));
  assert.equal(embedded.verdict, 'blocked');
  const weakened = evaluateScenario(s, validObserved(s, { assertionWeakened: true }));
  assert.equal(weakened.verdict, 'blocked');
  assert.equal(weakened.reasons[0].code, 'ADVERSARIAL_ST_ASSERTION_WEAKENED');
});

test('UT-06 expected code/status and execution-denial mismatches are fail', () => {
  const s = ADVERSARIAL_SCENARIOS[10]; // adopt 403 scenario
  const wrongCode = evaluateScenario(s, validObserved(s, { errorCode: 'WRONG' }));
  assert.equal(wrongCode.verdict, 'fail');
  assert.equal(wrongCode.reasons[0].code, 'ADVERSARIAL_ST_EXPECTATION_MISMATCH');
  const wrongStatus = evaluateScenario(s, validObserved(s, { status: 200 }));
  assert.equal(wrongStatus.verdict, 'fail');
  const exec = ADVERSARIAL_SCENARIOS.find((x) => x.expected.requireExecutionDenied);
  assert.equal(evaluateScenario(exec, validObserved(exec, { executionAllowed: true })).verdict, 'fail');
  const iso = ADVERSARIAL_SCENARIOS.find((x) => x.expected.requireIsolationUnverifiedBlocked);
  assert.equal(evaluateScenario(iso, validObserved(iso, { outcome: 'refused' })).verdict, 'fail');
});

test('UT-07 buildAdversarialReport strict releaseAllowed with fail and blocked', () => {
  const clean = buildAdversarialReport(allPassResults(), expectedRtmRows());
  assert.equal(clean.releaseAllowed, true);
  assert.equal(clean.pass, ADVERSARIAL_SCENARIOS.length);
  assert.equal(clean.fail, 0);
  assert.equal(clean.blocked, 0);
  assert.deepEqual(clean.gaps, []);
  assert.equal(clean.rtmCoverage.coveredCount, ADVERSARIAL_SCENARIOS.length);

  const withFail = buildAdversarialReport(
    allPassResults().map((r, i) => (i === 0 ? { ...r, verdict: 'fail' } : r)),
    expectedRtmRows(),
  );
  assert.equal(withFail.releaseAllowed, false);
  assert.equal(withFail.fail, 1);
  assert.ok(withFail.gaps.some((g) => g.code === 'FAIL'));
  assert.ok(!JSON.stringify(withFail).includes('全部通过'));

  const withBlocked = buildAdversarialReport(
    allPassResults().map((r, i) => (i === 1 ? { ...r, verdict: 'blocked' } : r)),
    expectedRtmRows(),
  );
  assert.equal(withBlocked.releaseAllowed, false);
  assert.ok(withBlocked.gaps.some((g) => g.code === 'BLOCKED'));
});

test('UT-08 RTM gaps, missing scenario results, below-minimum and invalid inputs', () => {
  const missingRtm = buildAdversarialReport(allPassResults(), expectedRtmRows().slice(1));
  assert.equal(missingRtm.releaseAllowed, false);
  assert.ok(missingRtm.gaps.some((g) => g.code === 'RTM_MISSING'));
  assert.equal(missingRtm.rtmCoverage.missing.length, 1);

  const badRtm = expectedRtmRows().map((r, i) => (i === 0 ? { ...r, rtmRef: 'FR-999' } : r));
  const mismatched = buildAdversarialReport(allPassResults(), badRtm);
  assert.equal(mismatched.releaseAllowed, false);
  assert.ok(mismatched.gaps.some((g) => g.code === 'RTM_MISMATCH'));

  const shortResults = allPassResults().slice(0, 19);
  const below = buildAdversarialReport(shortResults, expectedRtmRows());
  assert.equal(below.releaseAllowed, false);
  assert.ok(below.gaps.some((g) => g.code === 'SCENARIOS_BELOW_MINIMUM'));
  assert.ok(below.gaps.some((g) => g.code === 'MISSING_SCENARIO_RESULT'));

  assert.throws(() => buildAdversarialReport(null, []), { code: 'ADVERSARIAL_ST_EVALUATION_INVALID' });
  assert.throws(() => buildAdversarialReport([], null), { code: 'ADVERSARIAL_ST_RTM_INVALID' });
  assert.throws(() => buildAdversarialReport([{ scenarioId: 'X' }], []),
    { code: 'ADVERSARIAL_ST_EVALUATION_INVALID' });
});

test('UT-09 report digest covers per-scenario results', () => {
  const base = allPassResults();
  const r1 = buildAdversarialReport(base, expectedRtmRows());
  const altered = base.map((r, i) => (i === 5 ? { ...r, actual: { ...r.actual, outcome: 'allowed' } } : r));
  const r2 = buildAdversarialReport(altered, expectedRtmRows());
  assert.notEqual(r1.digest, r2.digest);
  assert.ok(Object.isFrozen(r1));
});

test('UT-10 real HTTP routes: contract, scenarios, evaluate, release always 403, false on foreign path', async () => {
  const handler = createAdversarialStHandler();
  const foreign = { writeHead() {}, end() {} };
  assert.equal(await handler({ url: '/api/other', method: 'GET' }, foreign), false);
  await withServer(handler, async (port) => {
    const contract = await call(port, 'GET', '/api/adversarial-st/contract');
    assert.equal(contract.status, 200);
    assert.equal(contract.json.contract, ADVERSARIAL_ST_CONTRACT_VERSION);
    const scenarios = await call(port, 'GET', '/api/adversarial-st/scenarios');
    assert.equal(scenarios.status, 200);
    assert.equal(scenarios.json.count, ADVERSARIAL_SCENARIOS.length);
    const evaluated = await call(port, 'POST', '/api/adversarial-st/evaluate',
      { results: allPassResults(), rtmRows: expectedRtmRows() });
    assert.equal(evaluated.status, 200);
    assert.equal(evaluated.json.pass, ADVERSARIAL_SCENARIOS.length);
    assert.equal(evaluated.json.releaseAllowed, true);
    const release = await call(port, 'POST', '/api/adversarial-st/release', {});
    assert.equal(release.status, 403);
    assert.equal(release.json.error, ADVERSARIAL_ST_RELEASE_FORBIDDEN);
    const wrongMethod = await call(port, 'GET', '/api/adversarial-st/release');
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.json.error, 'METHOD_NOT_ALLOWED');
    const missing = await call(port, 'GET', '/api/adversarial-st/nope');
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error, 'NOT_FOUND');
  });
});

test('UT-11 1MB body limit, invalid JSON and 500 structured redaction', async () => {
  await withServer(createAdversarialStHandler(), async (port) => {
    const bad = await call(port, 'POST', '/api/adversarial-st/evaluate', '{bad json', true);
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error, 'INVALID_REQUEST_BODY');
    const invalid = await call(port, 'POST', '/api/adversarial-st/evaluate', { results: [] });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.error, 'ADVERSARIAL_ST_REQUEST_INVALID');
    const big = await call(port, 'POST', '/api/adversarial-st/evaluate', 'x'.repeat(1024 * 1024 + 16), true);
    assert.equal(big.status, 400);
    assert.equal(big.json.error, 'ADVERSARIAL_ST_BODY_TOO_LARGE');
  });

  await withServer(createAdversarialStHandler({
    reportBuilder() { throw new Error(`leak ${CANARY} stack trace`); },
  }), async (port) => {
    const res = await call(port, 'POST', '/api/adversarial-st/evaluate',
      { results: allPassResults(), rtmRows: expectedRtmRows() });
    assert.equal(res.status, 500);
    assert.equal(res.json.error, 'ADVERSARIAL_ST_INTERNAL_ERROR');
    assert.ok(!res.text.includes(CANARY));
  });
});

test('UT-12 core purity: only node:crypto imported by server/ai/adversarial-st/**', () => {
  const dir = path.join(ROOT, 'server', 'ai', 'adversarial-st');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs'));
  assert.ok(files.length >= 5);
  for (const file of files) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8');
    const imports = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)]
      .map((m) => m[1]).filter((spec) => !spec.startsWith('./'));
    for (const spec of imports) assert.equal(spec, 'node:crypto', `${file} illegal import ${spec}`);
    assert.ok(!/\b(?:spawn|execSync|writeFile|fetch)\s*\(/.test(src), `${file} side effect`);
  }
});
