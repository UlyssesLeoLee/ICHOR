"""ATS-304: sync docs/WBS.xlsx 「开发WBS」row for ATS-304.

Surgical XML patch only, order-independent and idempotent via
wbs_common.MARKERS. Refuses to write unless the real UT and real Bridge IT
evidence logs show zero failures.
"""
import argparse
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wbs_common import (SHEET1, SHEET2, cell_text, find_ats_row, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals, write_parts)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-304'
STATUS_REVIEW = '待审核'
MARKER = '【ATS-304】'
TERMINAL_STATUSES = ('已完成', '已取消')


def log_count(name):
    p = EVIDENCE / name
    if not p.is_file():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(r'^# pass (\d+)$', text, re.M)
    f = re.search(r'^# fail (\d+)$', text, re.M)
    if not m or not f or int(f.group(1)) != 0:
        raise SystemExit(f'refusing to write: {name} is not green')
    return int(m.group(1))


def build_note():
    ut = log_count('ut.log')
    it = log_count('it.log')
    return (
        'ATS-304 已交付并挂 Bridge（待审核，WDIO Tauri 实机 driver 与真机 ST 属未验证边界）：'
        'Playwright/WDIO 双引擎证据适配层（ai-engine-evidence/v1）——'
        '冻结 runs/attempts/evidence 词表与 EVIDENCE_KIND（report/trace/screenshot/video/log/console/network/diff），'
        'canonicalJson + SHA-256 可复算 run/attempt/evidence/query 摘要；'
        '保留 engineNative 引擎特有附件（Playwright workerIndex/steps、WDIO sessionId/windowTitle），'
        '拒绝绝对路径 evidence URI、未知词表、AI 身份与 autoCommit/autoMerge/autoRelease/release/bypass/forcePass；'
        '注入持久化 <ATS_DATA_DIR>/engines/state.json 与 /api/engines/* handler，全部挂载于会话 token 闸门之后；'
        f'实测纯核心 UT {ut}/{ut}、真 Bridge IT {it}/{it}（freePort + 隔离数据目录，含负控）；'
        '证据在 docs/evidence/ATS-304/。'
        '未验证（如实记录）：未运行 WDIO Tauri Service、未执行真机窗口 IPC/ST。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-304 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')

    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-304')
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
    print(f'updated {target}: ATS-304 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
