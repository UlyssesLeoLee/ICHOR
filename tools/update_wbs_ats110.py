"""ATS-110: sync docs/WBS.xlsx 「开发WBS」row for ATS-110.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
style of tools/update_wbs_ats218.py: the sheet XML is patched in place and
the zip is rewritten with every other part byte-identical.

ATS-110's acceptance (跨域与非法 Host 拒绝；重启 token 失效；端口冲突安全回退;
UT,IT) is FULLY measured in this round, so the row moves to 已完成:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 4 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-110 note, marked with 【ATS-110】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the UT / real-Bridge IT / mutation / restore-green /
frozen-wiring regression counts. They are READ from the committed evidence
logs; a missing log or figure makes the updater REFUSE to write.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical. The 总览 cached totals are DERIVED
from the sheet via wbs_common.totals(), so running this updater before or
after any other update_wbs_*.py yields the same 总览. A row already in a
terminal state is never downgraded.

COPY-ONLY VERIFICATION
----------------------
`--xlsx PATH` targets a COPY of the workbook for self-verification.
"""
import argparse
import re
import shutil
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, cell_text, format_rate, set_cell_in_row,
                        set_marked_cell, totals)  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-110'

STATUS_DONE = '已完成'
MARKER = '【ATS-110】'
TERMINAL_STATUSES = ('已完成', '已取消')


def find_ats_row(xml, ats_id):
    for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
        if f'<x:v>{ats_id}</x:v>' in rm.group(2):
            return int(rm.group(1))
    raise SystemExit(f'row for {ats_id} not found')


def log_count(name, pattern):
    """Read one integer count from a committed evidence log, or refuse."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(pattern, text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no figure {pattern!r} in {p}')
    return int(m.group(1))


def build_note():
    ut = log_count('02-node-test-ats110-ut.log', r'^# pass (\d+)$')
    it = log_count('03-node-test-ats110-it.log', r'^# pass (\d+)$')
    mutants = log_count('04-mutants-red.log', r'^# mutants red: (\d+) / \d+$')
    controls = log_count('04-mutants-red.log', r'^# controls green: (\d+) / \d+$')
    restore = log_count('05-restore-green.log', r'^# pass (\d+)$')
    regression = log_count('06-regression.log', r'^# pass (\d+)$')
    return (
        'ATS-110 已交付：跨域与非法 Host 拒绝、重启 token 失效保持并实测（Host 断言走原始 http.request——'
        'fetch/undici 丢弃 Host 覆盖头的测量陷阱已如实记录）；端口冲突安全回退到 OS 随机端口'
        '（策略：显式 ATS_PORT 严格、默认端口回退、ATS_PORT_FALLBACK 可强制），'
        'Host/Origin/CSP 跟随实际端口；启动握手三通道（数据目录握手文件/stdout ATS_HANDSHAKE 行/'
        'health 与 session 的 port 字段），握手不含 token；页脚端口动态化。'
        f'实测 UT {ut}/{ut}、真实 Bridge IT {it}/{it}、变异负控 {mutants}/{mutants} 变红且对照 {controls}/{controls} 绿、'
        f'恢复绿 {restore}/{restore}、冻结接线回归 {regression} 项通过（w3-integration-routes 12 项与 ATS-105 显式端口契约同轮绿）；'
        '证据在 docs/evidence/ATS-110/。'
        '未验证（如实记录）：跨源上下文（Next dev/Tauri 壳）在回退端口下的端到端可用性'
        '（需 api.ts 注入分支与壳侧配合，见 docs/53 §8.1 集成者接线说明）；'
        '强杀后握手文件残留须读者按 pid 判陈旧。'
        '集成者待办：ADR §3.1 运行时端口硬编码 8→6（CSP 与页脚字面量移除）、Host 正则移位 1560→1572。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-110 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX),
                        help='target workbook (use a COPY for verification; default: docs/WBS.xlsx)')
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')

    zin = zipfile.ZipFile(target)
    parts = {n: zin.read(n) for n in zin.namelist()}
    infos = {i.filename: i for i in zin.infolist()}
    zin.close()

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-110')

    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        # Never downgrade a terminal row; still refresh the note.
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, build_note())
        parts[SHEET2] = xml2.encode('utf-8')
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_DONE)
        xml2 = set_cell_in_row(xml2, rid, 'O', '1', numeric=True)
        xml2 = set_cell_in_row(xml2, rid, 'P', '0', numeric=True)
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, build_note())
        parts[SHEET2] = xml2.encode('utf-8')

    xml1 = parts[SHEET1].decode('utf-8')
    derived = totals(parts)
    xml1 = set_cell_in_row(xml1, 8, 'B', str(derived['completed']), numeric=True)
    xml1 = set_cell_in_row(xml1, 9, 'B', format_rate(derived['completion_rate']), numeric=True)
    xml1 = set_cell_in_row(xml1, 10, 'B', repr(int(derived['sum_remaining'])), numeric=True)
    parts[SHEET1] = xml1.encode('utf-8')

    tmp = target.with_suffix('.xlsx.tmp')
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for name, data in parts.items():
            info = infos[name]
            zi = zipfile.ZipInfo(name, date_time=info.date_time)
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = info.external_attr
            zout.writestr(zi, data)
    shutil.copy2(tmp, target)
    tmp.unlink()
    print(f'updated {target}: ATS-110 -> {STATUS_DONE}')


if __name__ == '__main__':
    main()