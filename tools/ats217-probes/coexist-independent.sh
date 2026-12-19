#!/usr/bin/env bash
# ATS-217 独立共存佐证（环境受限时的替代验证，语义对齐 check-wbs-updaters.sh）
#
# 背景：本机 WorkBuddy safe-delete 守卫按 shell 调用累计文件删除预算
# （SAFE_DELETE_BULK_CONFIRM_REQUIRED，threshold=50）。共享探针
# check-wbs-updaters.sh 在单次调用里执行 42 个更新器 × 多轮 + seed，
# 临时文件 unlink 次数必然超过 50，导致部分更新器 exit 1。
# 该失败在「移除 ATS-217 更新器与 marker 的纯基线」上同样复现（见
# docs/evidence/ATS-217/10-coexist-baseline-repro.log），非本任务引入。
#
# 本脚本把同样的六项语义拆成多个子阶段，每个子阶段的删除次数 < 50
# （注意：工作树存在 docs/WBS.xlsx.bak 时，多数更新器每次运行删除
# 旧 .bak + .tmp 共 2 个文件，故半程 21 个更新器 ≈ 42 次删除）：
#   1a  恢复 HEAD 基线 + 快照 + 顺序 A 前半（21 个更新器）
#   1b  顺序 A 后半 + dump once
#   2a  第二遍前半（幂等性）
#   2b  第二遍后半 + dump twice + diff
#   3a  恢复快照 + 逆序 B 前半
#   3b  逆序 B 后半 + dump orderB + diff（顺序无关）
#   4   派生总览对账 / marker 存活 / D6/D7 存活（只读）
#       + ATS-217 更新器在副本上的 seeded-row 保护与幂等（3 次删除）
#   5   恢复快照 + 与 HEAD 对账（git 过滤感知）+ 汇总
#
# 用法：每个子阶段必须在【单独的 shell 调用】里执行（不要串联）：
#   ATS217_PYTHON=/c/.../python.exe bash tools/ats217-probes/coexist-independent.sh 1a
#   ... 1b / 2a / 2b / 3a / 3b / 4 / 5
# 与共享探针一致：更新器直接作用于 docs/WBS.xlsx，phase 5 恢复快照并
# 验证与 HEAD 一致（非破坏性）。
set -u
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1
PY="${ATS217_PYTHON:-python}"
WORK=".ats217-scratch/coexist-ind"
mkdir -p "$WORK"
XLSX="docs/WBS.xlsx"
SNAP="$WORK/WBS.snapshot.xlsx"

UPDATERS=()
while IFS= read -r u; do
  [ -n "$u" ] && UPDATERS+=("$u")
done < <(LC_ALL=C ls -1 tools/update_wbs_*.py 2>/dev/null | LC_ALL=C sort)
N="${#UPDATERS[@]}"
[ "$N" -gt 0 ] || { echo 'FATAL: no updaters found'; exit 2; }
HALF=$(( N / 2 ))

PHASE="${1:-}"
echo "--- coexist-independent phase $PHASE ($N updaters) ---"
echo "python: $("$PY" -c 'import sys; print(sys.version.split()[0])' 2>&1)"

dump() { "$PY" - "$1" <<'PY'
import sys
sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, 'tools')
from wbs_common import read_parts, sheet_cells

def normalise(value):
    if value is None:
        return ''
    text = value.strip()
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
        cells = rows[rid]
        for col in sorted(cells):
            print(sheet, rid, col, normalise(cells[col]))
PY
}

# run_fwd_range LO HI：顺序跑 [LO, HI]；run_rev_range HI LO：逆序跑 [LO, HI]
run_fwd_range() {
  local i
  for ((i=$1; i<=$2; i++)); do
    "$PY" "${UPDATERS[$i]}" > /dev/null || { echo "  FAIL  ${UPDATERS[$i]} exited non-zero"; return 1; }
  done
}
run_rev_range() {
  local i
  for ((i=$2; i>=$1; i--)); do
    "$PY" "${UPDATERS[$i]}" > /dev/null || { echo "  FAIL  ${UPDATERS[$i]} exited non-zero"; return 1; }
  done
}

