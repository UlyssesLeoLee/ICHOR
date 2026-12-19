#!/usr/bin/env bash
# ATS-105: WBS updater copy-only self-verification.
#
# The REAL docs/WBS.xlsx is NEVER written. A fake repo root is assembled in
# a temp directory (tools/*.py + docs/ + tests/ copied), so every updater's
# ROOT-relative default target resolves INSIDE the copy. Checks:
#
#   1. the ATS-105 updater runs twice on a copy -> byte-identical (idempotent);
#   2. ALL updaters in sorted order vs REVERSE order -> same sheet values
#      (order independence, the ATS-501 coexistence invariant);
#   3. a seeded 已完成 ATS-105 row is NOT downgraded;
#   4. the 【ATS-105】 marked note survives every other updater, exactly once;
#   5. a missing evidence log makes the updater REFUSE to write;
#   6. the derived 总览 cache equals the sheet it is derived from;
#   7. tools/test_wbs_common.py passes (marker registration, read-only).
#
# Usage: bash tools/ats105-probes/check-wbs-copy.sh
set -u
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1

# Some EXISTING updaters (ats104/ats314) import openpyxl for a parse check.
# The bash python may not carry it; the system Python does. Pick the first
# interpreter that can import openpyxl -- the ATS-105 updater itself is
# stdlib-only and runs on either.
PY=python
if ! python -c 'import openpyxl' >/dev/null 2>&1; then
  SYS_PY="/c/Users/leo19/AppData/Local/Programs/Python/Python313/python.exe"
  if [ -x "$SYS_PY" ] && "$SYS_PY" -c 'import openpyxl' >/dev/null 2>&1; then
    PY="$SYS_PY"
  fi
fi
echo "python for updaters: $PY ($("$PY" -c 'import sys; print(sys.version.split()[0])'))"

TMP="${TMPDIR:-/tmp}/ats105-wbs-copy"
rm -rf "$TMP"
mkdir -p "$TMP"

fail=0
ok()  { printf '  PASS  %s\n' "$*"; }
bad() { printf '  FAIL  %s\n' "$*"; fail=1; }
# Native Windows Python cannot resolve MSYS paths (/tmp/..., /c/...):
# translate every path handed to it as an argument.
nat() { cygpath -w "$1" 2>/dev/null || echo "$1"; }

