#!/usr/bin/env python3
"""ATS-406 updater copy-only verification (stdlib only).

Checks, on COPIES of docs/WBS.xlsx in a temp directory:
  1. idempotence: two runs of update_wbs_ats406.py are byte-identical;
  2. order-independence against update_wbs_ats218.py and update_wbs_ats405.py;
  3. the ATS-406 row holds 已完成/1/0 with a note quoting the MEASURED figures;
  4. the 总览 cached cells equal wbs_common.totals() derived from the sheet;
  5. the updater refuses to write when an evidence log is missing;
  6. the updater refuses when the static-guard negative control is not red;
  7. the real docs/WBS.xlsx is byte-identical before and after.

Usage: python tools/ats406-probes/verify_wbs_copy.py
"""
import hashlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools'))

import wbs_common  # noqa: E402
import update_wbs_ats406 as updater  # noqa: E402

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
tmp = Path(tempfile.mkdtemp(prefix='ats406-wbs-'))
try:
    copies = {}
    for name in ('a', 'b', 'c', 'd'):
        copies[name] = tmp / f'{name}.xlsx'
        shutil.copy2(WBS, copies[name])

    # 1. idempotence
    run_updater('update_wbs_ats406.py', copies['a'])
    once = sha(copies['a'])
    run_updater('update_wbs_ats406.py', copies['a'])
    record('idempotent: two runs byte-identical', sha(copies['a']) == once, once[:16])

    # 2a. order-independence with the ATS-218 updater
    run_updater('update_wbs_ats218.py', copies['a'])  # a: 406 -> 218
    run_updater('update_wbs_ats218.py', copies['b'])  # b: 218 -> 406
    run_updater('update_wbs_ats406.py', copies['b'])
    record('order-independent: 406->218 == 218->406', sha(copies['a']) == sha(copies['b']),
           sha(copies['b'])[:16])

    # 2b. order-independence with the ATS-405 updater
    run_updater('update_wbs_ats405.py', copies['c'])  # c: 405 -> 406
    run_updater('update_wbs_ats406.py', copies['c'])
    run_updater('update_wbs_ats406.py', copies['d'])  # d: 406 -> 405
    run_updater('update_wbs_ats405.py', copies['d'])
    record('order-independent: 406->405 == 405->406', sha(copies['c']) == sha(copies['d']),
           sha(copies['d'])[:16])

    # 3. the row itself, with figures read from committed logs
    parts = wbs_common.read_parts(copies['a'])
    sheet = wbs_common.sheet_cells(parts, wbs_common.SHEET2)
    row = next(c for c in sheet.values() if c.get('A') == 'ATS-406')
    note = row.get('T', '')
    figures_ok = all(f'{n}/{n}' in note for n in (
        updater.log_count('01-probe-worktree.log', r'^PROBE pass: (\d+) / \d+$'),
        updater.log_count('02-ut.log', r'^# pass (\d+)$'),
        updater.log_count('03-it.log', r'^# pass (\d+)$'),
        updater.log_count('04-mutation.log', r'^# pass (\d+)$'),
    ))
    record('row: 已完成/1/0 + marked note with measured figures',
           row.get('N') == '已完成' and row.get('O') == '1' and row.get('P') == '0'
           and updater.MARKER in note and figures_ok,
           f"N={row.get('N')} O={row.get('O')} P={row.get('P')}")

    # 4. derived totals vs the cached 总览 cells
    derived = wbs_common.totals(parts)
    overview = wbs_common.sheet_cells(parts, wbs_common.SHEET1)
    record('总览 cached cells equal the derived totals',
           int(overview[8]['B']) == derived['completed']
           and abs(float(overview[9]['B']) - derived['completion_rate']) < 1e-12
           and int(overview[10]['B']) == int(derived['sum_remaining']),
           f"completed={derived['completed']} remaining={int(derived['sum_remaining'])}")

    # 5. missing evidence log -> refuse (in-process; real logs untouched)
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

    # 6. a non-red negative control -> refuse
    bad = tmp / 'bad-evidence'
    bad.mkdir()
    for name in ('01-probe-worktree.log', '02-ut.log', '03-it.log', '04-mutation.log'):
        shutil.copy2(ROOT / 'docs' / 'evidence' / 'ATS-406' / name, bad / name)
    (bad / '05-static-guard.log').write_text('POSITIVE_EXIT=0\nINJECT_EXIT=0\n', encoding='utf-8')
    try:
        updater.EVIDENCE = bad
        try:
            updater.build_note()
            guard_refused = False
        except SystemExit as e:
            guard_refused = 'positive/negative controls are not green/red' in str(e)
    finally:
        updater.EVIDENCE = saved
    record('refuses to write when the --inject control is not red', guard_refused)

    # 7. the real workbook was never touched
    record('real docs/WBS.xlsx byte-identical', sha(WBS) == real_before, real_before[:16])
finally:
    shutil.rmtree(tmp, ignore_errors=True)

ok = all(rows)
print(f'\nverify pass: {sum(rows)} / {len(rows)}')
print(f'RESULT: {"OK" if ok else "FAIL"}')
sys.exit(0 if ok else 1)
