# Technical Design: `tools/ingest_review_signoff.py`

Source: `tools/ingest_review_signoff.py`

Source-SHA256: `e2c518163f2dcb271b765573fa0f20319e02db41a0da8702e7427ed38eb61830`

Design authority: docs/evidence/REVIEW-BACKLOG.md §0; docs/evidence/WBS-SIGNOFF-INPUT-SCHEMA.md

## Responsibility

Validate an externally supplied human sign-off JSON (`ai-wbs-human-signoff/v1`) against the 74-item pending-review packet, and surgically promote only explicitly signed/waived rows to `已完成` in `docs/WBS.xlsx` (with 总览 totals sync and append-only SHA-256-anchored audit in `docs/evidence/WBS-SIGNOFF-AUDIT.jsonl`). Rejects anonymous/AI reviewers, duplicate/unknown/already-closed IDs, unverified evidence attestations, and blocked rows lacking real external evidence or a named risk waiver. All-or-nothing; supports `--dry-run`.
