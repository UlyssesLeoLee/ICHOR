# Test Design: `tools/evidence_retention.mjs` — ATS-218 extension

Tests: `tests/ats218-cli.test.mjs` (new cases), `tests/evidence-cli.test.mjs`
(ATS-209 cases, unchanged and green), `tests/evidence-it.test.mjs` (real
Bridge, unchanged and green).

## New cases

- `clean` with a live run and an expired run sharing one digest, the store
  blob an independent copy (nlink==1): the blob survives, stdout names it
  as protected; the expired run's evidence is still removed; the live
  run's evidence is untouched.
- `clean` converges `state.evidenceIndex`: the all-expired digest entry is
  gone, a mixed entry keeps its live copy; `state.runs` byte-identical;
  the journal carries a `retention-boundary` line; a second clean is a
  no-op on the index (idempotent).
- `clean --dry-run` writes neither the index nor the journal.
- `verify` with a tampered store blob: exit 1, the blob path and both
  digests printed.
- `verify` with a misdeleted blob whose run copy is also gone: exit 1,
  blob path and referencing run/file printed.
- `journal` prints the boundary summary line.

## Regression contract

Every ATS-209 CLI case (CLI-EVD-001..021) and IT case (IT-EVD-101..111)
keeps its exit codes and asserted output lines: `run records kept: N`,
`store: removed N unreferenced blob(s)`, `dry run: nothing was removed`,
`cleaned by the retention policy`, the refusal exit 3 while a Bridge runs.