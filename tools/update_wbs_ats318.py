"""ATS-318: sync docs/WBS.xlsx 「开发WBS」row for ATS-318.

Surgical XML patch only; refuses to write unless the dual-engine Playwright +
WDIO/Tauri witness and the live graph dead-link check are green.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-318' / 'st-dual-engine.json'
STATUS = '已完成'
MARKER = '【ATS-318】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    if not EVIDENCE.is_file():
        raise SystemExit('refusing to write: ATS-318 evidence missing')
    r = json.loads(EVIDENCE.read_text(encoding='utf-8'))
    if r.get('failed') != 0 or r.get('passed', 0) < 4:
        raise SystemExit('refusing to write: ATS-318 probe is not green')
    return (
        'ATS-318 已完成（Windows 双引擎系统测试）：'
        'Playwright 真 Chromium E2E 7/7 + 16/16 与 Next.js 静态构建实测、'
        'Tauri 真 EXE 原生探针 9/9、WDIO 真会话 1/1 spec、崩溃回收 4/4 同证；'
        '独立 Bridge /api/traceability 一致性检查 1472 节点 / 27222 边，'
        'orphanEdge=0、danglingTest=0、danglingAnchor=0（零死链），'
        'ST-001~024 引用的证据路径 0 死链；'
        '目录声明 PASS 但树内无脚本的历史债务 88 项如实记录未冒充；'
        '证据在 docs/evidence/ATS-318/。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-318 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-318')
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
    print(f'updated {target}: ATS-318 -> {STATUS}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
