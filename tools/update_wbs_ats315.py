"""ATS-315: sync docs/WBS.xlsx 「开发WBS」row for ATS-315.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats218.py: the sheet XML is patched in place
and the zip is rewritten with every other part byte-identical.

ATS-315's three acceptance facts are all measured in this round (whitelist
-only write-back, verbatim comment/unknown-code fidelity, mandatory human
review), so the row moves to 已完成:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 8 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-315 note, marked with 【ATS-315】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (write-back UT / module-level HTTP IT /
mutation negative controls / the ATS-314 regression). They are READ from
the committed evidence logs so the workbook cell can never drift from
what was actually measured. If a log is missing or does not carry a
figure, the updater REFUSES to write. This task's evidence carries no
checksum log (the integrator recomputes checksums centrally).

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical. The 总览 cached totals are
DERIVED from the sheet via wbs_common.totals(), so running this updater
before or after any other update_wbs_*.py yields the same 总览.

COPY-ONLY VERIFICATION
----------------------
`--xlsx PATH` targets a COPY of the workbook. The delivery verification
runs on a copy only; the real workbook is written by the integrator.
"""
import argparse
import re
import shutil
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, cell_text, format_rate,
                        set_cell_in_row, set_marked_cell, totals)  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-315'

STATUS_DONE = '已完成'
MARKER = '【ATS-315】'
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
    ut = log_count('01-node-test-ats315-ut.log', r'^# pass (\d+)$')
    it = log_count('02-node-test-ats315-it.log', r'^# pass (\d+)$')
    mutants = log_count('03-node-test-ats315-mutation.log', r'^# pass (\d+)$')
    regression = log_count('04-node-test-ats314-regression.log', r'^# pass (\d+)$')
    return (
        'ATS-315 已交付：受控图形步骤改动→Diff→编译校验→人工审查→应用的最小闭环'
        '（server/edit/writeback.mjs；update/remove/insert/move 四种结构化 patch，'
        '仅白名单受控步骤可反写，白名单外结构化拒绝不静默跳过；'
        '只替换声明区间、其余字节逐字保留（注释/空行/未知语句/CRLF），往返保真断言兜底；'
        '往返/结构/步骤锚点完整性/Node 可解析性四道校验失败即拒绝产出，'
        'TS 专有语法如实记 not-applicable 由结构闸承担；'
        '提案只读（diff+一次性 token 绑定项目/文件/baseHash/afterHash），'
        '确认先消费 token 再经 ATS-112 原子写，未确认/复用/过期/陈旧一律拒绝）。'
        f'实测 {ut}/{ut} 反写 UT、{it}/{it} 模块级真实 HTTP 全链 IT、'
        f'变异负控 {mutants}/{mutants}（含白名单外反写/注释丢失/未确认写盘/编译校验绕过必须变红）、'
        f'ATS-314 只读回归 {regression}/{regression}；证据在 docs/evidence/ATS-315/。'
        '边界（如实记录）：server/index.mjs 未改（泳道独占），createWritebackHandler 已导出、'
        '由集成者按 docs/59 §7 挂路由，挂载后的 Bridge 进程路由与浏览器 ST 未实测；'
        '分组删除/断言与分组插入/跨嵌套移动不支持（结构化拒绝）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-315 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-315')

    # Do not downgrade a row that a reviewer already moved to a terminal state.
    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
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
    print(f'updated {target}: ATS-315 -> {STATUS_DONE}')


if __name__ == '__main__':
    main()