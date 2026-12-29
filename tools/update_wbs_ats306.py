"""ATS-306: sync docs/WBS.xlsx 「开发WBS」row for ATS-306.

Surgical XML patch only; refuses to write unless the real Job Object crash
recovery and TMS history/audit durability probe is green.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-306' / 'st-win-recovery.json'
STATUS = '已完成'
MARKER = '【ATS-306】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    if not EVIDENCE.is_file():
        raise SystemExit('refusing to write: ATS-306 evidence missing')
    r = json.loads(EVIDENCE.read_text(encoding='utf-8'))
    if r.get('failed') != 0 or r.get('passed', 0) < 4:
        raise SystemExit('refusing to write: ATS-306 probe is not green')
    return (
        'ATS-306 已完成（Windows 真机实测）：'
        '真实 MSVC Tauri EXE 在隔离数据目录启动并写入人工署名 TMS 用例与审计链，'
        '使用 taskkill /T /F 强杀外壳使 RunEvent::Exit 与 Drop 均不执行，'
        'Windows Job Object 回收整个子进程树：shellAlive=false、visibleWindows=0、Bridge 端口可再绑定；'
        '同数据目录换端口重启后 TMS 历史标记与审计链完整恢复，4/4 PASS；'
        '证据在 docs/evidence/ATS-306/。未验证：跨 OS 与远程 Runner 监督器。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-306 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-306')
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
    print(f'updated {target}: ATS-306 -> {STATUS}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
