/**
 * ATS-407 ｜ 从 ATS-406 result 抽取可复算证据引用（纯内存）。
 *
 * 引用只表达可复算事实，source 恒为 'ats406-result'；不回显 worktreePath 等
 * 本机绝对路径，不伪造证据文件链接。缺失或非法输入抛
 * DIFF_REVIEW_EVIDENCE_INVALID。
 */
import {
  DIFF_REVIEW_EVIDENCE_SOURCE,
  fail, hasAbsolutePathShape, isDraftFileName, isHex40, isHex64,
  isIntentId, isPlainObject, isSafeDiffPath, sha256Hex,
} from './contract.mjs';

const REQUIRED_PROVENANCE = Object.freeze([
  'intentId', 'intentDigest', 'inputSha256', 'templateVersion',
  'promptVersion', 'promptSha256', 'provider',
]);
const REQUIRED_HASHES = Object.freeze(['intentDigest', 'inputSha256', 'promptSha256']);

function invalid(detail) {
  fail('DIFF_REVIEW_EVIDENCE_INVALID', 'the ATS-406 result is missing required evidence or is invalid', { detail });
}

function requireNonEmptyString(value, detail) {
  if (typeof value !== 'string' || !value.trim() || hasAbsolutePathShape(value)) invalid(detail);
  return value;
}

function makeRef(kind, label, value) {
  if (hasAbsolutePathShape(value)) invalid('absolute-path-in-evidence');
  return Object.freeze({ kind, label, value, source: DIFF_REVIEW_EVIDENCE_SOURCE });
}

/**
 * 校验 ATS-406 result 并产出证据引用数组。
 * @returns {Array<{kind:string,label:string,value:string,source:'ats406-result'}>}
 */
export function collectEvidenceRefs(worktreeResult) {
  if (!isPlainObject(worktreeResult) || worktreeResult.contract !== 'worktree-candidate/v1') {
    invalid('result-contract');
  }
  if (!isHex40(worktreeResult.baseCommit)) invalid('baseCommit');

  const { draft, candidate, diff } = worktreeResult;
  if (!isPlainObject(draft) || !isDraftFileName(draft.fileName) || !isHex64(draft.sha256)) {
    invalid('draft');
  }
  // Mutation anchor (M12): provenance validation is load-bearing.
  const prov = draft.provenance;
  if (!isPlainObject(prov)) invalid('provenance');
  for (const key of REQUIRED_PROVENANCE) {
    if (prov[key] === undefined || prov[key] === null || prov[key] === '') invalid(`provenance.${key}`);
  }
  if (!isIntentId(prov.intentId) || draft.fileName !== `${prov.intentId}.spec.mjs.draft`) {
    invalid('provenance.intentId');
  }
  for (const key of REQUIRED_HASHES) {
    if (!isHex64(prov[key])) invalid(`provenance.${key}`);
  }
  requireNonEmptyString(prov.templateVersion, 'provenance.templateVersion');
  requireNonEmptyString(prov.promptVersion, 'provenance.promptVersion');
  if (!isPlainObject(prov.provider)) invalid('provenance.provider');
  const providerId = requireNonEmptyString(prov.provider.id, 'provenance.provider.id');

  if (!isPlainObject(candidate) || !isSafeDiffPath(candidate.relativePath)
    || candidate.relativePath !== `candidates/${draft.fileName}` || !isHex64(candidate.sha256)) {
    invalid('candidate');
  }
  if (!isPlainObject(diff) || diff.relativePath !== 'ats406-candidate.diff'
    || typeof diff.text !== 'string' || !isHex64(diff.sha256)) {
    invalid('diff');
  }
  if (!isPlainObject(diff.stats) || !Number.isInteger(diff.stats.added) || diff.stats.added < 0
    || !Number.isInteger(diff.stats.removed) || diff.stats.removed < 0
    || !Number.isInteger(diff.stats.hunks) || diff.stats.hunks < 0) {
    invalid('diff.stats');
  }
  // 哈希必须是可复算事实，不能只是调用方随手填写的字符串。
  if (diff.sha256 !== sha256Hex(diff.text)) invalid('diff.sha256-mismatch');

  const refs = [
    makeRef('base-commit', 'baseCommit', worktreeResult.baseCommit),
    makeRef('draft-sha256', 'draft.sha256', draft.sha256),
    makeRef('candidate-sha256', 'candidate.sha256', candidate.sha256),
    makeRef('diff-sha256', 'diff.sha256', diff.sha256),
    makeRef('draft-file', 'draft.fileName', draft.fileName),
    makeRef('candidate-path', 'candidate.relativePath', candidate.relativePath),
    makeRef('diff-path', 'diff.relativePath', diff.relativePath),
    // Mutation anchor (M4): every required evidence ref is load-bearing.
    makeRef('provenance-intent-id', 'draft.provenance.intentId', prov.intentId),
    makeRef('provenance-intent-digest', 'draft.provenance.intentDigest', prov.intentDigest),
    makeRef('provenance-input-sha256', 'draft.provenance.inputSha256', prov.inputSha256),
    makeRef('provenance-template-version', 'draft.provenance.templateVersion', prov.templateVersion),
    makeRef('provenance-prompt-version', 'draft.provenance.promptVersion', prov.promptVersion),
    makeRef('provenance-prompt-sha256', 'draft.provenance.promptSha256', prov.promptSha256),
    makeRef('provenance-provider-id', 'draft.provenance.provider.id', providerId),
  ];
  return Object.freeze(refs);
}
