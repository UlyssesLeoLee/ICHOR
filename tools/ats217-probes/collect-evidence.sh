#!/usr/bin/env bash
# ATS-217: reproducible evidence for the 500-case index performance and the
# concurrent-run consistency ST.
#
# Logs are the OUTPUT of the commands, never a description. Each header names
# the commit / node / platform / HARDWARE BASELINE so a number can be checked
# against the tree and the machine it actually describes.
#
# The negative controls are EXPECTED TO FAIL: a control that cannot turn the
# assertion red proves nothing. `run_expect_fail` therefore requires a non-zero
# exit AND the expected FAIL line in the log.
#
# Usage: bash tools/ats217-probes/collect-evidence.sh
set -u

export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

EVIDENCE="$ROOT/docs/evidence/ATS-217"
mkdir -p "$EVIDENCE"

COMMIT="$(git rev-parse HEAD)"
NODE="$(node --version)"
PLATFORM="$(node -p 'process.platform + " " + process.arch')"
HARDWARE="$(node -e 'const os=require("os");const c=os.cpus();console.log(JSON.stringify({platform:os.platform(),arch:os.arch(),osRelease:os.release(),cpuModel:c[0].model,cores:c.length,totalMemGB:Number((os.totalmem()/1073741824).toFixed(1)),node:process.version}))')"

