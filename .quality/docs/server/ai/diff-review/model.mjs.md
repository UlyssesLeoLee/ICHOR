# Technical Design: `server/ai/diff-review/model.mjs`

Source: `server/ai/diff-review/model.mjs`
Source-SHA256: `bf6d9ffe55cb8879af6a62a243296b54aaab5154afa026b2bd2b46eb61dea01d`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md`

## Responsibility

Pure in-memory review model for the ATS-406 `worktree-candidate/v1` result. It parses
the unified diff into per-file / per-hunk rows, collects recomputable evidence refs,
matches only caller-injected test catalog entries, and computes a canonical digest.

Hard boundaries:

- Read-only: no file writes, no process spawning, no network calls, no git operations.
- `defaultDisposition = 'not-adopted'`, `adoptionPolicy =
  'human-only; no apply, merge, commit or execution'`.
  `adoptReview()` always throws `DIFF_REVIEW_ADOPTION_FORBIDDEN`; the HTTP handler's
  `POST /api/diff-review/adopt` always returns 403. Approval and landing belong to
  ATS-408 (ATS-210 hard constraint continues).
- Safe relative path whitelist (`candidates/ti_<24hex>.spec.mjs.draft` and
  `ats406-candidate.diff`); no `..`, absolute paths, backslashes or control chars.
  Truncated / over-long / count-mismatched diffs are rejected structurally.
- Evidence refs come only from `worktreeResult`, carry `source:'ats406-result'`,
  and never echo absolute paths or fabricate external links.
- Impacted tests are exact whole-token matches against the injected `tests` catalog;
  no hits means an empty array and `summary.impactedTestsUnknown = true`.

## Dependencies

- Upstream: `server/ai/worktree/candidate.mjs` result shape (`worktree-candidate/v1`)
  and `server/ai/generator.mjs` provenance fields, consumed as plain data.
- Internal siblings: `contract.mjs`, `diff.mjs`, `evidence.mjs`, `impact.mjs`,
  `handler.mjs`, `index.mjs` (all under `server/ai/diff-review/`).
- Node built-in `node:crypto` only.

## Public Contract

- `buildDiffReview({ worktreeResult, tests? }) -> review` (`ai-diff-review/v1`).
- `parseUnifiedDiff(diffText) -> { files, stats }`.
- `collectEvidenceRefs(worktreeResult) -> evidenceRefs[]`.
- `identifyImpactedTests({ provenance, files, tests? }) -> impactedTests[]`.
- `adoptReview()` -> always throws `DIFF_REVIEW_ADOPTION_FORBIDDEN`.
- `createDiffReviewHandler({ builder? }) -> async (req, res) => boolean` for
  `GET /api/diff-review/contract`, `POST /api/diff-review/review`,
  `POST /api/diff-review/adopt` (403); structured redacted errors, 1MB body limit.
- `describeDiffReviewContract()` -> contract description with no absolute paths
  or secrets.

## Change Notes

New module for ATS-407; no existing source or test file is modified. HTTP wiring into
`server/index.mjs` belongs to the integrator (out of this lane's file surface).
