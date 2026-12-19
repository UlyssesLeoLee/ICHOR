"""ATS-414: sync docs/WBS.xlsx 「开发WBS」row for ATS-414.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-414 is delivered with full measured evidence in this round, so it moves
DIRECTLY to 已完成:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 4 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-414 note, marked with 【ATS-414】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (budget UT / full-chain IT / mutation
negative controls / the ATS-401+403+404 regression). They are READ from the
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-414'

STATUS_DONE = '已完成'
MARKER = '【ATS-414】'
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
    ut = log_count('01-budget-ut.log', r'^# pass (\d+)$')
    it = log_count('02-budget-it.log', r'^# pass (\d+)$')
    mutants = log_count('03-budget-mutation.log', r'^# pass (\d+)$')
    regression = log_count('04-regression-ats401-403-404.log', r'^# pass (\d+)$')
    return (
        'ATS-414 已交付：模型额度/Token 预算与审计（ai-budget/v1）——按 AgentRun 记账'
        '（token 用量、费用估算、模型/提供方、时间戳），无 agentRunId 的用量被拒绝'
        '（不存在匿名账）；预算闸门前置：每 AgentRun 与全局的 token/费用上限，'
        '达限额即中止（结构化 AI_BUDGET_EXCEEDED，并入 ATS-403 错误分类与状态表，'
        '429、不可回退），超限后 provider 实测未被调用，拒绝本身落 budget.exceeded '
        '审计事件；AbortSignal 可中断（调用前/等待中均实测，AI_RUN_ABORTED 499，'
        '中断不记成功用量）；审计 JSONL 落盘且按字段白名单构造——调用方 extras'
        '（含密钥）构造上写不进日志（实测+变异负控）；进程重启重放审计文件，'
        '按 AgentRun 查询仍完整；查询面 queryRun/listRuns + 可接线 handler 导出'
        '（GET /api/ai/budget/contract|runs|runs/{agentRunId}，集成者挂路由，'
        '本泳道不改 server/index.mjs）；token 估算 ceil(chars/4)、费用按价目表估算'
        '（无价目记 0 并标 priced:false，不冒充计费）。'
        f'实测 {ut}/{ut} UT、{it}/{it} 全链 IT（真实落盘+真实 http 接线 handler，'
        f'freePort 无端口字面量）、变异负控 {mutants}/{mutants} 变红'
        '（超限不中止/匿名账/密钥进日志/忽略 abort/查询混账）且未变异树全绿、'
        f'ATS-401+403+404 回归 {regression}/{regression}；证据在 docs/evidence/ATS-414/。'
        '未验证（如实记录）：未用真实模型服务与真实凭据端到端验证（mock transport）；'
        '费用是估算非真实计费对账；token 估算非各提供商真实 tokenizer；'
        '中断是等待层面的，已发出的 HTTP 请求取消由传输层负责；'
        '未挂 Bridge 路由（模块级 API+handler 导出即交付面）；'
        '跨进程并发写同一审计文件无锁（单 Bridge 进程口径，同 ATS-207）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-414 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-414')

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
    print(f'updated {target}: ATS-414 -> {STATUS_DONE}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()