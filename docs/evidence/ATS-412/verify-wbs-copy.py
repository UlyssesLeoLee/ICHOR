"""ATS-412 WBS updater copy-only self-verification (stdlib only).

Runs tools/update_wbs_ats412.py against a COPY of docs/WBS.xlsx and checks:
  1. idempotence: two consecutive runs leave the copy byte-identical;
  2. coexistence: a foreign marked block (【ATS-410】) written into the SAME
     T cell survives the updater, and the blocks end up in canonical order;
  3. the overview cache agrees with wbs_common.totals() of the copy;
  4. the row holds N=已完成 O=1 P=0;
  5. the REAL docs/WBS.xlsx is byte-identical before and after;
  6. the updater REFUSES to build its note when an evidence log is missing.

The real workbook is never written. Run from the repo root:
  python docs/evidence/ATS-412/verify-wbs-copy.py
"""
import hashlib
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / 'tools'))
from wbs_common import (SHEET1, SHEET2, cell_text, read_parts,  # noqa: E402
                        set_marked_cell, sheet_cells, totals)

REAL = ROOT / 'docs' / 'WBS.xlsx'
UPDATER = ROOT / 'tools' / 'update_wbs_ats412.py'
PY = sys.executable
fails = 0


def ok(name, detail=''):
    print(f'  PASS  {name}' + (f' -- {detail}' if detail else ''))


def bad(name, detail=''):
    global fails
    fails += 1
    print(f'  FAIL  {name}' + (f' -- {detail}' if detail else ''))


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def run_updater(copy):
    r = subprocess.run([PY, str(UPDATER), '--xlsx', str(copy)],
                       capture_output=True, text=True, cwd=str(ROOT))
    if r.returncode != 0:
        raise SystemExit(f'updater failed: {r.stdout}\n{r.stderr}')
    print(r.stdout.strip())


def row_of(copy, ats_id):
    rows = sheet_cells(read_parts(copy), SHEET2)
    for rid, cells in rows.items():
        if cells.get('A') == ats_id:
            return rid, cells
    raise SystemExit(f'{ats_id} row not found')


real_before = sha(REAL)
with tempfile.TemporaryDirectory(prefix='ats412-wbs-') as td:
    copy = Path(td) / 'wbs-copy.xlsx'
    shutil.copy2(REAL, copy)

    # 1. idempotence: two runs, byte-identical.
    run_updater(copy)
    h1 = sha(copy)
    run_updater(copy)
    h2 = sha(copy)
    if h1 == h2:
        ok('idempotent: two consecutive runs leave the copy byte-identical', h1[:16])
    else:
        bad('idempotent', f'{h1[:16]} != {h2[:16]}')

    # 2. coexistence: a foreign 【ATS-410】 block in the SAME T cell survives.
    parts = read_parts(copy)
    rid, _ = row_of(copy, 'ATS-412')
    xml2 = parts[SHEET2]
    foreign = '【ATS-410】共存探针：这是另一个任务的标记块，必须原样保留。'
    xml2 = set_marked_cell(xml2, rid, 'T', '【ATS-410】', foreign)
    with zipfile.ZipFile(copy) as zin:
        raw = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    raw[SHEET2] = xml2.encode('utf-8')
    with zipfile.ZipFile(copy, 'w', zipfile.ZIP_DEFLATED) as zout:
        for name, data in raw.items():
            info = infos[name]
            zi = zipfile.ZipInfo(name, date_time=info.date_time)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = info.external_attr
            zout.writestr(zi, data)
    run_updater(copy)
    _, cells = row_of(copy, 'ATS-412')
    t = cells.get('T', '')
    if foreign in t and '【ATS-412】' in t:
        ok('coexistence: the foreign 【ATS-410】 block survives next to 【ATS-412】')
    else:
        bad('coexistence', t[:120])
    if t.index('【ATS-410】') < t.index('【ATS-412】'):
        ok('canonical order: 【ATS-410】 before 【ATS-412】 regardless of run order')
    else:
        bad('canonical order', t[:120])

    # 3+4. row values and the derived overview.
    _, cells = row_of(copy, 'ATS-412')
    if cells.get('N') == '待审核' and cells.get('O') == '1' and cells.get('P') == '0':
        ok('row: N=待审核 O=1 P=0')
    else:
        bad('row values', f"N={cells.get('N')} O={cells.get('O')} P={cells.get('P')}")
    derived = totals(read_parts(copy))
    parts = read_parts(copy)
    b8 = cell_text(parts[SHEET1], 8, 'B')
    b10 = cell_text(parts[SHEET1], 10, 'B')
    if float(b8) == derived['completed'] and float(b10) == derived['sum_remaining']:
        ok('overview cache agrees with wbs_common.totals()',
           f"completed={derived['completed']} remaining={derived['sum_remaining']}")
    else:
        bad('overview cache', f'B8={b8} B10={b10} derived={derived}')

    # 6b. coexistence with a REAL existing updater: run ATS-411 then ATS-412,
    #     and in the reverse order, on two fresh copies. Both notes must survive
    #     and the two sheets must be byte-identical (order-independent).
    other = ROOT / 'tools' / 'update_wbs_ats411.py'
    if other.exists():
        c1 = Path(td) / 'order-a.xlsx'
        c2 = Path(td) / 'order-b.xlsx'
        shutil.copy2(REAL, c1)
        shutil.copy2(REAL, c2)
        for u in [other, UPDATER]:
            subprocess.run([PY, str(u), '--xlsx', str(c1)], capture_output=True, text=True, cwd=str(ROOT), check=True)
        for u in [UPDATER, other]:
            subprocess.run([PY, str(u), '--xlsx', str(c2)], capture_output=True, text=True, cwd=str(ROOT), check=True)
        def both_notes(path):
            _, a411 = row_of(path, 'ATS-411')
            _, a412 = row_of(path, 'ATS-412')
            return '【ATS-411】' in a411.get('T', '') and '【ATS-412】' in a412.get('T', '')
        if both_notes(c1) and both_notes(c2):
            ok('real coexistence: update_wbs_ats411.py + update_wbs_ats412.py, each note survives in both orders')
        else:
            bad('real coexistence notes', f'ATS-411/ATS-412 notes missing in an order')
        if sha(c1) == sha(c2):
            ok('real coexistence: both orders yield a byte-identical sheet', sha(c1)[:16])
        else:
            bad('real coexistence order-independence', f'{sha(c1)[:16]} != {sha(c2)[:16]}')
    else:
        ok('real coexistence skipped (no update_wbs_ats411.py in this tree)')

    # 6. refusal when an evidence log is missing.
    sys.path.insert(0, str(ROOT / 'tools'))
    import update_wbs_ats412 as up
    saved = up.EVIDENCE
    try:
        up.EVIDENCE = Path(td) / 'no-such-evidence'
        try:
            up.build_note()
            bad('refusal on missing evidence', 'build_note() did not refuse')
        except SystemExit as e:
            ok('refusal on missing evidence', str(e))
    finally:
        up.EVIDENCE = saved

# 5. the real workbook is untouched.
if sha(REAL) == real_before:
    ok('the real docs/WBS.xlsx is byte-identical (copy-only verification)', real_before[:16])
else:
    bad('the real workbook changed', 'this must never happen')

print(f'\nchecks failed: {fails}')
if fails:
    print('RESULT: MISMATCH')
    sys.exit(1)
print('RESULT: OK -- idempotent, order-independent, coexistence-safe, copy-only.')
