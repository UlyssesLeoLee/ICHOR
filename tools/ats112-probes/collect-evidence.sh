#!/usr/bin/env bash
# ATS-112: reproducible evidence for error classification, path redaction
# and the atomic source save.
#
# The logs are the OUTPUT of the commands, never a description of them. Each
# one states the commit / node / platform that produced it, so a number in a
# document can be checked against the tree it actually describes.
#
# Usage: bash tools/ats112-probes/collect-evidence.sh
set -u

export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

EVIDENCE="$ROOT/docs/evidence/ATS-112"
mkdir -p "$EVIDENCE"

COMMIT="$(git rev-parse HEAD)"
NODE="$(node --version)"
PLATFORM="$(node -p 'process.platform + " " + process.arch')"

fail=0
step() { printf '\n=== %s ===\n' "$1"; }
header() {
  echo "=============================================================================="
  echo "ATS-112 evidence log -- $1"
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
  if [ "${PIPESTATUS[0]}" -ne 0 ]; then fail=1; echo "FAILED: $name"; fi
}

step '1. unit tests of the core contract'
run '01-node-test-ats112-errors.log' node --test tests/ats112-errors.test.mjs

step '2. integration tests over a real bridge'
run '02-node-test-ats112-api.log' node --test tests/ats112-api.test.mjs

step '3. mutation negative control (the commit-point recheck)'
run '03-node-test-ats112-mutation.log' node --test tests/ats112-mutation.test.mjs

step '4. the three frozen error-mapping scopes still hold'
run '04-node-test-error-scope-regression.log' node --test tests/agent-api.test.mjs tests/plugins-api.test.mjs tests/security-api.test.mjs

step '5. ATS-301 gate (WBS helper, ADR citations, port audit)'
run '05-ats301-gate.log' bash tools/ats301-probes/check-ats301-gate.sh

step '6. checksum manifest'
run '06-checksums.log' python tools/verify_checksums.py

echo
if [ "$fail" -eq 0 ]; then echo 'RESULT: OK'; else echo 'RESULT: FAIL'; fi
exit "$fail"
