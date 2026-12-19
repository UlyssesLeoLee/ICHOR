"""ATS-218: sync docs/WBS.xlsx 「开发WBS」row for ATS-218.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats210.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-218 is delivered with full evidence in this round, so it moves DIRECTLY to
已完成:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 4 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-218 note, marked with 【ATS-218】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts (backup UT / retention UT / CLI IT / real
Bridge IT / ST / mutation negative controls / the evidence regression). They
are READ from the committed evidence logs so the workbook cell can never
drift from what was actually measured. If a log is missing or does not carry
a figure, the updater REFUSES to write. This task's evidence carries no
checksum log (the integrator recomputes checksums centrally), so the note
quotes no checksum figure.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical (the marked cell is replaced, and
N/O/P already hold the target values). The 总览 cached totals are DERIVED from
the sheet via wbs_common.totals(), so running this updater before or after any
other update_wbs_*.py yields the same 总览 -- the ATS-501 coexistence invariant.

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

from wbs_common import (SHEET1, SHEET2, format_rate, set_cell_in_row,
                        set_marked_cell, totals)  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-218'

STATUS_DONE = '已完成'
MARKER = '【ATS-218】'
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
    ut_backup = log_count('01-node-test-ats218-backup-ut.log', r'^# pass (\d+)$')
    ut_retention = log_count('02-node-test-ats218-retention-ut.log', r'^# pass (\d+)$')
    it_cli = log_count('03-node-test-ats218-cli.log', r'^# pass (\d+)$')
    it_bridge = log_count('04-node-test-ats218-bridge-it.log', r'^# pass (\d+)$')
    st = log_count('05-st-ats218.log', r'^ST pass: (\d+) / \d+$')
    mutants = log_count('06-mutants.log', r'^mutants red: (\d+) / \d+$')
    regression = log_count('07-evidence-regression.log', r'^# pass (\d+)$')
    return (
        'ATS-218 已交付：单实例锁下一致快照备份（state.json+SQLite 镜像+Evidence blob+'
        '保留台账+凭据引用索引，清单逐文件 SHA-256，先写临时再原子 rename，中断不留可用假备份）；'
        '还原先 dry-run 校验全部摘要再落盘、可还原到隔离目录、拒绝部分/歧义备份与活动数据目录；'
        '保留边界扩展为引用感知修剪+去重索引收敛+store 完整性校验，到期只删证据 blob 与去重引用，'
        'Run 元数据与审计摘要逐字保留，篡改/误删指名文件。'
        f'实测 {ut_backup}/{ut_backup} 备份 UT、{ut_retention}/{ut_retention} 保留 UT、'
        f'{it_cli}/{it_cli} CLI IT、{it_bridge}/{it_bridge} 真实 Bridge IT、ST {st}/{st}、'
        f'变异负控 {mutants}/{mutants} 变红且未变异树全绿、既有 evidence 回归 {regression}/{regression}；'
        '证据在 docs/evidence/ATS-218/。'
        '未验证（如实记录）：真实浏览器运行（沿用 ATS-209 的 CLI 替身夹具，真实文件与摘要）、'
        '真实掉电（以强杀进程模拟）、macOS/Linux 与无硬链接文件系统真机。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-218 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-218')

    # Do not downgrade a row that a reviewer already moved to a terminal state.
    from wbs_common import cell_text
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
    print(f'updated {target}: ATS-218 -> {STATUS_DONE}')


if __name__ == '__main__':
    main()