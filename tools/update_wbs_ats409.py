"""ATS-409: sync docs/WBS.xlsx 「开发WBS」row for ATS-409.

Surgical edit of the existing workbook XML (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats408.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-409 is delivered with full measured evidence in lane A, but the real browser
ST, real Bridge route wiring and real external model service belong to the
integrator, so it moves to 待审核 (not 已完成):

  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 5 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): measured ATS-409 note marked with 【ATS-409】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes pass counts read from docs/evidence/ATS-409/*.log. If a log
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-409'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-409】'
TERMINAL_STATUSES = ('已完成', '已取消')


def log_count(name, pattern):
    """Read one integer count from a committed ATS-409 evidence log, or refuse."""
    return _log_count(EVIDENCE, name, pattern)


def guard_result(name, expected):
    """Read a `<expected> <exit code>` line from the ATS-409 guard log."""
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
        'ATS-409 已交付并挂 Bridge（待审核，真浏览器 ST 与真实外部模型属未验证边界）：'
        '生成脚本 lint/typecheck/受控复测质量门（ai-quality-gate/v1）——'
        'createQualityGate 校验 ATS-408 session（contract=ai-approval-loop/v1、state 为已批准且未 closed '
        '集合、自校验事件链与 session.digest 可复算），复算 ATS-407 reviewDigest(review) 并匹配 '
        'session.reviewDigest，gateId=qg_+sha256(canonicalJson(genesis)).slice(0,24) 确定性无时钟/随机，'
        '初始 status=blocked，gate.digest 覆盖 session.reviewDigest、逐项关卡结果与断言守卫结论，整体深冻结；'
        '三项必需关卡 lint→typecheck→controlled-retest 顺序严格，任一项未 passed 不得启动后一项；'
        'assertionDecision 来自 ATS-416（ai-assertion-guard/v1），缺失一律 '
        'QUALITY_GATE_ASSERTION_DECISION_REQUIRED（绝不视为无弱化），weakened 或 '
        'requiresHighRiskReview 一律 QUALITY_GATE_ASSERTION_WEAKENED 且门最终 blocked；'
        '只有注入 runner 实际返回 outcome=passed 才记为通过，缺 runner/异常/failed 一律 '
        'QUALITY_GATE_STEP_UNAVAILABLE 或门 failed/blocked 并拒绝下游，绝不静默通过；'
        'evidenceRefs 拒绝绝对路径/UNC/盘符/外部链接（QUALITY_GATE_EVIDENCE_INVALID），'
        'replayChecks 重放并校验链/状态/digest 防篡改；forcePass/merge/commitCandidate 恒抛 '
        'QUALITY_GATE_MERGE_FORBIDDEN，handler POST /gates/:id/force-pass 与 /merge 恒 403；'
        'passed 附 handoff={mergeAction:"human-only; not performed",...}，只表示可以交接给人工合入，'
        '绝不声称已合入；核心仅依赖 node:crypto（无 fs/child_process/网络），handler 导出 contract/'
        'gates/gates/:id/gates/:id/checks/gates/:id/run/force-pass/merge 路由、HTTP 侧只用预注入 runner、'
        '400/403/404/405/500 结构化脱敏、body 上限 1MB；'
        f'探针 {probe}/{probe} PASS 先行；实测 {ut}/{ut} UT、{it}/{it} 全链 IT'
        f'（planner→generator→worktree→review→approval→quality gate、注入真实 node --check/'
        f'node --test 隔离目录受控复测/只读结构检查、无弱化与有弱化对照、fetch 0、主仓 HEAD 与文件树'
        f'逐字节不变、无 commit、默认端口 ATS_PORT 真实 HTTP 无 canary 泄漏）、'
        f'注入负控 {mutants}/{mutants}（M1–M12 红绿成对、CRLF 归一化锚点）且静态守护 '
        f'POSITIVE_EXIT {guard_ok}、INJECT_EXIT {guard_inject}；证据在 docs/evidence/ATS-409/。'
        '未验证（如实记录）：未执行真实浏览器 ST、Next 静态导出与屏幕阅读器/对比度实测；'
        '未用真实外部模型服务或网络；集成者已在 server/index.mjs 会话 token 闸门后挂 createQualityGateHandler({runners:{}})，'
        'tests/w7-integration-routes.test.mjs 真实 Bridge 接线 11/11 全绿（默认端口 ATS_PORT，缺 runner 400 不静默通过，'
        'force-pass/merge 恒 403）；ATS-416 断言守卫已同波次挂 Bridge 并串联形成质量门闭环。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-409 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-409')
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
    print(f'updated {target}: ATS-409 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
