# Test Design: `tools/update_wbs_ats412.py`

Source: `tools/update_wbs_ats412.py`
Source-SHA256: `6f310bc74bc0f06513e8062f2c31ed43b9b9869fd3bbd0c9c8fccff058b3ccca`

## Responsibility

ATS-412 WBS 更新器（surgical XML patch）. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: docs/evidence/ATS-412/verify-wbs-copy.py. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
