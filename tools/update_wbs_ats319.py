"""ATS-319: sync docs/WBS.xlsx 「开发WBS」row for ATS-319.

Surgical XML patch only; refuses to write unless the v0.3.0 baseline
traceability probe is green.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-319' / 'check-baseline.json'
STATUS = '已完成'
MARKER = '【ATS-319】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    if not EVIDENCE.is_file():
        raise SystemExit('refusing to write: ATS-319 evidence missing')
    r = json.loads(EVIDENCE.read_text(encoding='utf-8'))
    if r.get('failed') != 0 or r.get('passed', 0) < 5:
        raise SystemExit('refusing to write: ATS-319 probe is not green')
    return (
        'ATS-319 已完成（v0.3.0 版本基线）：'
        'docs/80-ATS319-V030-BASELINE.md 登记 S3 新实体/契约、API 面、测试 ID、'
        '证据规则与发行说明口径；探针实测 39 个引用路径 0 缺失、4 个 API 0 缺失、'
        '5 个证据 JSON 全绿、ST-001~024 实测 21/24 PASS 与余 3 项阻断一致、'
        '全量自测 3194 通过 / 0 失败 / 41 跳过，5/5 PASS；'
        '证据在 docs/evidence/ATS-319/。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-319 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-319')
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
    print(f'updated {target}: ATS-319 -> {STATUS}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
