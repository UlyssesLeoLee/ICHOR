"""ATS-109: sync docs/WBS.xlsx 「开发WBS」row for ATS-109.

Surgical XML patch only, order-independent and idempotent via
wbs_common.MARKERS. Refuses to write unless the real Chromium Reporter/Trace/
screenshot/video chain and its SHA-256 manifest replay are both green.
"""
import argparse
import json
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wbs_common import (SHEET1, SHEET2, cell_text, find_ats_row, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals, write_parts)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-109'
STATUS_REVIEW = '待审核'
MARKER = '【ATS-109】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    probe = EVIDENCE / 'probe-reporter-after-cli.log'
    chain = EVIDENCE / '02-verify-archive-chain.log'
    man = EVIDENCE / 'archive-manifest.json'
    if not (probe.is_file() and chain.is_file() and man.is_file()):
        raise SystemExit('refusing to write: ATS-109 evidence files missing')
    if '0/5 项未验证' not in probe.read_text(encoding='utf-8', errors='replace'):
        raise SystemExit('refusing to write: ATS-109 probe is not 5/5 PASS')
    text = chain.read_text(encoding='utf-8', errors='replace')
    if 'RESULT: OK' not in text:
        raise SystemExit('refusing to write: archive chain check is not OK')
    counts = dict(re.findall(r'\[PASS\] (\w+)-artifacts: (\d+)', text))
    m = json.loads(man.read_text(encoding='utf-8'))
    if m.get('result') != 'OK' or m.get('outcomes', {}).get('passed', 0) < 1 or m.get('outcomes', {}).get('failed', 0) < 1:
        raise SystemExit('refusing to write: manifest does not prove 1 PASS + 1 FAIL')
    return (
        'ATS-109 已交付（待审核，截图/视频配置属夹具条件实测，不代表全产品 ST 通过）：'
        '真实 Reporter/Trace/截图/视频归档复核（ai-test-studio/evidence-archive/1）——'
        '本机安装真实 @playwright/test CLI 并在真实 Chromium 上执行 1 PASS + 1 FAIL 夹具，'
        f'产出 report.json/html 报告、{counts.get("trace", "?")} 个 trace zip、'
        f'{counts.get("screenshot", "?")} 张截图与 {counts.get("video", "?")} 段视频；'
        f'PASS/FAIL 均在报告中可定位，{len(m["files"])} 个归档文件的 SHA-256 清单逐条复算一致；'
        'ATS-109 探针 5/5 PASS（局部 CLI、npx、浏览器注册表、preflight、条件实测）；'
        '证据在 docs/evidence/ATS-109/。'
        '未验证（如实记录）：未执行 v0.1.1 全量 ST-001~024（ATS-114）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-109 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')

    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-109')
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
    print(f'updated {target}: ATS-109 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
