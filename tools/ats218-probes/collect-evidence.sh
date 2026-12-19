#!/usr/bin/env bash
# ATS-218: reproducible evidence for the backup/restore/retention boundary.
#
# Logs are the OUTPUT of the commands, never a description. Each header names
# the commit / node / platform so a number can be checked against the tree it
# actually describes. There is NO checksum step: the integrator recomputes
# CHECKSUMS.sha256 centrally for the whole W2 round.
#
# Usage: bash tools/ats218-probes/collect-evidence.sh [FIRST_STEP] [LAST_STEP]
#
# Without arguments all ten steps run in one invocation. The optional range
# (1..10) collects a subset into the SAME log files with the SAME headers --
# needed on hosts where a sandbox bulk-delete guard caps the number of file
# deletions per command: steps 1-8 (node) and steps 9-10 (python updaters)
# can then be collected in separate invocations without changing what each
# log records. Every log still names the commit it was produced at.
set -u

FIRST_STEP="${1:-1}"
LAST_STEP="${2:-10}"
case "$FIRST_STEP$LAST_STEP" in
  *[!0-9]*|'') echo "usage: $0 [FIRST_STEP] [LAST_STEP]  (steps 1..10)" >&2; exit 2 ;;
esac
if [ "$FIRST_STEP" -lt 1 ] || [ "$LAST_STEP" -gt 10 ] || [ "$FIRST_STEP" -gt "$LAST_STEP" ]; then
  echo "usage: $0 [FIRST_STEP] [LAST_STEP]  (steps 1..10)" >&2; exit 2
fi
want() { [ "$1" -ge "$FIRST_STEP" ] && [ "$1" -le "$LAST_STEP" ]; }

export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

EVIDENCE="$ROOT/docs/evidence/ATS-218"
mkdir -p "$EVIDENCE"

COMMIT="$(git rev-parse HEAD)"
NODE="$(node --version)"
PLATFORM="$(node -p 'process.platform + " " + process.arch')"

fail=0
step() { printf '\n=== %s ===\n' "$1"; }
header() {
  echo "=============================================================================="
  echo "ATS-218 evidence log -- $1"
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
run() {
  name="$1"; shift
  log="$EVIDENCE/$name"
  { header "$name" "$*"; "$@" 2>&1; } | tee "$log"
  local rc="${PIPESTATUS[0]}"
  if [ "$rc" -ne 0 ]; then fail=1; echo "FAILED: $name"; fi
  return "$rc"
}

if want 1; then
step '1. unit tests of the backup/restore core'
run '01-node-test-ats218-backup-ut.log' node --test tests/ats218-backup.test.mjs
fi

if want 2; then
step '2. unit tests of the retention boundary'
run '02-node-test-ats218-retention-ut.log' node --test tests/ats218-retention.test.mjs
fi

if want 3; then
step '3. integration tests of the three CLIs (real processes)'
run '03-node-test-ats218-cli.log' node --test tests/ats218-cli.test.mjs
fi

if want 4; then
step '4. integration tests over a real Bridge (backup -> restore -> second Bridge)'
run '04-node-test-ats218-bridge-it.log' node --test tests/ats218-bridge.test.mjs
fi

if want 5; then
step '5. system test: the full lifecycle'
run '05-st-ats218.log' node tools/ats218-probes/st-ats218.mjs
fi

if want 6; then
step '6. mutation negative controls (every mutant red, pristine green)'
run '06-mutants.log' node tools/ats218-probes/probe-mutants.mjs
fi

if want 7; then
step '7. the existing evidence suites stay green (ATS-209 contract)'
run '07-evidence-regression.log' node --test tests/evidence.test.mjs tests/evidence-cli.test.mjs tests/evidence-it.test.mjs tests/evidence-workbench.test.mjs
fi

if want 8; then
step '8. ATS-301 gate (WBS helper, ADR citations, port audit)'
run '08-ats301-gate.log' bash tools/ats301-probes/check-ats301-gate.sh
fi

if want 9; then
# The coexistence gate runs every updater with `python` from PATH; several of
# them import openpyxl. If the default python lacks it, put an openpyxl-capable
# interpreter first on PATH for this one step and record which one was used.
if python -c 'import openpyxl' >/dev/null 2>&1; then
  run '09-wbs-updater-coexistence.log' bash tools/ats501-probes/check-wbs-updaters.sh
else
  PY_CAPABLE=""
  for name in python3 python /c/Users/*/AppData/Local/Programs/Python/Python*/python.exe; do
    candidate="$(command -v "$name" 2>/dev/null || echo "$name")"
    if [ -x "$candidate" ] 2>/dev/null && "$candidate" -c 'import openpyxl' >/dev/null 2>&1; then PY_CAPABLE="$candidate"; break; fi
  done
  if [ -z "$PY_CAPABLE" ]; then
    echo "FAILED: no openpyxl-capable python found for the coexistence gate"
    fail=1
  else
    echo "coexistence gate python: $PY_CAPABLE"
    ( export PATH="$(dirname "$PY_CAPABLE"):$PATH"; run '09-wbs-updater-coexistence.log' bash tools/ats501-probes/check-wbs-updaters.sh ) || fail=1
  fi
fi

fi

if want 10; then
step '10. the WBS row on a COPY (refusal, idempotency, derived totals)'
run '10-wbs-row.log' bash tools/ats218-probes/check-wbs-row.sh
fi

echo
if [ "$fail" -eq 0 ]; then echo 'RESULT: OK'; else echo 'RESULT: FAIL'; fi
exit "$fail"