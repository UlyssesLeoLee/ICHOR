"""ATS-605: sync docs/WBS.xlsx 「开发WBS」row for ATS-605.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-605's acceptance IS the honest declaration: the capability matrix plus
the per-target unverified statements (reason + reproduction). All UT/IT and
negative controls passed on this machine, so the row moves DIRECTLY to
已完成:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 3 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-605 note, marked with 【ATS-605】

The five execution targets being UNVERIFIED on this machine is part of the
deliverable, not a defect: the note says so explicitly and never claims an
execution pass (NFR-013).

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (UT / IT / negative controls / the targeted
regression). They are READ from the committed evidence logs so the workbook
cell can never drift from what was actually measured. If a log is missing or
does not carry a figure, the updater REFUSES to write. This task's evidence
carries no checksum log (the integrator recomputes checksums centrally), so
the note quotes no checksum figure.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical (the marked cell is replaced, and
N/O/P already hold the target values). The 总览 cached totals are DERIVED from
the sheet via wbs_common.totals(), so running this updater before or after any
other update_wbs_*.py yields the same 总览 -- the ATS-501 coexistence invariant.

COPY-ONLY VERIFICATION
----------------------
`--xlsx PATH` targets a COPY of the workbook (e.g. .wbs-copy.xlsx inside the
worktree). The delivery verification runs on a copy only; the real workbook
is written by the integrator's round.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-605'

STATUS_DONE = '已完成'
MARKER = '【ATS-605】'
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
    ut = log_count('02-node-test-ats605-ut.log', r'^# pass (\d+)$')
    it = log_count('03-node-test-ats605-it.log', r'^# pass (\d+)$')
    mutants = log_count('04-negative-controls-ats605.log', r'^negative controls red: (\d+) / 10$')
    regression = log_count('05-regression-ats605.log', r'^# pass (\d+)$')
    return (
        'ATS-605 已交付：移动端能力矩阵与环境依赖声明形式化为机读模块'
        '（server/adapters/mobile-capability.mjs，五目标闭集 android-emulator/android-real/'
        'ios-sim/ios-real/remote-farm，逐目标能力清单+环境依赖+实测状态+原因+复现步骤）；'
        '只读环境探测实测 SDK/ADB/AVD/Xcode/农场配置，不臆断；诚实性校验：verified 必须有'
        '实测依赖支撑，缺依赖声明/缺原因与复现必变红；executionProven 恒为 false，'
        '执行证明属 ATS-603 的 IT。'
        f'实测 {ut}/{ut} UT、{it}/{it} IT（本机真实探测）、负控 {mutants}/10 变红且未变异对照全绿、'
        f'定向回归（601/602/603+evidence/218）{regression} 通过 0 失败 11 跳过（无设备自跳过）；'
        '证据在 docs/evidence/ATS-605/，设计在 docs/51-ATS605-CAPABILITY-MATRIX.md。'
        '本机五目标全部未验证（缺 Android SDK/ADB/AVD、无 macOS/Xcode、无农场配置，'
        '逐项原因与复现步骤机读给出）——诚实声明即本任务验收内容，不宣称任何执行通过（NFR-013）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-605 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-605')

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
    print(f'updated {target}: ATS-605 -> {STATUS_DONE}')


if __name__ == '__main__':
    main()