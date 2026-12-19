"""ATS-312: sync docs/WBS.xlsx 「开发WBS」row for ATS-312.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-312 row changes:
  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 6 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-312 note, marked with 【ATS-312】

NOTE on 状态: 待审核 ("pending review"), NOT 已完成. The server-side matrix,
the reconciliation and the exports are fully measured, but two acceptance-
adjacent items are environment-blocked and recorded honestly in the note:
the matrix UI's browser ST (no node_modules / no browser in this lane; the
component is delivered as an export with static assertions only) and the
real-Bridge end-to-end (the handler is delivered as an export; the
integrator owns server/index.mjs and page.tsx). Declaring 已完成 with those
unverified would overclaim.

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (matrix UT / module-level IT / mutation
negative controls / UI static assertions / the 307+309 regression). They
are READ from the committed evidence logs so the workbook cell can never
drift from what was actually measured. If a log is missing or does not
carry a figure, the updater REFUSES to write. This task's evidence carries
no checksum log (the integrator recomputes checksums centrally), so the
note quotes no checksum figure.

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

from wbs_common import (SHEET1, SHEET2, cell_text, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-312'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-312】'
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
    ut = log_count('01-node-test-ats312-coverage-ut.log', r'^# pass (\d+)$')
    it = log_count('02-node-test-ats312-coverage-it.log', r'^# pass (\d+)$')
    mutants = log_count('03-node-test-ats312-mutation.log', r'^# pass (\d+)$')
    ui = log_count('04-node-test-ats312-ui.log', r'^# pass (\d+)$')
    regression = log_count('05-node-test-ats307-309-regression.log', r'^# pass (\d+)$')
    return (
        'ATS-312 覆盖矩阵与报表导出已交付（coverage.mjs 与 CoverageMatrix.tsx 以导出交付、集成者接线）：'
        '（1）按需求三态——覆盖=有关联测试且最近运行通过；未验证=无运行或环境阻断'
        '（结果 unknown 不计为通过）；失败=最近运行失败（失败优先，不被并列通过掩盖）；'
        '「最近」按 run 的 startedAt/finishedAt 排序，并列最大时间戳全组聚合，'
        'transcript 无时钟排在带时间戳运行之后；每行带用例明细与 307 的 bestCoverage 对照。'
        '（2）总数能复算——reconcileCoverage 从明细独立重推每行判定与总数，'
        '对账结果是矩阵一等字段，对不上账逐条指名（bucket-mismatch/total-mismatch）。'
        '（3）报表导出——机读 JSON+人读 CSV（一行一个需求-用例对，RFC4180）/MD；'
        '导出走信封（content 为文件精确字节，前端只做 Blob 落盘，一个方言）。'
        '（4）UI——三态矩阵表/对账徽标（不一致显式变红）/UT-IT-ST 级别表/判定筛选/导出按钮；'
        '只读、样式内联、无端口字面量。'
        f'实测 {ut}/{ut} 矩阵 UT、{it}/{it} 模块级真实 HTTP IT（token 闸门→handler→导出全链，'
        f'CSV 明细行数与总数复算一致）、变异负控 {mutants}/{mutants}'
        '（总数不可复算/失败计为覆盖/最近排序破坏/对账短路/unknown 计为通过均变红且真实模块保持性质）、'
        f'UI 静态断言 {ui}/{ui}、307+309 回归 {regression}/{regression}；'
        '证据在 docs/evidence/ATS-312/，设计见 docs/57-ATS312-COVERAGE-MATRIX.md。'
        '未验证（如实记录，故置待审核）：矩阵 UI 的浏览器渲染 ST（本泳道无 node_modules/浏览器，'
        'TSX 未经编译与类型检查，仅静态断言）；handler 挂载后的真实 Bridge 端到端'
        '（server/index.mjs 与 page.tsx 属集成者）。'
        '复现步骤：bash tools/ats312-probes/collect-evidence.sh；'
        '集成者按 docs/57 §6/§7 挂 createCoverageHandler 与 <CoverageMatrix /> 后 '
        'npm start（默认端口 ATS_PORT），打开矩阵页核对三态计数与对账徽标并导出三种格式。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-312 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-312')

    # Do not downgrade a row that a reviewer already moved to a terminal state.
    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        # Still refresh the note if missing, but keep the status.
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, build_note())
        parts[SHEET2] = xml2.encode('utf-8')
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_REVIEW)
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
    print(f'updated {target}: ATS-312 -> {STATUS_REVIEW}')
    print(f"overview: completed={derived['completed']} rate={derived['completion_rate']:.6f} remaining={derived['sum_remaining']}")


if __name__ == '__main__':
    main()