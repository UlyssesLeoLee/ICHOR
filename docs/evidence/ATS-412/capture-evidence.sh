#!/usr/bin/env bash
# ATS-412 evidence capture. Re-runnable: every log header names the commit it
# describes, the node version and the platform. Run from the repo root:
#   bash docs/evidence/ATS-412/capture-evidence.sh
# Only targeted tests (ats412-* + the AI regression); never the full suite.
set -u
cd "$(dirname "$0")/../../.." || exit 1
OUT=docs/evidence/ATS-412
COMMIT=$(git rev-parse HEAD)
NODE=$(node --version)
PLATFORM=$(node -e "console.log(process.platform+' '+process.arch)")
STAMP=$(date -u +%Y-%m-%dT%H:%M:%SZ)
PY_VER=$(python --version 2>&1)

header() {
  printf '%s\n' \
    "==============================================================================" \
    "ATS-412 evidence log -- $1" \
    "==============================================================================" \
    "commit        : $COMMIT" \
    "timestamp     : $STAMP (UTC)" \
    "node          : $NODE" \
    "platform      : $PLATFORM" \
    "python        : $PY_VER" \
    "==============================================================================" \
    ""
}

run() { # run <logname> <testfile...>
  local name=$1; shift
  local rc
  { header "$name"; node --test "$@" 2>&1; rc=$?; echo; echo "--- exit: $rc ---"; } > "$OUT/$name.log"
  grep -E '^# (tests|pass|fail)' "$OUT/$name.log" | sed "s/^/[$name] /"
}

run 01-evalset-ut tests/ats412-evalset.test.mjs
run 02-evalset-it tests/ats412-evalset-it.test.mjs
run 03-evalset-mutation tests/ats412-evalset-mutation.test.mjs

# Boundary probe: header + output + exit code.
{
  header "04-evalset-boundary"
  node tools/ats412-probes/probe-evalset-boundary.mjs 2>&1
  rc=$?
  echo
  echo "--- exit: $rc ---"
} > "$OUT/04-evalset-boundary.log"
grep -E '^(checks=|fixtureSetDigest=|--- exit)' "$OUT/04-evalset-boundary.log" | sed 's/^/[04-evalset-boundary] /'

# AI regression: the modules whose functions the fixtures pin. Generated BEFORE
# the WBS verifier, whose note reads the pass count from this log.
run 05-regression-ai tests/triage.test.mjs tests/triage-api.test.mjs tests/ats404-planner.test.mjs tests/ats414-budget.test.mjs

# WBS copy verification (stdlib only, never writes the real workbook).
{
  header "06-wbs-copy-verify"
  python "$OUT/verify-wbs-copy.py" 2>&1
  rc=$?
  echo
  echo "--- exit: $rc ---"
} > "$OUT/06-wbs-copy-verify.log"
grep -E 'RESULT|checks failed|--- exit' "$OUT/06-wbs-copy-verify.log" | sed 's/^/[06-wbs-copy-verify] /'

# wbs_common helpers regression (pytest). The native Windows Python cannot
# resolve an MSYS /tmp path, so install pytest into a temp target and pass a
# SINGLE native Windows path via PYTHONPATH (never join a colon-separated one).
{
  header "07-wbs-helpers-regression"
  python tools/test_wbs_common.py 2>&1
  echo "--- test_wbs_common exit: $? ---"
  PY_ROOT="/tmp/ats-py"
  python -m pip install --target "$PY_ROOT" pytest >/dev/null 2>&1
  PY_NATIVE="$(cygpath -w "$PY_ROOT" 2>/dev/null || echo "$PY_ROOT")"
  PYTHONPATH="$PY_NATIVE" python tools/test_wbs_common_helpers.py 2>&1
  echo "--- test_wbs_common_helpers exit: $? ---"
  PYTHONPATH="$PY_NATIVE" python -m pytest -q -p no:cacheprovider \
    tools/test_update_wbs_ats506.py tools/test_update_wbs_ats106.py \
    tools/test_update_wbs_ats207.py tools/test_update_wbs_ats307.py 2>&1 | tail -8
  echo "--- pytest-ex updaters exit: ${PIPESTATUS[0]} ---"
} > "$OUT/07-wbs-helpers-regression.log"

echo "evidence written to $OUT (commit $COMMIT)"
