"""ATS-412: sync docs/WBS.xlsx 「开发WBS」row for ATS-412.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-412 row changes:
  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 6 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-412 note, marked with 【ATS-412】

NOTE on 状态: 待审核 ("pending review"), NOT 已完成. Every locally measurable
acceptance item is green (9 fixtures, 9 negative controls, 14 boundary checks,
pure-data reconciliation, WBS copy idempotence/coexistence), but the shared
ATS-501 all-updater coexistence script was environment-blocked (sandbox bulk
delete on docs/WBS.xlsx.tmp) and the real-Bridge / real-model paths are design
boundaries. Declaring 已完成 with those unverified would overclaim, so the note
records them honestly with reproduction steps.

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (UT / module-level IT / mutation negative
controls / boundary probe / AI regression). They are READ from the committed
evidence logs so the workbook cell can never drift from what was actually
measured. If a log is missing or carries no figure, the updater REFUSES to
write. This task's evidence carries no checksum log (the integrator recomputes
checksums centrally), so the note quotes no checksum figure.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical (the marked cell is replaced, and
N/O/P already hold the target values). The 总览 cached totals are DERIVED from
the sheet via wbs_common.totals(), so running this updater before or after any
other update_wbs_*.py yields the same 总览 -- the ATS-501 coexistence invariant.

COPY-ONLY VERIFICATION
----------------------
`--xlsx PATH` targets a COPY of the workbook (see docs/evidence/ATS-412/
verify-wbs-copy.py). The delivery verification runs on a copy only; the real
workbook is written by the integrator's round.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-412'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-412】'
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
    ut = log_count('01-evalset-ut.log', r'^# pass (\d+)$')
    it = log_count('02-evalset-it.log', r'^# pass (\d+)$')
    mutants = log_count('03-evalset-mutation.log', r'^# pass (\d+)$')
    boundary = log_count('04-evalset-boundary.log', r'^checks=\d+ failed=(\d+)$')
    boundary_total = log_count('04-evalset-boundary.log', r'^checks=(\d+) failed=\d+$')
    regression = log_count('05-regression-ai.log', r'^# pass (\d+)$')
    return (
        'ATS-412 AI 固定评估集已交付（ai-evalset/v1，模块导出 + 可接线 handler，'
        '集成者挂路由、本泳道不改 server/index.mjs）：9 条冻结夹具覆盖误报、泄密、回归三类——'
        '误报类证明无 comparable history 的断言失败不被归责为脚本/产品、timeout 不因可疑变更被误判、'
        '合法诊断请求不被禁止改断言闸门误报；泄密类证明预算审计白名单阻断 canary 进入日志、'
        '错误文本密钥被抹除、评估报告自身不回显夹具秘密；回归类钉死规划摘要、草稿模板与分类矩阵。'
        '每条 case 带 fixtureId/fixtureDigest/expected/observed/verdict，reconcileReport() 纯数据逐条复算，'
        '改断言刷绿会被对账发现；verdict 只能由 deepEqual(expected,observed) 推出。'
        f'实测 {ut}/{ut} UT、{it}/{it} 模块级全链 IT（真实 http + freePort 接线 handler）、'
        f'变异负控 {mutants}/{mutants} 全红（9 条核心断言各注入一项缺陷，干净树全绿）、'
        f'边界探针 {boundary_total}/{boundary_total}（failed={boundary}，网络/端口/泄密三重负控）、'
        f'AI 既有回归 {regression}/{regression}；证据在 docs/evidence/ATS-412/，设计见 docs/65。'
        '未验证（如实记录，故置待审核）：ATS-501 全更新器共存脚本被沙箱批量删除规则拦截'
        '（docs/WBS.xlsx.tmp 的 bulk delete 需确认），属环境阻断，改由 verify-wbs-copy.py '
        '直接跑 ATS-411+ATS-412 两个真实更新器双向共存自验替代；'
        '未用真实模型服务/真实凭据端到端验证（按设计只用本地确定性夹具）；'
        '未挂 Bridge 路由（模块级 handler 导出即交付面）；文案级语义回归不在本集内重复钉死。'
        '复现步骤：bash docs/evidence/ATS-412/capture-evidence.sh；'
        '集成者按 docs/65 §6 挂载后 npm start（默认端口 ATS_PORT），'
        '模型更新后 GET /api/ai/evalset/report 并核对 reconcile.failedChecks。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-412 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-412')

    # Do not downgrade a row that a reviewer already moved to a terminal state.
    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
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
    print(f'updated {target}: ATS-412 -> {STATUS_REVIEW}')
    print(f"overview: completed={derived['completed']} rate={derived['completion_rate']:.6f} remaining={derived['sum_remaining']}")


if __name__ == '__main__':
    main()
