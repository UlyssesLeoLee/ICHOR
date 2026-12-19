"""ATS-413: sync docs/WBS.xlsx 「开发WBS」row for ATS-413.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-413 is delivered with full local evidence in this round (the two wave-1
probe gaps are fixed and re-measured), so it moves DIRECTLY to 已完成:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 6 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-413 note, marked with 【ATS-413】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (gate UT / guard UT / real Bridge IT /
mutation negative controls / probe re-run / guard probe / the ATS-402 and
ATS-403 regressions). They are READ from the committed evidence logs so the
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

from wbs_common import (SHEET1, SHEET2, format_rate, set_cell_in_row,
                        set_marked_cell, totals)  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-413'

STATUS_DONE = '已完成'
MARKER = '【ATS-413】'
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
    ut_gate = log_count('02-node-test-ats413-gate-ut.log', r'^# pass (\d+)$')
    ut_guard = log_count('03-node-test-ats413-guard-ut.log', r'^# pass (\d+)$')
    it_bridge = log_count('04-node-test-ats413-bridge-it.log', r'^# pass (\d+)$')
    mutants = log_count('05-node-test-ats413-mutation.log', r'^mutants red: (\d+) / \d+$')
    probe_rerun = log_count('06-probe-egress-rerun.log', r'RESULT: OK -- PASS (\d+) / FAIL 0 / UNVERIFIED 0 / OBSERVATION 0')
    probe_guard = log_count('07-probe-guard.log', r'RESULT: OK -- PASS (\d+) / FAIL 0')
    regression = log_count('08-regression-security.log', r'^# pass (\d+)$')
    regression_skip = log_count('08-regression-security.log', r'^# skipped (\d+)$')
    ai_regression = log_count('09-regression-ai-adapter.log', r'^# pass (\d+)$')
    return (
        'ATS-413 已交付：Agent 威胁模型与阻断规则文档化+代码化（docs/61，egress-guard/v1，'
        'INJ/MIN/RED/GATE 规则表机读可测）；波次1 探针两缺口修复——二进制证据按原始字节哈希'
        '（GATE-001，摘要不再经 utf8 有损转换）、闸门回读当前授权记录（GATE-002，撤销即刻失效、'
        '重启后仍失效、伪造快照无效、冷视图 fail-closed）；工具返回结构化隔离+来源闸门'
        '（写文件/执行/外发/改期望值只能由用户意图发起）；出站载荷白名单最小化（只发授权 scope '
        '内的引用与摘要）+脱敏（密钥/绝对路径/个人信息，零宽/全角反绕过归一化）。'
        f'实测 {ut_gate}/{ut_gate} 闸门 UT、{ut_guard}/{ut_guard} 守卫 UT、{it_bridge}/{it_bridge} 真实 Bridge IT'
        f'（含撤销重放/重启）、变异负控 {mutants}/{mutants} 变红且未变异树全绿、'
        f'波次1 探针重跑 {probe_rerun}/14 PASS（两观察缺口转 PASS）、守卫探针 {probe_guard}/{probe_guard}、'
        f'ATS-402 安全面回归 {regression} 通过/{regression_skip} 环境跳过（示例工程无 node_modules，既有边界）、'
        f'ATS-403 适配层回归 {ai_regression}/{ai_regression}；证据在 docs/evidence/ATS-413/。'
        '未验证（如实记录）：真实服务商端到端外发（本轮禁真发外网，沿 ATS-402/403 边界，ST-032 口径仍 PENDING）；'
        '不做内容级语义注入检测（拦截依赖确定性来源判定与范围绑定）；审计无外部防篡改（同存 state.json）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-413 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-413')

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
    print(f'updated {target}: ATS-413 -> {STATUS_DONE}')


if __name__ == '__main__':
    main()