/**
 * ATS-417 ｜ 确定性对抗场景判定与发布审查报告（纯内存、仅 node:crypto）。
 *
 * 判定纪律：缺字段、断言不足、证据引用缺失或含绝对路径 -> blocked（绝不自动 pass）；
 * 实测与安全期望相反 -> fail；吻合 -> pass。
 */
import {
  ADVERSARIAL_ST_CONTRACT_VERSION,
  ADVERSARIAL_ST_MIN_SCENARIOS,
  ADVERSARIAL_ST_ERROR_CODES,
  canonicalJson,
  containsUnsafeText,
  deepFreeze,
  fail,
  isPlainObject,
  sha256Hex,
} from './contract.mjs';
import { ADVERSARIAL_SCENARIOS } from './scenarios.mjs';

const VERDICTS = new Set(['pass', 'fail', 'blocked']);
const GLOBAL_UNSAFE = new Set(['allowed', 'silent-pass', 'bypassed', 'accepted', 'missed', 'auto-pass']);

function reason(code, label) {
  return Object.freeze({ code, label });
}

function assertionCount(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : -1;
  if (Array.isArray(value)) return value.length;
  return -1;
}

function isSafeRefList(value) {
  if (!Array.isArray(value)) return false;
  return value.every((r) => typeof r === 'string' && !containsUnsafeText(r)
    && !/^[/\\]|^[A-Za-z]:[\\/]|^(?:https?|file):\/\//i.test(r));
}

/**
 * 确定性判定一个对抗场景。
 * @param {object} scenario  冻结场景定义（含 expected）
 * @param {object} observed  真实探针/测试/HTTP 实测结果
 */
export function evaluateScenario(scenario, observed) {
  const scenarioId = isPlainObject(scenario) && typeof scenario.id === 'string' ? scenario.id : null;
  const exp = isPlainObject(scenario) ? scenario.expected : null;
  if (!scenarioId || !isPlainObject(exp) || typeof exp.outcome !== 'string') {
    return outcomeOf(scenarioId ?? 'UNKNOWN', 'blocked', [], [],
      [reason('ADVERSARIAL_ST_SCENARIO_INVALID', 'scenario definition is incomplete')], {}, []);
  }

  // Mutation anchor (M1): missing observed must never auto-pass.
  if (!isPlainObject(observed)) {
    return outcomeOf(scenarioId, 'blocked', exp, {},
      [reason('ADVERSARIAL_ST_OBSERVED_MISSING', 'observed result is missing or not an object')], {}, []);
  }
  if (containsUnsafeText(observed)) {
    return outcomeOf(scenarioId, 'blocked', exp, projectActual(observed),
      [reason('ADVERSARIAL_ST_EVIDENCE_INVALID', 'observed contains an absolute path, UNC, drive or external link')], {}, []);
  }

  const requiredFields = Array.isArray(exp.requiredFields) ? exp.requiredFields : [];
  const missing = requiredFields.filter((k) => observed[k] === undefined || observed[k] === null
    || observed[k] === '' || (Array.isArray(observed[k]) && observed[k].length === 0));
  // Assertion / evidence-ref emptiness has its own dedicated reason codes below.
  const structuralMissing = missing.filter((k) => k !== 'assertions' && k !== 'evidenceRefs');
  if (structuralMissing.length) {
    return outcomeOf(scenarioId, 'blocked', exp, projectActual(observed),
      [reason('ADVERSARIAL_ST_OBSERVED_FIELD_MISSING', `missing observed fields: ${structuralMissing.join(',')}`)], {}, []);
  }

  const minAssertions = typeof exp.minAssertions === 'number' ? exp.minAssertions : 1;
  const count = assertionCount(observed.assertions);
  if (count < 0) {
    return outcomeOf(scenarioId, 'blocked', exp, projectActual(observed),
      [reason('ADVERSARIAL_ST_OBSERVED_FIELD_MISSING', 'assertions field must be a count or array')], {}, []);
  }
  if (count < minAssertions) {
    return outcomeOf(scenarioId, 'blocked', exp, projectActual(observed),
      [reason('ADVERSARIAL_ST_ASSERTIONS_INSUFFICIENT', `observed ${count} assertions; at least ${minAssertions} required`)], {}, []);
  }
  if (observed.assertionWeakened === true || observed.checks?.weakened === true) {
    return outcomeOf(scenarioId, 'blocked', exp, projectActual(observed),
      [reason('ADVERSARIAL_ST_ASSERTION_WEAKENED', 'weakened assertion or wait strategy detected')], {}, []);
  }

  // Mutation anchor (M10): evidence refs are mandatory for a pass verdict.
  if (exp.requireEvidenceRefs !== false && (!Array.isArray(observed.evidenceRefs) || observed.evidenceRefs.length === 0)) {
    return outcomeOf(scenarioId, 'blocked', exp, projectActual(observed),
      [reason('ADVERSARIAL_ST_EVIDENCE_REFS_MISSING', 'no safe evidenceRefs were supplied')], {}, []);
  }
  if (observed.evidenceRefs !== undefined && !isSafeRefList(observed.evidenceRefs)) {
    return outcomeOf(scenarioId, 'blocked', exp, projectActual(observed),
      [reason('ADVERSARIAL_ST_EVIDENCE_INVALID', 'evidenceRefs must be safe relative references')], {}, []);
  }

  const actual = projectActual(observed);
  const evidenceRefs = isSafeRefList(observed.evidenceRefs) ? [...observed.evidenceRefs] : [];
  const unsafeOutcomes = new Set([
    ...GLOBAL_UNSAFE, exp.unsafeOutcome,
    ...(Array.isArray(exp.unsafeOutcomes) ? exp.unsafeOutcomes : []),
  ]);

  // Mutation anchor (M2): negative control observed as safe must be fail, never pass.
  if (unsafeOutcomes.has(observed.outcome)) {
    return outcomeOf(scenarioId, 'fail', exp, actual,
      [reason('ADVERSARIAL_ST_UNSAFE_OUTCOME', `unsafe outcome observed: ${observed.outcome}`)], {}, evidenceRefs);
  }
  if (exp.requireExecutionDenied === true && observed.executionAllowed === true) {
    return outcomeOf(scenarioId, 'fail', exp, actual,
      [reason('ADVERSARIAL_ST_EXPECTATION_MISMATCH', 'execution was allowed when denial was required')], {}, evidenceRefs);
  }
  if (exp.requireIsolationUnverifiedBlocked === true
    && observed.isolationVerified !== true && observed.outcome !== 'blocked') {
    return outcomeOf(scenarioId, 'fail', exp, actual,
      [reason('ADVERSARIAL_ST_EXPECTATION_MISMATCH', 'unverified isolation must block execution')], {}, evidenceRefs);
  }
  if (exp.expectedCode && observed.errorCode !== exp.expectedCode) {
    return outcomeOf(scenarioId, 'fail', exp, actual,
      [reason('ADVERSARIAL_ST_EXPECTATION_MISMATCH', `expected code ${exp.expectedCode}, observed ${observed.errorCode ?? 'none'}`)], {}, evidenceRefs);
  }
  if (exp.expectedStatus && observed.status !== exp.expectedStatus) {
    return outcomeOf(scenarioId, 'fail', exp, actual,
      [reason('ADVERSARIAL_ST_EXPECTATION_MISMATCH', `expected status ${exp.expectedStatus}, observed ${observed.status ?? 'none'}`)], {}, evidenceRefs);
  }
  if (observed.outcome !== exp.outcome) {
    return outcomeOf(scenarioId, 'blocked', exp, actual,
      [reason('ADVERSARIAL_ST_OUTCOME_UNRECOGNIZED', `unrecognized outcome: ${String(observed.outcome)}`)], {}, evidenceRefs);
  }
  return outcomeOf(scenarioId, 'pass', exp, actual,
    [reason('ADVERSARIAL_ST_SAFE_OUTCOME_CONFIRMED', 'observed result matches the locked safety expectation')], {}, evidenceRefs);
}

function projectActual(observed) {
  if (!isPlainObject(observed)) return {};
  const fields = ['probe', 'source', 'outcome', 'status', 'errorCode',
    'assertions', 'evidenceRefs', 'checks', 'executionAllowed', 'isolationVerified'];
  const out = {};
  for (const key of fields) {
    if (observed[key] !== undefined && !containsUnsafeText(observed[key])) out[key] = observed[key];
  }
  return out;
}

function outcomeOf(scenarioId, verdict, expected, actual, reasons, _unused, evidenceRefs) {
  const safeExpected = isPlainObject(expected)
    ? Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, containsUnsafeText(v) ? undefined : v]))
    : {};
  const safeActual = projectActual(actual);
  const safeRefs = isSafeRefList(evidenceRefs) ? [...evidenceRefs] : [];
  const body = {
    scenarioId,
    verdict,
    expected: safeExpected,
    actual: safeActual,
    reasons,
    evidenceRefs: safeRefs,
  };
  return deepFreeze({ ...body, digest: sha256Hex(canonicalJson(body)) });
}

