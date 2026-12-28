/**
 * ATS-TMS / ai-test-tms/v1 -- contract vocabulary for the local-first
 * test management centre (the desktop benchmark layer).
 *
 * The vocabulary aligns with the existing platform where it already exists:
 *   * diagnosis verdicts come from server/ai/diagnosis.mjs
 *     ('reproducible' / 'false-positive' / 'needs-dev-fix');
 *   * case UIDs are ATS-201 stable UIDs from the project's catalogue;
 *   * every mutation is HUMAN-ONLY: the core refuses auto-commit, auto-merge,
 *     auto-approve, release and bypass regardless of what the HTTP layer does.
 */
export const TMS_CONTRACT_VERSION = 'ai-test-tms/v1';

export const RESULT_STATUS = Object.freeze(['untested', 'passed', 'failed', 'blocked', 'skipped', 'retest']);
export const DEFECT_STATUS = Object.freeze(['open', 'triaged', 'fixed', 'verified', 'closed', 'wontfix']);
export const DEFECT_SEVERITY = Object.freeze(['critical', 'major', 'minor', 'trivial']);
export const PRIORITY = Object.freeze(['P0', 'P1', 'P2', 'P3']);
export const CASE_TYPE = Object.freeze(['automated', 'manual', 'exploratory', 'bdd']);
export const REVIEW_STATUS = Object.freeze(['draft', 'in-review', 'approved', 'rejected']);
export const VERDICT = Object.freeze(['reproducible', 'false-positive', 'needs-dev-fix']);
export const PLAN_STATUS = Object.freeze(['active', 'closed']);
export const RESULT_SOURCE = Object.freeze(['manual', 'automated', 'junit', 'csv']);
export const IMPORT_FORMAT = Object.freeze(['junit', 'cases-csv']);
export const EXPORT_FORMAT = Object.freeze(['junit', 'cases-csv', 'json', 'markdown']);

export const FORBIDDEN_AUTO_ACTIONS = Object.freeze([
  'autoCommit', 'autoMerge', 'autoApprove', 'autoRelease', 'release', 'bypass', 'forcePass',
]);

export const TMS_ERROR_CODES = Object.freeze([
  'TMS_INVALID_INPUT',
  'TMS_HUMAN_ONLY_REQUIRED',
  'TMS_UNKNOWN_CASE',
  'TMS_UNKNOWN_PLAN',
  'TMS_UNKNOWN_DEFECT',
  'TMS_PLAN_CLOSED',
  'TMS_CASE_NOT_IN_PLAN',
  'TMS_REVIEW_REQUIRES_HUMAN',
  'TMS_INVALID_XML',
  'TMS_INVALID_CSV',
  'TMS_UNSUPPORTED_FORMAT',
  'TMS_DIGEST_MISMATCH',
]);
