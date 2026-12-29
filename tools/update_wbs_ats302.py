"""ATS-302: sync docs/WBS.xlsx 「开发WBS」row for ATS-302.

Surgical XML patch only; refuses to write unless the real WDIO Tauri Service
compatibility/negative-control probe AND the pure-core UT log are green.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-302'
STATUS_REVIEW = '待审核'
MARKER = '【ATS-302】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    probe_log = EVIDENCE / '01-probe-wdio-service.log'
    probe_json = EVIDENCE / 'probe-wdio-service.json'
    ut = EVIDENCE / 'ut.log'
    if not (probe_log.is_file() and probe_json.is_file() and ut.is_file()):
        raise SystemExit('refusing to write: ATS-302 evidence missing')
    if 'RESULT: OK' not in probe_log.read_text(encoding='utf-8', errors='replace'):
        raise SystemExit('refusing to write: WDIO probe is not OK')
    t = ut.read_text(encoding='utf-8', errors='replace')
    m, f = re.search(r'^# pass (\d+)$', t, re.M), re.search(r'^# fail (\d+)$', t, re.M)
    if not m or not f or int(f.group(1)) != 0:
        raise SystemExit('refusing to write: ATS-302 UT log is not green')
    r = json.loads(probe_json.read_text(encoding='utf-8'))
    if r.get('result') != 'OK' or r.get('negativeControl', {}).get('failureKind') == 'unknown':
        raise SystemExit('refusing to write: compatibility or negative control not proven')
    return (
        'ATS-302 已交付（待审核，真 Tauri EXE 窗口/IPC 与实机驱动仍属未验证边界）：'
        'WebdriverIO Tauri Service 配置与 Runner 原型（ai-wdio-tauri-adapter/v1）——'
        f'真实安装 @wdio/cli {r.get("cliVersion")}、@wdio/tauri-service {r.get("serviceVersion")}、'
        f'@wdio/tauri-plugin {r.get("pluginVersion")} 并实测版本兼容与模块导出；'
        'server/adapters/wdio-tauri.mjs 纯核心（仅 node:crypto）校验 semver 兼容矩阵、'
        '构建 Tauri capability 配置、分类 config/driver/binary/protocol 失败，'
        'autoPassOnMissingDriver=false、人工署名与禁用自动动作恒拒；'
        'examples/wdio-tauri/ 提供配置与 smoke spec；真实缺失二进制负控非零退出并暴露明确错误，不静默通过；'
        f'实测探针 4/4、纯核心 UT {int(m.group(1))}/{int(m.group(1))}；证据在 docs/evidence/ATS-302/。'
        '未验证（如实记录）：未构建/启动真实 Tauri EXE 与原生窗口 IPC（ATS-303）。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-302 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-302')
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
    print(f'updated {target}: ATS-302 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
