# Technical Design: `tools/wbs_review_evidence_audit.py`

Source: `tools/wbs_review_evidence_audit.py`

Source-SHA256: `8c7bd398c481b74036aceade763c54e1a58cd61f768fd61bd11517e68cb3f702`

Design authority: docs/evidence/REVIEW-BACKLOG.md §0; docs/evidence/WBS-SIGNOFF-INPUT-SCHEMA.md; docs/81-S5-LOCAL-STACK.md §3

## Responsibility

Verify the local evidence integrity of all 74 `待审核` WBS rows listed in `docs/evidence/WBS-REVIEW-SIGNOFF-PACKET.json` before human sign-off: review entry present and non-empty, evidence file count not regressed, workbook row still `待审核`, and `criticalBlocker=是` rows carrying a recorded unverified boundary in structured probe fields or text evidence. Emits deterministic `docs/evidence/WBS-REVIEW-EVIDENCE-AUDIT.{json,md}`. It never signs, never flips a status, and never turns external PENDING/BLOCKED checks into PASS.

## Public Contract

- `main() -> 0|1`: returns 0 only when `localEvidenceIntegrity=PASS` (zero issues); returns 1 and lists per-row `problems` otherwise.
- Deterministic output anchored to HEAD and packet SHA-256 with no wall-clock timestamp, so repeated runs do not drift `CHECKSUMS.sha256`.
