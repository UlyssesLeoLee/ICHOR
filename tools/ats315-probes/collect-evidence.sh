#!/usr/bin/env bash
# ATS-315: collect the reproducible evidence of the controlled write-back.
#
# Every log under docs/evidence/ATS-315/ is the OUTPUT of a command, not a
# description of it, and every log header states WHICH TREE produced it
# (commit / node / platform / command).
#
# The steps:
#   1. the write-back unit tests
#   2. the module-level real-HTTP integration tests (full chain)
#   3. the mutation negative control (9 mutations)
#   4. the ATS-314 read-only regression (the detector must not drift)
#   5. the ATS-301 gate (WBS helper / ADR citations / port audit)
#   6. the WBS updater COPY self-verification (twice + coexistence)
#   7. the documents' figures CHECKED against the committed logs
#
# The real docs/WBS.xlsx is NEVER written here: step 6 runs on COPIES in a
# temp directory only. No checksum log is produced (the integrator
# recomputes checksums centrally).
#
# Optional: ATS_PYTHON_OPENPYXL may name an interpreter that has openpyxl
# (read-only load check of the patched copy). Without it the copy is
# verified with the stdlib only, and the log says so.
#
# Usage: bash tools/ats315-probes/collect-evidence.sh
set -u

export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

EVIDENCE="$ROOT/docs/evidence/ATS-315"
mkdir -p "$EVIDENCE"

COMMIT="$(git rev-parse HEAD)"
NODE="$(node --version)"
PLATFORM="$(node -p 'process.platform + " " + process.arch')"

fail=0
step() { printf '\n=== %s ===\n' "$1"; }

header() {
  echo "=============================================================================="
  echo "ATS-315 evidence log -- $1"
  echo "=============================================================================="
  echo "commit        : $COMMIT"
  echo "timestamp     : $(date -u +%Y-%m-%dT%H:%M:%SZ) (UTC)"
  echo "repo root     : $ROOT"
  echo "node          : $NODE"
  echo "platform      : $PLATFORM"
  echo "command       : $2"
  echo "=============================================================================="
}

run_logged() { # log-file, title, command...
  local log="$1" title="$2"; shift 2
  { header "$title" "$*"; "$@" 2>&1; } > "$EVIDENCE/$log"
  if grep -q '^# fail 0$' "$EVIDENCE/$log"; then
    printf '  PASS  %s\n' "$log"
  else
    printf '  FAIL  %s\n' "$log"; fail=1
  fi
}

step '1. write-back unit tests'
run_logged 01-node-test-ats315-ut.log 'the ATS-315 unit suite' \
  node --test tests/ats315-writeback.test.mjs

step '2. module-level real-HTTP integration tests'
run_logged 02-node-test-ats315-it.log 'the ATS-315 integration suite (real HTTP, full chain)' \
  node --test tests/ats315-writeback-it.test.mjs

step '3. mutation negative control'
run_logged 03-node-test-ats315-mutation.log 'the ATS-315 mutation negative control' \
  node --test tests/ats315-writeback-mutation.test.mjs

step '4. ATS-314 read-only regression'
run_logged 04-node-test-ats314-regression.log 'the ATS-314 regression (UT + mutation + real Bridge IT)' \
  node --test tests/ats314-ast-subset.test.mjs tests/ats314-ast-subset-mutation.test.mjs tests/ats314-ast-subset-it.test.mjs

step '5. ATS-301 gate'
{ header 'the ATS-301 gate' 'bash tools/ats301-probes/check-ats301-gate.sh'; \
  bash tools/ats301-probes/check-ats301-gate.sh 2>&1; } > "$EVIDENCE/05-ats301-gate.log"
if grep -q 'RESULT: OK' "$EVIDENCE/05-ats301-gate.log"; then
  printf '  PASS  05-ats301-gate.log\n'
else
  printf '  FAIL  05-ats301-gate.log\n'; fail=1
fi

