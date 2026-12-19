/**
 * ATS-219 — UT for the quality-gate decision (docs/56 §2.1/§2.3).
 * The rule under test: an environment-blocked failure is STILL a failure;
 * the gate is never made pretty by re-classifying reality.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateQualityGate, GATE_VERDICT, GAP_KIND } from '../server/execution/quality-gate.mjs';

const greenRegression = { total: 100, pass: 98, fail: 0, skipped: 2, failures: [] };
const greenRtm = { p0: [{ key: 'FR-001', bucket: 'covered' }, { key: 'NFR-008', bucket: 'covered' }] };
const greenOps = { updated: true, sections: [{ name: 'v0.2.0 质量门', present: true }] };
const facts = (over = {}) => ({ regression: greenRegression, rtm: greenRtm, operations: greenOps, ...over });

test('UT-219-Q01: all green -> pass, zero gaps', () => {
  const r = evaluateQualityGate(facts());
  assert.equal(r.verdict, GATE_VERDICT.PASS);
  assert.deepEqual(r.gaps, []);
  assert.equal(r.environmentBlocked, 0);
  assert.deepEqual(r.summary.rtm, { p0: 2, covered: 2, unverified: 0, failed: 0 });
});

test('UT-219-Q02: an ENVIRONMENT-blocked failure is NOT exempted (the core rule)', () => {
  const r = evaluateQualityGate(facts({
    regression: { total: 100, pass: 97, fail: 1, skipped: 2, failures: [{ name: 'ST-001 real browser', kind: 'environment', detail: 'Playwright CLI missing' }] },
  }));
  assert.equal(r.verdict, GATE_VERDICT.REVIEW_REQUIRED);
  assert.equal(r.environmentBlocked, 1);
  const gap = r.gaps.find((g) => g.kind === GAP_KIND.REGRESSION_FAILURE);
  assert.ok(gap, 'the blocked failure must be named in gaps');
  assert.equal(gap.key, 'ST-001 real browser');
  assert.equal(gap.failureKind, 'environment');
});

test('UT-219-Q03: a defect failure is named with kind defect', () => {
  const r = evaluateQualityGate(facts({
    regression: { total: 10, pass: 9, fail: 1, skipped: 0, failures: [{ name: 'UT-X', kind: 'defect' }] },
  }));
  assert.equal(r.verdict, GATE_VERDICT.REVIEW_REQUIRED);
  assert.equal(r.gaps[0].failureKind, 'defect');
  assert.equal(r.environmentBlocked, 0);
});

test('UT-219-Q04: every non-covered P0 is a named gap with its reasons', () => {
  const r = evaluateQualityGate(facts({
    rtm: { p0: [
      { key: 'FR-001', bucket: 'covered' },
      { key: 'FR-014', bucket: 'unverified', reasons: ['ST-001:no-transcript'] },
      { key: 'NFR-008', bucket: 'failed', reasons: ['IT-9:failed'] },
    ] },
  }));
  assert.equal(r.verdict, GATE_VERDICT.REVIEW_REQUIRED);
  const gaps = r.gaps.filter((g) => g.kind === GAP_KIND.RTM_GAP);
  assert.deepEqual(gaps.map((g) => g.key), ['FR-014', 'NFR-008']);
  assert.deepEqual(gaps[0].reasons, ['ST-001:no-transcript']);
  assert.deepEqual(r.summary.rtm, { p0: 3, covered: 1, unverified: 1, failed: 1 });
});

test('UT-219-Q05: operations not updated is a gap even when everything else is green', () => {
  const r = evaluateQualityGate(facts({ operations: { updated: false, sections: [] } }));
  assert.equal(r.verdict, GATE_VERDICT.REVIEW_REQUIRED);
  assert.ok(r.gaps.some((g) => g.kind === GAP_KIND.OPERATIONS_MISSING && g.key === 'docs/12-DEPLOY-OPERATIONS.md'));
});

test('UT-219-Q06: a missing required section is a gap', () => {
  const r = evaluateQualityGate(facts({
    operations: { updated: true, sections: [{ name: 'v0.2.0 质量门', present: false }] },
  }));
  assert.equal(r.verdict, GATE_VERDICT.REVIEW_REQUIRED);
  assert.ok(r.gaps.some((g) => g.kind === GAP_KIND.OPERATIONS_MISSING && g.key === 'v0.2.0 质量门'));
});

test('UT-219-Q07: malformed facts are refused, never silently green', () => {
  const bad = [
    {},
    facts({ regression: null }),
    facts({ regression: { total: 10, pass: 10, fail: 0, skipped: 0, failures: [{ name: 'x', kind: 'defect' }] } }), // failures vs fail mismatch
    facts({ regression: { total: 9, pass: 8, fail: 0, skipped: 0, failures: [] } }), // counts do not add up
    facts({ regression: { total: 1, pass: 0, fail: 1, skipped: 0, failures: [{ name: 'x', kind: 'flaky' }] } }), // unknown kind
    facts({ rtm: { p0: [] } }), // empty P0 set
    facts({ rtm: { p0: [{ key: 'FR-001', bucket: 'covered' }, { key: 'FR-001', bucket: 'covered' }] } }), // duplicate
    facts({ rtm: { p0: [{ key: 'FR-001', bucket: 'maybe' }] } }), // unknown bucket
    facts({ operations: { updated: 'yes', sections: [] } }),
  ];
  for (const input of bad) {
    assert.throws(() => evaluateQualityGate(input), (e) => e.code === 'INVALID_GATE_INPUT', JSON.stringify(input).slice(0, 80));
  }
});

test('UT-219-Q08: gaps are deterministically ordered (kind, then key)', () => {
  const input = facts({
    regression: { total: 3, pass: 1, fail: 2, skipped: 0, failures: [{ name: 'b-test', kind: 'defect' }, { name: 'a-test', kind: 'environment' }] },
    rtm: { p0: [{ key: 'NFR-008', bucket: 'unverified' }, { key: 'FR-014', bucket: 'failed' }] },
    operations: { updated: false, sections: [{ name: 'ops-x', present: false }] },
  });
  const r1 = evaluateQualityGate(input);
  const r2 = evaluateQualityGate(JSON.parse(JSON.stringify(input)));
  assert.deepEqual(r1.gaps, r2.gaps);
  const keys = r1.gaps.map((g) => `${g.kind}:${g.key}`);
  assert.deepEqual(keys, [...keys].sort());
  assert.equal(r1.gaps.length, 6);
});

test('UT-219-Q09: summary echoes the regression counts untouched', () => {
  const r = evaluateQualityGate(facts({
    regression: { total: 148, pass: 143, fail: 4, skipped: 1, failures: [1, 2, 3, 4].map((i) => ({ name: `t${i}`, kind: 'environment' })) },
  }));
  assert.deepEqual(r.summary.regression, { total: 148, pass: 143, fail: 4, skipped: 1 });
  assert.equal(r.environmentBlocked, 4);
  assert.equal(r.verdict, GATE_VERDICT.REVIEW_REQUIRED);
});