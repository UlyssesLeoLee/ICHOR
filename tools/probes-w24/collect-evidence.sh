#!/usr/bin/env bash
# W2.4 三项探针（ATS-105 / ATS-302 / ATS-605）的统一证据采集。
#
# 日志是命令的 OUTPUT，不是描述。每份日志头写明 commit / node / platform，
# 使数字可以被核对到它实际描述的那棵树（写法参照 tools/ats210-probes/collect-evidence.sh）。
# 本脚本不做校验和步骤（探针不触碰工作簿与 CHECKSUMS）。
#
# 退出码口径：探针脚本退出 0 = 完整执行且已实测项行为符合预期；
# 「未验证」是探针的诚实结论，不是采集失败。
#
# Usage: bash tools/probes-w24/collect-evidence.sh
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

COMMIT="$(git rev-parse HEAD)"
NODE="$(node --version)"
PLATFORM="$(node -p 'process.platform + " " + process.arch')"

fail=0
header() {
  echo "=============================================================================="
  echo "W2.4 probe evidence log -- $1"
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
  dir="$1"; name="$2"; shift 2
  mkdir -p "$ROOT/docs/evidence/$dir"
  log="$ROOT/docs/evidence/$dir/$name"
  { header "$dir/$name" "$*"; "$@" 2>&1; } | tee "$log"
  rc="${PIPESTATUS[0]}"
  if [ "$rc" -ne 0 ]; then fail=1; echo "FAILED: $dir/$name"; fi
  return "$rc"
}

printf '\n=== 1. ATS-105 sidecar lifecycle probe ===\n'
run 'ATS-105' '01-probe-sidecar.log' node tools/ats105-probes/probe-sidecar.mjs

printf '\n=== 2. ATS-302 WDIO/Tauri Service toolchain probe ===\n'
run 'ATS-302' '01-probe-wdio.log' node tools/ats302-probes/probe-wdio.mjs

printf '\n=== 3. ATS-605 mobile environment matrix probe ===\n'
run 'ATS-605' '01-probe-environment.log' node tools/ats605-probes/probe-environment.mjs

echo
if [ "$fail" -eq 0 ]; then echo 'RESULT: OK'; else echo 'RESULT: FAIL'; fi
exit "$fail"