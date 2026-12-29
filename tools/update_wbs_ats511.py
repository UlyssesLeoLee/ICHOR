"""ATS-511: sync docs/WBS.xlsx 「开发WBS」row for ATS-511.

Surgical XML patch only, order-independent and idempotent via
wbs_common.MARKERS. Refuses to write unless generated OpenAPI 3.1, event
schema and green pure-core webhook UT evidence are all present.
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
API = ROOT / 'docs' / 'api'
EVIDENCE = ROOT / 'docs' / 'evidence' / 'ATS-511'
STATUS_REVIEW = '待审核'
MARKER = '【ATS-511】'
TERMINAL_STATUSES = ('已完成', '已取消')


def build_note():
    spec_p = API / 'openapi.json'
    schema_p = API / 'events.schema.json'
    ut_p = EVIDENCE / 'ut.log'
    if not spec_p.is_file() or not schema_p.is_file() or not ut_p.is_file():
        raise SystemExit('refusing to write: OpenAPI / events schema / UT log missing')
    spec = json.loads(spec_p.read_text(encoding='utf-8'))
    schema = json.loads(schema_p.read_text(encoding='utf-8'))
    if spec.get('openapi') != '3.1.0' or spec.get('x-ats-contract', {}).get('contract') != 'ai-api-contract/v1':
        raise SystemExit('refusing to write: OpenAPI contract mismatch')
    text = ut_p.read_text(encoding='utf-8', errors='replace')
    m = re.search(r'^# pass (\d+)$', text, re.M)
    f = re.search(r'^# fail (\d+)$', text, re.M)
    if not m or not f or int(f.group(1)) != 0:
        raise SystemExit('refusing to write: ATS-511 UT log is not green')
    ops = sum(len(v) for v in spec['paths'].values())
    return (
        'ATS-511 已交付（待审核，远程租户投递与真实外部 webhook 端点属未验证边界）：'
        'OpenAPI 3.1 + 事件 schema 1 与 Webhook 验签核心（ai-api-contract/v1）——'
        f'tools/gen_openapi.mjs 从现行契约模块生成 docs/api/openapi.json（{len(spec["paths"])} paths / {ops} operations，'
        '覆盖 /api/tms/*、/api/engines/* 与 W7/W8 五条以上契约）与 docs/api/events.schema.json'
        f'（{len(schema["properties"]["type"]["enum"])} 种事件类型）；'
        'server/api-contract.mjs 纯核心（仅 node:crypto）实现 HMAC-SHA256 验签、canonicalJson 摘要、'
        '时间窗过期拒绝与注入式 nonce 重放防护，AI 身份与禁用自动动作恒拒；'
        f'实测纯核心 UT {int(m.group(1))}/{int(m.group(1))}（含篡改/错密钥/过期/重放/负控）；'
        '证据在 docs/api/ 与 docs/evidence/ATS-511/。'
        '未验证（如实记录）：未向真实外部 webhook 端点投递、未实现多租户远程鉴权。'
    )


def main():
    parser = argparse.ArgumentParser(description='sync the ATS-511 row of the WBS workbook')
    parser.add_argument('--xlsx', default=str(XLSX))
    args = parser.parse_args()
    target = Path(args.xlsx)
    if not target.exists():
        raise SystemExit(f'the workbook does not exist: {target}')

    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}

    xml2 = parts[SHEET2].decode('utf-8')
    rid = find_ats_row(xml2, 'ATS-511')
    note = build_note()

    if cell_text(xml2, rid, 'N') not in TERMINAL_STATUSES:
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
    print(f'updated {target}: ATS-511 -> {STATUS_REVIEW}')
    print('totals:', totals(parts))


if __name__ == '__main__':
    main()
