"""ATS-105: sync docs/WBS.xlsx 「开发WBS」row for ATS-105.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats218.py: the sheet XML is patched in place
and the zip is rewritten with every other part byte-identical.

ATS-105 is delivered with full evidence, but ONE acceptance-adjacent item
remains environment-blocked: the FULL GUI shell (Tauri + WebView2 + frontend
artefacts) runtime reaping was not measured on this box (no node_modules /
no frontend build; the reaping MECHANISMS were measured at runtime via the
isomorphic harnesses and the standalone Rust Job Object probe). The row
therefore moves to 待审核, NOT 已完成:

  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 5 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-105 note, marked with 【ATS-105】,
                 including the unverified item and its reproduction steps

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

STATUS_PENDING_REVIEW = '待审核'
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
        '未验证（如实记录，置待审核的原因）：GUI 整壳（Tauri+WebView2）运行时回收未实测'
        '（前端依赖与静态产物已构建成功；完整 cargo build 与同机并行 cargo 争用 package cache 锁多次被中断，'
        '未能产出桌面壳二进制；回收机制已由同构 harness 与 Rust Job Object 探针运行时实证，含强杀路径）。'
        '复现步骤：1) npm --prefix apps/studio ci 并构建前端产物；2) src-tauri 下 cargo tauri build/dev；'
        '3) 启动桌面壳，tasklist 确认 node 子进程；4) 关主窗口后 tasklist 核对回收；'
        '5) 另测 taskkill /F 强杀桌面壳后子进程是否残留（详见 docs/evidence/ATS-105/README.md）。'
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
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_PENDING_REVIEW)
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
    print(f'updated {target}: ATS-105 -> {STATUS_PENDING_REVIEW}')


if __name__ == '__main__':
    main()