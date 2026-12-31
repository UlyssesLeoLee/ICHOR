# Test Design: `tools/wbs_review_packet.py`

Source: `tools/wbs_review_packet.py`

Source-SHA256: `d0c8461fa8e8085091fe056ea8f5d6a4678070ac719c0752e92aa4a95ab93b75`

## Test Strategy

Direct CLI verification plus double-run determinism check; cross-check counts against `docs/evidence/WBS-COMPLETION-PROOF.json`.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | Current dev tree | `pendingReview=74`, `evidenceCoverage=74/74`, `signaturesFilled=0` | `python tools/wbs_review_packet.py` |
| TC-002 | Two consecutive invocations | identical `WBS-REVIEW-SIGNOFF-PACKET.{json,md}` bytes | double CLI run |
| TC-003 | Signature and status discipline | no signature filled, no `已完成` promotion, external blockers listed verbatim | packet `signaturePolicy`, `blockedChecksRequiringApprovalOrWaiver` |