# --- assemble one fake root (docs + tests + the python tools) --------------
make_fake() {
  local fake="$1"
  mkdir -p "$fake/tools" "$fake/docs" "$fake/tests"
  cp tools/*.py "$fake/tools/"
  cp -r docs/. "$fake/docs/"
  cp -r tests/. "$fake/tests/"
}

dump() { "$PY" - "$(nat "$1")" <<'PY'
import sys
sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, 'tools')
from wbs_common import read_parts, sheet_cells

def normalise(value):
    text = (value or '').strip()
    if not text:
        return ''
    try:
        return repr(float(text))
    except ValueError:
        return repr(value)

parts = read_parts(sys.argv[1])
for sheet in ('xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml'):
    rows = sheet_cells(parts, sheet)
    for rid in sorted(rows):
        for col in sorted(rows[rid]):
            print(sheet, rid, col, normalise(rows[rid][col]))
PY
}

row_field() { "$PY" - "$(nat "$1")" "$2" <<'PY'
import sys
sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, 'tools')
from wbs_common import read_parts, sheet_cells
parts = read_parts(sys.argv[1])
for rid, cells in sheet_cells(parts, 'xl/worksheets/sheet2.xml').items():
    if cells.get('A') == 'ATS-105':
        print(cells.get(sys.argv[2], ''))
        break
PY
}

echo '=== ATS-105 WBS updater copy-only self-verification ==='
echo "repo root : $ROOT"
echo "python    : $("$PY" -c 'import sys; print(sys.version.split()[0])')"
echo "fake root : $TMP (the real docs/WBS.xlsx is never written)"

FAKE_A="$TMP/fake-a"
FAKE_B="$TMP/fake-b"
make_fake "$FAKE_A"
make_fake "$FAKE_B"

UPDATERS=()
while IFS= read -r u; do
  [ -n "$u" ] && UPDATERS+=("$u")
done < <(LC_ALL=C ls -1 "$FAKE_A"/tools/update_wbs_*.py | LC_ALL=C sort)
echo "updaters  : ${#UPDATERS[@]} discovered"

# --- 1. idempotence of the ATS-105 updater on a copy ------------------------
( cd "$FAKE_A" && "$PY" tools/update_wbs_ats105.py --xlsx docs/WBS.xlsx >/dev/null ) || bad 'first run failed'
cp "$FAKE_A/docs/WBS.xlsx" "$TMP/after-run1.xlsx"
( cd "$FAKE_A" && "$PY" tools/update_wbs_ats105.py --xlsx docs/WBS.xlsx >/dev/null ) || bad 'second run failed'
if cmp -s "$TMP/after-run1.xlsx" "$FAKE_A/docs/WBS.xlsx"; then
  ok 'idempotent: second run is byte-identical'
else
  bad 'idempotent: second run changed the copy'
fi

# --- 2. order independence: all updaters, sorted vs reverse -----------------
run_all() { local fake="$1"; shift; for u in "$@"; do
  ( cd "$fake" && "$PY" "tools/$(basename "$u")" >/dev/null ) || { bad "updater $(basename "$u") failed in $fake"; return 1; }
done; }
run_all "$FAKE_A" "${UPDATERS[@]}"
REVERSED=()
for ((i=${#UPDATERS[@]}-1; i>=0; i--)); do REVERSED+=("${UPDATERS[$i]}"); done
run_all "$FAKE_B" "${REVERSED[@]}"
dump "$FAKE_A/docs/WBS.xlsx" > "$TMP/dump-a.txt"
dump "$FAKE_B/docs/WBS.xlsx" > "$TMP/dump-b.txt"
if cmp -s "$TMP/dump-a.txt" "$TMP/dump-b.txt"; then
  ok 'order-independent: sorted vs reverse order yield the same sheet'
else
  bad 'order-independent: sheets differ'
  diff "$TMP/dump-a.txt" "$TMP/dump-b.txt" | head -20
fi

# --- 3. no downgrade of a seeded terminal row -------------------------------
# Seed 已取消 (the OTHER terminal state): the updater writes 已完成, so a
# seeded 已完成 would make this check vacuous. 已取消 must survive.
FAKE_C="$TMP/fake-c"
make_fake "$FAKE_C"
"$PY" - "$(nat "$FAKE_C/docs/WBS.xlsx")" <<'PY'
import re, shutil, sys, zipfile
sys.stdout.reconfigure(encoding='utf-8')
target = sys.argv[1]
zin = zipfile.ZipFile(target)
parts = {n: zin.read(n) for n in zin.namelist()}
infos = {i.filename: i for i in zin.infolist()}
zin.close()
xml = parts['xl/worksheets/sheet2.xml'].decode('utf-8')
for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
    if '<x:v>ATS-105</x:v>' in rm.group(2):
        rid = rm.group(1)
        row = rm.group(0)
        m = re.search(r'(<x:c r="N%s"[^>]*>)(.*?)(</x:c>)' % rid, row, re.S)
        cell = '<x:c r="N%s" t="str"><x:v>已取消</x:v></x:c>' % rid
        row = row[:m.start()] + cell + row[m.end():]
        xml = xml[:rm.start()] + row + xml[rm.end():]
        break
else:
    raise SystemExit('ATS-105 row not found')
parts['xl/worksheets/sheet2.xml'] = xml.encode('utf-8')
tmp = target + '.seed.tmp'
with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
    for name, data in parts.items():
        info = infos[name]
        zi = zipfile.ZipInfo(name, date_time=info.date_time)
        zi.compress_type = zipfile.ZIP_DEFLATED
        zi.external_attr = info.external_attr
        zout.writestr(zi, data)
shutil.copy2(tmp, target)
import os
os.unlink(tmp)
PY
( cd "$FAKE_C" && "$PY" tools/update_wbs_ats105.py >/dev/null ) || bad 'no-downgrade run failed'
[ "$(row_field "$FAKE_C/docs/WBS.xlsx" N)" = '已取消' ] \
  && ok 'no downgrade: seeded 已取消 stays 已取消' \
  || bad 'no downgrade: terminal row was downgraded'

# --- 4. the marked note survives, exactly once ------------------------------
T_NOTE="$(row_field "$FAKE_A/docs/WBS.xlsx" T)"
COUNT="$(printf '%s' "$T_NOTE" | grep -o '【ATS-105】' | wc -l)"
[ "$COUNT" -eq 1 ] && ok 'marked note present exactly once after all updaters' \
  || bad "marked note count = $COUNT (expected 1)"
[ "$(row_field "$FAKE_A/docs/WBS.xlsx" N)" = '已完成' ] \
  && ok 'status is 已完成 (all acceptance items measured, incl. GUI runtime reaping)' \
  || bad 'status is not 已完成'
[ "$(row_field "$FAKE_A/docs/WBS.xlsx" O)" = '1' ] && ok 'completion rate = 1' || bad 'completion rate != 1'
[ "$(row_field "$FAKE_A/docs/WBS.xlsx" P)" = '0' ] && ok 'remaining = 0' || bad 'remaining != 0'

# --- 5. missing evidence log -> refuse --------------------------------------
mv "$FAKE_C/docs/evidence/ATS-105/06-st-ats105.log" "$TMP/held-back.log"
if ( cd "$FAKE_C" && "$PY" tools/update_wbs_ats105.py >/dev/null 2>&1 ); then
  bad 'updater wrote despite a missing evidence log'
else
  ok 'updater refuses to write when an evidence log is missing'
fi
mv "$TMP/held-back.log" "$FAKE_C/docs/evidence/ATS-105/06-st-ats105.log"

# --- 6. derived overview cache equals the sheet -----------------------------
"$PY" - "$(nat "$FAKE_A/docs/WBS.xlsx")" <<'PY'
import sys
sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, 'tools')
from wbs_common import read_parts, sheet_cells, totals
parts = read_parts(sys.argv[1])
d = totals(parts)
s1 = sheet_cells(parts, 'xl/worksheets/sheet1.xml')
ok = (int(float(s1[8]['B'])) == d['completed']
      and abs(float(s1[9]['B']) - d['completion_rate']) < 1e-12
      and int(float(s1[10]['B'])) == int(d['sum_remaining']))
print('  PASS  overview cache derived from the sheet' if ok else '  FAIL  overview cache disagrees with the sheet')
sys.exit(0 if ok else 1)
PY
[ $? -eq 0 ] || fail=1

# --- 7. marker registration regression (read-only, real repo) ---------------
if "$PY" tools/test_wbs_common.py > "$TMP/marker-test.log" 2>&1; then
  ok 'tools/test_wbs_common.py passes (marker registered)'
else
  bad 'tools/test_wbs_common.py failed'
  tail -5 "$TMP/marker-test.log"
fi

echo
echo "RESULT: $([ $fail -eq 0 ] && echo OK || echo FAIL) -- copy-only verification; the real docs/WBS.xlsx was not written"
exit $fail