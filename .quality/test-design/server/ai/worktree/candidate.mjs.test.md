# Test Design: `server/ai/worktree/candidate.mjs`

Source: `server/ai/worktree/candidate.mjs`
Source-SHA256: `6fe960b7b105e7e3a980e092259794e62bf456c486ab1c7f546bfbb7745b907c`
Design authority: `docs/64-ATS406-WORKTREE-CANDIDATE.md` §5

## Test Strategy

All tests use zero-dependency `node --test` and temporary Git repositories
created in the OS temp directory. The repository's own worktree is never used
as a fixture and is never modified. Drafts come from the real ATS-404 planner
and ATS-405 generator (deterministic local path, zero network). Mutation tests
copy `server/ai/**` into a temp directory, rewrite relative imports to absolute
file URLs, and inject defects there; the checked-in source is untouched.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
|---|---|---|---|
| TC-001 | clean repo + valid ATS-405 draft | detached worktree created at `ats406-<intentId>`; candidate + diff written there; deterministic diff | `tests/ats406-worktree.test.mjs` |
| TC-002 | candidateRoot/worktreeRoot traversal or symlink escape | `WORKTREE_PATH_ESCAPE`, no worktree created | `tests/ats406-worktree.test.mjs` |
| TC-003 | target dir/file/registered worktree already exists | `WORKTREE_ALREADY_EXISTS`, existing bytes untouched | `tests/ats406-worktree.test.mjs` |
| TC-004 | dirty source repo (tracked or untracked change) | `WORKTREE_DIRTY_REPOSITORY`, nothing created | `tests/ats406-worktree.test.mjs` |
| TC-005 | non-repo / bare repo / unresolvable HEAD | `WORKTREE_INVALID_REPOSITORY` | `tests/ats406-worktree.test.mjs` |
| TC-006 | draft with stripped provenance/guard or wrong filename | `WORKTREE_DRAFT_INVALID` | `tests/ats406-worktree.test.mjs` |
| TC-007 | cleanup of an unregistered/foreign directory | `WORKTREE_NOT_MANAGED`, directory untouched | `tests/ats406-worktree.test.mjs` |
| TC-008 | planner→generator→worktree→diff full chain | source tree file digests identical (excluding `.git`); HEAD unchanged; fetch count 0 | `tests/ats406-worktree-it.test.mjs` |
| TC-009 | handler over real HTTP (`freePort()`, ATS_PORT discipline) | contract/cleanup/create routes, structured codes, no absolute paths in responses | `tests/ats406-worktree-it.test.mjs` |
| TC-010 | mutation M1–M9 and M8 guard (boundary/exists/dirty/repo/exclusive-write/cleanup/diff/commit-refusal/static-guard) | each injected defect turns the corresponding assertion red; clean module stays green | `tests/ats406-mutation.test.mjs` |
| TC-011 | static guard clean + `--inject git commit` | OK vs `RESULT: DEFECT` (exit 1) | `tests/ats406-mutation.test.mjs`, `tools/ats406-probes/no-auto-commit.mjs` |

## Boundary & Failure Cases

Git executable is required; absence is reported as an environment blocker, not
as a passing test. Worktree cleanup is limited to paths the service created and
Git still lists; unknown paths are never deleted. No real Bridge, model service
or external network call is used.

## Regression Scope

Only directed suites `node --test tests/ats406-*` and the ATS-406 probes are
run by this lane; the integrator runs the full suite. ATS-405 source and tests
are imported unchanged as upstream fixtures.
