# Test Design: `tools/waiver_to_signoff.py`

Source: `tools/waiver_to_signoff.py`

Source-SHA256: `b230b82484d6e1e9a3d6b9080b78096801ceaa1a89d93246d22e41832f098b29`

## Test Strategy

`python -m unittest tools/test_waiver_to_signoff.py -v` (5 cases) plus `--dry-run` validation through `tools/ingest_review_signoff.py`.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | Valid named human waiver with `范围: ALL-BLOCKED` | 21 `豁免通过` verdicts; `ingest_review_signoff.py --dry-run` exits 0 with `accepted=21` | `test_all_blocked_scope_and_ingestion_dry_run` |
| TC-002 | `范围: ALL-PENDING` | 74 verdicts matching packet entries | `test_all_pending_scope` |
| TC-003 | Automated reviewer prefix `ai:bot` | `SystemExit`, no JSON emitted | `test_rejects_automated_reviewer` |
| TC-004 | Missing explicit risk acceptance | `SystemExit` | `test_rejects_missing_risk_acceptance` |
| TC-005 | Unknown WBS id in scope | `SystemExit` | `test_rejects_unknown_wbs_scope` |
