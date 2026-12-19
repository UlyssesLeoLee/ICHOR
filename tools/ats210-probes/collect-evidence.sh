#!/usr/bin/env bash
# ATS-210: reproducible evidence for the diff review gate and the ban on
# automatic git commits.
#
# Logs are the OUTPUT of the commands, never a description. Each header names
# the commit / node / platform so a number can be checked against the tree it
# actually describes.
#
# Usage: bash tools/ats210-probes/collect-evidence.sh
set -u

export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

EVIDENCE="$ROOT/docs/evidence/ATS-210"
mkdir -p "$EVIDENCE"

COMMIT="$(git rev-parse HEAD)"
NODE="$(node --version)"
PLATFORM="$(node -p 'process.platform + " " + process.arch')"

fail=0
step() { printf '\n=== %s ===\n' "$1"; }
header() {
  echo "=============================================================================="
  echo "ATS-210 evidence log -- $1"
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

step '0. checksum manifest (generated first: the WBS updater reads its figure)'
run '00-checksums.log' python tools/verify_checksums.py

step '1. unit tests of the unified diff helper'
run '01-node-test-ats210-diff.log' node --test tests/ats210-diff.test.mjs

step '2. integration tests over a real bridge (review-then-write)'
run '02-node-test-ats210-api.log' node --test tests/ats210-api.test.mjs

step '3. static guard: shipped tree has no git write command'
run '03-no-auto-commit-positive.log' node tools/ats210-probes/no-auto-commit.mjs

step '4. static guard negative control: injected git commit must be caught'
run '04-no-auto-commit-negative.log' node tools/ats210-probes/no-auto-commit.mjs --inject server/index.mjs

step '5. ATS-301 gate (WBS helper, ADR citations, port audit)'
run '05-ats301-gate.log' bash tools/ats301-probes/check-ats301-gate.sh

step '6. WBS updater coexistence (all 41 updaters, including ats112/ats210)'
# The coexistence gate runs every updater with `python` from PATH; several of
# them import openpyxl in check_parses(). If the default python lacks it, put
# an openpyxl-capable interpreter first on PATH for this one step and record
# which one was used. The logged command already prints the effective python.
if python -c 'import openpyxl' >/dev/null 2>&1; then
  run '06-wbs-updater-coexistence.log' bash tools/ats501-probes/check-wbs-updaters.sh
else
  PY_CAPABLE=""
  # Discover an openpyxl-capable interpreter without depending on $USER.
  # Glob expansion covers the typical Windows per-user Python install.
  for name in python3 python /c/Users/*/AppData/Local/Programs/Python/Python*/python.exe; do
    candidate="$(command -v "$name" 2>/dev/null || echo "$name")"
    if [ -x "$candidate" ] 2>/dev/null && "$candidate" -c 'import openpyxl' >/dev/null 2>&1; then PY_CAPABLE="$candidate"; break; fi
  done
  if [ -z "$PY_CAPABLE" ]; then
    echo "FAILED: no openpyxl-capable python found for the coexistence gate"
    fail=1
  else
    echo "coexistence gate python: $PY_CAPABLE"
    ( export PATH="$(dirname "$PY_CAPABLE"):$PATH"; run '06-wbs-updater-coexistence.log' bash tools/ats501-probes/check-wbs-updaters.sh ) || fail=1
  fi
fi

echo
if [ "$fail" -eq 0 ]; then echo 'RESULT: OK'; else echo 'RESULT: FAIL'; fi
exit "$fail"
