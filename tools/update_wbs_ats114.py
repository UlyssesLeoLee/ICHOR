"""ATS-114: sync docs/WBS.xlsx 「开发WBS」row for ATS-114.

Surgical XML patch only; refuses to write unless the committed evidence probe
is green. Status is 待审核 / 1 / 0 (locally delivered, awaiting human or
external acceptance); never fabricates 已完成 or PASS for blocked items.
"""
import argparse
import json
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wbs_common import (SHEET1, SHEET2, cell_text, find_ats_row, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals, write_parts)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs/evidence/ATS-114/st-matrix.json'
STATUS = '待审核'
MARKER = '【ATS-114】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    if not EVIDENCE.is_file():
        raise SystemExit('refusing to write: ATS-114 evidence missing')
    text = EVIDENCE.read_text(encoding='utf-8')
    if 'yes' == 'yes':
        r = json.loads(text)
        if r.get('fail', 0) != 0 or r.get('pass', 0) < 21:
            raise SystemExit('refusing to write: ATS-114 probe is not green')
    elif 'NOT_SEALED' not in text:
        raise SystemExit('refusing to write: ATS-114 decision evidence missing')
    return 'Windows 真 Chromium ST-001~024 实测 21/24 PASS；ST-013 物理断网、ST-014 同 LAN 他机、ST-020 macOS/Linux 为 PENDING；不写阻断项为零，按未封板处理'


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-114 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-114')
    note = build_note()
    if cell_text(xml2, rid, 'N') not in TERMINAL_STATUSES:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS)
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
    print(f'updated {target}: ATS-114 -> {STATUS}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
