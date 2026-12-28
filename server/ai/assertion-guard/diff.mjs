/**
 * ATS-416 ｜ ATS-407 review 校验与待审变更行投影（纯内存、只读）。
 *
 * 复算 review.digest，校验 ai-diff-review/v1 契约、安全相对路径、hunk 行数与统计，
 * 并把每个 hunk 的 + 新增行与 - 删除行投影为待审材料。不写文件、不 spawn、不联网。
 */
import {
  ASSERTION_GUARD_EVIDENCE_SOURCE,
  canonicalJson,
  fail,
  hasForbiddenEvidenceShape,
  isHex64,
  isPlainObject,
  isSafeDiffPath,
  sha256Hex,
} from './contract.mjs';

const MAX_FILES = 100;
const MAX_ROWS = 20_000;
const MAX_CANONICAL_CHARS = 1_000_000;

function invalidReview(detail) {
  fail('ASSERTION_GUARD_REVIEW_INVALID', 'the ATS-407 review is invalid or its digest does not match', { detail });
}

function invalidDiff(detail) {
  fail('ASSERTION_GUARD_DIFF_INVALID', 'the review diff is malformed, truncated or uses a forbidden path', { detail });
}

function invalidEvidence(detail) {
  fail('ASSERTION_GUARD_EVIDENCE_INVALID', 'the review evidenceRefs are missing, forged or unsafe', { detail });
}

/** 复算 ATS-407 审查摘要：sha256(canonicalJson(reviewWithoutDigest))。 */
export function reviewDigest(reviewWithoutDigest) {
  return sha256Hex(canonicalJson(reviewWithoutDigest));
}

/** 校验 review 契约与 digest 绑定，返回复算摘要。 */
export function assertReviewIntegrity(review, options = {}) {
  if (!isPlainObject(review)) invalidReview('review-not-object');
  const { digest, ...withoutDigest } = review;
  if (review.contract !== 'ai-diff-review/v1') invalidReview('contract');
  if (review.defaultDisposition !== 'not-adopted') invalidReview('defaultDisposition');
  if (!isHex64(digest)) invalidReview('digest-shape');
  // Mutation anchor (M9): the recomputed review digest binding is load-bearing.
  if (reviewDigest(withoutDigest) !== digest) invalidReview('digest-mismatch');
  if (options.expectedReviewDigest !== undefined
    && options.expectedReviewDigest !== digest) invalidReview('expected-review-digest-mismatch');
  if (canonicalJson(review).length > MAX_CANONICAL_CHARS) invalidDiff('too-large');
  return digest;
}

/** 校验证据引用逐条来自 review 且无绝对路径/UNC/盘符/外部链接。 */
export function validateEvidenceRefs(refs, reviewRefs, detail) {
  if (Array.isArray(reviewRefs) && refs !== reviewRefs) {
    const allowed = new Set(reviewRefs.map((r) => canonicalJson(r)));
    for (const ref of refs) {
      if (!allowed.has(canonicalJson(ref))) invalidEvidence(`${detail}-not-from-review`);
    }
  }
  if (!Array.isArray(refs) || refs.length === 0) invalidEvidence(`${detail}-empty`);
  for (const ref of refs) {
    if (!isPlainObject(ref)) invalidEvidence(`${detail}-shape`);
    if (ref.source !== ASSERTION_GUARD_EVIDENCE_SOURCE) invalidEvidence(`${detail}-source`);
    for (const key of ['kind', 'label', 'value']) {
      if (typeof ref[key] !== 'string' || !ref[key].trim()) invalidEvidence(`${detail}-${key}`);
      // Mutation anchor (M13): unsafe evidence shapes must never be accepted.
      if (hasForbiddenEvidenceShape(ref[key])) invalidEvidence(`${detail}-unsafe-${key}`);
    }
  }
  return Object.freeze(refs.map((r) => Object.freeze({ ...r })));
}

function assertStats(reported, expected, detail) {
  if (!isPlainObject(reported)) invalidDiff(`${detail}-shape`);
  for (const key of Object.keys(expected)) {
    if (reported[key] !== expected[key]) invalidDiff(`${detail}-${key}-mismatch`);
  }
}

