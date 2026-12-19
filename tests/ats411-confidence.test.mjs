/**
 * ATS-411 unit tests: the CONFIDENCE assessment.
 *
 * WHAT IS UNDER TEST
 * ------------------
 * The acceptance criterion of ATS-411 is 「可标误报/复现/需开发修复；不自动改
 * 期望值」. The confidence half of the workbench must be a STRUCTURED,
 * RECOMPUTABLE assessment -- not a black-box assertion:
 *
 *   1. deterministic: the same input always yields the same output;
 *   2. transparent: the weights sum to 1, every factor carries its weight,
 *      value and a human-readable reason, and the score IS the weighted sum
 *      (the reader can recompute it);
 *   3. the levels are threshold cuts of the score (high >= 0.8, medium >= 0.5);
 *   4. missing evidence LOWERS the score, a high flaky rate LOWERS it, and
 *      unknown inputs are NEUTRAL with the reason saying so -- never silently
 *      treated as good evidence;
 *   5. the assessment never changes the triage category.
 *
 * Run: node --test tests/ats411-confidence.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  CONFIDENCE_FACTORS,
  CONFIDENCE_LEVELS,
  assessConfidence,
} from '../server/ai/diagnosis.mjs';

const digest = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** A script finding with full evidence -- the high-confidence baseline. */
function scriptFinding(overrides = {}) {
  return {
    caseKey: 'tests/login.spec.ts::login works',
    category: 'script',
    confidence: 0.7,
    failureKind: 'assertion',
    evidenceRefs: [
      { kind: 'run', ref: 'run_1_a', digest: digest('run'), detail: 'the run' },
      { kind: 'case', ref: 'tests/login.spec.ts::login works', digest: digest('case'), detail: 'the case' },
      { kind: 'commit', ref: 'abc1234', digest: null, detail: 'the commit' },
    ],
    suspectChanges: [{ file: 'tests/login.spec.ts', diff: [] }],
    ...overrides,
  };
}

const FULL = { comparableHistory: true, evidenceIntact: true, history: { runs: 10, flaky: 0 } };

test('the factor weights sum to exactly 1', () => {
  const sum = CONFIDENCE_FACTORS.reduce((s, f) => s + f.weight, 0);
  assert.equal(Math.round(sum * 10000) / 10000, 1);
  assert.deepEqual(CONFIDENCE_FACTORS.map((f) => f.name), [
    'triage-base', 'evidence-sufficiency', 'suspect-match', 'history-stability', 'evidence-integrity',
  ]);
});

test('the assessment is deterministic: the same input yields the same output', () => {
  const a = assessConfidence(scriptFinding(), FULL);
  const b = assessConfidence(scriptFinding(), FULL);
  assert.deepEqual(a, b);
});

test('the score IS the weighted sum of the factor values (recomputable, not a black box)', () => {
  const r = assessConfidence(scriptFinding(), FULL);
  const recomputed = Math.round(r.factors.reduce((s, f) => s + f.weight * f.value, 0) * 10000) / 10000;
  assert.equal(r.score, recomputed);
  for (const f of r.factors) {
    assert.ok(typeof f.reason === 'string' && f.reason.length > 0, `factor ${f.name} must carry a reason`);
    assert.ok(f.weight > 0 && f.value >= 0 && f.value <= 1);
  }
  // The full-evidence script case: 0.35*0.7 + 0.25*1 + 0.2*1 + 0.1*1 + 0.1*1 = 0.895.
  assert.equal(r.score, 0.895);
  assert.equal(r.level, 'high');
});

test('the levels are threshold cuts: high >= 0.8, medium >= 0.5, otherwise low', () => {
  assert.deepEqual(CONFIDENCE_LEVELS, { HIGH: 0.8, MEDIUM: 0.5 });
  const high = assessConfidence(scriptFinding(), FULL);
  assert.equal(high.level, 'high');
  // An undetermined finding with partial evidence and no statistics is low.
  const low = assessConfidence(scriptFinding({
    category: 'undetermined', confidence: 0.2, suspectChanges: [],
    evidenceRefs: [{ kind: 'run', ref: 'run_1_a', digest: digest('run'), detail: '' }],
  }), { comparableHistory: false, evidenceIntact: null, history: null });
  assert.equal(low.level, 'low');
  // A product finding with full evidence but no flaky statistics is medium
  // (0.35*0.5 + 0.25 + 0.2 + 0.05 + 0.1 = 0.775): the base confidence of the
  // product category is what keeps it below high.
  const medium = assessConfidence(scriptFinding({ category: 'product', confidence: 0.5, suspectChanges: [] }), {
    comparableHistory: true, evidenceIntact: true, history: null,
  });
  assert.equal(medium.score, 0.775);
  assert.equal(medium.level, 'medium');
});

