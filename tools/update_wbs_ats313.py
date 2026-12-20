"""ATS-313: sync docs/WBS.xlsx 「开发WBS」row for ATS-313.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats218.py: the sheet XML is patched in place
and the zip is rewritten with every other part byte-identical.

ATS-313 row changes:
  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 4 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-313 note, marked with 【ATS-313】

STATUS: 待审核, NOT 已完成
--------------------------
The model/view tests and the injected-defect negative controls are measured
here, but the real-browser ST and the Next static export are NOT: this work-
tree has no node_modules and the W4 discipline forbids a full build in a
lane. The unverified items and their reproduction steps are written into
column T. A reviewer may later pass --status 已完成; a rerun never downgrades
a terminal state.

FIGURES ARE READ FROM COMMITTED EVIDENCE LOGS
---------------------------------------------
The note quotes the pass counts from docs/evidence/ATS-313/01-*.log,
02-*.log and the red/green count from 04-*.log. If a log is missing or does
not carry the figure, the updater REFUSES to write -- a note it cannot back
up must not enter the workbook. No figure is re-typed here.

IDEMPOTENT & COPY-ONLY VERIFICATION
-----------------------------------
A re-run leaves the marked cell and the row unchanged. 总览 totals are
DERIVED from the sheet via wbs_common.totals(), so any updater order yields
the same 总览. `--xlsx PATH` targets a COPY; the real workbook is written by
the integrator only.
"""
import argparse
import re
import shutil
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, cell_text, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-313'

STATUS_REVIEW = '待审核'
STATUS_DONE = '已完成'
TERMINAL_STATUSES = ('已完成', '已取消')
MARKER = '【ATS-313】'


def find_ats_row(xml, ats_id):
    for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
        if f'<x:v>{ats_id}</x:v>' in rm.group(2):
            return int(rm.group(1))
    raise SystemExit(f'row for {ats_id} not found')


def log_count(name, pattern):
    """Read one integer from a committed evidence log, or refuse."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(pattern, text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no figure {pattern!r} in {p}')
    return int(m.group(1))


def figures():
    """The three measured numbers, all derived from committed logs."""
    ut_pass = log_count('01-node-test-ats313.log', r'^# pass (\d+)$')
    ut_fail = log_count('01-node-test-ats313.log', r'^# fail (\d+)$')
    ats111_pass = log_count('02-ats111-regression.log', r'^# pass (\d+)$')
    ats111_fail = log_count('02-ats111-regression.log', r'^# fail (\d+)$')
    nc_log = EVIDENCE / '04-mutation.log'
    if not nc_log.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {nc_log}')
    m = re.search(r'^RESULT: (\d+)/(\d+)$',
                  nc_log.read_text(encoding='utf-8', errors='replace'), re.M)
    if not m:
        raise SystemExit(f'refusing to write: no RESULT figure in {nc_log}')
    nc_pass, nc_total = int(m.group(1)), int(m.group(2))
    if ut_fail or ats111_fail or nc_pass != nc_total:
        raise SystemExit('refusing to write: the evidence logs are not all green')
    return {'ut': ut_pass, 'ats111': ats111_pass, 'mutants': nc_pass}


def build_note(f):
    return (
        'ATS-313 已交付：统一工作台信息架构（三分区七入口，可见分区标题与独立数据标记）、'
        '单一查询驱动导航与工作台条目过滤、搜索结果独立词表（不冒充 ATS-111 四态，'
        '加载/失败/取消/无项目时搜索注解让位）、焦点顺序与可见状态一致（分区标题不占 Tab 位，'
        'Ctrl+P 仍落到同一搜索框），切 tab 保留上下文且七个入口均有落点与兜底提示。'
        f'实测 ATS-313 定向 UT/VT {f["ut"]}/{f["ut"]}、ATS-111 既有回归 {f["ats111"]}/{f["ats111"]}、'
        f'注入缺陷负控 {f["mutants"]}/{f["mutants"]} 红/绿成对；证据在 docs/evidence/ATS-313/。'
        '未验证（如实记录）：真实浏览器 ST 与 Next 静态导出未跑（本 worktree 无 node_modules，'
        'W4 纪律禁止泳道跑全量构建）；复现：安装 apps/studio 依赖后构建静态导出，'
        '按 tools/ats111-probes/st-ats111.mjs 的方式在真实 Chromium + Bridge 下'
        '逐项验证 Ctrl+P、分区标记、搜索过滤与结果/空态；屏幕阅读器实机与窄屏手测未做。'
        '状态为待审核 100%，不写已完成。'
    )


def row_signature(xlsx):
    zin = zipfile.ZipFile(xlsx)
    xml = zin.read(SHEET2).decode('utf-8')
    zin.close()
    rid = find_ats_row(xml, 'ATS-313')
    return tuple(cell_text(xml, rid, c) for c in ('N', 'O', 'P', 'T'))


def patch_workbook(status, note, target):
    zin = zipfile.ZipFile(target)
    parts = {n: zin.read(n) for n in zin.namelist()}
    infos = {i.filename: i for i in zin.infolist()}
    zin.close()

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-313')
    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        # Never downgrade a reviewer-accepted row; still refresh the note.
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', status)
        xml2 = set_cell_in_row(xml2, rid, 'O', '1', numeric=True)
        xml2 = set_cell_in_row(xml2, rid, 'P', '0', numeric=True)
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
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
    return rid


def verify(target, f):
    """Read the row back with stdlib zipfile; no openpyxl needed."""
    zin = zipfile.ZipFile(target)
    xml = zin.read(SHEET2).decode('utf-8')
    zin.close()
    rid = find_ats_row(xml, 'ATS-313')
    status = cell_text(xml, rid, 'N')
    rate = cell_text(xml, rid, 'O')
    remain = cell_text(xml, rid, 'P')
    note = cell_text(xml, rid, 'T')
    assert status in (STATUS_REVIEW, STATUS_DONE), f'ATS-313 status is {status!r}'
    assert rate == '1' and remain == '0', f'ATS-313 rate/remaining is {rate}/{remain}'
    assert note.count(MARKER) == 1, f'ATS-313 note has {note.count(MARKER)} markers'
    for needle in (f'{f["ut"]}/{f["ut"]}', f'{f["ats111"]}/{f["ats111"]}',
                   f'{f["mutants"]}/{f["mutants"]}', '真实浏览器 ST 与 Next 静态导出未跑'):
        assert needle in note, f'the ATS-313 note is missing {needle!r}'
    print(f'verify: ATS-313 row {rid} 状态={status} 完成率={rate} 剩余人日={remain} marker×{note.count(MARKER)}')


def main(argv=None):
    ap = argparse.ArgumentParser(description='sync the ATS-313 row of the WBS workbook')
    ap.add_argument('--xlsx', default=str(XLSX),
                    help='target workbook (use a COPY for verification)')
    ap.add_argument('--status', default=STATUS_REVIEW, choices=(STATUS_REVIEW, STATUS_DONE))
    ap.add_argument('--verify-only', action='store_true')
    args = ap.parse_args(argv)

    f = figures()
    note = build_note(f)
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    if args.verify_only:
        verify(target, f)
        return 0

    before = row_signature(target)
    rid = patch_workbook(args.status, note, target)
    after = row_signature(target)
    print(f'updated {target}: ATS-313 row {rid} -> {args.status}')
    if before == after:
        print('IDEMPOTENT: row ATS-313 unchanged')
    verify(target, f)


if __name__ == '__main__':
    main()
