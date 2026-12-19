#!/usr/bin/env bash
# ATS-105: reproducible evidence for the Sidecar lifecycle delivery.
#
# Logs are the OUTPUT of the commands, never a description. Each header names
# the commit / node / platform so a number can be checked against the tree it
# actually describes. There is NO checksum step: the integrator recomputes
# CHECKSUMS.sha256 centrally. The existing 01-probe-sidecar.log / PROBE.md
# (W2.4.1) are kept untouched; this delivery appends 02..11.
#
# Usage: bash tools/ats105-probes/collect-evidence.sh [FIRST_STEP] [LAST_STEP]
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

EVIDENCE="$ROOT/docs/evidence/ATS-105"
mkdir -p "$EVIDENCE"

COMMIT="$(git rev-parse HEAD)"
NODE="$(node --version)"
PLATFORM="$(node -p 'process.platform + " " + process.arch')"

fail=0
step() { printf '\n=== %s ===\n' "$1"; }
header() {
  echo "=============================================================================="
  echo "ATS-105 evidence log -- $1"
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
step '1. sidecar manager unit tests'
run '02-node-test-ats105-sidecar-ut.log' node --test tests/ats105-sidecar.test.mjs
fi

if want 2; then
step '2. real Bridge integration tests (freePort + ATS_DATA_DIR + ATS_PORT)'
run '03-node-test-ats105-bridge-it.log' node --test tests/ats105-bridge-it.test.mjs
fi

if want 3; then
step '3. runtime reaping harness (normal exit / bare exit / force-kill)'
run '04-node-test-ats105-reap-it.log' node --test tests/ats105-reap-it.test.mjs
fi

if want 4; then
step '4. mutation negative controls (M1 ENOENT handling, M2 watchdog)'
run '05-node-test-ats105-mutation.log' node --test tests/ats105-mutation.test.mjs
fi

if want 5; then
step '5. ST acceptance scenarios (real processes)'
run '06-st-ats105.log' node tools/ats105-probes/st-ats105.mjs
fi

if want 6; then
step '6. Rust lifecycle tests (rustc --test, no cargo / no tauri crate tree)'
mkdir -p target/ats105
run '07-rust-bridge-lifecycle.log' bash -c '
  set -e
  echo "rustc: $(rustc --version)"
  rustc --edition 2021 --test src-tauri/tests/bridge_lifecycle.rs -o target/ats105/bridge_lifecycle_test.exe
  ./target/ats105/bridge_lifecycle_test.exe --test-threads=1
'
fi

if want 7; then
step '7. Job Object reaping probe (exit-no-destructors / force-kill / no-job control)'
run '08-job-reap-probe.log' node tools/ats105-probes/probe-job-reap.mjs
fi

if want 8; then
step '8. cargo check (offline; crates from the local cargo cache)'
run '09-cargo-check.log' bash -c '
  cd src-tauri
  echo "cargo: $(cargo --version)"
  CARGO_NET_OFFLINE=true CARGO_TARGET_DIR=../target/ats105/cargo-target cargo check --offline
'
fi

if want 9; then
step '9. related existing regressions (preflight IT + instance lock)'
run '10-regression-related.log' node --test tests/preflight-it.test.mjs tests/instance-lock.test.mjs tests/instance-lock-it.test.mjs
fi

if want 10; then
step '10. WBS updater copy-only self-verification (real workbook never written)'
run '11-wbs-copy-check.log' bash tools/ats105-probes/check-wbs-copy.sh
fi

echo
echo "evidence collection: $([ $fail -eq 0 ] && echo OK || echo FAIL)"
exit $fail