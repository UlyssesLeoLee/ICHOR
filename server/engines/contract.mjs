/**
 * ATS-304 / ai-engine-evidence/v1 -- contract vocabulary for the unified
 * dual-engine execution/evidence adapter (Playwright + WebdriverIO Tauri).
 *
 * Pure constants only. The adapter preserves engine-native attachments while
 * projecting runs / cases / attempts / evidence into one queryable structure.
 */
export const ENGINE_CONTRACT_VERSION = 'ai-engine-evidence/v1';

export const ENGINES = Object.freeze(['playwright', 'wdio']);
export const RUN_STATUS = Object.freeze(['queued', 'running', 'passed', 'failed', 'cancelled', 'interrupted']);
export const ATTEMPT_STATUS = Object.freeze(['passed', 'failed', 'skipped', 'flaky', 'blocked']);
export const EVIDENCE_KIND = Object.freeze(['report', 'trace', 'screenshot', 'video', 'log', 'console', 'network', 'diff']);
export const FORBIDDEN_AUTO_ACTIONS = Object.freeze([
  'autoCommit', 'autoMerge', 'autoApprove', 'autoRelease', 'release', 'bypass', 'forcePass',
]);
export const ENGINE_ERROR_CODES = Object.freeze([
  'ENGINE_INVALID_INPUT',
  'ENGINE_HUMAN_ONLY_REQUIRED',
  'ENGINE_UNKNOWN_RUN',
  'ENGINE_DIGEST_MISMATCH',
  'ENGINE_UNSUPPORTED',
]);

export function describeEngineContract() {
  return {
    contract: ENGINE_CONTRACT_VERSION,
    engines: [...ENGINES],
    runStatus: [...RUN_STATUS],
    attemptStatus: [...ATTEMPT_STATUS],
    evidenceKind: [...EVIDENCE_KIND],
    forbiddenActions: [...FORBIDDEN_AUTO_ACTIONS],
    preservesNativeAttachments: true,
    humanOnlyMutations: true,
    verificationBoundary: 'contract + adapter tested; WDIO Tauri native driver ST unverified',
  };
}
