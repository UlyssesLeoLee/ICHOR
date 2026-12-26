/**
 * ATS-407 ｜ AI 生成 Diff 审查模型（ai-diff-review/v1，纯内存只读）。
 *
 * 把 ATS-406 的 worktree-candidate/v1 result 变成逐文件、逐 hunk 的审查材料：
 * unified diff 解析、证据引用、影响测试与可复算摘要。默认不采纳，
 * adoptReview() 恒抛 DIFF_REVIEW_ADOPTION_FORBIDDEN（ATS-210/ATS-408 边界）。
 *
 * 本模块不写文件、不 spawn 进程、不发起网络；静态守护见
 * tools/ats407-probes/no-auto-adopt.mjs。
 */
import {
  DIFF_REVIEW_ADOPTION_POLICY,
  DIFF_REVIEW_CONTRACT_VERSION,
  DIFF_REVIEW_DEFAULT_DISPOSITION,
  canonicalJson, deepFreeze, fail, isPlainObject, sha256Hex,
} from './contract.mjs';
import { parseUnifiedDiff } from './diff.mjs';
import { collectEvidenceRefs } from './evidence.mjs';
import { identifyImpactedTests } from './impact.mjs';

export {
  DIFF_REVIEW_ADOPTION_POLICY,
  DIFF_REVIEW_CONTRACT_VERSION,
  DIFF_REVIEW_DEFAULT_DISPOSITION,
  DIFF_REVIEW_ERROR_CODES,
  DIFF_REVIEW_EVIDENCE_SOURCE,
  canonicalJson,
  describeDiffReviewContract,
  sha256Hex,
} from './contract.mjs';
export { parseUnifiedDiff } from './diff.mjs';
export { collectEvidenceRefs } from './evidence.mjs';
export { identifyImpactedTests } from './impact.mjs';
export { parseUnifiedDiff as parseDiff } from './diff.mjs';
export { collectEvidenceRefs as evidenceRefsOf } from './evidence.mjs';
export { identifyImpactedTests as impactedTestsOf } from './impact.mjs';

/** 复算审查摘要：sha256(canonicalJson(reviewWithoutDigest))。 */
export function reviewDigest(reviewWithoutDigest) {
  // Mutation anchor (M6): the digest must cover the entire review content.
  return sha256Hex(canonicalJson(reviewWithoutDigest));
}

function assertStatsMatch(parsedStats, reported) {
  if (reported.added !== parsedStats.added || reported.removed !== parsedStats.removed
    || reported.hunks !== parsedStats.hunks) {
    fail('DIFF_REVIEW_DIFF_INVALID', 'the reported diff stats disagree with the parsed diff', {
      reported, parsed: parsedStats,
    });
  }
}

function subsetForFile(impactedTests, file) {
  return impactedTests.filter((t) => t.reason === 'provenance' || t.matchedIn === file.path);
}

function subsetForHunk(fileImpacted, hunk) {
  const end = hunk.newStart + hunk.newCount;
  return fileImpacted.filter((t) => t.reason === 'provenance'
    || (t.line !== undefined && t.line >= hunk.newStart && t.line < end));
}

/**
 * 构建一份只读审查对象。
 * @param {{worktreeResult:object, tests?:Array}} options
 */
export function buildDiffReview(options = {}) {
  if (!isPlainObject(options) || !isPlainObject(options.worktreeResult)) {
    fail('DIFF_REVIEW_REQUEST_INVALID', 'buildDiffReview requires an object with worktreeResult');
  }
  const { worktreeResult, tests } = options;
  const evidenceRefs = collectEvidenceRefs(worktreeResult);
  const parsed = parseUnifiedDiff(worktreeResult.diff.text);
  // Mutation anchor (M3): stats consistency is load-bearing.
  assertStatsMatch(parsed.stats, worktreeResult.diff.stats);

  const impactedTests = identifyImpactedTests({
    provenance: worktreeResult.draft.provenance,
    files: parsed.files,
    tests,
  });

  const files = parsed.files.map((file) => {
    const fileImpacted = subsetForFile(impactedTests, file);
    const hunks = file.hunks.map((hunk) => ({
      ...hunk,
      evidenceRefs,
      impactedTests: subsetForHunk(fileImpacted, hunk),
    }));
    return {
      path: file.path,
      status: file.status,
      stats: file.stats,
      hunks,
      evidenceRefs,
      impactedTests: fileImpacted,
    };
  });

  const reviewWithoutDigest = {
    contract: DIFF_REVIEW_CONTRACT_VERSION,
    // Mutation anchor (M7): the default disposition must stay not-adopted.
    defaultDisposition: DIFF_REVIEW_DEFAULT_DISPOSITION,
    adoptionPolicy: DIFF_REVIEW_ADOPTION_POLICY,
    evidenceRefs,
    files,
    impactedTests,
    stats: parsed.stats,
    summary: {
      files: parsed.stats.files,
      added: parsed.stats.added,
      removed: parsed.stats.removed,
      context: parsed.stats.context,
      hunks: parsed.stats.hunks,
      evidenceRefs: evidenceRefs.length,
      impactedTests: impactedTests.length,
      impactedTestsUnknown: impactedTests.length === 0,
      changedFiles: files.map((f) => f.path),
    },
  };
  return deepFreeze({ ...reviewWithoutDigest, digest: reviewDigest(reviewWithoutDigest) });
}

/** 采纳入口：**无条件拒绝**。审批/落地/执行均属 ATS-408 与平台侧。 */
export function adoptReview() {
  // Mutation anchor (M8): this refusal is load-bearing.
  fail('DIFF_REVIEW_ADOPTION_FORBIDDEN',
    'AI diff review is read-only; adoption, apply, merge, commit and execution are human-only (ATS-408)');
}
