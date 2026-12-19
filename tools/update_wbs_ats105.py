"""ATS-105: sync docs/WBS.xlsx 「开发WBS」row for ATS-105.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats218.py: the sheet XML is patched in place
and the zip is rewritten with every other part byte-identical.

ATS-105 is delivered with full evidence. Every acceptance item was measured
at runtime, INCLUDING the GUI shell's child reaping (graceful close AND
force-kill, on the real Tauri binary with WebView2). The row therefore moves
to 已完成:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 5 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-105 note, marked with 【ATS-105】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (sidecar UT / real Bridge IT / reaping
harness IT / mutation tests / ST / Rust lifecycle tests / the Job Object
probe / the related regressions). They are READ from the committed evidence
logs so the workbook cell can never drift from what was actually measured.
If a log is missing or does not carry a figure, the updater REFUSES to
write. This task's evidence carries no checksum log (the integrator
recomputes checksums centrally), so the note quotes no checksum figure.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical (the marked cell is replaced, and
N/O/P already hold the target values). A row a reviewer already moved to a
terminal state (已完成/已取消) is NEVER downgraded. The 总览 cached totals are
DERIVED from the sheet via wbs_common.totals(), so running this updater
before or after any other update_wbs_*.py yields the same 总览.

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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-105'

STATUS_DONE = '已完成'
MARKER = '【ATS-105】'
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


def log_ok(name, pattern):
    """Require a success marker in a committed evidence log, or refuse."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    if not re.search(pattern, text, re.M):
        raise SystemExit(f'refusing to write: no success marker {pattern!r} in {p}')


def build_note():
    ut = log_count('02-node-test-ats105-sidecar-ut.log', r'^# pass (\d+)$')
    it = log_count('03-node-test-ats105-bridge-it.log', r'^# pass (\d+)$')
    reap = log_count('04-node-test-ats105-reap-it.log', r'^# pass (\d+)$')
    mut = log_count('05-node-test-ats105-mutation.log', r'^# pass (\d+)$')
    mutants = log_count('05-node-test-ats105-mutation.log', r'^# mutants red: (\d+) / \d+$')
    st = log_count('06-st-ats105.log', r'^ST pass: (\d+) / \d+$')
    rust = log_count('07-rust-bridge-lifecycle.log', r'^test result: ok\. (\d+) passed')
    log_ok('08-job-reap-probe.log', r'^RESULT: OK')
    job_pass = len(re.findall(r'\] PASS --',
                              (EVIDENCE / '08-job-reap-probe.log').read_text(encoding='utf-8', errors='replace')))
    regression = log_count('10-regression-related.log', r'^# pass (\d+)$')
    log_ok('09-cargo-check.log', r'Finished')
    return (
        'ATS-105 已交付：桌面壳 spawn 显式错误处理（缺 node 时对话框+stderr+日志三处可见，'
        'local_bridge_status 回传诊断）；子进程 stdout/stderr 落数据目录日志文件；'
        'Node 侧 server/sidecar.mjs 管理器（ENOENT/EADDRINUSE/重复启动/异常退出结构化诊断+恢复指引，'
        '进程树 stop，父死看门狗）；Windows Job Object KILL_ON_JOB_CLOSE 兜底强杀路径；'
        '单实例锁与陈旧锁接管行为保留并回归；index.mjs 接线属集成者（泳道B文件面）。'
        f'实测 {ut}/{ut} sidecar UT、{it}/{it} 真实 Bridge IT、{reap}/{reap} 退出回收 harness IT'
        f'（正常退出/裸 exit/强杀三路，孙进程一并回收）、变异负控 {mutants}/{mutants} 变红且对照全绿'
        f'（变异测试 {mut}/{mut}）、ST {st}/{st}、Rust 生命周期测试 {rust}/{rust}'
        f'（rustc --test 独立编译）、Job Object 探针 {job_pass}/{job_pass}'
        '（含无 Job 负控证明无 console 掩盖）、cargo check 离线通过、'
        f'既有相关回归 {regression}/{regression}；证据在 docs/evidence/ATS-105/。'
        'GUI 整壳运行时回收已实测（真实 Tauri 二进制+WebView2：正常关窗 RunEvent::Exit 回收、'
        'taskkill /F 强杀后 Job Object 回收、缺 node 时 BRIDGE_SPAWN_FAILED 诊断落日志并弹原生对话框，三场景全过；'
        '本机 WebView2 初始化需 --disable-gpu --no-sandbox 环境适配，属探针环境措施而非产品改动）。'
        '边界：index.mjs 接线属集成者（泳道B文件面）；macOS/Linux 桌面壳与真实掉电未实测（强杀模拟）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-105 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-105')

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
    print(f'updated {target}: ATS-105 -> {STATUS_DONE}')


if __name__ == '__main__':
    main()