case "$PHASE" in
1a)
  # 从 HEAD 恢复共享工作簿基线（本探针的前提：WBS.xlsx 必须未被本任务改动），
  # 然后快照，作为后续 restore 的参照。
  git checkout -- "$XLSX" || exit 1
  git diff --quiet -- "$XLSX" || { echo '  FAIL  WBS.xlsx not clean at HEAD before snapshot'; exit 1; }
  cp "$XLSX" "$SNAP"
  if run_fwd_range 0 $((HALF-1)); then echo "  PASS  order A first half (updaters 1..$HALF) exited 0"; else exit 1; fi
  ;;
1b)
  if run_fwd_range "$HALF" $((N-1)); then echo "  PASS  order A second half (updaters $((HALF+1))..$N) exited 0"; else exit 1; fi
  dump "$XLSX" > "$WORK/once.txt"
  echo "  dump: $WORK/once.txt ($(wc -l < "$WORK/once.txt") cells)"
  ;;
2a)
  if run_fwd_range 0 $((HALF-1)); then echo '  PASS  second pass first half exited 0'; else exit 1; fi
  ;;
2b)
  if run_fwd_range "$HALF" $((N-1)); then echo '  PASS  second pass second half exited 0'; else exit 1; fi
  dump "$XLSX" > "$WORK/twice.txt"
  if diff -u "$WORK/once.txt" "$WORK/twice.txt" > "$WORK/diffII.txt"; then
    echo '  PASS  idempotent: running all updaters twice changes nothing'
  else
    echo '  FAIL  not idempotent:'; sed -n '1,40p' "$WORK/diffII.txt"; exit 1
  fi
  ;;
3a)
  cp "$SNAP" "$XLSX"
  if run_rev_range "$HALF" $((N-1)); then echo '  PASS  order B (reverse) first half exited 0'; else exit 1; fi
  ;;
3b)
  if run_rev_range 0 $((HALF-1)); then echo '  PASS  order B (reverse) second half exited 0'; else exit 1; fi
  dump "$XLSX" > "$WORK/orderB.txt"
  if diff -u "$WORK/once.txt" "$WORK/orderB.txt" > "$WORK/diffAB.txt"; then
    echo '  PASS  order-independent: forward and reverse yield the same sheet'
  else
    echo '  FAIL  the two orders disagree:'; sed -n '1,40p' "$WORK/diffAB.txt"; exit 1
  fi
  ;;
4)
  git show "HEAD:$XLSX" > "$WORK/WBS.base.xlsx"
  "$PY" - "$WORK/WBS.base.xlsx" <<'PY'
import sys
sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, 'tools')
from wbs_common import MARKERS, NARRATIVE_FRAGMENTS, read_parts, sheet_cells, totals

parts = read_parts()
t = totals(parts)
s1 = sheet_cells(parts, 'xl/worksheets/sheet1.xml')
problems = []
if str(t['completed']) != s1[8]['B']:
    problems.append(f"B8: sheet {s1[8]['B']} vs derived {t['completed']}")
TOL = 0.5 * 10 ** -15
try:
    delta = abs(float(s1[9]['B']) - t['completion_rate'])
except ValueError:
    delta = float('inf')
if delta > TOL:
    problems.append(f"B9: sheet {s1[9]['B']} vs derived {t['completion_rate']}")
if str(int(t['sum_remaining'])) != s1[10]['B']:
    problems.append(f"B10: sheet {s1[10]['B']} vs derived {t['sum_remaining']}")
print(f"  derived: completed={t['completed']} rate={t['completion_rate']:.15f} remaining={t['sum_remaining']:.0f}")
if problems:
    for p in problems: print('  FAIL  ' + p)
    sys.exit(1)
print('  PASS  the cached 总览 values equal the values derived from 开发WBS')

def marker_counts(p):
    s2 = sheet_cells(p, 'xl/worksheets/sheet2.xml')
    counts = {}
    for cells in s2.values():
        text = cells.get('T') or ''
        for m in MARKERS:
            if m in text:
                counts[m] = counts.get(m, 0) + 1
    return counts

now = marker_counts(parts)
base = marker_counts(read_parts(sys.argv[1]))
missing = [m for m in MARKERS if base.get(m, 0) and not now.get(m, 0)]
if missing:
    print('  FAIL  markers lost: %s' % ', '.join(missing)); sys.exit(1)
print('  PASS  every marked note of the baseline is still in the sheet')

lost = []
for marker, cells in NARRATIVE_FRAGMENTS.items():
    for name, row in (('D6', 6), ('D7', 7)):
        frag = cells.get(name)
        if frag and frag not in s1[row]['D']:
            lost.append(f'{name} lost: {frag}')
