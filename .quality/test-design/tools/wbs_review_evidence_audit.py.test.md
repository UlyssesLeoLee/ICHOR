# Test Design: `tools/wbs_review_evidence_audit.py`

Source: `tools/wbs_review_evidence_audit.py`

Source-SHA256: `624b37d33b8d3f1abd9c964551afaaf70a27c5d878fcdee1309d33cc723ae7e8`

## Test Strategy

Direct CLI verification on the authoritative workbook and sign-off packet, plus byte-for-byte idempotence on a second invocation. Negative checks exercise missing review entries, regressed evidence counts, workbook status drift, and blocked rows without boundary notes.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | Current dev tree with 74 `待审核` rows and complete local evidence | `entries=74 clean=74 issues=0 integrity=PASS`, exit 0 | `python tools/wbs_review_evidence_audit.py` |
| TC-002 | Two consecutive invocations | identical `WBS-REVIEW-EVIDENCE-AUDIT.json` and `.md` bytes | double CLI run |
| TC-003 | Any `待审核`, PENDING, BLOCKED or external check | preserved as-is; `signaturePolicy` keeps `PENDING_HUMAN`, no status flip or signature written | audit JSON `signaturePolicy` |
