# Technical Design: `tools/waiver_to_signoff.py`

Source: `tools/waiver_to_signoff.py`

Source-SHA256: `b230b82484d6e1e9a3d6b9080b78096801ceaa1a89d93246d22e41832f098b29`

Design authority: docs/evidence/WBS-SIGNOFF-INPUT-SCHEMA.md; docs/evidence/REVIEW-BACKLOG.md §0

## Responsibility

Transcribe an externally authored, human-signed plain-text risk waiver into `ai-wbs-human-signoff/v1` JSON consumable by `tools/ingest_review_signoff.py`. It never invents a reviewer, verdict, or risk acceptance: rejects automated/bot reviewer prefixes, missing explicit risk acceptance, malformed waiver IDs, and unknown WBS IDs. Full original waiver text and its SHA-256 are embedded for audit provenance.

## Public Contract

- `parse_waiver(text, packet) -> dict`: returns a signoff document with one waiver record and one `豁免通过` verdict per covered pending WBS id (`ALL-BLOCKED`, `ALL-PENDING`, or explicit IDs).
- `main() -> 0|1`: writes to `--out` or stdout; exit 0 only on valid human-signed input.
