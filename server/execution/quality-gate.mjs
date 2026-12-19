/**
 * ATS-219 — the v0.2.0 quality gate, as a PURE decision.
 *
 * The gate never runs tests and never reads the disk: it is handed facts
 * that were already collected (a regression transcript summary, the RTM
 * coverage rows for the P0 requirements, the operations-doc checklist)
 * and it decides, explicitly, whether the release can be called green.
 *
 * The rule that matters (docs/56 §2.1): an ENVIRONMENT-BLOCKED failure is
 * still a failure. It is counted separately so the WBS note can name it,
 * but it never flips the verdict. "review-required" is the machine form
 * of the human status 待审核 — the gate must not be made pretty by
 * re-classifying reality.
 */

export const GATE_VERDICT = Object.freeze({
  PASS: 'pass',
  REVIEW_REQUIRED: 'review-required',
});

export const GAP_KIND = Object.freeze({
  REGRESSION_FAILURE: 'regression-failure',
  RTM_GAP: 'rtm-gap',
  OPERATIONS_MISSING: 'operations-missing',
});

export const FAILURE_KIND = Object.freeze({
  ENVIRONMENT: 'environment',
  DEFECT: 'defect',
});

const COVERAGE_BUCKETS = new Set(['covered', 'unverified', 'failed']);

function fail(msg) {
  const err = new Error(msg);
  err.code = 'INVALID_GATE_INPUT';
  throw err;
}

function checkRegression(regression) {
  if (!regression || typeof regression !== 'object') fail('regression facts are required');
  for (const key of ['total', 'pass', 'fail', 'skipped']) {
    if (!Number.isInteger(regression[key]) || regression[key] < 0) fail(`regression.${key} must be a non-negative integer`);
  }
  if (regression.pass + regression.fail + regression.skipped !== regression.total) {
    fail('regression counts do not add up: pass+fail+skipped must equal total');
  }
  if (!Array.isArray(regression.failures)) fail('regression.failures must be an array');
  if (regression.failures.length !== regression.fail) {
    fail('regression.failures must name EVERY failed test (one entry per failure)');
  }
  for (const f of regression.failures) {
    if (!f || typeof f.name !== 'string' || !f.name) fail('each failure needs a name');
    if (f.kind !== FAILURE_KIND.ENVIRONMENT && f.kind !== FAILURE_KIND.DEFECT) {
      fail(`failure ${f.name} needs kind environment|defect`);
    }
  }
}

function checkRtm(rtm) {
  if (!rtm || typeof rtm !== 'object' || !Array.isArray(rtm.p0)) fail('rtm.p0 must be an array');
  if (rtm.p0.length === 0) fail('rtm.p0 is empty — the P0 set must come from docs/02, not from an empty parse');
  const seen = new Set();
  for (const row of rtm.p0) {
    if (!row || typeof row.key !== 'string' || !row.key) fail('each P0 row needs a key');
    if (seen.has(row.key)) fail(`duplicate P0 key ${row.key}`);
    seen.add(row.key);
    if (!COVERAGE_BUCKETS.has(row.bucket)) fail(`P0 ${row.key} has unknown bucket ${row.bucket}`);
  }
}

function checkOperations(operations) {
  if (!operations || typeof operations !== 'object') fail('operations facts are required');
  if (typeof operations.updated !== 'boolean') fail('operations.updated must be a boolean');
  if (!Array.isArray(operations.sections)) fail('operations.sections must be an array');
  for (const s of operations.sections) {
    if (!s || typeof s.name !== 'string' || !s.name || typeof s.present !== 'boolean') {
      fail('each operations section needs {name, present:boolean}');
    }
  }
}

/**
 * Decide the gate. Pure, deterministic (gaps sorted by kind then key),
 * no clock, no I/O.
 *
 * @returns {{verdict:string, gaps:object[], environmentBlocked:number, summary:object}}
 */
export function evaluateQualityGate({ regression, rtm, operations } = {}) {
  checkRegression(regression);
  checkRtm(rtm);
  checkOperations(operations);

  const gaps = [];

  for (const f of regression.failures) {
    gaps.push({
      kind: GAP_KIND.REGRESSION_FAILURE,
      key: f.name,
      failureKind: f.kind,
      detail: f.detail ?? null,
    });
  }

  for (const row of rtm.p0) {
    if (row.bucket !== 'covered') {
      gaps.push({
        kind: GAP_KIND.RTM_GAP,
        key: row.key,
        bucket: row.bucket,
        reasons: Array.isArray(row.reasons) ? [...row.reasons] : [],
      });
    }
  }

  if (!operations.updated) {
    gaps.push({
      kind: GAP_KIND.OPERATIONS_MISSING,
      key: 'docs/12-DEPLOY-OPERATIONS.md',
      detail: 'the operations document is not updated for this release',
    });
  }
  for (const s of operations.sections) {
    if (!s.present) {
      gaps.push({ kind: GAP_KIND.OPERATIONS_MISSING, key: s.name, detail: 'required section missing' });
    }
  }

  gaps.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const environmentBlocked = regression.failures.filter((f) => f.kind === FAILURE_KIND.ENVIRONMENT).length;
  const p0Covered = rtm.p0.filter((r) => r.bucket === 'covered').length;

  // The verdict rule, in ONE place: zero failures (environment included),
  // every P0 covered, operations updated. Nothing else is green.
  const verdict = regression.fail === 0 && p0Covered === rtm.p0.length && operations.updated && operations.sections.every((s) => s.present)
    ? GATE_VERDICT.PASS
    : GATE_VERDICT.REVIEW_REQUIRED;

  return {
    verdict,
    gaps,
    environmentBlocked,
    summary: {
      regression: { total: regression.total, pass: regression.pass, fail: regression.fail, skipped: regression.skipped },
      rtm: { p0: rtm.p0.length, covered: p0Covered, unverified: rtm.p0.filter((r) => r.bucket === 'unverified').length, failed: rtm.p0.filter((r) => r.bucket === 'failed').length },
      operationsUpdated: operations.updated,
    },
  };
}