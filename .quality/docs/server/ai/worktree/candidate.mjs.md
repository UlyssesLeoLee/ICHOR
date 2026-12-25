# Technical Design: `server/ai/worktree/candidate.mjs`

Source: `server/ai/worktree/candidate.mjs`
Source-SHA256: `6fe960b7b105e7e3a980e092259794e62bf456c486ab1c7f546bfbb7745b907c`
Design authority: `docs/64-ATS406-WORKTREE-CANDIDATE.md`

## Responsibility

Take an ATS-405 candidate draft file (read-only) and materialise it inside a
**new, detached, independent Git worktree**, then emit a human-readable unified
diff of the added candidate. The source worktree is never written (apart from
Git's own administrative metadata under `.git/worktrees/`).

Hard boundaries:

- Only read-only git subcommands plus `worktree add` / `worktree remove` are
  allowed. `git add` (staging), `git commit`, `git push`, `git tag` and friends
  do not exist in this module; `commitCandidate()` always refuses with
  `WORKTREE_COMMIT_FORBIDDEN`. `tools/ats406-probes/no-auto-commit.mjs`
  enforces this statically, with an `--inject` negative control.
- Paths must stay inside explicit absolute roots (`candidateRoot`,
  `worktreeRoot`); realpath checks defeat symlink escapes; the worktree root
  may not live inside the source repository.
- Pre-existing targets, dirty repositories, invalid repositories and invalid
  drafts produce structured errors; nothing is renamed, retried or overwritten.
- Any failure after worktree creation removes **only the just-created,
  still-registered worktree**. `cleanupCandidateWorktree()` refuses targets it
  cannot prove are managed worktrees (`WORKTREE_NOT_MANAGED`).

## Dependencies

- Upstream: `server/ai/generator.mjs` (read-only reuse of
  `readProvenanceFromCode`, `DRAFT_EXECUTION_GUARD`); Node built-ins
  `child_process`, `crypto`, `fs`, `path`.
- Downstream: `createWorktreeHandler()` for the integrator to mount behind the
  `/api/` session gate; `docs/evidence/ATS-406/` for measured evidence.

## Public Contract

- `createWorktreeService({ repoRoot, candidateRoot, worktreeRoot, now? })` →
  `{ create({ draftPath, baseCommit? }), cleanup({ worktreePath }), describe() }`.
- `create()` returns the draft identity, candidate sha/bytes, the detached base
  commit, the unified diff text, the diff file sha and hunk stats. It never
  stages, commits, pushes or prunes.
- Errors carry stable `WORKTREE_*` codes (see `docs/64` §3); handlers map them
  to 400/409 and redact unexpected failures as `WORKTREE_INTERNAL_ERROR`.
- Diff generation is deterministic for a given draft and base commit;
  `createdAt` is injected and excluded from every digest.

## Change Notes

New module for ATS-406; no existing file is modified. HTTP wiring belongs to
the integrator (`server/index.mjs` is out of this lane's file surface).