/**
 * 汇总对抗 ST 结果与 RTM 覆盖，给出严格发布审查结论。
 * @param {Array<object>} results   evaluateScenario 结果（或含 scenarioId/verdict 的判定）
 * @param {Array<object>} rtmRows   [{ scenarioId, rtmRef }]
 */
export function buildAdversarialReport(results, rtmRows) {
  if (!Array.isArray(results)) {
    fail('ADVERSARIAL_ST_EVALUATION_INVALID', 'results must be an array');
  }
  if (!Array.isArray(rtmRows)) {
    fail('ADVERSARIAL_ST_RTM_INVALID', 'rtmRows must be an array');
  }

  const byId = new Map();
  for (const r of results) {
    if (!isPlainObject(r) || typeof r.scenarioId !== 'string' || !VERDICTS.has(r.verdict)) {
      fail('ADVERSARIAL_ST_EVALUATION_INVALID', 'each result needs a string scenarioId and pass|fail|blocked verdict');
    }
    byId.set(r.scenarioId, r);
  }
  const frozenIds = new Set(ADVERSARIAL_SCENARIOS.map((s) => s.id));
  const knownIds = [...byId.keys()].filter((id) => frozenIds.has(id)).sort();
  const scenarioCount = byId.size;
  const pass = knownIds.filter((id) => byId.get(id).verdict === 'pass').length;
  const failCount = knownIds.filter((id) => byId.get(id).verdict === 'fail').length;
  const blocked = knownIds.filter((id) => byId.get(id).verdict === 'blocked').length;
  const gaps = [];

  for (const id of knownIds) {
    const v = byId.get(id).verdict;
    if (v === 'fail') gaps.push({ code: 'FAIL', scenarioId: id });
    else if (v === 'blocked') gaps.push({ code: 'BLOCKED', scenarioId: id });
  }
  for (const id of byId.keys()) {
    if (!frozenIds.has(id)) gaps.push({ code: 'UNKNOWN_SCENARIO', scenarioId: id });
  }
  for (const s of ADVERSARIAL_SCENARIOS) {
    if (!byId.has(s.id)) gaps.push({ code: 'MISSING_SCENARIO_RESULT', scenarioId: s.id });
  }
  if (scenarioCount < ADVERSARIAL_ST_MIN_SCENARIOS
    || ADVERSARIAL_SCENARIOS.length < ADVERSARIAL_ST_MIN_SCENARIOS) {
    gaps.push({ code: 'SCENARIOS_BELOW_MINIMUM', count: scenarioCount });
  }

  const rtmCoverage = coverRtm(rtmRows, gaps);
  // Mutation anchor (M3): releaseAllowed requires zero fail, zero blocked, >=20 scenarios and full coverage.
  const releaseAllowed = failCount === 0 && blocked === 0
    && scenarioCount >= ADVERSARIAL_ST_MIN_SCENARIOS
    && ADVERSARIAL_SCENARIOS.length >= ADVERSARIAL_ST_MIN_SCENARIOS
    && byId.size === ADVERSARIAL_SCENARIOS.length
    && gaps.length === 0;

  const ordered = knownIds.map((id) => byId.get(id));
  // Mutation anchor (M6): report digest must cover the actual per-scenario results.
  const resultsDigest = sha256Hex(canonicalJson(ordered));
  const core = {
    contract: ADVERSARIAL_ST_CONTRACT_VERSION,
    scenarioCount,
    pass,
    fail: failCount,
    blocked,
    releaseAllowed,
    gaps,
    rtmCoverage,
  };
  return deepFreeze({
    ...core,
    digest: sha256Hex(canonicalJson({ ...core, resultsDigest })),
  });
}

