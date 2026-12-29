"""ATS-316: sync docs/WBS.xlsx 「开发WBS」row for ATS-316.

Surgical XML patch only, order-independent and idempotent via
wbs_common.MARKERS. Refuses to write unless the real probe evidence exists and
its canonical digest replays cleanly.
"""
import argparse
import hashlib
import json
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wbs_common import (SHEET1, SHEET2, cell_text, find_ats_row, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals, write_parts)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence'
STATUS_REVIEW = '待审核'
MARKER = '【ATS-316】'
TERMINAL_STATUSES = ('已完成', '已取消')


def canonical(value):
    if value is None or isinstance(value, (str, int, float, bool)):
        return json.dumps(value, ensure_ascii=False, separators=(',', ':'))
    if isinstance(value, list):
        return '[' + ','.join(canonical(v) for v in value) + ']'
    return '{' + ','.join(json.dumps(k) + ':' + canonical(v)
                         for k, v in sorted(value.items()) if v is not None) + '}'


def build_note():
    p = EVIDENCE / 'PLATFORM-MATRIX.json'
    md = EVIDENCE / 'PLATFORM-MATRIX.md'
    if not p.is_file() or not md.is_file():
        raise SystemExit('refusing to write: PLATFORM-MATRIX.json / .md missing')
    r = json.loads(p.read_text(encoding='utf-8'))
    if r.get('contract') != 'ai-test-studio/platform-matrix/1':
        raise SystemExit('refusing to write: wrong platform matrix contract')
    if hashlib.sha256(canonical({k: v for k, v in r.items() if k != 'digest'}).encode('utf-8')).hexdigest() != r.get('digest'):
        raise SystemExit('refusing to write: platform matrix digest mismatch')
    if r.get('digest') not in md.read_text(encoding='utf-8'):
        raise SystemExit('refusing to write: markdown does not carry the replayable digest')
    return (
        'ATS-316 已交付（待审核，macOS/Linux 与真实 WebView2/EXE 属未验证边界）：'
        '平台兼容矩阵真实探测（ai-test-studio/platform-matrix/1）——'
        '只读探测宿主 OS/架构/Node 与 npm/git/python/rustc/cargo/docker 及本地 Playwright/WDIO/Three.js 版本，'
        '调用 ATS-415 宿主能力探测读取 Docker 管道与 wsl.exe 状态但不启动守护进程、不调用 wsl.exe；'
        f'实测 {r["host"]["platform"]}/{r["host"]["arch"]} release {r["host"]["release"]}，'
        f'摘要 {r["digest"][:16]}…；Bridge/TMS/双引擎适配层/美漫 3D 实测可用，'
        'Playwright CLI 与 WDIO Tauri 驱动 absent、Docker 管道不可达、wsl.exe 被策略阻断，'
        'WebView2 注册表探测受宿主命令策略阻断（如实标记未探测），macOS 与 Linux 明确未验证且不外推 Windows 结论；'
        '证据在 docs/evidence/PLATFORM-MATRIX.md 与 PLATFORM-MATRIX.json。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-316 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')

    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-316')
    note = build_note()

    if cell_text(xml2, rid, 'N') not in TERMINAL_STATUSES:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_REVIEW)
        xml2 = set_cell_in_row(xml2, rid, 'O', '1', numeric=True)
        xml2 = set_cell_in_row(xml2, rid, 'P', '0', numeric=True)
    xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
    parts[SHEET2] = xml2.encode('utf-8')

    xml1 = parts[SHEET1].decode('utf-8')
    derived = totals(parts)
    xml1 = set_cell_in_row(xml1, 8, 'B', str(derived['completed']), numeric=True)
    xml1 = set_cell_in_row(xml1, 9, 'B', format_rate(derived['completion_rate']), numeric=True)
    xml1 = set_cell_in_row(xml1, 10, 'B', repr(int(derived['sum_remaining'])), numeric=True)
    parts[SHEET1] = xml1.encode('utf-8')

    write_parts(target, parts, infos)
    print(f'updated {target}: ATS-316 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
