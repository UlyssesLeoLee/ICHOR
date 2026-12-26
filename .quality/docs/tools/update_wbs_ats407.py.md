# Technical Design: `tools/update_wbs_ats407.py`

Source: `tools/update_wbs_ats407.py`
Source-SHA256: `8af2da47bea0d8bb93486d7fd0e027ef5573c2e18130c452a7c383082477f5f9`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §3`

## Responsibility

ATS-407 WBS surgical XML 更新器：只讀已提交證據日誌，待審核/1/0，冪等且順序無關。

## Verification

tools/ats501-probes/check-wbs-updaters.sh
