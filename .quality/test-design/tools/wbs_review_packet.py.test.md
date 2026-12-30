# Test Design: `tools/wbs_review_packet.py`

Source: `tools/wbs_review_packet.py`

Source-SHA256: `e8673fd09eca39a90a128d5bc7a802c73966ef082ec26691a36dbe0e7c13a5fe`

## Test Strategy

Direct CLI verification plus double-run determinism check; cross-check counts against `docs/evidence/WBS-COMPLETION-PROOF.json`.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | Current dev tree | `pendingReview=74`, `evidenceCoverage=74/74`, `signaturesFilled=0` | `python tools/wbs_review_packet.py` |
| TC-002 | Two consecutive invocations | identical `WBS-REVIEW-SIGNOFF-PACKET.{json,md}` bytes | double CLI run |
| TC-003 | Signature and status discipline | no signature filled, no `已完成` promotion, external blockers listed verbatim | packet `signaturePolicy`, `blockedChecksRequiringApprovalOrWaiver` |
