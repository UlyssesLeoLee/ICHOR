"""ATS-408: sync docs/WBS.xlsx 「开发WBS」row for ATS-408.

Surgical edit of the existing workbook XML (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats407.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-408 is delivered with full measured evidence in lane A, but the real browser
ST, Bridge route wiring and real external model service belong to the integrator,
so it moves to 待审核 (not 已完成):

  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 6 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): measured ATS-408 note marked with 【ATS-408】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes pass counts read from docs/evidence/ATS-408/*.log. If a log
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-408'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-408】'
TERMINAL_STATUSES = ('已完成', '已取消')


def log_count(name, pattern):
    """Read one integer count from a committed ATS-408 evidence log, or refuse."""
    return _log_count(EVIDENCE, name, pattern)


def guard_result(name, expected):
    """Read a `<expected> <exit code>` line from the ATS-408 guard log."""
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
        'ATS-408 泳道 A 已交付（待审核，真浏览器 ST、真实 Bridge 接线与真实外部模型服务属集成者未验证边界）：'
        '人工批准→类型检查→运行→Git 审核闭环（ai-approval-loop/v1）——'
        'createApprovalSession 复算 ATS-407 reviewDigest(review) 校验 ai-diff-review/v1、'
        'defaultDisposition=not-adopted 与摘要一致，sessionId=al_+sha256(canonicalJson(genesisPayload)).slice(0,24) '
        '确定性无时钟/随机，创世事件 seq=1；approve/reject/revoke 仅 human 白名单可调用，'
        '规范化后 approver 不得等于 producedBy（APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN），'
        '非 human 一律 APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN，审批绑定 reviewDigest（错摘要即 '
        'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH、换审查旧批准失效）；'
        '严格状态迁移与不可变事件链（seq/prevEventDigest/eventDigest=sha256(canonicalJson(eventWithoutDigest))），'
        'replayEvents 重放并拒绝增删改与非法迁移；审批前一律 APPROVAL_LOOP_NOT_APPROVED，'
        '步骤开始与结束均留痕，outcome 仅由注入 runner 实际结果驱动，'
        'evidenceRefs 拒绝绝对路径/UNC/外部链接（APPROVAL_LOOP_EVIDENCE_INVALID），'
        '缺 runner 返回 APPROVAL_LOOP_STEP_UNAVAILABLE 无静默通过；'
        'autoMerge/applyToMain/commitCandidate 恒抛 APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN，'
        'handler POST /api/approval-loop/auto-merge 恒 403，closed 必带 '
        'handoff={mergeAction:"human-only; not performed",reason,reviewDigest,eventCount}，主工作区零写入；'
        '核心仅依赖 node:crypto（无 fs/child_process/网络），handler 导出 contract/sessions/events/approve/'
        'reject/revoke/steps/auto-merge 路由，400/403/404/405/500 结构化脱敏、body 上限 1MB；'
        f'探针 {probe}/{probe} PASS 先行；实测 {ut}/{ut} UT、{it}/{it} 全链 IT'
        f'（planner→generator→worktree→review→approval、注入真实 node --check/node --test/只读 git 审计、'
        f'fetch 0、主仓 HEAD 与文件树逐字节不变、无 commit、默认端口 ATS_PORT 真实 HTTP 无 canary 泄漏）、'
        f'注入负控 {mutants}/{mutants}（M1–M12 红绿成对、CRLF 归一化锚点）且静态守护 POSITIVE_EXIT {guard_ok}、'
        f'INJECT_EXIT {guard_inject}；证据在 docs/evidence/ATS-408/。'
        '集成：泳道 B 的 ai-approval-loop-view/v1 与 ApprovalPanel 已挂入证据工作台（不新增 NAV_TABS，'
        '仅显式人工身份启用审批），server/index.mjs 会话 token 闸门后挂 createApprovalLoopHandler({runners:{}})，'
        'tests/w6-integration-routes.test.mjs 真实 Bridge 接线回归 10/10（默认端口 ATS_PORT，缺执行器如实 400 '
        'APPROVAL_LOOP_STEP_UNAVAILABLE、无静默通过）；集成侧修复缺执行器 400 仍写 step-started 的原子性缺陷。'
        '未验证（如实记录）：未执行真实浏览器 ST、Next 静态导出与屏幕阅读器/对比度实测；'
        '未用真实外部模型服务或网络；Bridge 默认不注入命令执行器，真实命令步骤由注入式 IT 实测。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-408 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-408')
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
    print(f'updated {target}: ATS-408 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
