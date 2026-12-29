"""ATS-305: sync docs/WBS.xlsx 「开发WBS」row for ATS-305.

Surgical XML patch only; refuses to write unless the real UT evidence log is green.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-305'
STATUS_REVIEW = '待审核'
MARKER = '【ATS-305】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    p = EVIDENCE / 'ut.log'
    if not p.is_file():
        raise SystemExit('refusing to write: ATS-305 UT log missing')
    t = p.read_text(encoding='utf-8', errors='replace')
    m, f = re.search(r'^# pass (\d+)$', t, re.M), re.search(r'^# fail (\d+)$', t, re.M)
    if not m or not f or int(f.group(1)) != 0:
        raise SystemExit('refusing to write: ATS-305 UT log is not green')
    return (
        'ATS-305 已交付（待审核，真 WDIO 重试与真实运行器取消仍属未验证边界）：'
        '重试、失败分类及取消状态机一致性（ai-execution-state/v1）——'
        'server/engines/state-machine.mjs 纯核心（仅 node:crypto）区分 initial / playwright-retry / '
        'wdio-retry / manual-rerun 四种独立触发语义，自动推导 retry 归属并交叉拒绝跨引擎重试；'
        '确定性 classifyFailure（assertion/timeout/infrastructure/flaky/none/unknown）；'
        'queued/running/passed/failed/cancelled/interrupted 合法迁移表，'
        '无 attempt 或未解决失败恒不允许 pass，取消/中断后禁止继续摄入 attempt，'
        'manual-rerun 保留历史 attempt 并递增 cycle，canonicalJson+SHA-256 可复算 run/projection 摘要；'
        f'实测纯核心 UT {int(m.group(1))}/{int(m.group(1))}；证据在 docs/evidence/ATS-305/。'
        '未验证（如实记录）：未接真 WDIO Tauri Runner 与真机取消/崩溃回收。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-305 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-305')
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
    print(f'updated {target}: ATS-305 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
