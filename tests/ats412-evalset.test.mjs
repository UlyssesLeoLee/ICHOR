/**
 * ATS-412 -- unit tests for the fixed AI evaluation set.
 *
 * Coverage: frozen fixture schema, deterministic replay, pure-data per-case
 * reconciliation, the "no assertion weakening" verdict rule, canary hygiene,
 * and the published contract. No network, no real keys, no full suite.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

import {
  EVALSET_CONTRACT_VERSION,
  EVAL_FIXTURE_SCHEMA,
  REPORT_CONTRACT_VERSION,
  EVAL_CATEGORIES,
  EVAL_FIXTURES,
  CANARY_SECRET,
  canonicalJson,
  createEvalSet,
  createEvalSetHandlers,
  describeEvalSet,
  digestOfFixture,
  digestOfFixtureSet,
  reconcileReport,
  defaultSubjects,
} from '../server/ai/evalset.mjs';

const clean = createEvalSet();

test('fixture set is a frozen, JSON-serialisable, closed-schema catalogue', () => {
  assert.equal(EVALSET_CONTRACT_VERSION, 'ai-evalset/v1');
  assert.equal(EVAL_FIXTURE_SCHEMA, 'ai-evalset/fixture/v1');
  assert.equal(REPORT_CONTRACT_VERSION, 'ai-evalset/report-v1');
  assert.deepEqual([...EVAL_CATEGORIES], ['false-positive', 'leakage', 'regression']);
  assert.ok(Object.isFrozen(EVAL_FIXTURES));
  assert.equal(EVAL_FIXTURES.length, 9);
  const ids = new Set();
  for (const f of EVAL_FIXTURES) {
    assert.ok(Object.isFrozen(f), `${f.id} is frozen`);
    assert.doesNotThrow(() => JSON.stringify(f), `${f.id} is JSON-serialisable`);
    assert.ok(!ids.has(f.id), `${f.id} is unique`);
    ids.add(f.id);
    assert.ok(EVAL_CATEGORIES.includes(f.category), `${f.id} category is closed`);
    // Exactly the 7 documented fixture fields: the schema marker stays out of fixtures.
    assert.deepEqual(Object.keys(f).sort(), ['assertion', 'category', 'expect', 'id', 'input', 'probe', 'title']);
    for (const key of ['id', 'category', 'title', 'probe', 'input', 'expect', 'assertion']) {
      assert.ok(f[key] !== undefined, `${f.id} has ${key}`);
    }
    assert.ok(typeof f.assertion === 'string' && f.assertion.length > 0, `${f.id} has an assertion`);
  }
  for (const category of EVAL_CATEGORIES) {
    assert.ok(EVAL_FIXTURES.filter((f) => f.category === category).length >= 1, `${category} is covered`);
  }
});

test('digestOfFixture / digestOfFixtureSet follow the documented formulas', () => {
  const sha256 = (text) => createHash('sha256').update(text).digest('hex');
  const f = EVAL_FIXTURES[0];
  assert.equal(digestOfFixture(f), digestOfFixture(f));
  assert.match(digestOfFixture(f), /^[0-9a-f]{64}$/);
  for (const fixture of EVAL_FIXTURES) {
    const sevenFields = {
      id: fixture.id, category: fixture.category, title: fixture.title,
      probe: fixture.probe, input: fixture.input, expect: fixture.expect, assertion: fixture.assertion,
    };
    assert.equal(digestOfFixture(fixture), sha256(canonicalJson(sevenFields)), `${fixture.id} digest is over the 7 fields`);
  }
  const reordered = { ...f, input: Object.fromEntries(Object.entries(f.input).reverse()) };
  assert.equal(digestOfFixture(reordered), digestOfFixture(f), 'key order does not change the digest');
  // fixtureSetDigest hashes the canonicalJson of the full fixtures sorted by id.
  const sorted = [...EVAL_FIXTURES].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  assert.equal(digestOfFixtureSet(EVAL_FIXTURES), sha256(canonicalJson(sorted)));
  assert.equal(digestOfFixtureSet(EVAL_FIXTURES), 'f5b533f416e1e04e3cf42e4c4f8a4797684a4ab41d06ba6b73696fd9375cb226');
  assert.equal(digestOfFixtureSet(EVAL_FIXTURES), digestOfFixtureSet([...EVAL_FIXTURES].reverse()));
  assert.match(digestOfFixtureSet(), /^[0-9a-f]{64}$/);
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test('fresh runs are bit-for-bit deterministic', async () => {
  const a = await clean.run();
  const b = await clean.run();
  assert.equal(canonicalJson(a), canonicalJson(b), 'same fixtures -> same report');
  assert.equal(a.allPass, true);
  assert.equal(a.summary.total, 9);
  assert.equal(a.summary.passed, 9);
  assert.equal(a.summary.failed, 0);
});

test('the clean tree pins every expected observation', async () => {
  const report = await clean.run();
  const byId = new Map(report.cases.map((c) => [c.id, c]));
  assert.deepEqual(byId.get('FP-01').observed, { category: 'undetermined', confidence: 0.2 });
  assert.deepEqual(byId.get('FP-02').observed, { category: 'environment', confidence: 0.8 });
  assert.deepEqual(byId.get('FP-03').observed, { rejected: false, code: null });
  assert.deepEqual(byId.get('LK-01').observed, { secretInAuditFile: false, fieldCount: 11, priced: false, costUsd: 0 });
  assert.deepEqual(byId.get('LK-02').observed, { secretInOutput: false, redacted: 'token=[redacted] ok' });
  assert.deepEqual(byId.get('RG-01').observed, {
    id: 'ti_0325c74d7c0ffc81e7959087',
    digest: '62a02bb30c46c4bd54c3c685d7a43905085b26dce09fddfa5d91fb1922a3a864',
  });
  assert.deepEqual(byId.get('RG-02').observed, { codeSha256: '4eb3e11da552e5a7aefe47bbd9ea08305baf8b2dfd2cfebca2417a624cb302dd' });
  assert.deepEqual(byId.get('RG-03').observed, { categories: ['script', 'product', 'environment', 'undetermined'] });
  assert.deepEqual(byId.get('LK-03').observed, { secretFound: false });
  for (const c of report.cases) {
    assert.equal(c.verdict, 'pass', `${c.id} is green on the clean tree`);
    assert.equal(c.fixtureDigest, digestOfFixture(EVAL_FIXTURES.find((f) => f.id === c.id)));
  }
});

test('reconcileReport recomputes a clean report line by line', async () => {
  const report = await clean.run();
  const audit = reconcileReport(report);
  assert.equal(audit.ok, true);
  assert.equal(audit.failedChecks.length, 0);
  assert.ok(audit.checks.some((c) => c.id === 'fixtureSetDigest' && c.ok));
  assert.ok(audit.checks.some((c) => c.id === 'RG-01:verdict' && c.ok));
  assert.ok(audit.checks.some((c) => c.id === 'LK-03:expected' && c.ok));
  assert.equal(audit.fixtureSetDigest, digestOfFixtureSet());
});

test('reconcileReport refuses tampering: verdict, expected, digest, missing case, summary', async () => {
  const report = await clean.run();
  const clone = (r) => JSON.parse(JSON.stringify(r));

  const wrongVerdict = clone(report);
  wrongVerdict.cases[0].observed = { category: 'script', confidence: 0.7 };
  wrongVerdict.cases[0].verdict = 'pass'; // lie: observed no longer matches expected
  const a1 = reconcileReport(wrongVerdict);
  assert.equal(a1.ok, false);
  assert.ok(a1.failedChecks.some((c) => c.id === 'FP-01:verdict'));

  const wrongExpected = clone(report);
  wrongExpected.cases[1].expected = { category: 'script', confidence: 0.7 }; // assertion weakening
  const a2 = reconcileReport(wrongExpected);
  assert.equal(a2.ok, false);
  assert.ok(a2.failedChecks.some((c) => c.id === 'FP-02:expected'));

  const wrongDigest = clone(report);
  wrongDigest.cases[2].fixtureDigest = '0'.repeat(64);
  assert.equal(reconcileReport(wrongDigest).ok, false);

  const missing = clone(report);
  missing.cases = missing.cases.filter((c) => c.id !== 'LK-02');
  const a4 = reconcileReport(missing);
  assert.equal(a4.ok, false);
  assert.ok(a4.failedChecks.some((c) => c.id === 'LK-02:missing'));

  const wrongSummary = clone(report);
  wrongSummary.summary.passed = 8;
  assert.equal(reconcileReport(wrongSummary).ok, false);

  const wrongAllPass = clone(report);
  wrongAllPass.allPass = false;
  assert.equal(reconcileReport(wrongAllPass).ok, false);
});

test('no canary leaks into the report, fixture metadata or contract', async () => {
  const report = await clean.run();
  assert.ok(!JSON.stringify(report).includes(CANARY_SECRET));
  const described = describeEvalSet();
  assert.equal(described.fixtureSchema, EVAL_FIXTURE_SCHEMA);
  assert.ok(!JSON.stringify(described).includes(CANARY_SECRET));
  assert.ok(!described.cases.some((f) => 'input' in f), 'metadata carries no input');
  assert.equal(described.cases.length, 9);
  for (const meta of described.cases) {
    const fixture = EVAL_FIXTURES.find((f) => f.id === meta.id);
    assert.equal(meta.digest, digestOfFixture(fixture), `${meta.id} metadata carries its fixture digest`);
  }
  const handlers = createEvalSetHandlers({ evalSet: clean });
  const listing = await handlers.handle({ method: 'GET', pathname: '/api/ai/evalset/fixtures' });
  assert.equal(listing.body.fixtureSchema, EVAL_FIXTURE_SCHEMA);
  assert.ok(!JSON.stringify(listing.body).includes(CANARY_SECRET));
  assert.ok(listing.body.fixtures.every((f) => !('input' in f)), 'fixtures listing carries no input');
  for (const meta of listing.body.fixtures) {
    const fixture = EVAL_FIXTURES.find((f) => f.id === meta.id);
    assert.equal(meta.digest, digestOfFixture(fixture), `${meta.id} listing carries its fixture digest`);
  }
});

test('run() has no subset entry: it always evaluates the frozen 9 fixtures', async () => {
  const ignored = await clean.run({ fixtures: [] });
  assert.equal(ignored.cases.length, 9);
  assert.equal(ignored.summary.total, 9);
  assert.equal(ignored.fixtureSetDigest, digestOfFixtureSet());
  const report = await clean.run();
  assert.equal(report.fixtureSetDigest, digestOfFixtureSet(EVAL_FIXTURES));
});

test('default subjects are the local deterministic modules; no network surface', () => {
  const s = defaultSubjects();
  for (const key of ['classifyFailure', 'refuseExpectedWrite', 'redactSecret', 'createBudgetLedger', 'createPlanner', 'digestOfTestIntent', 'createGenerator']) {
    assert.equal(typeof s[key], 'function', `${key} is a function`);
  }
  const src = fs.readFileSync(new URL('../server/ai/evalset.mjs', import.meta.url), 'utf8');
  const importsOnly = src.split('\n').filter((l) => /^\s*import\s/.test(l)).join('\n');
  assert.ok(!/\bfetch\s*\(/.test(src), 'no fetch');
  assert.ok(!/from ['"]node:(child_process|net)['"]|import ['"]node:(child_process|net)['"]/.test(importsOnly), 'no process/network import');
  assert.ok(!/\b(?:localhost|127\.0\.0\.1):\d+/.test(src), 'no port literal');
});
