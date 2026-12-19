"""ATS-411: sync docs/WBS.xlsx 「开发WBS」row for ATS-411.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-411 row changes:
  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 5 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-411 note, marked with 【ATS-411】

NOTE on 状态: 待审核 ("pending review"), NOT 已完成. The module-level chain is
fully measured, but two acceptance-adjacent items are environment-blocked and
recorded honestly in the note: the component-level browser ST (no browser
environment / no node_modules in this lane) and the real-Bridge end-to-end
(the routes are delivered as exports; lane B owns server/index.mjs and
page.tsx). Declaring 已完成 with those unverified would overclaim.

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (confidence UT / verdict UT / module-level
IT / panel static assertions / mutation negative controls / the ATS-410
triage regression). They are READ from the committed evidence logs so the
workbook cell can never drift from what was actually measured. If a log is
missing or does not carry a figure, the updater REFUSES to write. This task's
evidence carries no checksum log (the integrator recomputes checksums
centrally), so the note quotes no checksum figure.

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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-411'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-411】'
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
    ut_conf = log_count('01-node-test-ats411-confidence-ut.log', r'^# pass (\d+)$')
    ut_verdict = log_count('02-node-test-ats411-verdict-ut.log', r'^# pass (\d+)$')
    it = log_count('03-node-test-ats411-it.log', r'^# pass (\d+)$')
    panel = log_count('04-node-test-ats411-panel.log', r'^# pass (\d+)$')
    mutants = log_count('05-node-test-ats411-mutation.log', r'^# pass (\d+)$')
    regression = log_count('06-regression-triage.log', r'^# pass (\d+)$')
    return (
        'ATS-411 诊断工作台已交付（diagnosis/v1，组件与 handler 以导出交付、集成者接线）：'
        '（1）结构化置信度——五因子加权（triage 基础置信度/证据充分度/可疑变更匹配度/'
        '历史 flaky 稳定性/证据完整性），权重和恒为 1，每因子带权重、取值与理由，'
        '分值可由读者重算；分级 high>=0.8 / medium>=0.5 / low；不改写 Triage 分类。'
        '（2）人工定性状态机——pending→误报/复现/需开发修复（封闭集合），'
        '改判须为不同定性态、撤销回 pending，非法迁移一律拒绝；'
        '每次定性带操作者、时间、理由、证据引用（范围校验复用 triageScope）。'
        '（3）审计留痕——当前定性=审计日志的重放，先追加成功才生效，追加失败状态不变；'
        '撤销/改判不删旧条目，重启重放同一日志得同一状态（IT 实测）。'
        '（4）不自动改期望值——三层守护：内核零写入路径（静态检查）、'
        '期望值载荷字段一律拒绝（DIAGNOSIS_EXPECTED_WRITE_FORBIDDEN）、'
        '全链后状态文件与测试脚本逐字节不变（IT 实测）。'
        f'实测 {ut_conf}/{ut_conf} 置信度 UT、{ut_verdict}/{ut_verdict} 定性/审计 UT、'
        f'{it}/{it} 模块级全链 IT（真实 HTTP+JSONL 审计落盘）、'
        f'{panel}/{panel} 组件静态断言与内核边界（含负控）、'
        f'变异负控 {mutants}/{mutants}（删期望值闸/删审计追加/删非法迁移闸均变红）、'
        f'ATS-410 triage 回归 {regression}/{regression}；'
        '证据在 docs/evidence/ATS-411/，设计见 docs/50-ATS411-DIAGNOSIS.md。'
        '未验证（如实记录，故置待审核）：组件级浏览器 ST（本泳道无浏览器环境、'
        '仓库无 node_modules，组件只交付静态断言，TSX 未经编译/类型检查）；'
        '真实 Bridge 端到端（路由未挂载，server/index.mjs 与 page.tsx 属泳道 B）。'
        '复现步骤：bash docs/evidence/ATS-411/capture-evidence.sh；'
        '集成者按 docs/50 §6 接线后 npm start（默认端口 ATS_PORT），'
        '打开运行详情→诊断面板→填操作者/理由→点三态按钮→核对审计历史。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-411 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-411')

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
    print(f'updated {target}: ATS-411 -> {STATUS_REVIEW}')
    print(f"overview: completed={derived['completed']} rate={derived['completion_rate']:.6f} remaining={derived['sum_remaining']}")


if __name__ == '__main__':
    main()