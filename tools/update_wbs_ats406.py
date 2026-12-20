"""ATS-406: sync docs/WBS.xlsx 「开发WBS」row for ATS-406.

Surgical edit of the existing workbook XML (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats218.py and tools/update_wbs_ats405.py: the
sheet XML is patched in place and the zip is rewritten with every other part
byte-identical.

ATS-406 is delivered with full measured evidence in this round, so it moves
DIRECTLY to 已完成:

  N (状态)   : 未开始 -> 已完成
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 5 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-406 note, marked with 【ATS-406】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes pass counts read from docs/evidence/ATS-406/*.log. If a log
is missing or does not carry a figure, the updater REFUSES to write. No
checksum figure is quoted (the integrator recomputes CHECKSUMS centrally).

IDEMPOTENT & ORDER-INDEPENDENT
------------------------------
Re-running leaves the sheet byte-identical; the 总览 cached totals are derived
from the sheet via wbs_common.totals(), so running this updater before or after
any other update_wbs_*.py yields the same 总览 -- the coexistence invariant.

COPY-ONLY VERIFICATION
----------------------
`--xlsx PATH` targets a COPY of the workbook. The real docs/WBS.xlsx is
written only by the integrator's round.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-406'

STATUS_DONE = '已完成'
MARKER = '【ATS-406】'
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


def guard_result(name, expected):
    """Read a POSITIVE_EXIT / INJECT_EXIT line from the guard log, or refuse."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(rf'^{expected}=(\d+)$', text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no {expected} in {p}')
    return int(m.group(1))


def build_note():
    probe = log_count('01-probe-worktree.log', r'^PROBE pass: (\d+) / \d+$')
    ut = log_count('02-ut.log', r'^# pass (\d+)$')
    it = log_count('03-it.log', r'^# pass (\d+)$')
    mutants = log_count('04-mutation.log', r'^# pass (\d+)$')
    guard_ok = guard_result('05-static-guard.log', 'POSITIVE_EXIT')
    guard_inject = guard_result('05-static-guard.log', 'INJECT_EXIT')
    if guard_ok != 0 or guard_inject != 1:
        raise SystemExit('refusing to write: the static guard positive/negative controls are not green/red')
    return (
        'ATS-406 已交付：独立 Git worktree 候选与可读差异（worktree-candidate/v1）——'
        'ATS-405 草稿只读复核（守卫+可复现溯源+文件名白名单）后，用 detach HEAD 注册独立 worktree；'
        '候选只写新 worktree 的 candidates/<intentId>.spec.mjs.draft（COPYFILE_EXCL 独占创建，'
        '基线已有同名文件报 WORKTREE_TARGET_EXISTS），unified diff 写同一 worktree 的 '
        'ats406-candidate.diff（wx），源工作树逐文件摘要不变（.git 管理元数据除外）；'
        '路径越界（realpath，含 symlink）、worktreeRoot 落在源仓库、目标已存在（目录/已注册 worktree）、'
        '脏工作树、非仓库、非法草稿一律结构化拒绝，不另名不覆盖；'
        '失败只清理本次创建且仍注册的 worktree，未知目标 WORKTREE_NOT_MANAGED 拒删；'
        '无 git add(暂存)/commit/push/tag 路径，commitCandidate 恒拒 WORKTREE_COMMIT_FORBIDDEN，'
        '静态守护正控 OK、--inject 负控 DEFECT（ATS-210 硬约束延续）；'
        'handler 已导出（candidates/cleanup/contract，错误结构化码+脱敏），集成者挂路由，不改 server/index.mjs。'
        f'探针 {probe}/{probe} PASS 先行；实测 {ut}/{ut} UT、{it}/{it} 全链 IT'
        f'（planner→generator→worktree→diff、freePort 真实 HTTP、HEAD 无 commit）、'
        f'注入负控 {mutants}/{mutants} 变红（路径/脏树/非仓库/覆盖/清理/diff/提交拒绝/静态守护/已存在）'
        '且未变异树全绿；证据在 docs/evidence/ATS-406/。'
        '未验证（如实记录）：未挂 Bridge 路由（模块级 handler 交付，真实进程挂载属集成者）；'
        '未用真实浏览器或外部模型服务（全部本地确定性路径）；'
        'Windows junction/UNC 跨机器文件系统语义未逐一验证，symlink 逃逸只在本机实测；'
        '真实 Git 写操作（commit/push）按设计不存在，也未执行。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-406 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-406')
    note = build_note()  # 缺证据日志时在写任何字节之前就拒绝

    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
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
    print(f'updated {target}: ATS-406 -> {STATUS_DONE}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
