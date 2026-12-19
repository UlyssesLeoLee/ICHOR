"""ATS-217: sync docs/WBS.xlsx 「开发WBS」row for ATS-217 (row 38).

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the same
style as tools/update_wbs_ats210.py: the sheet XML is patched in place and the
zip is rewritten with every other part byte-identical.

ATS-217 is delivered with full evidence in this round, so it moves DIRECTLY to
已完成 (like ATS-210 / ATS-112), not to 待审核:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 4 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-217 note, marked with 【ATS-217】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOG
---------------------------------------------------
The note quotes the index timing (cold / hot p50/p95/max) and the concurrency
result. They are READ from the committed ST evidence log so the workbook cell
can never drift from what was actually measured. The updater REFUSES to write
unless ALL of the following hold in the committed evidence:

  * the ST log carries `ASSERT PERF-INDEX-BUDGET: PASS`;
  * the ST log carries `ASSERT CONCURRENCY-NO-OVERLAP: PASS`;
  * the ST log's JSON block carries the measured timing figures;
  * the index-delay negative control went RED (PERF FAIL);
  * the shared-event-seq negative control went RED (CONCURRENCY FAIL);
  * the recovery ST run went GREEN again (both PASS).

If any log is missing, any figure is absent, or any assertion is not in the
required state, the updater refuses -- it never invents a number and never
unlocks the row on a vacuous or failing probe.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical. The 总览 cached totals are DERIVED
from the sheet via wbs_common.totals(), so running this updater before or after
any other update_wbs_*.py yields the same 总览 -- the ATS-501 coexistence
invariant.

USAGE
-----
  python tools/update_wbs_ats217.py            # patch docs/WBS.xlsx
  python tools/update_wbs_ats217.py <copy>     # patch a COPY (verification)

The copy form is what the delivery verification uses; the real workbook is only
written by the integrator. The note never cites a checksum count.
"""
import json
import re
import shutil
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, cell_text, format_rate, set_cell_in_row,
                        set_marked_cell, totals)  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
XLSX = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-217'

STATUS_DONE = '已完成'
MARKER = '【ATS-217】'
TERMINAL_STATUSES = ('已完成', '已取消')

ST_LOG = '03-st-ats217.log'
NEG_DELAY_LOG = '04-neg-index-delay.log'
NEG_SHARED_LOG = '05-neg-shared-seq.log'
RECOVERY_LOG = '06-st-recovery.log'


def find_ats_row(xml, ats_id):
    for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
        if f'<x:v>{ats_id}</x:v>' in rm.group(2):
            return int(rm.group(1))
    raise SystemExit(f'row for {ats_id} not found')


def read_log(name):
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    return p.read_text(encoding='utf-8', errors='replace')


def require_line(text, pattern, name):
    m = re.search(pattern, text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: required line {pattern!r} not found in {name}')
    return m


def st_json(text):
    """Extract the machine-readable JSON block the ST probe embeds in its log."""
    m = re.search(r'--- ST-JSON-BEGIN ---\n(.*?)\n--- ST-JSON-END ---', text, re.S)
    if not m:
        raise SystemExit('refusing to write: no ST-JSON block in the ST log')
    try:
        return json.loads(m.group(1))
    except json.JSONDecodeError as e:
        raise SystemExit(f'refusing to write: ST-JSON block is not valid JSON: {e}')


def build_note():
    st = read_log(ST_LOG)
    # Both acceptance assertions must be PASS in the committed ST log.
    require_line(st, r'^ASSERT PERF-INDEX-BUDGET: PASS\b', ST_LOG)
    require_line(st, r'^ASSERT CONCURRENCY-NO-OVERLAP: PASS\b', ST_LOG)
    data = st_json(st)
    try:
        cold = data['perf']['static']['cold']['ms']
        hot = data['perf']['static']['hot']
        p50, p95, hmax = hot['p50'], hot['p95'], hot['max']
        runs = data['concurrency']['projects']
        overlap = data['concurrency']['maxConcurrentRunning']
        cpu = data['hardware']['cpuModel']
        cores = data['hardware']['cores']
        node = data['hardware']['node']
    except (KeyError, TypeError) as e:
        raise SystemExit(f'refusing to write: measured figure missing from ST-JSON: {e}')

    # The negative controls must have gone RED, and the recovery GREEN -- a
    # probe that cannot fail unlocks nothing.
    require_line(read_log(NEG_DELAY_LOG), r'^ASSERT PERF-INDEX-BUDGET: FAIL\b', NEG_DELAY_LOG)
    require_line(read_log(NEG_SHARED_LOG), r'^ASSERT CONCURRENCY-NO-OVERLAP: FAIL\b', NEG_SHARED_LOG)
    rec = read_log(RECOVERY_LOG)
    require_line(rec, r'^ASSERT PERF-INDEX-BUDGET: PASS\b', RECOVERY_LOG)
    require_line(rec, r'^ASSERT CONCURRENCY-NO-OVERLAP: PASS\b', RECOVERY_LOG)

    return (
        'ATS-217 已交付：500 用例（50 文件×10 用例，复用 ATS-214 夹具）索引性能与并发一致性 ST。'
        f'真实 Bridge 静态索引实测冷 {cold}ms、热 p50={p50}ms/p95={p95}ms/max={hmax}ms，均 ≤3000ms；'
        f'权威索引（引擎子进程）耗时作为信息项如实记录。同一 Bridge {runs} 个独立项目并发 run，'
        f'实测最大同时 running={overlap}，UID/事件序号/status 均不重叠，同项目重复 run 被 409 拒绝。'
        f'变异负控：注入索引延迟→性能断言变红、注入共享事件计数器→并发断言变红，恢复后复绿。'
        f'基线硬件 {cpu}（{cores} 核）/node {node}。证据在 docs/evidence/ATS-217/。'
    )


def main():
    note = build_note()  # reads + validates evidence BEFORE touching the workbook

    zin = zipfile.ZipFile(XLSX)
    parts = {n: zin.read(n) for n in zin.namelist()}
    infos = {i.filename: i for i in zin.infolist()}
    zin.close()

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-217')

    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        # Do not downgrade a row a reviewer already moved to a terminal state;
        # still refresh the note if missing.
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
        parts[SHEET2] = xml2.encode('utf-8')
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_DONE)
        xml2 = set_cell_in_row(xml2, rid, 'O', '1', numeric=True)
        xml2 = set_cell_in_row(xml2, rid, 'P', '0', numeric=True)
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
        parts[SHEET2] = xml2.encode('utf-8')

    xml1 = parts[SHEET1].decode('utf-8')
    derived = totals(parts)
    xml1 = set_cell_in_row(xml1, 8, 'B', str(derived['completed']), numeric=True)
    xml1 = set_cell_in_row(xml1, 9, 'B', format_rate(derived['completion_rate']), numeric=True)
    xml1 = set_cell_in_row(xml1, 10, 'B', repr(int(derived['sum_remaining'])), numeric=True)
    parts[SHEET1] = xml1.encode('utf-8')

    tmp = XLSX.with_suffix('.xlsx.tmp')
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for name, data in parts.items():
            info = infos[name]
            zi = zipfile.ZipInfo(name, date_time=info.date_time)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = info.external_attr
            zout.writestr(zi, data)
    shutil.copy2(tmp, XLSX)
    tmp.unlink()
    print(f'updated {XLSX}: ATS-217 (row {rid}) -> {STATUS_DONE}')


if __name__ == '__main__':
    main()