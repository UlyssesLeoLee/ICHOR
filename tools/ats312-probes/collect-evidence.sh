#!/usr/bin/env bash
# ATS-312: collect the reproducible evidence of the coverage matrix.
#
# The evidence is the OUTPUT of the commands, not a description of them.
# Every log under docs/evidence/ATS-312/ is what one of these commands
# actually printed on the machine that produced the delivery, and every
# log's header states the COMMIT it describes (a number without its tree
# goes stale the moment another lane touches the catalogue).
#
# The steps:
#   1. the unit tests of the coverage matrix
#   2. the integration tests (the exported handler on a real HTTP server)
#   3. the mutation negative control (5 mutations, 5 catches)
#   4. the UI static assertions (no browser in this lane -- recorded)
#   5. the ats307 + ats309 regression (the graph this ticket extends)
#   6. the WBS updater on a COPY: twice (idempotence) and in both orders
#      with the ATS-218 updater (coexistence). The real docs/WBS.xlsx is
#      NEVER written by this collection.
#
# Usage: bash tools/ats312-probes/collect-evidence.sh
set -u

export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

EVIDENCE="$ROOT/docs/evidence/ATS-312"
mkdir -p "$EVIDENCE"

COMMIT="$(git rev-parse HEAD)"
NODE="$(node --version)"
PLATFORM="$(node -p 'process.platform + " " + process.arch')"

fail=0
step() {
  printf '\n=== %s ===\n' "$1"
}

# The header every log carries: WHICH TREE produced this output.
header() {
  echo "=============================================================================="
  echo "ATS-312 evidence log -- $1"
  echo "=============================================================================="
  echo "commit        : $COMMIT"
  echo "timestamp     : $(date -u +%Y-%m-%dT%H:%M:%SZ) (UTC)"
  echo "repo root     : $ROOT"
  echo "node          : $NODE"
  echo "platform      : $PLATFORM"
  echo "command       : $2"
  echo "=============================================================================="
  echo
}

run_step() {
  # run_step <log file> <title> <command string> <command...>
  local log="$1" title="$2" cmd="$3"
  shift 3
  {
    header "$title" "$cmd"
    "$@" 2>&1
  } | tee "$EVIDENCE/$log"
  if [ "${PIPESTATUS[0]}" -eq 0 ]; then
    printf 'PASS  %s\n' "$title"
  else
    printf 'FAIL  %s\n' "$title"
    fail=1
  fi
}

# --- 1. the unit tests -------------------------------------------------------
step '1. the unit tests of the coverage matrix'
run_step 01-node-test-ats312-coverage-ut.log 'the ATS-312 unit suite' \
  'node --test tests/ats312-coverage.test.mjs' \
  node --test tests/ats312-coverage.test.mjs

# --- 2. the integration tests ------------------------------------------------
step '2. the integration tests (the exported handler over real HTTP)'
run_step 02-node-test-ats312-coverage-it.log 'the ATS-312 integration suite' \
  'node --test tests/ats312-coverage-it.test.mjs' \
  node --test tests/ats312-coverage-it.test.mjs

# --- 3. the mutation negative control ----------------------------------------
step '3. the mutation negative control (5 mutations)'
run_step 03-node-test-ats312-mutation.log 'the ATS-312 mutation negative control' \
  'node --test tests/ats312-coverage-mutation.test.mjs' \
  node --test tests/ats312-coverage-mutation.test.mjs

# --- 4. the UI static assertions ----------------------------------------------
step '4. the UI static assertions (browser ST is NOT run here -- no browser)'
run_step 04-node-test-ats312-ui.log 'the ATS-312 UI static assertions' \
  'node --test tests/ats312-coverage-ui.test.mjs' \
  node --test tests/ats312-coverage-ui.test.mjs

# --- 5. the ats307 + ats309 regression -----------------------------------------
step '5. the ats307 + ats309 regression (the graph this ticket extends)'
run_step 05-node-test-ats307-309-regression.log 'the ats307+ats309 regression' \
  'node --test tests/ats307-traceability.test.mjs tests/ats307-traceability-it.test.mjs tests/ats309-impact.test.mjs tests/ats309-impact-it.test.mjs tests/ats309-impact-mutation.test.mjs' \
  node --test tests/ats307-traceability.test.mjs tests/ats307-traceability-it.test.mjs tests/ats309-impact.test.mjs tests/ats309-impact-it.test.mjs tests/ats309-impact-mutation.test.mjs

