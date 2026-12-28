/**
 * ATS-416 ｜ 断言弱化检测、风险分级与可复算结论（纯内存、确定性）。
 *
 * 只分析 ATS-407 review 的 + 新增行，并以同一文件/hunk 的 - 删除行作对照。
 * 大小写不敏感、允许空白变化；命中任一弱化或等待策略变更即判高风险、人工独占审查。
 */
import {
  ASSERTION_GUARD_ADOPTION_POLICY,
  ASSERTION_GUARD_CONTRACT_VERSION,
  canonicalJson,
  deepFreeze,
  sha256Hex,
} from './contract.mjs';
import { projectAssertionChanges } from './diff.mjs';

const MATCHER_RE = /\b(to[a-z_]+)\s*\(/g;
const STRICT_MATCHERS = new Set([
  'tobeequal', 'tobeexactly', 'tobe', 'tohavetext', 'tobevisible', 'tobeenabled',
  'tobedisabled', 'tobehidden', 'tohavevalue', 'tohavecount', 'tohavelength',
  'tobecalledwith', 'tobecalledtimes', 'tobeattached', 'tobeindetached',
  'tobedetached', 'tobechecked', 'tobefocused', 'tohaveurl', 'tohavetitle',
  'tohaveattribute', 'tohaveattr', 'tohaveclass', 'tothrow', 'toresolve', 'toreject',
]);
const RELAXED_MATCHERS = new Set([
  'tocontaintest', 'tocontain', 'toincludetext', 'tomatch', 'tobecalled',
  'tobeok', 'tobetruthy', 'tobefalsy', 'tobedefined', 'tobeundefined',
  'tobenull', 'toexist', 'tobeempty', 'tobeinstanceof', 'toanymatch',
]);
const WILDCARD_RE = /\bexpect\s*\.\s*(?:anything|any)\s*\(|\/\*\.\*\/|tobeok|tobetruthy|tobedefined|tobeundefined|tobenull|toexist|tobeempty|toanymatch|tobeinstanceof|to(?:equal|contain|containtext|havetext|match)\s*\(\s*(?:''|""|\/\*\.\*\/*\/)/;
const TIMEOUT_VALUE_RE = /\btimeout\s*:\s*(\d+)|\b(?:setdefaulttimeout|setdefaultnavigationtimeout|test\s*\.\s*settimeout|waitfortimeout)\s*\(\s*(\d+)/;
const TIMEOUT_SETTER_RE = /\b(?:setdefaulttimeout|setdefaultnavigationtimeout|test\s*\.\s*settimeout)\s*\(/;
const WAIT_CALL_RE = /\bwaitfor(?:url|selector|loadstate|response|event|function|timeout|request)?\s*\(/;
const SKIP_RE = /\b(?:test|it|describe|suite)\s*\.\s*(?:skip|fixme|only)\s*\(|\.(?:skip|fixme|only)\s*\(/;
const SOFT_RE = /\bexpect\s*\.\s*soft\s*\(/;
const EXPECT_RE = /\bexpect\s*\(/;
const SWALLOW_RE = /\bcatch\s*(?:\(\s*[^)]*\s*\))?\s*\{\s*(?:(?:return|continue)\s*;\s*)?\}/;
const CATCH_PROMISE_RE = /\.catch\s*\(\s*(?:[^()]*)?=>\s*\{\s*(?:(?:return|continue)\s*;\s*)?\}\s*\)/;
const LOG_RE = /\b(?:console|logger)\s*\.\s*(?:log|info|warn|error|debug)\s*\(/;
const COMMENT_RE = /^\s*(?:\/\/|\/\*|\*)/;
const IMPORT_RE = /^\s*(?:import\b|const\s*\{[^}]*\}\s*=\s*await\s*import\b)/;
const LITERAL_RE = /(['"`])([^'"`]{1,})\1/g;

function normalize(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function matcherList(norm) {
  const out = [];
  for (const m of norm.matchAll(MATCHER_RE)) out.push(m[1]);
  return out;
}

function literalList(norm) {
  const out = [];
  for (const m of norm.matchAll(LITERAL_RE)) out.push(m[2]);
  return out;
}

function timeoutValueOf(norm) {
  const m = TIMEOUT_VALUE_RE.exec(norm);
  if (!m) return null;
  return Number(m[1] ?? m[2]);
}

/** 把一行 diff 文本折叠为检测信号。 */
export function signalOf(text) {
  const norm = normalize(text);
  const matchers = matcherList(norm);
  const strict = matchers.some((m) => STRICT_MATCHERS.has(m));
  const relaxed = matchers.some((m) => RELAXED_MATCHERS.has(m));
  const wildcard = WILDCARD_RE.test(norm);
  const expectCall = EXPECT_RE.test(norm) && !IMPORT_RE.test(norm);
  const hasAssertion = (expectCall || matchers.length > 0)
    && !COMMENT_RE.test(norm) && !IMPORT_RE.test(norm);
  const strength = strict ? 3 : (relaxed ? 2 : (wildcard || expectCall ? 1 : 0));
  return {
    norm,
    matchers,
    expectCall,
    softExpect: SOFT_RE.test(norm) && !COMMENT_RE.test(norm),
    hasAssertion,
    strength,
    wildcard,
    timeoutValue: timeoutValueOf(norm),
    timeoutSetter: TIMEOUT_SETTER_RE.test(norm) && !COMMENT_RE.test(norm),
    waitCall: WAIT_CALL_RE.test(norm) && !COMMENT_RE.test(norm),
    skip: SKIP_RE.test(norm) && !COMMENT_RE.test(norm),
    swallow: (SWALLOW_RE.test(norm) || CATCH_PROMISE_RE.test(norm)) && !COMMENT_RE.test(norm),
    logOnly: LOG_RE.test(norm) && !COMMENT_RE.test(norm),
    commentOrBlank: COMMENT_RE.test(norm) || norm === '',
    literals: literalList(norm),
  };
}

/** 计算 decision 摘要（覆盖 findings 与全部策略字段）。 */
export function decisionDigest(decisionWithoutDigest) {
  return sha256Hex(canonicalJson(decisionWithoutDigest));
}

function analyzeHunk(hunk, path, sink) {
  const addRows = hunk.addRows.map((r) => ({ ...r, s: signalOf(r.text) }));
  const delRows = hunk.delRows.map((r) => ({ ...r, s: signalOf(r.text) }));
  const emit = (kind, label, row, detail) => {
    sink({
      path,
      line: row?.line ?? hunk.newStart,
      kind,
      label,
      evidenceRefs: hunk.evidenceRefs,
      detail,
    });
  };

  const delAssertions = delRows.filter((r) => r.s.hasAssertion);
  const addAssertions = addRows.filter((r) => r.s.hasAssertion && !r.s.softExpect);
  const delTimeoutValues = delRows.map((r) => r.s.timeoutValue).filter((v) => v !== null);
  const maxDelTimeout = delTimeoutValues.length ? Math.max(...delTimeoutValues) : null;
  const delWait = delRows.some((r) => r.s.waitCall);
  const addWait = addRows.some((r) => r.s.waitCall);
  const addTimeoutSetter = addRows.some((r) => r.s.timeoutSetter);

  for (const row of addRows) {
    const s = row.s;
    // Mutation anchor (M3): skip / fixme / only detection is load-bearing.
    if (s.skip) emit('skip-or-fixme', 'skip / fixme / only', row, 'test skipping, focusing or fixme marker added');
    // Mutation anchor (M4): expect.soft detection is load-bearing.
    if (s.softExpect) emit('expect-soft', 'expect.soft', row, 'soft assertion added; failures no longer block');
    // Mutation anchor (M5): swallowed error detection is load-bearing.
    if (s.swallow) emit('swallowed-error', 'swallowed error', row, 'catch block swallows the error without failing the test');
    if (s.timeoutSetter) emit('wait-timeout-relaxed', 'timeout policy changed', row, 'global or test-level timeout policy added or changed');
    if (maxDelTimeout !== null && s.timeoutValue !== null) {
      // Mutation anchor (M2): timeout relaxation detection is load-bearing.
      if (s.timeoutValue > maxDelTimeout) {
        emit('wait-timeout-relaxed', 'timeout increased', row,
          `timeout increased from ${maxDelTimeout} to ${s.timeoutValue}`);
      }
    }
  }

  if (delWait && !addWait) {
    emit('wait-timeout-relaxed', 'wait removed', addRows[0], 'wait / waitForURL call removed');
  }
  if (delTimeoutValues.length > 0 && !addTimeoutSetter
    && !addRows.some((r) => r.s.timeoutValue !== null)) {
    emit('wait-timeout-relaxed', 'timeout removed', addRows[0], 'explicit timeout limit removed');
  }

  if (delAssertions.length > 0) {
    const maxDelStrength = Math.max(...delAssertions.map((r) => r.s.strength));
    const delLiterals = delAssertions.flatMap((r) => r.s.literals);
    // Mutation anchor (M1): removed-assertion detection is load-bearing.
    if (delAssertions.length > 0 && addAssertions.length === 0) {
      const replacement = addRows.some((r) => r.s.swallow) ? 'error swallowing'
        : (addRows.some((r) => r.s.logOnly) ? 'logging only'
          : (addRows.every((r) => r.s.commentOrBlank) ? 'comments or blank lines' : 'no equivalent assertion'));
      for (const del of delAssertions) {
        emit('assertion-removed', 'assertion removed', addRows[0] ?? del,
          `deleted assertion replaced by ${replacement}`);
      }
    } else {
      const weaker = addAssertions.find((r) => {
        const downgrade = r.s.strength < maxDelStrength;
        const wildcardDowngrade = delLiterals.length > 0 && r.s.wildcard;
        return downgrade || wildcardDowngrade;
      });
      if (weaker) {
        emit('assertion-weakened', 'assertion weakened', weaker,
          'matcher relaxed or specific value replaced by wildcard / truthiness check');
      }
    }
  }
}

/**
 * 分析 ATS-407 review 并返回深冻结的 ai-assertion-guard/v1 判定。
 * @param {object} review ATS-407 review
 * @param {{expectedReviewDigest?:string}} [options]
 */
export function analyzeAssertionChanges(review, options = {}) {
  const projected = projectAssertionChanges(review, options);
  const collected = [];
  for (const file of projected.files) {
    for (const hunk of file.hunks) analyzeHunk(hunk, file.path, (f) => collected.push(f));
  }
  const seen = new Set();
  const findings = collected.filter((f) => {
    const key = canonicalJson(f);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const weakened = findings.length > 0;
  const hasWaitStrategyChange = findings.some((f) => f.kind === 'wait-timeout-relaxed');
  // Mutation anchor (M6): wait/timeout policy changes must always force high-risk review.
  const requiresHighRiskReview = weakened || hasWaitStrategyChange;
  const decisionWithoutDigest = {
    contract: ASSERTION_GUARD_CONTRACT_VERSION,
    reviewDigest: projected.reviewDigest,
    weakened,
    requiresHighRiskReview,
    risk: weakened ? 'high' : 'low',
    // Mutation anchor (M10): findings must be covered by the digest.
    findings,
    evidenceRefs: projected.evidenceRefs,
    adoptionPolicy: ASSERTION_GUARD_ADOPTION_POLICY,
    autoMergeForbidden: true,
  };
  return deepFreeze({
    ...decisionWithoutDigest,
    digest: decisionDigest(decisionWithoutDigest),
  });
}
