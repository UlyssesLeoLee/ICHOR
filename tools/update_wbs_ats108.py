"""ATS-108: sync docs/WBS.xlsx 「开发WBS」row for ATS-108 (取消/超时/子进程树回收/重启 ST).

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
style of tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

Status discipline: the delivery is submitted as 待审核 (NOT 已完成) — the
real-browser orphan checks are environment-blocked on this machine and the
index.mjs wiring belongs to the H lane; the reviewer accepts after review.

  N (状态)   : 未开始 -> 待审核 (--status 进行中 during a rework round)
  O (完成率) : 0 -> 1 (submitted) / 0.6 (rework)
  P (剩余人日): cached K*(1-O); the formula is kept
  T (风险/说明): the measured note, marked 【ATS-108】

MEASURED FIGURES ARE READ FROM THE COMMITTED EVIDENCE LOGS
(docs/evidence/ATS-108/05..10). A missing log or figure => REFUSE to write.

IDEMPOTENT & ORDER-INDEPENDENT: a re-run leaves the sheet byte-identical;
the 总览 cached totals are DERIVED via wbs_common.totals(), so this updater
coexists with every other update_wbs_*.py in any order.

COPY-ONLY VERIFICATION: `--xlsx PATH` targets a copy inside the worktree.
"""
import argparse
import re
import shutil
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, cell_number, cell_text,  # noqa: E402
                        format_rate, set_cell_in_row, set_marked_cell, totals)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-108'

ATS_ID = 'ATS-108'
MARKER = '【ATS-108】'
STATUSES = ('待审核', '进行中')
TERMINAL_STATUSES = ('已完成', '已取消')
COMPLETION = {'待审核': 1.0, '进行中': 0.6}


def find_ats_row(xml, ats_id):
    for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
        if f'<x:v>{ats_id}</x:v>' in rm.group(2):
            return int(rm.group(1))
    raise SystemExit(f'row for {ats_id} not found')


def _text(name):
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    return p.read_text(encoding='utf-8', errors='replace')


def log_count(name, pattern):
    m = re.search(pattern, _text(name), re.M)
    if not m:
        raise SystemExit(f'refusing to write: no figure {pattern!r} in {name}')
    return int(m.group(1))


def log_lines(name, pattern):
    return len(re.findall(pattern, _text(name), re.M))


def build_note():
    ut = log_count('05-ut-cancel-recovery.log', r'^# pass (\d+)$')
    tree = log_count('06-it-tree.log', r'^# pass (\d+)$')
    bridge = log_count('07-it-bridge.log', r'^# pass (\d+)$')
    mut = log_lines('08-mutation-red-green.log', r'^# M\d RED \(exit \d+[^)]*\) / GREEN \(exit 0\)')
    if mut < 4:
        raise SystemExit(f'refusing to write: expected 4 red/green pairs, found {mut}')
    m5 = log_lines('09-m5-wiring-verify.log', r'^M5-\d OK')
    if m5 != 4:
        raise SystemExit(f'refusing to write: expected 4 M5 checks OK, found {m5}')
    if 'RESULT: OK' not in _text('10-ci-gate-parity.log'):
        raise SystemExit('refusing to write: parity log does not carry RESULT: OK')
    return (
        'ATS-108 已交付（待审核）：B-01（cancelRun 的 spawn taskkill error 事件无人监听→ENOENT 崩溃，'
        '基线真实 Bridge 复现见证据 01）以模块导出交付——server/execution/cancel.mjs'
        '（error+close 双监听、ENOENT/非0退出/超时降级直杀并如实报 degraded、planStop 终态幂等拒绝）；'
        'recovery.mjs 形式化启动恢复（RECOVERY_SET=非终态集含 cancelling、日志优先、先事件后状态、幂等）。'
        'index.mjs 为 H 泳道独占未动，接线说明 docs/55 §5，M5 已在整树副本预验证。'
        'B-03 时间线如实登记：基线 index.mjs:323 已由 509dd12 先期修复，本次交付形式化+回归+负控判别力。'
        f'实测 UT {ut}/{ut}、真实三层 detached 树 IT {tree}/{tree}、真实 Bridge IT {bridge}/{bridge}'
        '（stop 无孤儿/重复 stop 幂等 400/强杀重启 interrupted 历史逐字节无损/seeded cancelling 恢复/二次重启幂等）、'
        f'变异负控 M1-M4 共 {mut} 组红/原绿全对、M5 接线副本 {m5}/4、'
        'CI execgate 步骤+workflow 双向 parity OK；证据 docs/evidence/ATS-108/。'
        '未验证（环境阻断，如实记录）：真实浏览器孤儿项（本机缺 Playwright CLI，以真实 node 三层进程树替代）；'
        '降级回退只覆盖直接子进程，taskkill 缺失时 detached 孙进程残留已如实计数（docs/55 §7.4）。'
    )


def _number(value):
    text = repr(round(value, 6))
    return text[:-2] if text.endswith('.0') else text


def update(xlsx_path, status):
    xlsx_path = Path(xlsx_path)
    if not xlsx_path.exists():
        raise SystemExit(f'the workbook does not exist: {xlsx_path}')
    with zipfile.ZipFile(xlsx_path) as zin:
        infos = zin.infolist()
        parts = {i.filename: zin.read(i.filename) for i in infos}

    note = build_note()
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, ATS_ID)
    if cell_text(xml2, rid, 'N') not in TERMINAL_STATUSES:
        completion = COMPLETION[status]
        xml2 = set_cell_in_row(xml2, rid, 'N', status)
        xml2 = set_cell_in_row(xml2, rid, 'O', _number(completion), numeric=True)
        remaining = cell_number(xml2, rid, 'K') * (1 - completion)
        xml2 = set_cell_in_row(xml2, rid, 'P', _number(remaining), numeric=True)
    xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
    parts[SHEET2] = xml2.encode('utf-8')

    xml1 = parts[SHEET1].decode('utf-8')
    derived = totals(parts)
    xml1 = set_cell_in_row(xml1, 8, 'B', str(derived['completed']), numeric=True)
    xml1 = set_cell_in_row(xml1, 9, 'B', format_rate(derived['completion_rate']), numeric=True)
    xml1 = set_cell_in_row(xml1, 10, 'B', repr(int(derived['sum_remaining'])), numeric=True)
    parts[SHEET1] = xml1.encode('utf-8')

    tmp = xlsx_path.with_name(xlsx_path.name + '.tmp')
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for info in infos:
            zi = zipfile.ZipInfo(info.filename, date_time=info.date_time)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = info.external_attr
            zout.writestr(zi, parts[info.filename])
    shutil.copyfile(tmp, xlsx_path)
    tmp.unlink()


def main(argv=None):
    parser = argparse.ArgumentParser(description='Sync the ATS-108 row of docs/WBS.xlsx.')
    parser.add_argument('--status', default='待审核', choices=STATUSES)
    parser.add_argument('--xlsx', default=str(XLSX), help='workbook to edit (use a COPY for verification)')
    args = parser.parse_args(argv)
    update(args.xlsx, args.status)
    print(f'updated {args.xlsx}: ATS-108 -> {args.status}')
    return 0


if __name__ == '__main__':
    sys.exit(main())