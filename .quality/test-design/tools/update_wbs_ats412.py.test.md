# Test Design: `tools/update_wbs_ats412.py`

Source: `tools/update_wbs_ats412.py`
Source-SHA256: `0f932753bd847df9744f2e99fa512c609da9c5fff12cfd548079d1ac40334c72`

## Responsibility

ATS-412 WBS 更新器（surgical XML patch）. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: docs/evidence/ATS-412/verify-wbs-copy.py. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
