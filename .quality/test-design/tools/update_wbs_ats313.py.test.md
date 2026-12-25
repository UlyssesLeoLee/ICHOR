# Test Design: `tools/update_wbs_ats313.py`

Source: `tools/update_wbs_ats313.py`
Source-SHA256: `2b34abbac92615d3d1f72808edda6a0ca3eea30a1348c8dc9c48a559da819b49`

## Responsibility

ATS-313 WBS 更新器（surgical XML patch）. Reviewed under W4 code-review follow-up; authority is the corresponding design document and committed evidence log.

## Test Strategy

Zero-dependency `node --test` targeted files only: docs/evidence/ATS-313/05-wbs-helper.log. Negative controls use injected defects in temporary copies; the checked-in source is untouched.
