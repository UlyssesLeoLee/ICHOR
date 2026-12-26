# Test Design: `server/ai/diff-review/model.mjs`

Source: `server/ai/diff-review/model.mjs`
Source-SHA256: `bf6d9ffe55cb8879af6a62a243296b54aaab5154afa026b2bd2b46eb61dea01d`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md` §4

## Test Strategy

All tests use zero-dependency `node --test`. Fixtures are produced by the real
ATS-404 planner, ATS-405 generator and ATS-406 `unifiedDiff()` (deterministic local
path, zero network), then assembled into a `worktree-candidate/v1` result in memory
or from a clean temporary Git repository. Mutation tests copy
`server/ai/diff-review` into `os.tmpdir()`, inject defects there, and import the
mutant via a cache-busted file URL; the checked-in source is never modified.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
|---|---|---|---|
| TC-001 | ATS-406 unified diff (single/multi file, multi hunk, context/del/add) | deterministic rows; stats recomputed from actual rows | `tests/ats407-review.test.mjs` |
| TC-002 | path escape / absolute / backslash / control char / over-long / truncated / count mismatch | `DIFF_REVIEW_DIFF_INVALID` | `tests/ats407-review.test.mjs` |
| TC-003 | valid `worktreeResult` | complete evidenceRefs with `source:'ats406-result'`, no absolute paths; missing/invalid provenance or hashes → `DIFF_REVIEW_EVIDENCE_INVALID` | `tests/ats407-review.test.mjs` |
| TC-004 | injected `tests` catalog with provenance and diff-content tokens | exact whole-token hits, dedup + sorted, `line` only for `diff-content`; no catalog / no hits → empty + `impactedTestsUnknown=true` | `tests/ats407-review.test.mjs` |
| TC-005 | repeated `buildDiffReview` + canonicalJson recomputation | identical `digest`, `defaultDisposition='not-adopted'`, every file/hunk has non-empty `evidenceRefs` | `tests/ats407-review.test.mjs` |
| TC-006 | `adoptReview()` and handler `POST /api/diff-review/adopt` | throw / 403 `DIFF_REVIEW_ADOPTION_FORBIDDEN` | `tests/ats407-review.test.mjs`, `tests/ats407-review-it.test.mjs` |
| TC-007 | handler routes, 1MB body limit, malformed body, injected failing builder | 200/400/403/404/405/500 structured redacted codes, no canary or absolute path leak; unrelated paths return `false` | `tests/ats407-review.test.mjs`, `tests/ats407-review-it.test.mjs` |
| TC-008 | full chain planner→generator→ATS-406 worktree→ATS-407 review in clean temp git repo | fetch count 0, HEAD/commit count/source digests unchanged; real HTTP with `freePort()` + `ATS_DATA_DIR` + `ATS_PORT` | `tests/ats407-review-it.test.mjs` |
| TC-009 | mutation M1–M12 (path whitelist, truncation, stats, refs, fabricated tests, digest, disposition, adopt, path leak, redaction, uninjected tests, provenance) | each injected defect turns the corresponding assertion red; clean module stays green | `tests/ats407-mutation.test.mjs` |
| TC-010 | static guard positive + `--inject` negative control | `POSITIVE_EXIT 0` vs `INJECT_EXIT 1` (exit 1) | `tools/ats407-probes/no-auto-adopt.mjs` |

## Boundary & Failure Cases

No real Bridge process, browser, external model service or network access is used.
`server/index.mjs` is untouched; real Bridge route wiring and real browser ST remain
integrator responsibilities and are recorded as unverified boundaries in the WBS note.

## Regression Scope

Directed suites `node --test tests/ats407-*.test.mjs` plus `tools/ats407-probes/**`
and `tools/update_wbs_ats407.py --xlsx <copy>`; the integrator runs the full suite.