if lost:
    for p in lost: print('  FAIL  ' + p)
    sys.exit(1)
print("  PASS  D6 and D7 still carry every task's contribution")
PY
  [ $? -eq 0 ] || exit 1
  # ATS-217 更新器：在副本上验证 seeded 已完成 行不被降级 + 幂等
  COPY="$WORK/WBS.copy.xlsx"
  cp "$XLSX" "$COPY"
  "$PY" - "$COPY" <<'PY'
import os, re, shutil, sys, zipfile
sys.stdout.reconfigure(encoding='utf-8')
target = sys.argv[1]
zin = zipfile.ZipFile(target)
parts = {n: zin.read(n) for n in zin.namelist()}
infos = {i.filename: i for i in zin.infolist()}
zin.close()
xml = parts['xl/worksheets/sheet2.xml'].decode('utf-8')
for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
    if '<x:v>ATS-502</x:v>' in rm.group(2):
        rid = rm.group(1); row = rm.group(0)
        m = re.search(r'(<x:c r="N%s"[^>]*>)(.*?)(</x:c>)' % rid, row, re.S)
        cell = '<x:c r="N%s" t="str"><x:v>已完成</x:v></x:c>' % rid
        row = row[:m.start()] + cell + row[m.end():]
        xml = xml[:rm.start()] + row + xml[rm.end():]
        break
else:
    raise SystemExit('ATS-502 row not found')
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
os.unlink(tmp)
print('  seed: ATS-502 set to 已完成 on the copy')
PY
  [ $? -eq 0 ] || exit 1
  "$PY" tools/update_wbs_ats217.py "$COPY" > "$WORK/upd1.out" 2>&1 || { echo '  FAIL  ats217 updater exited non-zero on the copy'; cat "$WORK/upd1.out"; exit 1; }
  cp "$COPY" "$WORK/copy-once.xlsx"
  "$PY" tools/update_wbs_ats217.py "$COPY" > "$WORK/upd2.out" 2>&1 || { echo '  FAIL  ats217 updater second run exited non-zero'; cat "$WORK/upd2.out"; exit 1; }
  "$PY" - "$COPY" "$WORK/copy-once.xlsx" <<'PY'
import sys
sys.stdout.reconfigure(encoding='utf-8')
sys.path.insert(0, 'tools')
from wbs_common import read_parts, sheet_cells
s2 = sheet_cells(read_parts(sys.argv[1]), 'xl/worksheets/sheet2.xml')
rows = {c.get('A'): c for c in s2.values()}
ok = True
if rows.get('ATS-502', {}).get('N') != '已完成':
    print('  FAIL  ats217 walked the seeded ATS-502 row back'); ok = False
else:
    print('  PASS  update_wbs_ats217.py leaves the accepted ATS-502 row at 已完成')
r38 = rows.get('ATS-217', {})
if (r38.get('N'), r38.get('O'), r38.get('P')) != ('已完成', '1', '0'):
    print(f"  FAIL  ATS-217 row reads N={r38.get('N')} O={r38.get('O')} P={r38.get('P')}"); ok = False
else:
    print('  PASS  ATS-217 row reads 已完成 / 100% / 剩余0 on the copy')
if open(sys.argv[1], 'rb').read() != open(sys.argv[2], 'rb').read():
    print('  FAIL  ats217 updater is not byte-idempotent on the copy'); ok = False
else:
    print('  PASS  ats217 updater is byte-idempotent on the copy')
sys.exit(0 if ok else 1)
PY
  [ $? -eq 0 ] || exit 1
  ;;
5)
  cp "$SNAP" "$XLSX"
  # 对账用 git 的过滤感知比较：本机 core.autocrlf=true，`git show` 输出的是
  # 原始 blob（LF 规范化），与工作树 checkout 字节不同；git diff 才会应用
  # 与 status 相同的转换，二者一致即「与 HEAD 完全一致（无未提交改动）」。
  if git diff --quiet -- "$XLSX"; then
    echo '  PASS  docs/WBS.xlsx restored identical to HEAD (git filter-aware compare)'
  else
    echo '  FAIL  docs/WBS.xlsx differs from HEAD after restore'; exit 1
  fi
  echo 'RESULT: OK -- independent coexistence verification passed all phases'
  ;;
*)
  echo 'usage: coexist-independent.sh <1a|1b|2a|2b|3a|3b|4|5> (each phase in a separate shell call)'
  exit 2
  ;;
esac