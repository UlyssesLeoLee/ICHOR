/**
 * ATS-416 ｜ 恒拒落地入口与统一导出（纯内存、零副作用）。
 *
 * 任何自动提交、自动合并或主动弱化断言的企图一律抛
 * ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN；落地与高风险审查只属于人。
 */
import { fail } from './contract.mjs';

export {
  ASSERTION_GUARD_ADOPTION_POLICY,
  ASSERTION_GUARD_CONTRACT_VERSION,
  ASSERTION_GUARD_ERROR_CODES,
  ASSERTION_GUARD_EVIDENCE_SOURCE,
  canonicalJson,
  deepFreeze,
  describeAssertionGuardContract,
  hasForbiddenEvidenceShape,
  isHex64,
  isPlainObject,
  isSafeDiffPath,
  sha256Hex,
} from './contract.mjs';
export {
  assertReviewIntegrity,
  projectAssertionChanges,
  reviewDigest,
  validateEvidenceRefs,
} from './diff.mjs';
export { analyzeAssertionChanges, decisionDigest, signalOf } from './analyze.mjs';

/** 自动提交入口：**无条件拒绝**。 */
export function autoCommit() {
  // Mutation anchor (M7): this refusal is load-bearing.
  fail('ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN',
    'AI auto commit is forbidden; high-risk review and landing are human-only');
}

/** 自动合并入口：**无条件拒绝**。 */
export function autoMerge() {
  // Mutation anchor (M8): this refusal is load-bearing.
  fail('ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN',
    'AI auto merge is forbidden; high-risk review and landing are human-only');
}

/** 主动弱化断言入口：**无条件拒绝**。 */
export function weakenAssertion() {
  fail('ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN',
    'weakening assertions is forbidden; assertion changes require human high-risk review');
}
