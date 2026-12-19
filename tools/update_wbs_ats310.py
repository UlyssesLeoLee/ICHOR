"""ATS-310: sync docs/WBS.xlsx 「开发WBS」row for ATS-310.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-310 row changes:
  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 7 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-310 note, marked with 【ATS-310】

NOTE on 状态: 待审核 ("pending review"), NOT 已完成. The transform layer and
the real-Bridge data chain are fully measured, but the acceptance-adjacent
browser items are environment-blocked and recorded honestly in the note:
the React Flow rendering / click interaction / filter usability ST (no
node_modules / no browser in this lane; the component is delivered as an
export with static assertions only). Declaring 已完成 with those unverified
would overclaim.

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (transform UT / real-Bridge IT / mutation
negative controls / component static assertions / the 307+309+312
regression). They are READ from the committed evidence logs so the
workbook cell can never drift from what was actually measured. If a log
is missing or does not carry a figure, the updater REFUSES to write. This
task's evidence carries no checksum log (the integrator recomputes
checksums centrally), so the note quotes no checksum figure.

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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-310'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-310】'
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
    ut = log_count('01-node-test-ats310-lineage-ut.log', r'^# pass (\d+)$')
    it = log_count('02-node-test-ats310-lineage-it.log', r'^# pass (\d+)$')
    mutants = log_count('03-node-test-ats310-mutation.log', r'^# pass (\d+)$')
    ui = log_count('04-node-test-ats310-graphview.log', r'^# pass (\d+)$')
    regression = log_count('05-node-test-ats307-309-312-regression.log', r'^# pass (\d+)$')
    return (
        'ATS-310 血缘图谱视图已交付（GraphView.tsx 与零依赖纯变换层 lineage-graph.mjs 以导出交付、集成者接线）：'
        '（1）Requirement→TestCase→Evidence 三段血缘（@xyflow/react v12），数据全部来自既有只读端点 '
        '/api/traceability——摘要 checks.requirementIndex 为 builder.mjs 的纯加法枚举扩展'
        '（index.mjs 原样转发 checks，一行未改），逐需求 ?requirement=KEY 下钻后纯变换投影；'
        '共享用例/证据按 uid 去重，布局确定性（按类型分列、按 key 排序）。'
        '（2）点击 Requirement 节点联动侧栏显示关联用例与 Evidence（含 sha256 前缀），'
        '并经 onRequirementSelect 回调通知集成者。'
        '（3）孤立节点（无边）显式提示：横幅计数+键列表+节点「⚠ 孤立」徽标；'
        '孤立判定在完整图上先于筛选，筛选洗不掉；实测与「链无用例」的需求集合完全一致。'
        '（4）筛选按类型（需求/用例/证据）与状态（coverage/declaredStatus 并集），'
        '边只在两端都保留时保留，无悬空边。'
        f'实测 {ut}/{ut} 变换 UT、{it}/{it} 真实 Bridge 进程 IT（ATS_DATA_DIR 隔离+freePort，'
        f'摘要枚举→逐需求下钻→投影→孤立/联动/筛选全链）、变异负控 {mutants}/{mutants}'
        '（孤立判定致盲/状态筛选短路/联动丢证据/血缘断边均变红且真实模块保持性质）、'
        f'组件静态断言 {ui}/{ui}、307+309+312 回归 {regression}/{regression}；'
        '证据在 docs/evidence/ATS-310/，设计见 docs/58-ATS310-LINEAGE-GRAPH.md。'
        '未验证（如实记录，故置待审核）：React Flow 浏览器渲染/点击交互/筛选可用性的 ST'
        '（本泳道无 node_modules/浏览器，@xyflow/react 未安装，TSX 未经编译与类型检查，仅静态断言）；'
        '页面内组件 fetch→渲染的端到端（page.tsx 属集成者）。'
        '复现步骤：bash docs/evidence/ATS-310/capture-evidence.sh；'
        '集成者 npm install 后按 docs/58 §4 挂 <GraphView onRequirementSelect={...} />，'
        'npm start（默认端口 ATS_PORT），打开图谱视图核对三类节点与边、点击 Requirement 看侧栏、'
        '核对孤立横幅与筛选。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-310 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-310')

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
    print(f'updated {target}: ATS-310 -> {STATUS_REVIEW}')
    print(f"overview: completed={derived['completed']} rate={derived['completion_rate']:.6f} remaining={derived['sum_remaining']}")


if __name__ == '__main__':
    main()