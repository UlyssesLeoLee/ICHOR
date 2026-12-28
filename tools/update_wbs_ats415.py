"""ATS-415: sync docs/WBS.xlsx 「开发WBS」row for ATS-415.

Surgical edit of the existing workbook XML (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats408.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-415 is delivered as a deterministic policy core + injected-runner PoC with
full measured evidence, but real Docker/VM execution is NOT verified on this
host (daemon unavailable, wsl.exe blocked by security policy), so it moves to
待审核 (not 已完成):

  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): 8 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): measured ATS-415 note marked with 【ATS-415】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes pass counts read from docs/evidence/ATS-415/*.log. If a log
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-415'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-415】'
TERMINAL_STATUSES = ('已完成', '已取消')


def log_count(name, pattern):
    """Read one integer count from a committed ATS-415 evidence log, or refuse."""
    return _log_count(EVIDENCE, name, pattern)


def guard_result(name, expected):
    """Read a `<expected> <exit code>` line from the ATS-415 guard log."""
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
        'ATS-415 已交付并挂 Bridge（待审核，真 Docker/VM 执行未验证（宿主守护进程未运行、WSL 被安全策略阻断））：'
        'Docker/VM 可信度分级执行 PoC（ai-isolation-policy/v1）——'
        '纯内存策略核心仅依赖 node:crypto（零 fs/child_process/网络），'
        'canonicalJson + SHA-256、深冻结、错误结构化脱敏；'
        'classifyProjectTrust 按 declaredTrust/来源白名单/dirty/gitRemote 允许列表分级为 trusted/unknown/untrusted，'
        '理由逐条带结构化 code/label，路径只以摘要入证据不回显；'
        'planIsolation 仅 trusted 且本地允许才 allow-local，untrusted/unknown 仅在已验证 '
        '{kind:docker|vm,available:true,verified:true} 且 imagePolicy 明确非特权+只读时 require-isolation，'
        '否则 block（ISOLATION_REQUIRED_UNAVAILABLE），unknown 绝不当 trusted；'
        'executeWithIsolation 仅接受决策摘要一致且注入的 runner，缺执行器 '
        'ISOLATION_POLICY_RUNNER_UNAVAILABLE、缺 digest/证据引用 ISOLATION_POLICY_EVIDENCE_INVALID，'
        'outcome 决定结果；bypass/forceLocal/runUntrustedLocally 恒抛 ISOLATION_POLICY_BYPASS_FORBIDDEN；'
        'handler 六条路由与 400/403/404/405/500 结构化脱敏、body 上限 1MB；'
        f'只读探针 {probe}/{probe} PASS 先行（实测 daemonUnavailable / wslBlockedByPolicy，非可信项目真实计划落 block）；'
        f'实测 {ut}/{ut} UT、{it}/{it} IT（真实只读宿主能力探测 + os.tmpdir() 注入受控命令、默认端口 ATS_PORT '
        f'真实 HTTP 无绝对路径回显）、注入负控 {mutants}/{mutants}（M1–M10 红绿成对、LF 归一化锚点）'
        f'及静态守护 POSITIVE_EXIT {guard_ok} / INJECT_EXIT {guard_inject}；证据在 docs/evidence/ATS-415/。'
        '未验证（如实记录）：真 Docker/VM 执行未验证（宿主守护进程未运行、WSL 被安全策略阻断）；'
        '集成者已在 server/index.mjs 会话 token 闸门后挂 createIsolationPolicyHandler({probe:probeHostCapabilities,runners:{}})，'
        '只读探测 daemonUnavailable/wslBlockedByPolicy，非可信项目主仓计划落 block，无 bypass 路径；'
        '隔离执行闭环由注入 runner 在 os.tmpdir() 完成。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-415 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-415')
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
    print(f'updated {target}: ATS-415 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
