#!/usr/bin/env python3
"""ATS-405 updater copy-only verification (stdlib only).

Checks, on COPIES of docs/WBS.xlsx in a temp directory:
  1. idempotence: running update_wbs_ats405.py twice is byte-identical;
  2. order-independence: ATS-405 then ATS-218 == ATS-218 then ATS-405;
  3. the row holds 已完成/1/0 and the marked note with the MEASURED figures;
  4. the 总览 cached cells equal wbs_common.totals() derived from the sheet;
  5. the updater REFUSES to write when an evidence log is missing;
  6. the real docs/WBS.xlsx is byte-identical before and after.

Usage: python tools/ats405-probes/verify_wbs_copy.py
"""
import hashlib
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))

import wbs_common  # noqa: E402
import update_wbs_ats405 as updater  # noqa: E402

WBS = ROOT / 'docs' / 'WBS.xlsx'
PY = sys.executable
rows = []


def record(name, ok, detail=''):
    rows.append(ok)
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f' -- {detail}' if detail else ''))


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def run_updater(script, target):
    r = subprocess.run([PY, str(ROOT / 'tools' / script), '--xlsx', str(target)],
                       capture_output=True, text=True, encoding='utf-8', errors='replace')
    if r.returncode != 0:
        raise SystemExit(f'{script} failed: {r.stdout}\n{r.stderr}')
    return r.stdout


real_before = sha(WBS)
tmp = Path(tempfile.mkdtemp(prefix='ats405-wbs-'))
try:
    copy_a = tmp / 'a.xlsx'
    copy_b = tmp / 'b.xlsx'
    shutil.copy2(WBS, copy_a)
    shutil.copy2(WBS, copy_b)

    # 1. idempotence
    run_updater('update_wbs_ats405.py', copy_a)
    first = sha(copy_a)
    run_updater('update_wbs_ats405.py', copy_a)
    record('idempotent: two runs byte-identical', sha(copy_a) == first, first[:16])

    # 2. order-independence with the ATS-218 updater (shared 总览 cells)
    run_updater('update_wbs_ats218.py', copy_a)   # a: 405 -> 218
    run_updater('update_wbs_ats218.py', copy_b)   # b: 218 -> 405
    run_updater('update_wbs_ats405.py', copy_b)
    record('order-independent: 405->218 == 218->405', sha(copy_a) == sha(copy_b), sha(copy_b)[:16])

    # 3. the row itself
    parts = wbs_common.read_parts(copy_a)
    sheet = wbs_common.sheet_cells(parts, wbs_common.SHEET2)
    row = next(c for c in sheet.values() if c.get('A') == 'ATS-405')
    note = row.get('T', '')
    figures_ok = all(f'{n}/{n}' in note for n in (
        updater.log_count('02-generator-ut.log', r'^# pass (\d+)$'),
        updater.log_count('03-generator-it.log', r'^# pass (\d+)$'),
        updater.log_count('04-generator-mutation.log', r'^# pass (\d+)$'),
        updater.log_count('05-regression-ats404.log', r'^# pass (\d+)$'),
    ))
    record('row: 已完成/1/0 + marked note with measured figures',
           row.get('N') == '已完成' and row.get('O') == '1' and row.get('P') == '0'
           and updater.MARKER in note and figures_ok,
           f"N={row.get('N')} O={row.get('O')} P={row.get('P')}")

    # 4. derived totals vs the cached 总览 cells
    derived = wbs_common.totals(parts)
    overview = wbs_common.sheet_cells(parts, wbs_common.SHEET1)
    b8 = overview[8]['B']
    b9 = overview[9]['B']
    b10 = overview[10]['B']
    record('总览 cached cells equal the derived totals',
           int(b8) == derived['completed']
           and abs(float(b9) - derived['completion_rate']) < 1e-12
           and int(b10) == int(derived['sum_remaining']),
           f"completed={derived['completed']} remaining={int(derived['sum_remaining'])}")

    # 5. refusal when an evidence log is missing (in-process, real logs untouched)
    saved = updater.EVIDENCE
    try:
        updater.EVIDENCE = tmp / 'no-evidence'
        try:
            updater.build_note()
            refused = False
        except SystemExit as e:
            refused = 'refusing to write' in str(e)
    finally:
        updater.EVIDENCE = saved
    record('refuses to write without committed evidence logs', refused)

    # 6. the real workbook was never touched
    record('real docs/WBS.xlsx byte-identical', sha(WBS) == real_before, real_before[:16])
finally:
    shutil.rmtree(tmp, ignore_errors=True)

ok = all(rows)
print(f'\nverify pass: {sum(rows)} / {len(rows)}')
print(f'RESULT: {"OK" if ok else "FAIL"}')
sys.exit(0 if ok else 1)