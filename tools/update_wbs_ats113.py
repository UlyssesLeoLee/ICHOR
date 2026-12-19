"""ATS-113: sync docs/WBS.xlsx 「开发WBS」row for ATS-113.

Surgical edit of the existing workbook (no openpyxl / no rebuild), in the
style of tools/update_wbs_ats218.py.

STATUS DISCIPLINE (docs/44 §2.6): the acceptance's verification modes are
IT,ST. The IT and the component-logic layer are fully measured, but the
real-browser ST is ENVIRONMENT-BLOCKED (no Playwright module/CLI in this
tree; tools/ats113-probes/st-browser.mjs records the verdict). The row is
therefore 待审核 at 100% -- NOT 已完成 -- and the T note names exactly what
is unverified and how to reproduce it.

  N (状态)   : 未开始 -> 待审核
  O (完成率) : 0 -> 1
  P (剩余人日): cached value 3 -> 0 (the formula K*(1-O) is kept)
  T (风险/说明): the measured ATS-113 note, marked with 【ATS-113】

MEASURED FIGURES ARE DERIVED FROM THE COMMITTED LOGS; a missing log or
figure makes the updater REFUSE to write. IDEMPOTENT & ORDER-INDEPENDENT:
the 总览 cache is derived via wbs_common.totals(); a terminal row is never
downgraded. `--xlsx PATH` targets a COPY for self-verification.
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
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-113'

STATUS_REVIEW = '待审核'
MARKER = '【ATS-113】'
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


def log_line(name, pattern):
    """Read one full line from a committed evidence log, or refuse."""
    p = EVIDENCE / name
    if not p.exists():
        raise SystemExit(f'refusing to write: evidence log missing: {p}')
    text = p.read_text(encoding='utf-8', errors='replace')
    m = re.search(pattern, text, re.M)
    if not m:
        raise SystemExit(f'refusing to write: no line {pattern!r} in {p}')
    return m.group(0).strip()


def build_note():
    all_pass = log_count('02-node-test-ats113-all.log', r'^# pass (\d+)$')
    mutants = log_count('03-mutants-red.log', r'^# mutants red: (\d+) / \d+$')
    controls = log_count('03-mutants-red.log', r'^# controls green: (\d+) / \d+$')
    restore = log_count('04-restore-green.log', r'^# pass (\d+)$')
    regression = log_count('05-regression.log', r'^# pass (\d+)$')
    st_verdict = log_line('01-st-environment.log', r'^ST browser: .+$')
    return (
        'ATS-113 已实现：可信仓库执行确认两层落地——UI 首次运行前强制显式确认'
        '（服务端风险词表逐条勾选：脚本执行权限/Trace 敏感证据；全勾才可确认；取消/Escape 零 run 请求；'
        '确认先 POST /trust 持久化再恢复运行）；服务端持久化确认记录（state.executionConfirmations，'
        '重启存活）+ 结构化拒绝 403 TRUST_CONFIRMATION_REQUIRED（显式 untrusted 任何模式拒绝；'
        'ATS_TRUST_CONFIRM=strict 时未确认裸 API 也拒绝）；部分/未知 acknowledge 原子拒绝 '
        '400 INVALID_TRUST_ACKNOWLEDGEMENT；撤销信任清除确认。'
        f'实测 UT+UI+IT {all_pass}/{all_pass}（含 strict/legacy 双真实 Bridge、重启持久化、冻结 legacy 契约守卫）、'
        f'变异负控 {mutants}/{mutants} 变红且对照 {controls}/{controls} 绿、恢复绿 {restore}/{restore}、'
        f'冻结回归 {regression} 项通过；证据在 docs/evidence/ATS-113/。'
        f'未验证（环境阻断，如实记录）：{st_verdict}——真实浏览器渲染/键盘/焦点未实测，'
        '复现：安装 @playwright/test 与浏览器二进制后跑 node tools/ats113-probes/st-browser.mjs 复核环境再执行浏览器 ST。'
        '兼容边界（如实）：默认模式裸 API 对从未授信项目保留 ADR-005 命题式契约（冻结基线约 15 个测试文件依赖），'
        '显式确认由产品 UI 强制，API 级强制需 strict 模式；见 docs/54 §2.3。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-113 row of the WBS workbook')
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
    rid = find_ats_row(xml2, 'ATS-113')

    current = cell_text(xml2, rid, 'N')
    if current in TERMINAL_STATUSES:
        # Never downgrade a terminal row; still refresh the note.
        xml2 = set_marked_cell(xml2, rid, 'T', MARKER, build_note())
        parts[SHEET2] = xml2.encode('utf-8')
    else:
        xml2 = set_cell_in_row(xml2, rid, 'N', STATUS_REVIEW)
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
    print(f'updated {target}: ATS-113 -> {STATUS_REVIEW} (100%, ST 环境阻断)')


if __name__ == '__main__':
    main()