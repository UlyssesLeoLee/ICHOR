# Test Design: `server/evidence/retention.mjs` — ATS-218 extension

Tests: `tests/ats218-retention.test.mjs` (UT), `tests/ats218-cli.test.mjs`
(IT), plus the unchanged ATS-209 suites (`tests/evidence.test.mjs`,
`tests/evidence-cli.test.mjs`, `tests/evidence-it.test.mjs`,
`tests/evidence-workbench.test.mjs`) which must stay green.

## UT cases

- `pruneStoreProtected`: a blob referenced by a LIVE run with nlink==1
  (independent copy, no hard link) survives and is named in `protected`;
  an unreferenced blob is removed; a blob referenced only by EXPIRED runs
  is removed (ATS-209 CLI-EVD-011 contract).
- `pruneEvidenceIndex`: all-expired entry removed; expired authoritative
  with a live duplicate promotes the live copy; live authoritative keeps
  the entry and drops expired duplicates; the input run records are
  byte-identical afterwards.
- `verifyStoreIntegrity`: a tampered blob is named with expected/actual
  digests; a referenced digest whose store blob AND run copy are gone is
  named as missing; a store gap with the run copy present is informational
  and does not fail.
- Cleaning + index convergence: run records (status/summary/attempts/
  events) byte-identical; events.jsonl / stdout.log / manifest.json /
  evidence-cleaned.json survive.

## CLI IT cases

- `clean` protects referenced blobs (printed), converges the index in
  state.json atomically, keeps `run records kept: N`, appends the
  `retention-boundary` journal line; dry-run writes neither.
- `verify` exits 1 naming a tampered store blob; exits 1 naming a
  misdeleted blob and its referencing run/file; a cleaned directory still
  exits 0 (ATS-209 E7).

## Mutation negative controls

M1 (drop reference protection), M5 (ignore store tamper), M6 (cleaner
deletes events.jsonl) must turn the matching cases red on a scratch copy;
pristine stays green. Logged in `docs/evidence/ATS-218/06-mutants.log`.