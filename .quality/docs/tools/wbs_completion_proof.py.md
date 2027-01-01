# Technical Design: `tools/wbs_completion_proof.py`

Source: `tools/wbs_completion_proof.py`

Source-SHA256: `bcac8d637b9c67ceb2730b6e788c56e08c20b95ce37e9ad2e2a053c16cf377db`

Design authority: docs/38-DEV-WBS-2026-12.md §状态口径; docs/evidence/REVIEW-BACKLOG.md §0; docs/81-S5-LOCAL-STACK.md §3

## Responsibility

Aggregate live authoritative artifacts (`docs/WBS.xlsx`, merged self-test JUnit/manifest/triage/shards, `CHECKSUMS.sha256` verification, ATS-518 readiness, ATS-114 ST matrix, ATS-116 seal decision) into a deterministic, machine-checkable local-deliverable completion proof (`docs/evidence/WBS-COMPLETION-PROOF.{json,md}`). It never promotes `待审核` rows and never turns PENDING/BLOCKED checks into PASS.

## Public Contract

- `main() -> 0|1`: emits `localDeliverableProof=PASS` iff `zeroUnstarted`, `zeroRemainingPersonDays`, `selfTest.zeroFail`, checksums `OK`, ATS-301 `OK`, and 100% evidence coverage; `factorySignoff` is always `PENDING_HUMAN`.
- Deterministic output: anchored to the self-test HEAD and the `docs/WBS.xlsx` git blob SHA-256, with no wall-clock timestamp, so repeated runs do not drift checksums.