# --- 6. the WBS updater on a COPY ----------------------------------------------
# The real docs/WBS.xlsx is NEVER written here. The copy lives in a temp
# directory; the checks are: (a) running the updater twice leaves the copy
# byte-identical; (b) running it before/after the ATS-218 updater produces
# the same bytes in both orders (the coexistence invariant); (c) the row
# and the derived 总览 agree with the sheet.
step '6. the WBS updater on a copy (idempotence + coexistence)'
{
  header "the ATS-312 WBS updater copy verification" \
    "python tools/update_wbs_ats312.py --xlsx <copy> (twice; both orders with update_wbs_ats218.py)"
  f=0
  TMP="$(mktemp -d)"
  cp docs/WBS.xlsx "$TMP/copy.xlsx"
  cp docs/WBS.xlsx "$TMP/order-a.xlsx"
  cp docs/WBS.xlsx "$TMP/order-b.xlsx"

  printf '$ python tools/update_wbs_ats312.py --xlsx copy.xlsx   # first run\n'
  python tools/update_wbs_ats312.py --xlsx "$TMP/copy.xlsx" || f=1
  cp "$TMP/copy.xlsx" "$TMP/after-first.xlsx"
  printf '\n$ python tools/update_wbs_ats312.py --xlsx copy.xlsx   # again -- must be byte-identical\n'
  python tools/update_wbs_ats312.py --xlsx "$TMP/copy.xlsx" || f=1
  if cmp -s "$TMP/after-first.xlsx" "$TMP/copy.xlsx"; then
    printf 'PASS  idempotence: the second run left the copy byte-identical\n'
  else
    printf 'FAIL  idempotence: the second run changed the copy\n'
    f=1
  fi

  printf '\n$ coexistence: order A = ats312 then ats218; order B = ats218 then ats312\n'
  python tools/update_wbs_ats312.py --xlsx "$TMP/order-a.xlsx" || f=1
  python tools/update_wbs_ats218.py --xlsx "$TMP/order-a.xlsx" || f=1
  python tools/update_wbs_ats218.py --xlsx "$TMP/order-b.xlsx" || f=1
  python tools/update_wbs_ats312.py --xlsx "$TMP/order-b.xlsx" || f=1
  if cmp -s "$TMP/order-a.xlsx" "$TMP/order-b.xlsx"; then
    printf 'PASS  coexistence: both orders produced byte-identical workbooks\n'
  else
    printf 'FAIL  coexistence: the orders produced different workbooks\n'
    f=1
  fi

  printf '\n$ the ATS-312 row and the derived totals of the copy\n'
  python - "$TMP/copy.xlsx" <<'PYEOF'
import sys
from pathlib import Path
sys.path.insert(0, str(Path('tools').resolve()))
from wbs_common import read_parts, sheet_cells, totals, SHEET1, SHEET2
parts = read_parts(sys.argv[1])
s2 = sheet_cells(parts, SHEET2)
for rid, cells in sorted(s2.items()):
    if cells.get('A') == 'ATS-312':
        for col in ('A', 'B', 'K', 'N', 'O', 'P', 'T'):
            print(f'{col}: {cells.get(col, "")}')
s1 = sheet_cells(parts, SHEET1)
d = totals(parts)
print(f"overview B8={s1[8]['B']} (derived {d['completed']})")
print(f"B10={s1[10]['B']} (derived {int(d['sum_remaining'])})")
ok = (int(s1[8]['B']) == d['completed']
      and int(s1[10]['B']) == int(d['sum_remaining'])
      and abs(float(s1[9]['B']) - d['completion_rate']) < 1e-12)
print('PASS  the cached overview agrees with the sheet' if ok
      else 'FAIL  the cached overview disagrees with the sheet')
sys.exit(0 if ok else 1)
PYEOF
  if [ $? -ne 0 ]; then f=1; fi
  rm -rf "$TMP"
  exit "$f"
} 2>&1 | tee "$EVIDENCE/06-wbs-update.log"
if [ "${PIPESTATUS[0]}" -eq 0 ]; then
  printf 'PASS  the WBS updater copy verification\n'
else
  printf 'FAIL  the WBS updater copy verification\n'
  fail=1
fi

printf '\n'
if [ "$fail" -eq 0 ]; then
  printf 'RESULT: OK -- every step of the ATS-312 evidence collection passed.\n'
else
  printf 'RESULT: MISMATCH -- at least one step failed.\n'
fi
exit "$fail"