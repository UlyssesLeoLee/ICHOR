# Technical Design: `tools/wbs_review_packet.py`

Source: `tools/wbs_review_packet.py`

Source-SHA256: `0000000000000000000000000000000000000000000000000000000000000000`

Design authority: docs/evidence/REVIEW-BACKLOG.md §0; docs/evidence/WBS-COMPLETION-PROOF.md

## Responsibility

Generate `docs/evidence/WBS-REVIEW-SIGNOFF-PACKET.{json,md}` containing every `待审核` WBS row with its evidence entry, critical-blocker flag, blank signature/verdict/waiver columns, the list of external checks requiring authorization or an explicit risk waiver, and a fillable risk-waiver template. Deterministic (anchored to self-test HEAD and WBS blob SHA-256); never signs, approves, or changes WBS status.
