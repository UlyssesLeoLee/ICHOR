"""ATS-114: record real Windows E2E system-test evidence in docs/WBS.xlsx.

Surgical XML patch only (no openpyxl / no rebuild), order-independent and
idempotent via wbs_common.MARKERS. The status/estimate cells are deliberately
NOT changed: ATS-114's acceptance criterion is "ST-001~024 逐项执行并保存
实机证据；阻断项为零", and four ST items remain genuinely blocked on this host.
"""
import argparse
import json
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from wbs_common import (SHEET1, SHEET2, cell_text, find_ats_row, format_rate,  # noqa: E402
                        set_cell_in_row, set_marked_cell, totals, write_parts)

ROOT = Path(__file__).resolve().parents[1]
XLSX = ROOT / 'docs' / 'WBS.xlsx'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-114'
ST_MATRIX = ROOT / 'docs' / '09-ST-TEST-DESIGN.md'
MARKER = '【ATS-114】'


def build_note():
    p1 = EVIDENCE / 'st-win-e2e.json'
    p2 = EVIDENCE / 'st-win-e2e-ext.json'
    p3 = EVIDENCE / 'st-021-next-build.json'
    if not (p1.is_file() and p2.is_file() and p3.is_file() and ST_MATRIX.is_file()):
        raise SystemExit('refusing to write: ATS-114 evidence or ST matrix missing')
    a = json.loads(p1.read_text(encoding='utf-8'))
    b = json.loads(p2.read_text(encoding='utf-8'))
    c = json.loads(p3.read_text(encoding='utf-8'))
    if a.get('failed') != 0 or a.get('passed') < 7 or b.get('failed') != 0 or b.get('passed') < 16:
        raise SystemExit('refusing to write: ATS-114 probes are not green')
    if c.get('result') != 'PASS' or c.get('build', {}).get('exitCode') != 0 or c.get('browser', {}).get('http') != 200:
        raise SystemExit('refusing to write: ST-021 Next.js build evidence is not green')
    matrix = ST_MATRIX.read_text(encoding='utf-8')
    st = {int(m.group(1)): m.group(2) for m in re.finditer(r'^\|ST-(\d{3})\|.*\|(PASS|PENDING)\|\s*$', matrix, re.M)}
    passed = sum(1 for k, v in st.items() if 1 <= k <= 24 and v == 'PASS')
    pending = sorted(k for k, v in st.items() if 1 <= k <= 24 and v == 'PENDING')
    if passed < 21 or pending != [13, 14, 20]:
        raise SystemExit(f'refusing to write: unexpected ST matrix state passed={passed} pending={pending}')
    return (
        'ATS-114 Windows 真机端到端系统测试已实质推进（状态保持未开始：验收口径「阻断项为零」未满足）：'
        '两份真实 Chromium 探针 st-win-e2e.mjs / st-win-e2e-ext.mjs 共 '
        f'{a["passed"]}+{b["passed"]} 项断言检查全绿（0 失败），'
        f'docs/09-ST-TEST-DESIGN.md 中 ST-001~024 实测 {passed}/24 PASS；'
        '覆盖项目导入、Git 显示、搜索、代码查看/保存、外部编辑冲突、3D 分镜与复杂代码、'
        '需求追踪、全量/指定文件执行、长测试中断、失败证据下载、重复运行隔离、'
        '路径穿越、证据哈希、500 用例索引性能（2107ms）、隐私零外连、三类故障定位与 '
        'Next.js 16.4.5 真实静态构建（npm ci 65 包、next build rc=0、3 静态页、真 Chromium 加载 out/index.html HTTP 200）；'
        '修复 3 个 Next UI 组件 7 处 TS 类型错误；'
        'ST-013a（非回环硬阻断）与 ST-014a（本机非回环地址 ECONNREFUSED）为本地仿真证据。'
        '真实阻断（如实记录，未伪造 PASS）：ST-013 物理断网、ST-014 同 LAN 他机、'
        'ST-020 macOS/Linux 实机；'
        '证据在 docs/evidence/ATS-114/。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-114 note of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-114')
    note = build_note()
    xml2 = set_marked_cell(xml2, rid, 'T', MARKER, note)
    parts[SHEET2] = xml2.encode('utf-8')
    xml1 = parts[SHEET1].decode('utf-8')
    d = totals(parts)
    xml1 = set_cell_in_row(xml1, 8, 'B', str(d['completed']), numeric=True)
    xml1 = set_cell_in_row(xml1, 9, 'B', format_rate(d['completion_rate']), numeric=True)
    xml1 = set_cell_in_row(xml1, 10, 'B', repr(int(d['sum_remaining'])), numeric=True)
    parts[SHEET1] = xml1.encode('utf-8')
    write_parts(target, parts, infos)
    print(f'updated {target}: ATS-114 note -> {cell_text(xml2, rid, "N")}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