step '6. WBS updater copy self-verification (the real workbook is NOT written)'
TMPD="$(mktemp -d)"
{
  header 'the WBS updater COPY self-verification' \
    'python tools/update_wbs_ats315.py --xlsx <copy> (twice + coexistence with 218/605)'
  echo "python        : $(python -c 'import sys; print(sys.version.replace(chr(10), " "))')"
  echo

  cp docs/WBS.xlsx "$TMPD/a.xlsx"
  echo '--- run 1 (copy A) ---'
  python tools/update_wbs_ats315.py --xlsx "$TMPD/a.xlsx" || fail=1
  cp "$TMPD/a.xlsx" "$TMPD/a1.xlsx"
  echo '--- run 2 (copy A again: idempotence) ---'
  python tools/update_wbs_ats315.py --xlsx "$TMPD/a.xlsx" || fail=1
  if cmp -s "$TMPD/a.xlsx" "$TMPD/a1.xlsx"; then
    echo 'IDEMPOTENT: the second run left the copy byte-identical'
  else
    echo 'DEFECT: the second run changed the copy'; fail=1
  fi

  echo '--- coexistence: order 218 -> 605 -> 315 (copy B) ---'
  cp docs/WBS.xlsx "$TMPD/b.xlsx"
  python tools/update_wbs_ats218.py --xlsx "$TMPD/b.xlsx" || fail=1
  python tools/update_wbs_ats605.py --xlsx "$TMPD/b.xlsx" || fail=1
  python tools/update_wbs_ats315.py --xlsx "$TMPD/b.xlsx" || fail=1
  echo '--- coexistence: order 315 -> 605 -> 218 (copy C) ---'
  cp docs/WBS.xlsx "$TMPD/c.xlsx"
  python tools/update_wbs_ats315.py --xlsx "$TMPD/c.xlsx" || fail=1
  python tools/update_wbs_ats605.py --xlsx "$TMPD/c.xlsx" || fail=1
  python tools/update_wbs_ats218.py --xlsx "$TMPD/c.xlsx" || fail=1
  if cmp -s "$TMPD/b.xlsx" "$TMPD/c.xlsx"; then
    echo 'ORDER-INDEPENDENT: both orders produced byte-identical workbooks'
  else
    echo 'DEFECT: the orders disagree'; fail=1
  fi

  echo '--- the derived overview matches the sheet (stdlib verification) ---'
  python - "$TMPD/b.xlsx" <<'PYEOF' || fail=1
import sys, zipfile, xml.etree.ElementTree as ET
sys.path.insert(0, 'tools')
from wbs_common import read_parts, totals, sheet_cells, SHEET1, SHEET2
path = sys.argv[1]
with zipfile.ZipFile(path) as z:
    bad = z.testzip()
    assert bad is None, f'corrupt member: {bad}'
parts = read_parts(path)
for sheet in (SHEET1, SHEET2):
    ET.fromstring(parts[sheet])
d = totals(parts)
ov = sheet_cells(parts, SHEET1)
b8, b9, b10 = ov[8]['B'], ov[9]['B'], ov[10]['B']
assert int(b8) == d['completed'], (b8, d['completed'])
assert abs(float(b9) - d['completion_rate']) < 1e-12, (b9, d['completion_rate'])
assert int(b10) == int(d['sum_remaining']), (b10, d['sum_remaining'])
rows = sheet_cells(parts, SHEET2)
row = next(c for c in rows.values() if c.get('A') == 'ATS-315')
assert row['N'] == '已完成' and row['O'] == '1' and row['P'] == '0', row
assert '【ATS-315】' in row['T']
print(f"overview derived: completed={d['completed']} remaining={int(d['sum_remaining'])} rate={d['completion_rate']:.6f}")
print('ATS-315 row: N=已完成 O=1 P=0, note marked 【ATS-315】')
print('RESULT: OK')
PYEOF

  if [ -n "${ATS_PYTHON_OPENPYXL:-}" ] && [ -x "$ATS_PYTHON_OPENPYXL" ]; then
    echo '--- openpyxl read-only load check of the patched copy ---'
    "$ATS_PYTHON_OPENPYXL" -X utf8 - "$TMPD/b.xlsx" <<'PYEOF' || fail=1
import sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1], read_only=True, data_only=True)
ws = wb['开发WBS']
for row in ws.iter_rows(values_only=True):
    if row and row[0] == 'ATS-315':
        print('openpyxl reads ATS-315:', row[13], row[14], row[15])
        assert row[13] == '已完成'
        break
else:
    raise SystemExit('ATS-315 row not found by openpyxl')
wb.close()
print('openpyxl load: OK (read-only, the copy was not re-saved)')
PYEOF
  else
    echo 'openpyxl interpreter not provided (ATS_PYTHON_OPENPYXL); stdlib verification only'
  fi
} > "$EVIDENCE/06-wbs-copy-verify.log" 2>&1
rm -rf "$TMPD"
if grep -q 'IDEMPOTENT' "$EVIDENCE/06-wbs-copy-verify.log" \
  && grep -q 'ORDER-INDEPENDENT' "$EVIDENCE/06-wbs-copy-verify.log" \
  && grep -q 'RESULT: OK' "$EVIDENCE/06-wbs-copy-verify.log"; then
  printf '  PASS  06-wbs-copy-verify.log\n'
else
  printf '  FAIL  06-wbs-copy-verify.log\n'; fail=1
fi

step '7. document figures vs the committed logs'
{ header 'the document/log consistency check' 'node tools/ats315-probes/check-doc-consistency.mjs'; \
  node tools/ats315-probes/check-doc-consistency.mjs 2>&1; } > "$EVIDENCE/07-doc-consistency.log"
if grep -q 'RESULT: OK' "$EVIDENCE/07-doc-consistency.log"; then
  printf '  PASS  07-doc-consistency.log\n'
else
  printf '  FAIL  07-doc-consistency.log\n'; fail=1
fi

printf '\n'
if [ "$fail" -eq 0 ]; then
  echo 'RESULT: OK'
else
  echo 'RESULT: DEFECT'
fi
exit "$fail"