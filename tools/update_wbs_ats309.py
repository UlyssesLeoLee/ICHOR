"""ATS-309: sync docs/WBS.xlsx 「开发WBS」row for ATS-309.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats218.py: the sheet XML is patched in place
and the zip is rewritten with every other part byte-identical.

ATS-309 is delivered with full measured evidence in this round (UT / IT /
mutation negative controls / real-repository probes / the ats307
regression), so it moves DIRECTLY to 已完成:

  N (状态)   : -> 已完成
  O (完成率) : -> 1
  P (剩余人日): -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-309 note, marked with 【ATS-309】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (impact UT / module-API IT / mutation
negative controls / the injected-defect controls / the ats307 regression).
They are READ from the committed evidence logs so the workbook cell can
never drift from what was actually measured. If a log is missing or does
not carry a figure, the updater REFUSES to write. This task's evidence
carries no checksum log (the integrator recomputes checksums centrally),
so the note quotes no checksum figure.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical (the marked cell is replaced, and
N/O/P already hold the target values). The 总览 cached totals are DERIVED
from the sheet via wbs_common.totals(), so running this updater before or
after any other update_wbs_*.py yields the same 总览 -- the ATS-501
coexistence invariant.

COPY-ONLY VERIFICATION
----------------------
`--xlsx PATH` targets a COPY of the workbook. The delivery verification
runs on a copy only; the real workbook is written by the integrator's
round.
"""
import argparse
import re
import shutil
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, format_rate, set_cell_in_row,
                        set_marked_cell, totals)  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-309'

STATUS_DONE = '已完成'
MARKER = '【ATS-309】'
TERMINAL_STATUSES = ('已完成', '已取消')


def find_ats_row(xml, ats_id):
    for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
        if f'<x:v>{ats_id}</x:v>' in rm.group(2):
            return int(rm.group(1))
    raise SystemExit(f'row for {ats_id} not found')


def log_count(name, pattern):
    """Read one integer count from a committed evidence log, or refuse."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(pattern, text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no figure {pattern!r} in {p}')
    return int(m.group(1))


def build_note():
    ut = log_count('01-node-test-impact-ut.log', r'^# pass (\d+)$')
    it = log_count('02-node-test-impact-it.log', r'^# pass (\d+)$')
    mutation = log_count('03-node-test-impact-mutation.log', r'^# pass (\d+)$')
    controls = log_count('05-probe-negative-control.log', r'^controls red: (\d+) / \d+$')
    controls_total = log_count('05-probe-negative-control.log', r'^controls red: \d+ / (\d+)$')
    regression = log_count('06-node-test-ats307-regression.log', r'^# pass (\d+)$')
    return (
        'ATS-309 已交付：追踪图增量关系校验（悬空引用/环/重复边/版本失配，'
        '结构化问题清单并区分本次引入与既有问题）与变更影响评估'
        '（需求内容哈希/链接变更沿图定位 TestCase/Script/Run/Evidence，'
        '受影响测试标 review-required 状态字段，不改测试代码；共享设计锚不越行误伤）。'
        f'实测 {ut}/{ut} UT、{it}/{it} 模块级 API IT（真实 HTTP）、'
        f'变异负控 {mutation}/{mutation}（去标记/漏悬空/断链等变异全部被守卫捕捉）、'
        f'注入负控 {controls}/{controls_total} 变红、ats307 回归 {regression}/{regression}；'
        '证据在 docs/evidence/ATS-309/。'
        '接线边界（如实记录）：server/index.mjs 由泳道 B 独占未改，'
        'createImpactHandler 已导出，集成者按 docs/47 §6 契约挂'
        ' GET /api/impact 与 POST /api/impact/validate、/api/impact/assess；'
        'IT 为模块级 handler 的真实 HTTP 全链，未跑挂载后的 Bridge 进程路由。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-309 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX),
                        help='target workbook (use a COPY for verification; default: docs/WBS.xlsx)')
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')

    zin = zipfile.ZipFile(target)
    parts = {n: zin.read(n) for n in zin.namelist()}
    infos = {i.filename: i for i in zin.infolist()}
    zin.close()

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-309')

    # Do not downgrade a row that a reviewer already moved to a terminal state.
    from wbs_common import cell_text
    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        # Still refresh the note if missing, but keep the status.
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, build_note())
        parts[SHEET2] = xml2.encode('utf-8')
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_DONE)
        xml2 = set_cell_in_row(xml2, rid, 'O', '1', numeric=True)
        xml2 = set_cell_in_row(xml2, rid, 'P', '0', numeric=True)
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, build_note())
        parts[SHEET2] = xml2.encode('utf-8')

    xml1 = parts[SHEET1].decode('utf-8')
    derived = totals(parts)
    xml1 = set_cell_in_row(xml1, 8, 'B', str(derived['completed']), numeric=True)
    xml1 = set_cell_in_row(xml1, 9, 'B', format_rate(derived['completion_rate']), numeric=True)
    xml1 = set_cell_in_row(xml1, 10, 'B', repr(int(derived['sum_remaining'])), numeric=True)
    parts[SHEET1] = xml1.encode('utf-8')

    tmp = target.with_suffix('.xlsx.tmp')
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for name, data in parts.items():
            info = infos[name]
            zi = zipfile.ZipInfo(name, date_time=info.date_time)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = info.external_attr
            zout.writestr(zi, data)
    shutil.copy2(tmp, target)
    tmp.unlink()
    print(f'updated {target}: ATS-309 -> {STATUS_DONE}')


if __name__ == '__main__':
    main()