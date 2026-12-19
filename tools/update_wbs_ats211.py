"""ATS-211: sync docs/WBS.xlsx 「开发WBS」row for ATS-211 (row 32).

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats218.py: the sheet XML is patched in place
and the zip is rewritten with every other part byte-identical.

STATUS: the default is 待审核, NOT 已完成. The deliverable is the editor's
conflict INTERACTION; the logic is fully measured (draft UT / core UT / real
Bridge IT / ST journey / static structure guards / 6 mutation negative
controls), but this machine has no node_modules and no next CLI, so the
rendered page (real-browser focus/keyboard behaviour, next build) is an
ENVIRONMENT-BLOCKED verification item. Per the wave's status discipline an
environment-blocked acceptance item goes to 待审核 with the unverified items
and the reproduction steps written into column T -- never a claimed pass.
The integrator re-runs with --status 已完成 once the review accepts.

  N (状态)   : 未开始 -> 待审核 (default; --status 已完成 after review)
  O (完成率) : 0 -> 1   (the work is delivered; acceptance is the review's)
  P (剩余人日): cached value 4 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-211 note, marked with 【ATS-211】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes the pass counts of the seven committed evidence logs. They
are READ from docs/evidence/ATS-211/ so the workbook cell can never drift
from what was actually measured. If a log is missing, a figure is absent,
or any log reports a failure, the updater REFUSES to write. This task's
evidence carries no checksum log (the integrator recomputes checksums
centrally), so the note quotes no checksum figure.

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
A re-run leaves the sheet byte-identical (the marked cell is replaced, and
N/O/P already hold the target values). An accepted row (已完成/已取消) is
never downgraded. The 总览 cached totals are DERIVED from the sheet via
wbs_common.totals(), so running this updater before or after any other
update_wbs_*.py yields the same 总览 -- the ATS-501 coexistence invariant.

COPY-ONLY VERIFICATION
----------------------
`--xlsx PATH` targets a COPY of the workbook (e.g. .wbs-copy.xlsx inside the
worktree). The delivery verification runs on a copy only; the real workbook
is written by the integrator's round.
"""
import argparse
import re
import shutil
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, cell_text, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-211'

MARKER = '【ATS-211】'
TERMINAL_STATUSES = ('已完成', '已取消')
STATUS_REVIEW = '待审核'
STATUS_DONE = '已完成'

LOGS = (
    '01-node-test-ats211-draft-ut.log',
    '02-node-test-ats211-core-ut.log',
    '03-node-test-ats211-bridge-it.log',
    '04-node-test-ats211-ui-static.log',
    '05-node-test-ats211-st.log',
    '06-node-test-ats211-mutation.log',
    '07-regression-ats210-ats112.log',
)


def find_ats_row(xml, ats_id):
    for rm in re.finditer(r'<x:row[^>]*r="(\d+)"[^>]*>(.*?)</x:row>', xml, re.S):
        if f'<x:v>{ats_id}</x:v>' in rm.group(2):
            return int(rm.group(1))
    raise SystemExit(f'row for {ats_id} not found')


def log_count(name, pattern=r'^# pass (\d+)$'):
    """Read one integer count from a committed evidence log, or refuse.

    A log that reports ANY failure also refuses: the note must never quote
    a pass count out of a red run.
    """
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(pattern, text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no figure {pattern!r} in {p}')
    fails = re.search(r'^# fail (\d+)$', text, re.M)
    if not fails or int(fails.group(1)) != 0:
        raise SystemExit(f'refusing to write: {p} does not report fail 0')
    return int(m.group(1))


def build_note():
    ut_draft = log_count(LOGS[0])
    ut_core = log_count(LOGS[1])
    it = log_count(LOGS[2])
    ui = log_count(LOGS[3])
    st = log_count(LOGS[4])
    mutants = log_count(LOGS[5])
    regression = log_count(LOGS[6])
    # The mutation log must name every negative control, so a vacuous or
    # renamed suite cannot unlock the row.
    mtext = (EVIDENCE / LOGS[5]).read_text(encoding='utf-8', errors='replace')
    for name in ('M1a', 'M1b', 'M2a', 'M2b', 'M3a', 'M3b'):
        if not re.search(rf'^ok \d+ - {name}:', mtext, re.M):
            raise SystemExit(f'refusing to write: mutant {name} not green in {LOGS[5]}')
    return (
        'ATS-211 已交付：编辑保存冲突的恢复交互——STALE_EDIT_CONFLICT(409) 携带可恢复信息'
        '（项目内相对 file + 服务端当前内容 SHA-256，沿用脱敏），GET source 为只读比对来源；'
        '草稿按 project+file 键 localStorage 持久化，外部变更/刷新/重开不丢草稿且恢复有提示；'
        '冲突对话框三态可区分（保留草稿并比对=服务端 unifiedDiff、重载服务端=显式二次确认'
        '且草稿先留备份可撤销、取消=草稿原样保留）；恢复保存以服务端当前哈希重新走 ATS-210 '
        'review 闸（无 token 一律 REVIEW_REQUIRED），Escape 只安全取消、永不确认重载，'
        '冲突模态有焦点陷阱且初始焦点在非破坏性按钮。'
        f'实测 {ut_draft}/{ut_draft} 草稿 UT、{ut_core}/{ut_core} 冲突判定 UT、'
        f'{it}/{it} 真实 Bridge IT、{ui}/{ui} 前端静态断言、{st}/{st} ST 全旅程、'
        f'变异负控 {mutants}/{mutants}（去持久化/静默覆盖/无备份丢弃/服务端拆闸/前端绕闸全部变红）、'
        f'ATS-210+112 定向回归 {regression}/{regression}；证据在 docs/evidence/ATS-211/。'
        '未验证（环境阻断，如实记录）：本机仓库无 node_modules、缺 next CLI，'
        'next build 与真实浏览器内的渲染/焦点/键盘实测未执行；前端交互以纯函数 UT+'
        '结构断言+真实 Bridge 全链 ST 验证。复现步骤：在 apps/studio 执行 npm ci && npx next build，'
        '以默认端口（ATS_PORT）起 Bridge 后打开工作台，编辑脚本→外部改写同一文件→保存，'
        '核对三态对话框、Esc/Tab 焦点与撤销重载。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-211 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX),
                        help='target workbook (use a COPY for verification; default: docs/WBS.xlsx)')
    parser.add_argument('--status', default=STATUS_REVIEW, choices=(STATUS_REVIEW, STATUS_DONE),
                        help='the 状态 to write (default: 待审核; 已完成 once the review accepts)')
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')

    zin = zipfile.ZipFile(target)
    parts = {n: zin.read(n) for n in zin.namelist()}
    infos = {i.filename: i for i in zin.infolist()}
    zin.close()

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-211')

    # Do not downgrade a row that a reviewer already moved to a terminal state.
    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        # Still refresh the note, but keep the accepted status.
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, build_note())
        parts[SHEET2] = xml2.encode('utf-8')
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', args.status)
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
    print(f'updated {target}: ATS-211 -> {args.status} (row {rid})')


if __name__ == '__main__':
    main()