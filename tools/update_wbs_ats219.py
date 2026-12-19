"""ATS-219: sync docs/WBS.xlsx 「开发WBS」row for ATS-219 (v0.2.0 质量门).

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
style of tools/update_wbs_ats218.py. Status discipline: the gate verdict on
this machine is review-required (environment-blocked regression items and
unverified P0 requirements are facts, not exemptions), so the row is
submitted as 待审核 100% — NEVER 已完成 for looks.

  N: 未开始 -> 待审核 (--status 进行中 during rework)
  O: 0 -> 1 / 0.6;  P: cached K*(1-O), formula kept
  T: the measured note, marked 【ATS-219】

MEASURED FIGURES ARE READ FROM THE COMMITTED EVIDENCE LOGS
(docs/evidence/ATS-219/01..06). A missing log or figure => REFUSE to write.
The full-regression counts must add up (pass+fail+skipped=tests) and the
failure classification must name every failure (environment+defect=fail),
otherwise the updater refuses — the workbook may never drift from the logs.

IDEMPOTENT & ORDER-INDEPENDENT; 总览 derived via wbs_common.totals().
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-219'

ATS_ID = 'ATS-219'
MARKER = '【ATS-219】'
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
    total = log_count('01-full-regression.log', r'^# tests (\d+)$')
    passed = log_count('01-full-regression.log', r'^# pass (\d+)$')
    failed = log_count('01-full-regression.log', r'^# fail (\d+)$')
    skipped = log_count('01-full-regression.log', r'^# skipped (\d+)$')
    if passed + failed + skipped != total:
        raise SystemExit('refusing to write: regression counts do not add up')
    env = log_count('02-failure-classification.md', r'^environment: (\d+)$')
    defect = log_count('02-failure-classification.md', r'^defect: (\d+)$')
    if env + defect != failed:
        raise SystemExit('refusing to write: classification does not name every failure')
    p0 = log_count('03-rtm-p0-check.log', r'^SUMMARY: p0=(\d+)')
    cov = log_count('03-rtm-p0-check.log', r'^SUMMARY: p0=\d+ covered=(\d+)')
    unv = log_count('03-rtm-p0-check.log', r'^SUMMARY: p0=\d+ covered=\d+ unverified=(\d+)')
    p0failed = log_count('03-rtm-p0-check.log', r'^SUMMARY: p0=\d+ covered=\d+ unverified=\d+ failed=(\d+)')
    if cov + unv + p0failed != p0:
        raise SystemExit('refusing to write: RTM buckets do not add up')
    ut = log_count('04-ut-quality-gate.log', r'^# pass (\d+)$')
    it = log_count('05-it-rtm.log', r'^# pass (\d+)$')
    mut = log_lines('06-mutation-red-green.log', r'^# N\d RED \(exit \d+\) / GREEN \(exit 0\)')
    if mut < 3:
        raise SystemExit(f'refusing to write: expected 3 red/green pairs, found {mut}')
    return (
        'ATS-219 已交付（待审核）：v0.2.0 质量门以纯函数 evaluateQualityGate 交付'
        '（server/execution/quality-gate.mjs：环境阻断不豁免，verdict=review-required 即「待审核」，'
        '缺口逐条指名）；rtm-p0-check 三方对账（docs/02 P0 集合↔覆盖矩阵三桶↔tests/rtm.json↔WBS 需求追踪表，'
        'python stdlib 只读）；docs/12-DEPLOY-OPERATIONS.md 已更新 v0.2.0（执行门/锁与镜像/证据归档/§7 质量门）。'
        f'实测全量回归 {total} 项：{passed} 通过/{failed} 失败/{skipped} 跳过，'
        f'失败逐项分类 environment {env}/defect {defect}（清单见证据 02）；'
        f'RTM P0={p0}：covered {cov}/unverified {unv}/failed {p0failed}（SUMMARY 见证据 03）；'
        f'门禁 UT {ut}/{ut}、RTM IT {it}/{it}、变异负控 N1-N3 共 {mut} 组红/原绿全对；'
        '证据 docs/evidence/ATS-219/，设计 docs/56-ATS219-QUALITY-GATE.md。'
        '待审核理由（如实）：环境阻断项（本机缺 Playwright CLI/浏览器）与 unverified P0 不豁免、不刷绿；'
        '复验方法见 docs/12 §7（目标项目安装 CLI 与浏览器后复跑相关 ST 与 docs/55 §3 真浏览器项）。'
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
    parser = argparse.ArgumentParser(description='Sync the ATS-219 row of docs/WBS.xlsx.')
    parser.add_argument('--status', default='待审核', choices=STATUSES)
    parser.add_argument('--xlsx', default=str(XLSX), help='workbook to edit (use a COPY for verification)')
    args = parser.parse_args(argv)
    update(args.xlsx, args.status)
    print(f'updated {args.xlsx}: ATS-219 -> {args.status}')
    return 0


if __name__ == '__main__':
    sys.exit(main())