# Test Design: `tools/ingest_review_signoff.py`

Source: `tools/ingest_review_signoff.py`

Source-SHA256: `0000000000000000000000000000000000000000000000000000000000000000`

## Test Strategy

`python -m unittest tools/test_ingest_review_signoff.py -v`: dry-run invocation of the CLI with synthetic valid and invalid sign-off JSON payloads; no WBS writes.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | Two valid signed verdicts (plain pass + scoped waiver) | `accepted=2`, `DRY RUN`, exit 0 | `tools/test_ingest_review_signoff.py::test_valid_signed_batch` |
| TC-002 | `reviewer: "ai:bot"` | rejected with `named human`, exit 1 | `test_reject_anonymous_reviewer` |
| TC-003 | `waiverReference` not in `waivers` | rejected with `waiver`, exit 1 | `test_reject_unbacked_waiver` |
| TC-004 | already-closed `ATS-101` | rejected with `already-closed`, exit 1 | `test_reject_already_closed_or_unknown_id` |
| TC-005 | `criticalBlocker=是` with `通过` but no evidence/waiver | rejected with `criticalBlocker`, exit 1 | `test_reject_blocker_without_waiver_or_environment_evidence` |
| TC-006 | `evidenceChecked: false` | rejected with `evidenceChecked`, exit 1 | `test_reject_unchecked_evidence` |
