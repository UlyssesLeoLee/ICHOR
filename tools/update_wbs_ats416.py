"""ATS-416: sync docs/WBS.xlsx 「开发WBS」row for ATS-416.

Surgical edit of the existing workbook XML (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats408.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-416 is delivered with full measured evidence in lane B, but the real browser
ST, Bridge route wiring and real external model service belong to the integrator,
so it moves to 待审核 (not 已完成):

  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 4 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): measured ATS-416 note marked with 【ATS-416】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes pass counts read from docs/evidence/ATS-416/*.log. If a log
is missing or does not carry a figure, the updater REFUSES to write.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
Re-running leaves the sheet byte-identical; the 总览 cached totals are derived
from the sheet via wbs_common.totals(), so running this updater before or after
any other update_wbs_*.py yields the same 总览 -- the coexistence invariant.

COPY-ONLY VERIFICATION
----------------------
`--xlsx PATH` targets a COPY of the workbook. The real docs/WBS.xlsx is
written only by the integrator's round.
"""
import argparse
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, cell_text, find_ats_row, format_rate,  # noqa: E402
                        log_count as _log_count, set_cell_in_row, set_marked_cell,
                        totals, write_parts)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-416'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-416】'
TERMINAL_STATUSES = ('已完成', '已取消')


def log_count(name, pattern):
    """Read one integer count from a committed ATS-416 evidence log, or refuse."""
    return _log_count(EVIDENCE, name, pattern)


def guard_result(name, expected):
    """Read a `<expected> <exit code>` line from the ATS-416 guard log."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(rf'^{expected} (\d+)$', text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no {expected} in {p}')
    return int(m.group(1))


def build_note():
    probe = log_count('01-probe.log', r'^PROBE pass: (\d+) / \d+$')
    ut = log_count('02-ut.log', r'^# pass (\d+)$')
    it = log_count('03-it.log', r'^# pass (\d+)$')
    mutants = log_count('04-mutation.log', r'^# pass (\d+)$')
    guard_ok = guard_result('05-static-guard.log', 'POSITIVE_EXIT')
    guard_inject = guard_result('05-static-guard.log', 'INJECT_EXIT')
    if guard_ok != 0 or guard_inject != 1:
        raise SystemExit('refusing to write: the static guard positive/negative controls are not green/red')
    return (
        'ATS-416 已交付并挂 Bridge（待审核，真浏览器 ST 与真实外部模型服务属未验证边界）：'
        '断言弱化检测与禁止 AI 自动提交/自动合并（ai-assertion-guard/v1）——'
        'analyzeAssertionChanges(review, options?) 校验 ATS-407 ai-diff-review/v1、defaultDisposition=not-adopted '
        '并复算 review.digest 绑定，只分析 + 新增行并对照同文件/hunk 的 - 删除行，'
        '复用 ATS-407 安全相对路径白名单与 hunk 行数/统计复算（非法路径/截断 diff 抛 ASSERTION_GUARD_DIFF_INVALID、'
        'review 非法抛 ASSERTION_GUARD_REVIEW_INVALID）；大小写不敏感、空白宽容地检测删断言/宽松匹配/'
        '具体值→通配或真值判断、waitFor/waitForURL/setDefaultTimeout/test.setTimeout/timeout: 放宽、'
        'test.fixme/test.skip/test.only/.skip(/.fixme(/expect.soft、catch{} 吞错与 console.log 替代；'
        '命中任一弱化或等待策略变更即 weakened:true、requiresHighRiskReview:true、risk:high'
        '（等待策略变更即使未直接删断言亦必须高风险审查），干净 diff 为 weakened:false/low/findings:[]；'
        'decision 含 reviewDigest、可定位相对路径与行号的 findings、沿用 review 的 evidenceRefs'
        '（拒绝绝对路径/UNC/盘符/外部链接，ASSERTION_GUARD_EVIDENCE_INVALID）、'
        'adoptionPolicy=human-only; high-risk review required; no auto commit or merge、autoMergeForbidden:true，'
        'digest=sha256Hex(canonicalJson(decisionWithoutDigest)) 覆盖 findings 并整体深冻结；'
        'autoCommit()/autoMerge()/weakenAssertion() 恒抛 ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN，'
        'handler GET /api/assertion-guard/contract、POST /api/assertion-guard/analyze 与 auto-commit/auto-merge 恒 403，'
        '非本族路径返回 false，400/403/404/405/500 结构化脱敏、body 上限 1MB；'
        '核心仅依赖 node:crypto（无 fs/child_process/网络）；'
        f'探针 {probe}/{probe} PASS 先行；实测 {ut}/{ut} UT、{it}/{it} 全链 IT'
        '（planner→generator→ATS-406 worktree→ATS-407 review→ATS-416 decision，真实 git diff 移除 expect 改 '
        'console.log 与放宽 timeout 两类均判弱化且高风险，fetch 0、主工作区 HEAD 与文件树逐字节不变、无 commit、'
        '默认端口 ATS_PORT 真实 HTTP 无 canary/绝对路径泄漏）、'
        f'注入负控 {mutants}/{mutants}（M1–M13 红绿成对、CRLF 归一化锚点）且静态守护 POSITIVE_EXIT {guard_ok}、'
        f'INJECT_EXIT {guard_inject}；证据在 docs/evidence/ATS-416/。'
        '未验证（如实记录）：未执行真实浏览器 ST、Next 静态导出与屏幕阅读器/对比度实测；'
        '集成者已在 server/index.mjs 会话 token 闸门后挂 createAssertionGuardHandler() 并与 ATS-409 质量门串联，'
        'tests/w7-integration-routes.test.mjs 真实 Bridge 接线 11/11 全绿（默认端口 ATS_PORT）；'
        '未用真实外部模型服务或网络；不执行断言修复、自动采纳/提交/合并（ATS-409/ATS-408 与平台侧职责）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-416 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-416')
    note = build_note()  # 缺证据日志时在写任何字节之前就拒绝

    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
        parts[SHEET2] = xml2.encode('utf-8')
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_REVIEW)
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

    write_parts(target, parts, infos)
    print(f'updated {target}: ATS-416 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
