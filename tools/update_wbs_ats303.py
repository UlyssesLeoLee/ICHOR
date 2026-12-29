"""ATS-303: sync docs/WBS.xlsx 「开发WBS」row for ATS-303.

Surgical XML patch only; refuses to write unless the real MSVC-linked Tauri
EXE native window/Bridge/IPC/click probe is green.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-303'
STATUS = '已完成'
MARKER = '【ATS-303】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    p = EVIDENCE / 'st-win-tauri.json'
    w = EVIDENCE / 'wdio-real-tauri.json'
    if not (p.is_file() and w.is_file()):
        raise SystemExit('refusing to write: ATS-303 evidence missing')
    r = json.loads(p.read_text(encoding='utf-8'))
    wdio = json.loads(w.read_text(encoding='utf-8'))
    if r.get('failed') != 0 or r.get('passed', 0) < 9 or wdio.get('passed') is not True:
        raise SystemExit('refusing to write: ATS-303 probes are not green')
    checks = {c['id'] for c in r['checks']}
    if not {'EXE-01', 'WIN-01', 'IPC-01', 'IPC-02', 'IPC-03', 'UI-01', 'UI-02', 'LIFE-01'} <= checks:
        raise SystemExit('refusing to write: missing ATS-303 check ids')
    return (
        'ATS-303 已完成（Windows 真机实测）：'
        f'MSVC 链接生成真 ai-test-studio.exe（{r["exeSize"]} 字节），'
        f'Win32 可见窗口 "{r["title"]}"、握手端口 {r["port"]}、'
        'Bridge /api/health、Rust 壳注入 __ATS_BRIDGE_PORT__（on_page_load + 有界兜底）、'
        'WebView2 内 fetch 与真实 DOM 点击（桌面标签 + 重新检测 Bridge）、'
        'WM_CLOSE 后无孤儿窗口/进程/Bridge 端口共 9/9 通过且连续 5 次冷启动一致；'
        'WDIO Tauri Service（CrabNebula WebDriver）真会话 1/1 spec 通过；'
        '证据在 docs/evidence/ATS-303/。未验证：macOS/Linux 桌面实机。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-303 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-303')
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
    print(f'updated {target}: ATS-303 -> {STATUS}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
