# Test Design: `tools/wbs_review_evidence_audit.py`

Source: `tools/wbs_review_evidence_audit.py`

Source-SHA256: `578638e8cd3956d2aa83bc271afc1978a5dabb89a29226a3e41942b82cbd93bc`

## Test Strategy

Direct CLI verification on the authoritative workbook and sign-off packet, plus byte-for-byte idempotence on a second invocation. Negative checks exercise missing review entries, regressed evidence counts, workbook status drift, and blocked rows without boundary notes.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | Current dev tree with 74 `待审核` rows and complete local evidence | `entries=74 clean=74 issues=0 integrity=PASS`, exit 0 | `python tools/wbs_review_evidence_audit.py` |
| TC-002 | Two consecutive invocations | identical `WBS-REVIEW-EVIDENCE-AUDIT.json` and `.md` bytes | double CLI run |
| TC-003 | Any `待审核`, PENDING, BLOCKED or external check | preserved as-is; `signaturePolicy` keeps `PENDING_HUMAN`, no status flip or signature written | audit JSON `signaturePolicy` |
