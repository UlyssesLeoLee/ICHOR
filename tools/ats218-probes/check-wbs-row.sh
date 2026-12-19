#!/usr/bin/env bash
# ATS-218: the WBS row verification on a COPY of the workbook.
#
# The updater is NEVER run against the real docs/WBS.xlsx by this task: the
# verification copies the workbook to .wbs-copy.xlsx inside the worktree,
# runs the updater on the copy, reads the row back FROM THE COPY, checks
# idempotency and the derived totals, demonstrates the refusal when an
# evidence log is missing, and removes the copy.
#
# Usage: bash tools/ats218-probes/check-wbs-row.sh
set -u
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

COPY=".wbs-copy.xlsx"
HOLD="docs/evidence/ATS-218/01-node-test-ats218-backup-ut.log.hold"
LOG="docs/evidence/ATS-218/01-node-test-ats218-backup-ut.log"

cleanup() {
  # Restore a held log even when the check dies mid-way.
  if [ -f "$HOLD" ]; then mv "$HOLD" "$LOG"; fi
  rm -f "$COPY" "$COPY.tmp"
}
trap cleanup EXIT

cp docs/WBS.xlsx "$COPY" || exit 1

echo '--- 1. the updater refuses when an evidence log is missing ---'
mv "$LOG" "$HOLD"
if python tools/update_wbs_ats218.py --xlsx "$COPY" > /dev/null 2> "$COPY.refusal.txt"; then
  echo 'FAIL: the updater wrote without the evidence log'
  cat "$COPY.refusal.txt"
  rm -f "$COPY.refusal.txt"
  exit 1
fi
grep -q 'refusing to write' "$COPY.refusal.txt" || { echo 'FAIL: the refusal does not say why'; cat "$COPY.refusal.txt"; rm -f "$COPY.refusal.txt"; exit 1; }
echo "PASS: refused with: $(cat "$COPY.refusal.txt")"
rm -f "$COPY.refusal.txt"
mv "$HOLD" "$LOG"

echo ''
echo '--- 2. the updater writes the copy, and a second run is byte-identical ---'
python - <<'PY'
import subprocess
import sys

sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, 'tools')
from wbs_common import read_parts, sheet_cells, totals

run = [sys.executable, 'tools/update_wbs_ats218.py', '--xlsx', '.wbs-copy.xlsx']
subprocess.run(run, check=True)
before = read_parts('.wbs-copy.xlsx')
subprocess.run(run, check=True)
after = read_parts('.wbs-copy.xlsx')
if before != after:
    print('FAIL: the updater is not idempotent on the copy')
    sys.exit(1)
print('PASS: the second run leaves every sheet part byte-identical')

rows = sheet_cells(after, 'xl/worksheets/sheet2.xml')
r = rows[39]
print(f"row 39: A={r['A']} N={r['N']} O={r['O']} P={r['P']}")
if r['A'] != 'ATS-218' or r['N'] != '已完成' or float(r['O']) != 1 or float(r['P']) != 0:
    print('FAIL: row 39 does not hold 已完成/100%/剩余0')
    sys.exit(1)
if '【ATS-218】' not in (r.get('T') or ''):
    print('FAIL: the marked note is missing from T39')
    sys.exit(1)
print('PASS: row 39 is 已完成 / 100% / 剩余 0, and T39 carries the 【ATS-218】 note')

t = totals(after)
s1 = sheet_cells(after, 'xl/worksheets/sheet1.xml')
problems = []
if str(t['completed']) != s1[8]['B']:
    problems.append(f"B8: cached {s1[8]['B']}, derived {t['completed']}")
if abs(float(s1[9]['B']) - t['completion_rate']) > 0.5e-15:
    problems.append(f"B9: cached {s1[9]['B']}, derived {t['completion_rate']}")
if str(int(t['sum_remaining'])) != s1[10]['B']:
    problems.append(f"B10: cached {s1[10]['B']}, derived {t['sum_remaining']}")
if problems:
    for p in problems:
        print('FAIL: ' + p)
    sys.exit(1)
print(f"PASS: 总览 derived from the copy: completed={t['completed']} remaining={t['sum_remaining']:.0f} rate={t['completion_rate']:.15f}")
print('note excerpt: ' + (r['T'].split('【ATS-218】')[1])[:120] + '...')
PY
rc=$?
if [ "$rc" -ne 0 ]; then exit "$rc"; fi

echo ''
echo 'WBS ROW: OK (verified on the copy; the real workbook was not written)'