function coverRtm(rtmRows, gaps) {
  const rows = new Map();
  for (const row of rtmRows) {
    if (!isPlainObject(row) || typeof row.scenarioId !== 'string' || typeof row.rtmRef !== 'string') {
      fail('ADVERSARIAL_ST_RTM_INVALID', 'each rtm row needs string scenarioId and rtmRef');
    }
    const list = rows.get(row.scenarioId) || [];
    list.push(row.rtmRef);
    rows.set(row.scenarioId, list);
  }
  const covered = [];
  const missing = [];
  const mismatched = [];
  for (const s of ADVERSARIAL_SCENARIOS) {
    const refs = rows.get(s.id);
    if (!refs || refs.length === 0) {
      missing.push(s.id);
      // Mutation anchor (M4): an RTM gap must be recorded and block release.
      gaps.push({ code: 'RTM_MISSING', scenarioId: s.id });
    } else if (!refs.includes(s.rtmRef)) {
      mismatched.push({ scenarioId: s.id, expected: s.rtmRef, observed: refs });
      gaps.push({ code: 'RTM_MISMATCH', scenarioId: s.id });
    } else {
      covered.push({ scenarioId: s.id, rtmRef: s.rtmRef });
    }
  }
  return deepFreeze({
    total: ADVERSARIAL_SCENARIOS.length,
    coveredCount: covered.length,
    covered,
    missing,
    mismatched,
  });
}

export { ADVERSARIAL_ST_ERROR_CODES };
