"""ATS-115: sync docs/WBS.xlsx 「开发WBS」row for ATS-115.

Surgical XML patch only (no openpyxl / no rebuild), order-independent and
idempotent via wbs_common.MARKERS. Refuses to write unless the reproducible
release bundle manifest AND its extracted-bundle verification log are present.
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
RELEASE = ROOT / 'docs' / 'evidence' / 'RELEASE'
STATUS_REVIEW = '待审核'
MARKER = '【ATS-115】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    manifest_p = RELEASE / 'manifest.json'
    verify_p = RELEASE / 'verify-log.txt'
    if not manifest_p.is_file() or not verify_p.is_file():
        raise SystemExit('refusing to write: release manifest or verify-log.txt missing')
    m = json.loads(manifest_p.read_text(encoding='utf-8'))
    if m.get('verify') != 'OK' or m.get('contract') != 'ai-test-studio/release-bundle/1':
        raise SystemExit('refusing to write: release bundle verification not OK')
    if 'RESULT: OK' not in verify_p.read_text(encoding='utf-8', errors='replace'):
        raise SystemExit('refusing to write: verify-log.txt has no RESULT: OK')
    return (
        'ATS-115 已交付并挂 Bridge（待审核，签名安装包与 macOS/Linux 发行包属未验证边界）：'
        '可复现发行包与 SPDX 2.3 JSON SBOM（ai-test-studio/release-bundle/1）——'
        'tools/build_release_bundle.mjs 从 HEAD git ls-files 顺序打包，固定 DOS 时间戳与确定性 deflate，'
        'SBOM 列明依赖清单全部许可证；--verify 解压到干净目录并在独立端口真实启动 Bridge，'
        '逐条核验 /api/health、/api/session、/api/tms/contract、/api/quality-gate/contract、'
        '/api/assertion-guard/contract、/api/isolation/contract、/api/adversarial-st/contract、'
        '/api/engines/contract 与便携 UI；'
        f'实测 ZIP {m["entries"]} entries / {m["zipBytes"]} bytes / SHA-256 {m["zipSha256"][:16]}…、'
        f'SBOM {m["packages"]} 包且许可已知 {m["licenceKnown"]} 包，两次构建字节一致；'
        '证据在 docs/evidence/RELEASE/。'
        '未验证（如实记录）：未生成签名安装包、未构建 macOS/Linux 发行包、未做真实安装与回滚。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-115 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')

    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-115')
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
    print(f'updated {target}: ATS-115 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
