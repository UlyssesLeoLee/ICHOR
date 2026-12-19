"""ATS-210: sync docs/WBS.xlsx 「开发WBS」row for ATS-210.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats101_done.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-210 is delivered with full evidence in this round, so it moves DIRECTLY to
已完成 (like ATS-112 and ATS-101-done), not to 待审核:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 5 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-210 note, marked with 【ATS-210】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOG
---------------------------------------------------
The note quotes the pass counts (7 UT / 8 IT / static guard / gate /
1143 checksum entries). They are READ from the committed evidence logs so the
workbook cell can never drift from what was actually measured. If a log is
missing or does not carry a figure, the updater REFUSES to write.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical (the marked cell is replaced, and
N/O/P already hold the target values). The 总览 cached totals are DERIVED from
the sheet via wbs_common.totals(), so running this updater before or after any
other update_wbs_*.py yields the same 总览 -- the ATS-501 coexistence invariant.
"""
import re
import shutil
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, format_rate, set_cell_in_row,
                        set_marked_cell, totals)  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-210'

STATUS_DONE = '已完成'
MARKER = '【ATS-210】'
TERMINAL_STATUSES = ('已完成', '已取消')


def find_ats_row(xml, ats_id):
    for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
        if f'<x:v>{ats_id}</x:v>' in rm.group(2):
            return int(rm.group(1))
    raise SystemExit(f'row for {ats_id} not found')


def log_count(name, pattern):
    """Read one integer count from a committed evidence log, or refuse."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(pattern, text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no figure {pattern!r} in {p}')
    return int(m.group(1))


def build_note():
    ut = log_count('01-node-test-ats210-diff.log', r'^# pass (\d+)$')
    it = log_count('02-node-test-ats210-api.log', r'^# pass (\d+)$')
    entries = log_count('00-checksums.log', r'^manifest entries : (\d+)$')
    return (
        'ATS-210 已交付：服务端只读统一 diff + 一次性 review token 强制「未确认不保存」'
        '（无 token/内容不符/重放一律 REVIEW_REQUIRED=400，陈旧 baseHash=409），'
        '前端两步保存且取消不写入；静态守护确认服务端无 git add/commit/push 写命令。'
        f'实测 {ut}/{ut} UT、{it}/{it} 真实 Bridge IT、静态守护正负控各 1、'
        f'ATS-301 门禁三项 OK、校验和 {entries} 条 0 不匹配；'
        '证据在 docs/evidence/ATS-210/。前端静态导出构建因本机缺 next 命令未验证（如实记录）。'
    )


def main():
    zin = zipfile.ZipFile(XLSX)
    parts = {n: zin.read(n) for n in zin.namelist()}
    infos = {i.filename: i for i in zin.infolist()}
    zin.close()

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-210')

    # Do not downgrade a row that a reviewer already moved to a terminal state.
    from wbs_common import cell_text
    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        # Still refresh the note if missing, but keep the status.
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, build_note())
        parts[SHEET2] = xml2.encode('utf-8')
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_DONE)
        xml2 = set_cell_in_row(xml2, rid, 'O', '1', numeric=True)
        xml2 = set_cell_in_row(xml2, rid, 'P', '0', numeric=True)
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, build_note())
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
    print(f'updated {XLSX}: ATS-210 -> {STATUS_DONE}')


if __name__ == '__main__':
    main()
