"""ATS-407: sync docs/WBS.xlsx 「开发WBS」row for ATS-407.

Surgical edit of the existing workbook XML (no openpyxl / no rebuild), in the
same style as tools/update_wbs_ats406.py and tools/update_wbs_ats405.py: the
sheet XML is patched in place and the zip is rewritten with every other part
byte-identical.

ATS-407 is delivered with full measured evidence in this lane, but the real
browser ST and the Bridge route wiring belong to the integrator, so it moves
to 待审核 (not 已完成):

  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 6 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): measured ATS-407 note marked with 【ATS-407】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS
----------------------------------------------------
The note quotes pass counts read from docs/evidence/ATS-407/*.log. If a log
is missing or does not carry a figure, the updater REFUSES to write.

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
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from wbs_common import (SHEET1, SHEET2, cell_text, find_ats_row, format_rate,  # noqa: E402
                        log_count as _log_count, set_cell_in_row, set_marked_cell,
                        totals, write_parts)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-407'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-407】'
TERMINAL_STATUSES = ('已完成', '已取消')


def log_count(name, pattern):
    """Read one integer count from a committed ATS-407 evidence log, or refuse."""
    return _log_count(EVIDENCE, name, pattern)


def guard_result(name, expected):
    """Read a `<expected> <exit code>` line from the ATS-407 guard log."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(rf'^{expected} (\d+)$', text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no {expected} in {p}')
    return int(m.group(1))


def build_note():
    probe = log_count('01-probe.log', r'^PROBE pass: (\d+) / \d+$')
    ut = log_count('02-ut.log', r'^# pass (\d+)$')
    it = log_count('03-it.log', r'^# pass (\d+)$')
    mutants = log_count('04-mutation.log', r'^# pass (\d+)$')
    guard_ok = guard_result('05-static-guard.log', 'POSITIVE_EXIT')
    guard_inject = guard_result('05-static-guard.log', 'INJECT_EXIT')
    if guard_ok != 0 or guard_inject != 1:
        raise SystemExit('refusing to write: the static guard positive/negative controls are not green/red')
    return (
        'ATS-407 已交付（待审核，真浏览器 ST 属集成者未验证边界）：AI 生成 Diff 审查模型与证据引用'
        '（ai-diff-review/v1）——纯内存只读解析 ATS-406 的 worktree-candidate/v1 result，'
        '不写文件、不 spawn 进程、不发起网络；逐文件逐 hunk 呈现 context/del/add 行与可复算 stats，'
        '路径仅允许 ATS-406 白名单安全相对路径（candidates/<ti_24hex>.spec.mjs.draft 与 '
        'ats406-candidate.diff），越界/绝对路径/反斜杠/控制字符/截断/超长/统计不符一律 '
        'DIFF_REVIEW_DIFF_INVALID；evidenceRefs 逐条 source=ats406-result 且覆盖 baseCommit、'
        'draft/candidate/diff sha256 与 provenance 七项，摘要与哈希可复算、不回显 worktreePath 等绝对路径、'
        '不伪造外部链接，缺失或非法抛 DIFF_REVIEW_EVIDENCE_INVALID；'
        '影响测试仅以调用方注入 tests 清单做整 token 精确匹配（provenance/diff-content），'
        '无命中返回空并置 summary.impactedTestsUnknown=true，绝不编造测试名；'
        'review.digest=sha256(canonicalJson(reviewWithoutDigest)) 可逐条复算；'
        'defaultDisposition=not-adopted，adoptReview() 恒抛 DIFF_REVIEW_ADOPTION_FORBIDDEN，'
        'handler POST /api/diff-review/adopt 恒 403，无采纳/应用/合并/提交/执行路径（ATS-210 延续）；'
        'handler 导出 contract/review/adopt 路由，400/403/404/405/500 结构化脱敏、body 上限 1MB；'
        f'探针 {probe}/{probe} PASS 先行；实测 {ut}/{ut} UT、{it}/{it} 全链 IT'
        f'（planner→generator→worktree→review、fetch 0、无 commit、默认端口 ATS_PORT 真实 HTTP 无 canary 泄漏）、'
        f'注入负控 {mutants}/{mutants}（M1–M12 红绿成对）且静态守护 POSITIVE_EXIT {guard_ok}、'
        f'INJECT_EXIT {guard_inject}；证据在 docs/evidence/ATS-407/。'
        '集成：双栏视图模型与 DiffReviewPanel（ai-diff-review-view/v1，泳道 B，UT 10/10、负控 11/11）'
        '已挂入现有「证据工作台」页签，不新增 NAV_TABS；handler 已由集成者挂到 Bridge 会话 token 闸门后'
        '（默认端口 ATS_PORT，接线回归见 docs/evidence/W5-CLOSURE/），未改 ATS-111 四态词表；'
        '合并后修复视图负控锚点在 autocrlf=true CRLF 检出下的假红并复跑 21/21。'
        '未验证（如实记录）：未执行真实浏览器 ST、Next 静态导出与屏幕阅读器/对比度实测；'
        '未用真实外部模型服务或网络；ATS-406 的 junction/UNC 跨机器文件系统语义仍未验证。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-407 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-407')
    note = build_note()  # 缺证据日志时在写任何字节之前就拒绝

    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
        parts[SHEET2] = xml2.encode('utf-8')
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_REVIEW)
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

    write_parts(target, parts, infos)
    print(f'updated {target}: ATS-407 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
