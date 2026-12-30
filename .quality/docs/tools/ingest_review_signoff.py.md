# Technical Design: `tools/ingest_review_signoff.py`

Source: `tools/ingest_review_signoff.py`

Source-SHA256: `ba899fec06e79ff3826505ce1bab449f2dbb73c19540da056dd32ec1a48e8122`

Design authority: docs/evidence/REVIEW-BACKLOG.md §0; docs/evidence/WBS-SIGNOFF-INPUT-SCHEMA.md

## Responsibility

Validate an externally supplied human sign-off JSON (`ai-wbs-human-signoff/v1`) against the 74-item pending-review packet, and surgically promote only explicitly signed/waived rows to `已完成` in `docs/WBS.xlsx` (with 总览 totals sync and append-only SHA-256-anchored audit in `docs/evidence/WBS-SIGNOFF-AUDIT.jsonl`). Rejects anonymous/AI reviewers, duplicate/unknown/already-closed IDs, unverified evidence attestations, and blocked rows lacking real external evidence or a named risk waiver. All-or-nothing; supports `--dry-run`.
