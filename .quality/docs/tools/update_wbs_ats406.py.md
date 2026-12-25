# Technical Design: `tools/update_wbs_ats406.py`

Source: `tools/update_wbs_ats406.py`
Source-SHA256: `e738e93f5a47773c49ecfaecc6bb6d714cead9205ed0f85ff17bd1443a1be959`

## Responsibility

Synchronise `docs/WBS.xlsx` 「开发WBS」row ATS-406 by a surgical edit of the
workbook XML (no openpyxl, no rebuild), in the style of `update_wbs_ats218.py`
and `update_wbs_ats405.py`:

- N (状态) → `已完成`, O (完成率) → `1`, P (剩余人日) cached → `0` (the
  `K*(1-O)` formula is kept), T carries the `【ATS-406】` marked measured note
  while foreign marked notes survive.
- 总览 cached B8/B9/B10 are recomposed via `wbs_common.totals()`; D6/D7 are
  rebuilt by `wbs_common.set_narrative_cell` from every task's fragment.
- A terminal row (`已完成` / `已取消`) is never downgraded.

Measured figures in T are READ from `docs/evidence/ATS-406/*.log`: probe 8/8,
UT 14/14, IT 4/4, mutation 9/9, plus the static guard's positive/inject exit
codes. A missing log, a missing figure or a non-red `--inject` control makes
the updater refuse before any byte is written.

## Dependencies

- Upstream: `tools/wbs_common.py` (`SHEET1`, `SHEET2`, `cell_text`,
  `format_rate`, `set_cell_in_row`, `set_marked_cell`, `totals`), stdlib
  `argparse`, `re`, `shutil`, `sys`, `zipfile`, `pathlib`.
- Downstream: `docs/WBS.xlsx` (integrator-only write);
  `tools/ats406-probes/verify_wbs_copy.py`; `tools/ats501-probes/check-wbs-updaters.sh`.

## Public Contract

- CLI: `python tools/update_wbs_ats406.py [--xlsx PATH]`; prints `updated <path>`
  and the derived totals.
- `find_ats_row(xml, ats_id) -> int`; `log_count(name, pattern) -> int`;
  `guard_result(name, key) -> int`; `build_note() -> str`; `main() -> None`.
- Invariants: idempotent; no `.bak`; every zip member other than sheet1/sheet2
  is rewritten byte-identically with the same order and timestamps.

## Change Notes

New script for ATS-406. The `【ATS-406】` marker is appended to
`wbs_common.MARKERS` in the SAME commit, so canonical narrative ordering stays
deterministic when the three W4 lane updaters are merged in any order.
