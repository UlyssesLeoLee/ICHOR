"""ATS-311: sync docs/WBS.xlsx 「开发WBS」row for ATS-311.

Surgical XML patch only; refuses to write unless the real Playwright trace
locator probe AND pure-core UT log are green.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-311'
STATUS_REVIEW = '待审核'
MARKER = '【ATS-311】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    probe_log = EVIDENCE / '01-probe-trace-locator.log'
    probe_json = EVIDENCE / 'probe-trace-locator.json'
    ut = EVIDENCE / 'ut.log'
    if not (probe_log.is_file() and probe_json.is_file() and ut.is_file()):
        raise SystemExit('refusing to write: ATS-311 evidence missing')
    if 'RESULT: OK' not in probe_log.read_text(encoding='utf-8', errors='replace'):
        raise SystemExit('refusing to write: ATS-311 probe is not OK')
    t = ut.read_text(encoding='utf-8', errors='replace')
    m, f = re.search(r'^# pass (\d+)$', t, re.M), re.search(r'^# fail (\d+)$', t, re.M)
    if not m or not f or int(f.group(1)) != 0:
        raise SystemExit('refusing to write: ATS-311 UT log is not green')
    r = json.loads(probe_json.read_text(encoding='utf-8'))
    loc = r.get('located', {})
    if not loc.get('setContent') or not loc.get('expect'):
        raise SystemExit('refusing to write: exact source locations not measured')
    return (
        'ATS-311 已交付（待审核，UI 点击跳转与真机 trace 面板联动属未验证边界）：'
        '从 Trace 步骤跳转原始代码定位（ai-trace-source-locator/v1）——'
        'server/engines/trace-locator.mjs 纯核心（仅 node:crypto）解析真实 Playwright '
        'test.trace JSONL before 步骤与源码 stack 帧，按注入 allowedRoots 归一化绝对路径为仓库相对路径，'
        '拒绝路径穿越与根外绝对路径；重复标题返回 ambiguous-step 并要求 callId 消歧，'
        '无 stack 帧或未命中返回 source-not-found 且显式提示不猜测；人工署名与禁用自动动作恒拒；'
        f'真实 Chromium trace 实测 {r["traceLines"]} 行 / {r["indexedSteps"]} 步骤，'
        f'Set content -> {loc["setContent"]["file"]}:{loc["setContent"]["line"]}:{loc["setContent"]["column"]}、'
        f'Expect -> {loc["expect"]["file"]}:{loc["expect"]["line"]}:{loc["expect"]["column"]}，'
        f'探针 7/7、纯核心 UT {int(m.group(1))}/{int(m.group(1))}；证据在 docs/evidence/ATS-311/。'
        '未验证（如实记录）：未做 UI 点击跳转与真实 IDE 集成。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-311 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-311')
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
    print(f'updated {target}: ATS-311 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