function projectHunk(hunk, path, reviewRefs) {
  if (!isPlainObject(hunk)) invalidDiff(`${path}-hunk-shape`);
  for (const key of ['oldStart', 'oldCount', 'newStart', 'newCount']) {
    if (!Number.isInteger(hunk[key]) || hunk[key] < 0) invalidDiff(`${path}-hunk-${key}`);
  }
  if (!Array.isArray(hunk.rows)) invalidDiff(`${path}-rows-shape`);
  const refs = validateEvidenceRefs(hunk.evidenceRefs, reviewRefs, `${path}-hunk-evidence`);

  let oldSeen = 0;
  let newSeen = 0;
  const addRows = [];
  const delRows = [];
  const contextRows = [];
  for (const row of hunk.rows) {
    if (!isPlainObject(row) || !['context', 'add', 'del'].includes(row.kind)
      || typeof row.text !== 'string' || row.text.includes('\x00')) {
      invalidDiff(`${path}-row-shape`);
    }
    if (row.kind === 'context' || row.kind === 'del') {
      oldSeen += 1;
      if (oldSeen > hunk.oldCount || row.oldLine !== hunk.oldStart + oldSeen - 1) {
        invalidDiff(`${path}-old-line-mismatch`);
      }
    }
    if (row.kind === 'context' || row.kind === 'add') {
      newSeen += 1;
      if (newSeen > hunk.newCount || row.newLine !== hunk.newStart + newSeen - 1) {
        invalidDiff(`${path}-new-line-mismatch`);
      }
    }
    const projected = Object.freeze({ kind: row.kind, line: row.newLine ?? row.oldLine ?? hunk.newStart, text: row.text });
    if (row.kind === 'add') addRows.push(projected);
    else if (row.kind === 'del') delRows.push(projected);
    else contextRows.push(projected);
  }
  // Mutation anchor (M2): hunk counts must equal the actual rows (truncation detection).
  if (oldSeen !== hunk.oldCount || newSeen !== hunk.newCount) invalidDiff(`${path}-truncated-hunk`);
  return Object.freeze({
    header: typeof hunk.header === 'string' ? hunk.header : '',
    oldStart: hunk.oldStart,
    oldCount: hunk.oldCount,
    newStart: hunk.newStart,
    newCount: hunk.newCount,
    addRows: Object.freeze(addRows),
    delRows: Object.freeze(delRows),
    contextRows: Object.freeze(contextRows),
    evidenceRefs: refs,
  });
}

/**
 * 校验 ATS-407 review 并投影出待审变更行。
 * @returns {{reviewDigest:string, evidenceRefs:Array, files:Array}}
 */
export function projectAssertionChanges(review, options = {}) {
  const digest = assertReviewIntegrity(review, options);
  const reviewRefs = validateEvidenceRefs(review.evidenceRefs, null, 'review-evidence');
  if (!Array.isArray(review.files) || review.files.length === 0 || review.files.length > MAX_FILES) {
    invalidDiff('files-shape');
  }
  if (!isPlainObject(review.stats)) invalidDiff('review-stats-shape');
  for (const key of ['files', 'added', 'removed', 'context', 'hunks']) {
    if (!Number.isInteger(review.stats[key]) || review.stats[key] < 0) invalidDiff(`review-stats-${key}`);
  }

  let totalRows = 0;
  const totals = { files: review.files.length, added: 0, removed: 0, context: 0, hunks: 0 };
  const files = review.files.map((file) => {
    if (!isPlainObject(file)) invalidDiff('file-shape');
    // Mutation anchor (M1): the ATS-407 safe relative path allowlist is load-bearing.
    if (!isSafeDiffPath(file.path)) invalidDiff('forbidden-path');
    if (!['added', 'modified'].includes(file.status)) invalidDiff('file-status');
    if (!Array.isArray(file.hunks) || file.hunks.length === 0) invalidDiff('file-without-hunks');
    const fileRefs = validateEvidenceRefs(file.evidenceRefs, reviewRefs, `${file.path}-evidence`);
    const hunks = file.hunks.map((hunk) => projectHunk(hunk, file.path, reviewRefs));
    const stats = {
      added: hunks.reduce((n, h) => n + h.addRows.length, 0),
      removed: hunks.reduce((n, h) => n + h.delRows.length, 0),
      context: hunks.reduce((n, h) => n + h.contextRows.length, 0),
      hunks: hunks.length,
    };
    assertStats(file.stats, stats, `${file.path}-stats`);
    totalRows += stats.added + stats.removed + stats.context;
    if (totalRows > MAX_ROWS) invalidDiff('too-many-rows');
    totals.added += stats.added;
    totals.removed += stats.removed;
    totals.context += stats.context;
    totals.hunks += stats.hunks;
    return Object.freeze({ path: file.path, status: file.status, hunks, evidenceRefs: fileRefs });
  });
  // Mutation anchor (M2b): review-level stats must agree with the projected rows.
  assertStats(review.stats, totals, 'review-stats');
  return Object.freeze({ reviewDigest: digest, evidenceRefs: reviewRefs, files: Object.freeze(files) });
}
