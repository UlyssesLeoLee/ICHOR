# Test Design: `tools/update_wbs_ats313.py`

Source: `tools/update_wbs_ats313.py`
Source-SHA256: `6d94595d3da2a758c2228d9719a0ce208215aca0f1e6a59c9e3ddc1866bc5517`

## Responsibility

ATS-313 WBS 更新器（surgical XML patch）. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: docs/evidence/ATS-313/05-wbs-helper.log. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