test('missing evidence kinds lower the score and the reason names what is missing', () => {
  const full = assessConfidence(scriptFinding(), FULL);
  const partial = assessConfidence(scriptFinding({
    evidenceRefs: [
      { kind: 'run', ref: 'run_1_a', digest: digest('run'), detail: '' },
      { kind: 'case', ref: 'tests/login.spec.ts::login works', digest: digest('case'), detail: '' },
    ],
  }), FULL);
  assert.ok(partial.score < full.score);
  const factor = partial.factors.find((f) => f.name === 'evidence-sufficiency');
  assert.equal(factor.value, 0.6667); // 2/3, rounded to 4 decimals for recomputability
  assert.match(factor.reason, /commit/);
  const none = assessConfidence(scriptFinding({ evidenceRefs: [] }), FULL);
  assert.equal(none.factors.find((f) => f.name === 'evidence-sufficiency').value, 0);
});

test('a high flaky rate lowers the history-stability factor', () => {
  const stable = assessConfidence(scriptFinding(), { ...FULL, history: { runs: 10, flaky: 0 } });
  const flaky = assessConfidence(scriptFinding(), { ...FULL, history: { runs: 10, flaky: 8 } });
  assert.equal(stable.factors.find((f) => f.name === 'history-stability').value, 1);
  assert.equal(flaky.factors.find((f) => f.name === 'history-stability').value, 0.2);
  assert.ok(flaky.score < stable.score);
  assert.match(flaky.factors.find((f) => f.name === 'history-stability').reason, /8 of 10/);
});

test('no history statistics is NEUTRAL (0.5) and the reason says there are none', () => {
  const r = assessConfidence(scriptFinding(), { ...FULL, history: null });
  const f = r.factors.find((x) => x.name === 'history-stability');
  assert.equal(f.value, 0.5);
  assert.match(f.reason, /no historical statistics/i);
  // A zero-run history is also "no statistics", not a division by zero.
  const zero = assessConfidence(scriptFinding(), { ...FULL, history: { runs: 0, flaky: 0 } });
  assert.equal(zero.factors.find((x) => x.name === 'history-stability').value, 0.5);
});

test('failed evidence integrity zeroes the integrity factor; unknown is neutral and says so', () => {
  const broken = assessConfidence(scriptFinding(), { ...FULL, evidenceIntact: false });
  const fb = broken.factors.find((f) => f.name === 'evidence-integrity');
  assert.equal(fb.value, 0);
  assert.match(fb.reason, /does NOT verify/);
  const unknown = assessConfidence(scriptFinding(), { ...FULL, evidenceIntact: null });
  const fu = unknown.factors.find((f) => f.name === 'evidence-integrity');
  assert.equal(fu.value, 0.5);
  assert.match(fu.reason, /unknown/);
  assert.ok(broken.score < unknown.score);
});

test('the suspect-match factor is category-specific', () => {
  // script needs a suspect change; without one the factor is 0.
  const scriptNoChange = assessConfidence(scriptFinding({ suspectChanges: [] }), FULL);
  assert.equal(scriptNoChange.factors.find((f) => f.name === 'suspect-match').value, 0);
  // product needs comparable history AND no suspect change.
  const product = assessConfidence(scriptFinding({ category: 'product', confidence: 0.5, suspectChanges: [] }), FULL);
  assert.equal(product.factors.find((f) => f.name === 'suspect-match').value, 1);
  const productNoHistory = assessConfidence(scriptFinding({ category: 'product', confidence: 0.5, suspectChanges: [] }), {
    ...FULL, comparableHistory: false,
  });
  assert.equal(productNoHistory.factors.find((f) => f.name === 'suspect-match').value, 0);
  // environment needs a timeout/network signal.
  const env = assessConfidence(scriptFinding({ category: 'environment', confidence: 0.8, failureKind: 'timeout', suspectChanges: [] }), FULL);
  assert.equal(env.factors.find((f) => f.name === 'suspect-match').value, 1);
  // undetermined never matches.
  const und = assessConfidence(scriptFinding({ category: 'undetermined', confidence: 0.2 }), FULL);
  assert.equal(und.factors.find((f) => f.name === 'suspect-match').value, 0);
});

test('the assessment never changes the triage category (it is an overlay)', () => {
  const finding = scriptFinding();
  const before = JSON.stringify(finding);
  assessConfidence(finding, FULL);
  assert.equal(JSON.stringify(finding), before, 'the finding must not be mutated');
});

test('a non-object finding is refused with the documented code', () => {
  assert.throws(() => assessConfidence(null), (e) => e.code === 'DIAGNOSIS_REQUEST_INVALID');
});