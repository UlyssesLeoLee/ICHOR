"""ATS-112: mark the WBS row 已完成 now that the evidence was collected.

This replays the ATS-112 state change that was originally applied through the
spreadsheet editor. That editor rewrote the workbook's XML from the `x:`-prefix
+ inline-string form into the default-namespace + sharedStrings form, which
silently broke every `tools/update_wbs_*.py` (they match `<x:v>ATS-112</x:v>`).
Replaying the change with THIS updater on the ORIGINAL-format workbook keeps
the format the updaters depend on, so the ATS-501 coexistence gate holds.

Surgical edit, no openpyxl / no rebuild: 
  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): 4 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): append the 【ATS-112】 measured-summary block

Idempotent: a re-run keeps the terminal status and replaces only the marked
block. The 总览 cached totals are DERIVED from the sheet, so order vs other
updaters does not matter.
"""
import re
import shutil
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, cell_text, format_rate,
                        set_cell_in_row, set_marked_cell, totals)  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'

STATUS_DONE = '已完成'
MARKER = '【ATS-112】'
TERMINAL_STATUSES = ('已完成', '已取消')

# The measured summary, frozen from the ATS-112 evidence run (commit 12ca75f).
NOTE = (
    'ATS-112 已交付：错误按码归类（PROJECT_PATH_NOT_FOUND/NOT_A_DIRECTORY/RUN_NOT_ACTIVE=400，'
    'ARTIFACT_NOT_FOUND=404）并脱敏绝对路径；源码保存改为 rename 原子提交且有提交前复检；'
    '实测 6/6 UT、6/6 真实 Bridge IT、1/1 变异负控、64 项错误作用域回归（60 通过/0 失败/4 跳过）、'
    'ATS-301 门禁三项 OK、校验和 1130 条 0 不匹配；证据在 docs/evidence/ATS-112/，证据树 12ca75f；'
    '全量 npm test 的 8 项失败均为改动前既有问题（4 项缺 Playwright CLI、3 项 ATS-308 变异锚点过期、'
    '1 项并发超时）。'
)


def find_ats_row(xml, ats_id):
    for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
        if f'<x:v>{ats_id}</x:v>' in rm.group(2):
            return int(rm.group(1))
    raise SystemExit(f'row for {ats_id} not found')


def main():
    zin = zipfile.ZipFile(XLSX)
    parts = {n: zin.read(n) for n in zin.namelist()}
    infos = {i.filename: i for i in zin.infolist()}
    zin.close()

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-112')
    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, NOTE)
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_DONE)
        xml2 = set_cell_in_row(xml2, rid, 'O', '1', numeric=True)
        xml2 = set_cell_in_row(xml2, rid, 'P', '0', numeric=True)
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, NOTE)
    parts[SHEET2] = xml2.encode('utf-8')

    xml1 = parts[SHEET1].decode('utf-8')
    derived = totals(parts)
    xml1 = set_cell_in_row(xml1, 8, 'B', str(derived['completed']), numeric=True)
    xml1 = set_cell_in_row(xml1, 9, 'B', format_rate(derived['completion_rate']), numeric=True)
    xml1 = set_cell_in_row(xml1, 10, 'B', repr(int(derived['sum_remaining'])), numeric=True)
    parts[SHEET1] = xml1.encode('utf-8')

    tmp = XLSX.with_suffix('.xlsx.tmp')
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for name, data in parts.items():
            info = infos[name]
            zi = zipfile.ZipInfo(name, date_time=info.date_time)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = info.external_attr
            zout.writestr(zi, data)
    shutil.copy2(tmp, XLSX)
    tmp.unlink()
    print(f'updated {XLSX}: ATS-112 -> {STATUS_DONE}')


if __name__ == '__main__':
    main()
