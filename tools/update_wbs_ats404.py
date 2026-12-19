"""ATS-404: sync docs/WBS.xlsx 「开发WBS」row for ATS-404.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-404 is delivered with full measured evidence in this round, so it moves
DIRECTLY to 已完成:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 6 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-404 note, marked with 【ATS-404】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (planner UT / full-chain IT / mutation
negative controls / the ATS-401+403 regression). They are READ from the
committed evidence logs so the workbook cell can never drift from what was
actually measured. If a log is missing or does not carry a figure, the
updater REFUSES to write. This task's evidence carries no checksum log
(the integrator recomputes checksums centrally), so the note quotes no
checksum figure.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical (the marked cell is replaced, and
N/O/P already hold the target values). The 总览 cached totals are DERIVED from
the sheet via wbs_common.totals(), so running this updater before or after any
other update_wbs_*.py yields the same 总览 -- the coexistence invariant.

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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-404'

STATUS_DONE = '已完成'
MARKER = '【ATS-404】'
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
    ut = log_count('01-planner-ut.log', r'^# pass (\d+)$')
    it = log_count('02-planner-it.log', r'^# pass (\d+)$')
    mutants = log_count('03-planner-mutation.log', r'^# pass (\d+)$')
    regression = log_count('04-regression-ats401-403.log', r'^# pass (\d+)$')
    return (
        'ATS-404 已交付：Planner 服务（test-intent/v1）——需求文本拆解为结构化 TestIntent'
        '（标题/前置/步骤意图/边界条件/负向用例），每个元素引用原始需求证据'
        '（requirementId+原文子串+可复算 SHA-256），漏标/越界/篡改摘要分别报 '
        'PLANNER_EVIDENCE_REQUIRED/NOT_FOUND/DIGEST_MISMATCH，不静默补造；'
        'executable=false 硬标记且意图冻结，executeTestIntent 无条件拒绝'
        '（PLANNER_INTENT_NOT_EXECUTABLE），落地必须经 handoffForGenerator 的'
        '审批交接（审批绑定意图 id+实质摘要，仍不执行）；模型调用复用 ATS-403 '
        'provider 抽象与回退链，默认本地确定性 provider（零 I/O 零网络，实测 fetch '
        '未被调用），注入 createAiProvider 走真实协议翻译（openai-chat 与 '
        'anthropic-messages 均实测）；Planner 不写任何文件（工作区逐字节不变实测）。'
        f'实测 {ut}/{ut} UT、{it}/{it} 全链 IT（回环假端点，freePort 无端口字面量）、'
        f'变异负控 {mutants}/{mutants} 变红（可直接执行/放行可执行标记/缺证据/篡改摘要）'
        f'且未变异树全绿、ATS-401+403 回归 {regression}/{regression}；'
        '证据在 docs/evidence/ATS-404/。'
        '未验证（如实记录）：未用真实模型服务与真实凭据端到端验证（本地确定性拆解是'
        '语法级规则，不声称语义理解）；不生成脚本、不执行、不落盘；未挂 Bridge 路由'
        '（不改 server/index.mjs，模块级 API 即交付面，接线属集成者）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-404 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-404')

    # Do not downgrade a row that a reviewer already moved to a terminal state.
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
    print(f'updated {target}: ATS-404 -> {STATUS_DONE}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()