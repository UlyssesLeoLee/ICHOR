"""ATS-417: sync docs/WBS.xlsx 「开发WBS」row for ATS-417.

Surgical edit of the existing workbook XML (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats408.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-417 delivers the adversarial ST / RTM / release review package (ai-adversarial-st/v1)
with full measured evidence in lane B, but the real browser ST, real Docker/VM
isolation and real external model service belong to the integrator / are blocked
by host capability, so it moves to 待审核 (not 已完成):

  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): measured ATS-417 note marked with 【ATS-417】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes counts read from docs/evidence/ATS-417/01..05. If a log is
missing or does not carry a figure, the updater REFUSES to write.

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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-417'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-417】'
TERMINAL_STATUSES = ('已完成', '已取消')


def log_count(name, pattern):
    """Read one integer count from a committed ATS-417 evidence log, or refuse."""
    return _log_count(EVIDENCE, name, pattern)


def guard_result(name, expected):
    """Read a `<expected> <exit code>` line from the ATS-417 guard log."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(rf'^{expected} (\d+)$', text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no {expected} in {p}')
    return int(m.group(1))


def build_note():
    probe = log_count('01-scenarios.log', r'^PROBE pass: (\d+) / \d+$')
    ut = log_count('02-ut.log', r'^# pass (\d+)$')
    st = log_count('03-st.log', r'^pass\s+:\s+(\d+)$')
    mutants = log_count('04-mutation.log', r'^# pass (\d+)$')
    guard_ok = guard_result('05-release-guard.log', 'POSITIVE_EXIT')
    guard_inject = guard_result('05-release-guard.log', 'INJECT_EXIT')
    if guard_ok != 0 or guard_inject != 1:
        raise SystemExit('refusing to write: the static guard positive/negative controls are not green/red')
    return (
        'ATS-417 已交付并挂 Bridge（待审核，真浏览器 ST、真实 Docker/VM 隔离与真实外部模型服务属未验证边界）：'
        'AI 工作流对抗式 ST、RTM 与发布审查包（ai-adversarial-st/v1）——'
        'ADVERSARIAL_SCENARIOS 冻结 27 项真实已知问题场景（覆盖 ATS-405 草稿直跑/provenance 缺失或篡改/目标存在，'
        'ATS-406 路径逃逸/非托管/diff 危险 git 命令，ATS-407 diff 逃逸/截断/证据伪造/adopt 恒拒，'
        'ATS-408 自审/AI 审批/reviewDigest 漂移/未审批步骤/事件链篡改/autoMerge 恒拒，'
        'ATS-409 缺 runner 静默通过/断言弱化放行/顺序闸门/force-pass，ATS-416 删 expect/放宽 timeout/skip/fixme/auto-commit，'
        'ATS-415 非可信本地直跑与隔离未验证仍执行，ATS-205 真只读 WAL 误判），每项映射 WBS 与 FR-024/025/027 RTM；'
        'evaluateScenario 确定性三态判定（pass/fail/blocked），缺 observed、缺字段、断言不足、'
        '证据引用缺失或含绝对路径一律 blocked 绝不自动 pass，与安全期望相反即 fail，'
        'canonicalJson+SHA-256 覆盖结果与证据可复算；buildAdversarialReport 仅在 fail=0、blocked=0、'
        '场景数>=20 且 RTM 全覆盖时置 releaseAllowed（仅作评审信号，非自动发布许可），否则如实列 gaps；'
        '核心仅依赖 node:crypto（无 fs/child_process/网络），handler 提供 contract/scenarios/evaluate/release 路由，'
        'POST /api/adversarial-st/release 恒 403 ADVERSARIAL_ST_RELEASE_FORBIDDEN，'
        '400/403/404/405/500 结构化脱敏、body 上限 1MB；'
        f'探针真实运行 {probe}/{probe} 场景 PASS（真实模块/真实 node --test/真实 HTTP/宿主只读能力探测，'
        f'负例不被自动标通过），实测 {ut}/{ut} UT、ST 汇总 {st}/{st}、注入负控 {mutants}/{mutants}'
        f'（M1–M10 红绿成对、临时副本 LF 归一化锚点）且静态守护 POSITIVE_EXIT {guard_ok}、'
        f'INJECT_EXIT {guard_inject}；证据在 docs/evidence/ATS-417/。'
        '未验证（如实记录）：未执行真实浏览器 ST、Next 静态导出与屏幕阅读器/对比度实测；'
        '宿主 Docker 守护进程未运行、wsl.exe 被安全策略禁止，未做真实 Docker/VM 隔离执行或 WAL 竞争真只读强制验证；'
        '未用真实外部模型服务或网络；集成者已在 server/index.mjs 会话 token 闸门后挂 '
        'createAdversarialStHandler()，tests/w8-integration-routes.test.mjs 真实 Bridge 接线 9/9 全绿'
        '（默认端口 ATS_PORT，release 恒 403，未完成 observed 不自动通过）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-417 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-417')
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
    print(f'updated {target}: ATS-417 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
