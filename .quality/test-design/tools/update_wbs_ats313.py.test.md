# Test Design: `tools/update_wbs_ats313.py`

Source: `tools/update_wbs_ats313.py`
Source-SHA256: `b1f0b4ce622d9f70aa067f9710940fd8ab15430dd39d103eccec1246d2764ef9`

## Responsibility

ATS-313 WBS 更新器（surgical XML patch）. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: docs/evidence/ATS-313/05-wbs-helper.log. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
