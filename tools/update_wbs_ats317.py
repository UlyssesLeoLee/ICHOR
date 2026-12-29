"""ATS-317: sync docs/WBS.xlsx 「开发WBS」row for ATS-317.

Surgical XML patch only; refuses to write unless the real UT evidence log is green.
"""
import argparse
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wbs_common import (SHEET1, SHEET2, cell_text, find_ats_row, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals, write_parts)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-317'
STATUS_REVIEW = '待审核'
MARKER = '【ATS-317】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    p = EVIDENCE / 'ut.log'
    if not p.is_file():
        raise SystemExit('refusing to write: ATS-317 UT log missing')
    t = p.read_text(encoding='utf-8', errors='replace')
    m, f = re.search(r'^# pass (\d+)$', t, re.M), re.search(r'^# fail (\d+)$', t, re.M)
    if not m or not f or int(f.group(1)) != 0:
        raise SystemExit('refusing to write: ATS-317 UT log is not green')
    return (
        'ATS-317 已交付（待审核，真浏览器/真 WDIO 运行器故障注入属未验证边界）：'
        'Runner 适配器契约/故障注入测试包（ai-adapter-fault-injection/v1）——'
        'tests/ats317-fault-injection.test.mjs 覆盖 timeout 分类且恒不自动通过、'
        '重复 attempt 事件按 id 幂等去重、12 次 retry storm 的触发归属/flaky 计数与摘要完整性、'
        '绝对路径附件拒绝与 engineNative 保留、运行中取消后禁止继续摄入 attempt 且保留历史；'
        f'实测故障注入 UT {int(m.group(1))}/{int(m.group(1))}；证据在 docs/evidence/ATS-317/。'
        '未验证（如实记录）：未在真 Playwright/WDIO Runner 进程上注入进程崩溃与网络故障。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-317 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-317')
    note = build_note()
    if cell_text(xml2, rid, 'N') not in TERMINAL_STATUSES:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_REVIEW)
        xml2 = set_cell_in_row(xml2, rid, 'O', '1', numeric=True)
        xml2 = set_cell_in_row(xml2, rid, 'P', '0', numeric=True)
    xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
    parts[SHEET2] = xml2.encode('utf-8')
    xml1 = parts[SHEET1].decode('utf-8')
    d = totals(parts)
    xml1 = set_cell_in_row(xml1, 8, 'B', str(d['completed']), numeric=True)
    xml1 = set_cell_in_row(xml1, 9, 'B', format_rate(d['completion_rate']), numeric=True)
    xml1 = set_cell_in_row(xml1, 10, 'B', repr(int(d['sum_remaining'])), numeric=True)
    parts[SHEET1] = xml1.encode('utf-8')
    write_parts(target, parts, infos)
    print(f'updated {target}: ATS-317 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
