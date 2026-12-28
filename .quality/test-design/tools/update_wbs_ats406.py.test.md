# Test Design: `tools/update_wbs_ats406.py`

Source: `tools/update_wbs_ats406.py`
Source-SHA256: `22219f0fe1a19a8a751b9f82d457faef2da406ae86cccdd7d0501476483ed54a`

## Test Strategy

`tools/ats406-probes/verify_wbs_copy.py` (stdlib only) copies the committed
`docs/WBS.xlsx` into a temp directory and runs the updaters in subprocesses on
those copies. The real workbook is hashed before and after. Results are read
back through `wbs_common.read_parts` / `sheet_cells` / `totals`.

## Test Cases

| Case ID | Input / Setup | Expected Outcome |
|---|---|---|
| TC-001 | run `main(['--xlsx', copy])` twice | second run byte-identical |
| TC-002 | 406 then 218 vs 218 then 406 on two copies | byte-identical result |
| TC-003 | 406 then 405 vs 405 then 406 on two copies | byte-identical result |
| TC-004 | read the ATS-406 row after the run | N=`已完成`, O=`1`, P=`0`, T has `【ATS-406】` and 8/8, 14/14, 4/4, 9/9 |
| TC-005 | read 总览 | B8/B9/B10 equal `wbs_common.totals(parts)` |
| TC-006 | point `EVIDENCE` at an empty temp dir | `build_note()` refuses before any write |
| TC-007 | evidence copy with `INJECT_EXIT=0` | `build_note()` refuses (guard negative control not red) |
| TC-008 | hash real `docs/WBS.xlsx` before/after | byte-identical |

## Boundary & Failure Cases

Missing evidence logs, missing figures, a green `--inject` control and a missing
workbook all refuse; terminal statuses are never downgraded. The lane never
writes the real workbook.

## Regression Scope

Coexistence with `update_wbs_ats218.py` and `update_wbs_ats405.py` is proven by
order-independence on copies; the integrator additionally runs
`tools/ats501-probes/check-wbs-updaters.sh` on the merged tree.
