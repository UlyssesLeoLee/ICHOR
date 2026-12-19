"""ATS-217: the WBS updater's evidence gate must REFUSE on bad evidence.

Runs tools/update_wbs_ats217.py inside an ISOLATED scratch tree
(.ats217-scratch/updgate) with its own copy of wbs_common.py, the four
evidence logs and the workbook, so neither the real evidence tree nor
docs/WBS.xlsx is ever touched. Scenarios:

  1. all-good            -> writes row 38 已完成/1/0, note carries 【ATS-217】
  2. idempotent          -> second all-good run is byte-identical
  3. missing-all         -> REFUSES (logs absent)
  4. st-perf-fail        -> REFUSES (PERF assertion not PASS)
  5. st-conc-fail        -> REFUSES (CONCURRENCY assertion not PASS)
  6. no-json-figures     -> REFUSES (ST-JSON block removed)
  7. neg-not-red         -> REFUSES (delay control did not go red)
  8. recovery-not-green  -> REFUSES (recovery not green)

Every refusal must leave the workbook copy byte-identical. Exit code = number
of failed scenarios. Usage: python tools/ats217-probes/check-updater-gate.py
"""
import re
import shutil
import subprocess
import sys
from pathlib import Path

sys.stdout.reconfigure(encoding='utf-8')
ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / '.ats217-scratch' / 'updgate'
LOGS = ('03-st-ats217.log', '04-neg-index-delay.log',
        '05-neg-shared-seq.log', '06-st-recovery.log')

(WORK / 'tools').mkdir(parents=True, exist_ok=True)
EV = WORK / 'docs' / 'evidence' / 'ATS-217'
EV.mkdir(parents=True, exist_ok=True)
shutil.copy2(ROOT / 'tools' / 'update_wbs_ats217.py', WORK / 'tools' / 'update_wbs_ats217.py')
shutil.copy2(ROOT / 'tools' / 'wbs_common.py', WORK / 'tools' / 'wbs_common.py')
PRISTINE = {n: (ROOT / 'docs' / 'evidence' / 'ATS-217' / n).read_bytes() for n in LOGS}
BASE = (ROOT / 'docs' / 'WBS.xlsx').read_bytes()
WBS = WORK / 'WBS.copy.xlsx'
UPD = WORK / 'tools' / 'update_wbs_ats217.py'


def reset():
    for n, b in PRISTINE.items():
        (EV / n).write_bytes(b)
    WBS.write_bytes(BASE)


def run():
    return subprocess.run([sys.executable, str(UPD), str(WBS)],
                          capture_output=True, text=True, encoding='utf-8',
                          errors='replace', cwd=str(ROOT))


def tamper(name, old, new):
    p = EV / name
    data = p.read_bytes()
    assert old in data, f'anchor not found in {name}'
    p.write_bytes(data.replace(old, new, 1))


fail = 0


def check(label, cond, detail=''):
    global fail
    if cond:
        print(f'  PASS  {label}')
    else:
        fail += 1
        print(f'  FAIL  {label} {detail}')


print('=== ATS-217 updater evidence-gate probe (isolated scratch tree) ===')
print(f'scratch: {WORK}')

# 1. all-good writes the row
reset()
r = run()
check('all-good: updater exits 0', r.returncode == 0, r.stdout + r.stderr)
sys.path.insert(0, str(ROOT / 'tools'))
from wbs_common import read_parts, sheet_cells  # noqa: E402
s2 = sheet_cells(read_parts(str(WBS)), 'xl/worksheets/sheet2.xml')
row = next(c for c in s2.values() if c.get('A') == 'ATS-217')
check('all-good: row 38 reads 已完成/1/0',
      (row.get('N'), row.get('O'), row.get('P')) == ('已完成', '1', '0'), str(row))
check('all-good: note carries 【ATS-217】 and measured figures',
      '【ATS-217】' in (row.get('T') or '')
      and re.search(r'冷 \d+ms、热 p50=\d+ms/p95=\d+ms/max=\d+ms', row.get('T') or '') is not None,
      (row.get('T') or '')[:80])
once = WBS.read_bytes()

# 2. idempotent
r = run()
check('idempotent: second run exits 0 and is byte-identical',
      r.returncode == 0 and WBS.read_bytes() == once, r.stdout + r.stderr)

# 3. missing-all
reset()
EV.rename(EV.with_name('ATS-217.off'))
r = run()
EV.with_name('ATS-217.off').rename(EV)
check('missing-all: REFUSES and leaves the copy untouched',
      r.returncode != 0 and 'refusing to write' in (r.stdout + r.stderr)
      and WBS.read_bytes() == BASE, r.stdout + r.stderr)

# 4. st-perf-fail
reset()
tamper('03-st-ats217.log', b'ASSERT PERF-INDEX-BUDGET: PASS', b'ASSERT PERF-INDEX-BUDGET: FAIL')
r = run()
check('st-perf-fail: REFUSES and leaves the copy untouched',
      r.returncode != 0 and 'refusing to write' in (r.stdout + r.stderr)
      and WBS.read_bytes() == BASE, r.stdout + r.stderr)

# 5. st-conc-fail
reset()
tamper('03-st-ats217.log', b'ASSERT CONCURRENCY-NO-OVERLAP: PASS', b'ASSERT CONCURRENCY-NO-OVERLAP: FAIL')
r = run()
check('st-conc-fail: REFUSES and leaves the copy untouched',
      r.returncode != 0 and 'refusing to write' in (r.stdout + r.stderr)
      and WBS.read_bytes() == BASE, r.stdout + r.stderr)

# 6. no-json-figures
reset()
p = EV / '03-st-ats217.log'
p.write_bytes(re.sub(rb'--- ST-JSON-BEGIN ---.*?--- ST-JSON-END ---', b'', p.read_bytes(), flags=re.S))
r = run()
check('no-json-figures: REFUSES and leaves the copy untouched',
      r.returncode != 0 and 'refusing to write' in (r.stdout + r.stderr)
      and WBS.read_bytes() == BASE, r.stdout + r.stderr)

# 7. neg-not-red
reset()
tamper('04-neg-index-delay.log', b'ASSERT PERF-INDEX-BUDGET: FAIL', b'ASSERT PERF-INDEX-BUDGET: PASS')
r = run()
check('neg-not-red: REFUSES and leaves the copy untouched',
      r.returncode != 0 and 'refusing to write' in (r.stdout + r.stderr)
      and WBS.read_bytes() == BASE, r.stdout + r.stderr)

# 8. recovery-not-green
reset()
tamper('06-st-recovery.log', b'ASSERT PERF-INDEX-BUDGET: PASS', b'ASSERT PERF-INDEX-BUDGET: FAIL')
r = run()
check('recovery-not-green: REFUSES and leaves the copy untouched',
      r.returncode != 0 and 'refusing to write' in (r.stdout + r.stderr)
      and WBS.read_bytes() == BASE, r.stdout + r.stderr)

print()
if fail == 0:
    print('RESULT: OK -- the updater writes only on complete green evidence and refuses otherwise.')
else:
    print(f'RESULT: FAIL -- {fail} scenario(s) failed.')
sys.exit(fail)