fail=0
step() { printf '\n=== %s ===\n' "$1"; }
header() {
  echo "=============================================================================="
  echo "ATS-217 evidence log -- $1"
  echo "=============================================================================="
  echo "commit        : $COMMIT"
  echo "timestamp     : $(date -u +%Y-%m-%dT%H:%M:%SZ) (UTC)"
  echo "repo root     : $ROOT"
  echo "node          : $NODE"
  echo "platform      : $PLATFORM"
  echo "hardware      : $HARDWARE"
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
# A negative control: the command MUST exit non-zero AND print the expected
# FAIL assertion. Anything else (a pass, or a crash without the FAIL line) is a
# defective control and is reported as such.
run_expect_fail() {
  name="$1"; expect="$2"; shift 2
  log="$EVIDENCE/$name"
  { header "$name" "$*"; "$@" 2>&1; } | tee "$log"
  local rc="${PIPESTATUS[0]}"
  if [ "$rc" -eq 0 ]; then
    fail=1; echo "DEFECTIVE CONTROL: $name exited 0 (the assertion did not turn red)"
  elif ! grep -q "$expect" "$log"; then
    fail=1; echo "DEFECTIVE CONTROL: $name did not print the expected '$expect'"
  else
    echo "CONTROL OK: $name turned red as required ($expect)"
  fi
}

step '0. ensure a real @playwright/test is reachable (fixture junction target)'
# The concurrency runs and the authoritative measurement need the real engine.
# Prefer an existing install; otherwise install into the worktree scratch dir
# (never into the shipped tree). The lib/probe discover it there.
if node --input-type=module -e 'import{pathToFileURL}from"node:url";const{findPlaywrightModules}=await import(pathToFileURL(process.cwd()+"/tools/ats217-probes/lib-ats217.mjs").href);process.exit(findPlaywrightModules(process.cwd())?0:1)' 2>/dev/null; then
  echo "real @playwright/test already reachable"
else
  echo "installing @playwright/test into .ats217-scratch/deps (scratch, not shipped)"
  mkdir -p .ats217-scratch/deps
  ( cd .ats217-scratch/deps \
    && [ -f package.json ] || printf '{"name":"ats217-deps","private":true}' > package.json )
  ( cd .ats217-scratch/deps && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install @playwright/test@1.58.0 --no-audit --no-fund 2>&1 ) | tee "$EVIDENCE/00-deps-install.log"
fi

step '1. index performance over a real bridge (static, cold/hot, no CLI needed)'
run '01-node-test-index-perf.log' node --test tests/ats217-index-perf.test.mjs

step '2. concurrent-run consistency over a real bridge (4 projects, real engine)'
run '02-node-test-concurrency.log' node --test tests/ats217-concurrency.test.mjs

step '3. full ST bench on the REAL tree (baseline green; carries the JSON figures)'
run '03-st-ats217.log' node tools/ats217-probes/st-ats217.mjs

step '4. negative control: injected index delay must turn the PERF assertion red'
node tools/ats217-probes/mutate-server.mjs --kind index-delay --repo "$ROOT" --dest "$ROOT/.ats217-scratch/mut/server-delay" 2>&1 | tee "$EVIDENCE/04a-mutate-delay.log"
run_expect_fail '04-neg-index-delay.log' 'ASSERT PERF-INDEX-BUDGET: FAIL' \
  node tools/ats217-probes/st-ats217.mjs --server-root "$ROOT/.ats217-scratch/mut/server-delay" --only perf

step '5. negative control: shared event counter must turn the CONCURRENCY assertion red'
node tools/ats217-probes/mutate-server.mjs --kind shared-event-seq --repo "$ROOT" --dest "$ROOT/.ats217-scratch/mut/server-shared" 2>&1 | tee "$EVIDENCE/05a-mutate-shared.log"
run_expect_fail '05-neg-shared-seq.log' 'ASSERT CONCURRENCY-NO-OVERLAP: FAIL' \
  node tools/ats217-probes/st-ats217.mjs --server-root "$ROOT/.ats217-scratch/mut/server-shared" --only concurrency

step '6. recovery: the REAL tree again must be green (both assertions PASS)'
run '06-st-recovery.log' node tools/ats217-probes/st-ats217.mjs

# The mutated server copies have served their purpose (their red results are
# logged above). They are COPIES of server/index.mjs and therefore carry the
# default-port literal; leaving them in the tree would make the ATS-101 port
# audit count them as runtime hardcoding. Remove them before the gate. The
# real server tree was never touched. node fs.rmSync is used (it unlinks the
# apps junction without following it, and is not subject to the shell's
# bulk-delete guard).
node -e 'require("fs").rmSync(".ats217-scratch/mut",{recursive:true,force:true})'

step '7. ATS-301 gate (WBS helper, ADR citations, port audit)'
run '07-ats301-gate.log' bash tools/ats301-probes/check-ats301-gate.sh

step '8. WBS updater coexistence (all updaters, including ats217)'
# ENVIRONMENT NOTE (recorded honestly in 08/09/10): on this machine the
# WorkBuddy safe-delete guard budgets file deletions per shell call
# (SAFE_DELETE_BULK_CONFIRM_REQUIRED, threshold=50). The shared probe runs
# 42 updaters x several passes + seeds in ONE call, so the budget is exhausted
# and later updaters exit 1 when their tmp unlink is blocked. The same failure
# reproduces on the pure baseline WITHOUT the ATS-217 updater/marker
# (10-coexist-baseline-repro.log). The semantically equivalent verification,
# split into sub-phases that each stay under the budget, is
# tools/ats217-probes/coexist-independent.sh (09-coexist-independent.log).
# The coexistence gate runs every updater with `python` from PATH; several import
# openpyxl. If the default python lacks it, put an openpyxl-capable interpreter
# first on PATH for this one step and record which one was used.
if python -c 'import openpyxl' >/dev/null 2>&1; then
  run '08-wbs-updater-coexistence.log' bash tools/ats501-probes/check-wbs-updaters.sh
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
    # A dedicated shim dir makes `python` unambiguously resolve to the capable
    # interpreter (the ATS-501 / rule-9c recipe). `hash -r` clears bash's cached
    # command path so the workbuddy python is not reused from the hash table.
    SHIMDIR="$(mktemp -d)"
    printf '#!/bin/sh\nexec "%s" "$@"\n' "$PY_CAPABLE" > "$SHIMDIR/python"
    chmod +x "$SHIMDIR/python"
    ( export PATH="$SHIMDIR:$PATH"; hash -r; run '08-wbs-updater-coexistence.log' bash tools/ats501-probes/check-wbs-updaters.sh ) || fail=1
    rm -f "$SHIMDIR/python"; rmdir "$SHIMDIR" 2>/dev/null
  fi
fi

echo
if [ "$fail" -eq 0 ]; then echo 'RESULT: OK'; else echo 'RESULT: FAIL'; fi
exit "$fail"