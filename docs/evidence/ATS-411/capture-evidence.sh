#!/usr/bin/env bash
# ATS-411 evidence capture. Re-runnable: every log header names the commit it
# describes, the node version and the platform. Run from the repo root:
#   bash docs/evidence/ATS-411/capture-evidence.sh
# Only定向测试 (ats411-* + the ATS-410 triage regression); never the full suite.
set -u
cd "$(dirname "$0")/../../.." || exit 1
OUT=docs/evidence/ATS-411
COMMIT=$(git rev-parse HEAD)
NODE=$(node --version)
PLATFORM=$(node -e "console.log(process.platform+' '+process.arch)")
STAMP=$(date -u +%Y-%m-%dT%H:%M:%SZ)

header() {
  printf '%s\n' \
    "==============================================================================" \
    "ATS-411 evidence log -- $1" \
    "==============================================================================" \
    "commit        : $COMMIT" \
    "timestamp     : $STAMP (UTC)" \
    "node          : $NODE" \
    "platform      : $PLATFORM" \
    "==============================================================================" \
    ""
}

run() { # run <logname> <testfile...>
  local name=$1; shift
  local rc
  { header "$name"; node --test "$@" 2>&1; rc=$?; echo; echo "--- exit: $rc ---"; } > "$OUT/$name.log"
  grep -E '^# (tests|pass|fail)' "$OUT/$name.log" | sed "s/^/[$name] /"
}

run 01-node-test-ats411-confidence-ut tests/ats411-confidence.test.mjs
run 02-node-test-ats411-verdict-ut tests/ats411-verdict.test.mjs
run 03-node-test-ats411-it tests/ats411-diagnosis-it.test.mjs
run 04-node-test-ats411-panel tests/ats411-panel.test.mjs
run 05-node-test-ats411-mutation tests/ats411-mutation.test.mjs
run 06-regression-triage tests/triage.test.mjs tests/triage-api.test.mjs
echo "evidence written to $OUT (commit $COMMIT)"