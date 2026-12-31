#!/usr/bin/env python3
"""Apply OWNER in-conversation authorizations to docs/WBS.xlsx, one row at a time.

Distinct from tools/ingest_review_signoff.py: this path never fabricates a
personal signature. Each verdict is bound to a role identity
OWNER-SESSION-AUTHORIZATION, the verbatim owner authorization text SHA-256,
conversation id and authorized-at timestamp, appended to
docs/evidence/WBS-OWNER-AUTHORIZATION-AUDIT.jsonl.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import wbs_common as wc
import owner_authorization as oa

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / 'docs' / 'evidence'
PACKET = EVIDENCE / 'WBS-REVIEW-SIGNOFF-PACKET.json'
AUDIT = EVIDENCE / 'WBS-OWNER-AUTHORIZATION-AUDIT.jsonl'
SHEET1 = 'xl/worksheets/sheet1.xml'
SHEET2 = 'xl/worksheets/sheet2.xml'
DISPOSITION_IDS = {'ATS-203', 'ATS-308', 'ATS-403'}
DISPOSITION_NOTE = re.compile(r'BASELINE-FAILURES|复跑|处置|定性|修复后', re.I)


def validate(data: dict, packet: dict) -> tuple[list[dict], list[dict]]:
    if data.get('contract') != oa.CONTRACT:
        raise SystemExit('invalid owner authorization contract')
    verdicts = data.get('verdicts')
    if not isinstance(verdicts, list) or not verdicts:
        raise SystemExit('authorization verdicts must be a non-empty list')
    pending = {e['id']: e for e in packet['entries']}
    auths = {}
    for a in data.get('authorizations', []):
        if not isinstance(a, dict) or not a.get('id'):
            raise SystemExit('authorization record invalid')
        if a.get('principalRole') != oa.IDENTITY:
            raise SystemExit('authorization principalRole must be OWNER-SESSION-AUTHORIZATION')
        if not isinstance(a.get('scope'), list) or '*' in a['scope'] or not a['scope']:
            raise SystemExit('authorization scope must be explicit (no wildcard)')
        if not isinstance(a.get('sourceAuthorizationSha256'), str) or not re.fullmatch(r'[a-f0-9]{64}', a['sourceAuthorizationSha256']):
            raise SystemExit('authorization requires sourceAuthorizationSha256')
        auths[a['id']] = a
    seen = set()
    accepted, rejected = [], []
    for v in verdicts:
        if not isinstance(v, dict):
            raise SystemExit('each verdict must be an object')
        wid = v.get('id')
        if wid not in pending:
            raise SystemExit(f'unknown or already-closed WBS id: {wid}')
        if wid in seen:
            raise SystemExit(f'duplicate verdict for {wid}')
        seen.add(wid)
        if v.get('reviewer') != oa.IDENTITY:
            raise SystemExit(f'{wid}: owner authorization must use role {oa.IDENTITY}')
        verdict = v.get('verdict')
        if verdict not in ('授权通过', '不授权'):
            raise SystemExit(f'{wid}: invalid authorization verdict {verdict!r}')
        if v.get('evidenceChecked') is not True:
            raise SystemExit(f'{wid}: evidenceChecked=true required')
        ref = v.get('authorizationReference') or ''
        auth = auths.get(ref) if ref else None
        if not auth:
            raise SystemExit(f'{wid}: missing owner authorization record {ref!r}')
        if wid not in auth['scope']:
            raise SystemExit(f'{wid}: owner authorization {ref} does not explicitly cover this WBS')
        note = str(v.get('note') or '')[:4000]
        if wid in DISPOSITION_IDS and verdict == '授权通过' and not DISPOSITION_NOTE.search(note):
            raise SystemExit(f'{wid}: REVIEW-BACKLOG.md §0 requires explicit BASELINE-FAILURES disposition in note')
        entry = pending[wid]
        rec = {
            'id': wid, 'principalRole': oa.IDENTITY,
            'declaredPrincipal': auth['declaredPrincipal'],
            'conversationId': auth['conversationId'],
            'authorizedAt': auth['authorizedAt'],
            'authorizationId': ref,
            'verdict': verdict,
            'sourceAuthorizationSha256': auth['sourceAuthorizationSha256'],
            'sourceAuthorizationReason': str(auth.get('reason') or '')[:4000],
            'note': note,
            'evidenceEntry': entry.get('reviewEntry') or '',
            'criticalBlocker': entry.get('criticalBlocker') or '否',
            'reviewerSignature': '',
            'recordedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
        }
        (accepted if verdict == '授权通过' else rejected).append(rec)
    return accepted, rejected


def main() -> int:
    ap = argparse.ArgumentParser(description='apply owner in-conversation WBS authorizations')
    ap.add_argument('--authorization', required=True, help='path to transcribed owner authorization JSON')
    ap.add_argument('--xlsx', default=str(ROOT / 'docs' / 'WBS.xlsx'))
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    src = Path(args.authorization)
    if not src.is_file():
        raise SystemExit(f'authorization file not found: {src}')
    raw = src.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    data = json.loads(raw.decode('utf-8'))
    packet = json.loads(PACKET.read_text(encoding='utf-8'))
    accepted, rejected = validate(data, packet)

    target = Path(args.xlsx)
    with zipfile.ZipFile(target) as zin:
        parts = {n: zin.read(n) for n in zin.namelist()}
        infos = {i.filename: i for i in zin.infolist()}
    sheet2 = parts[SHEET2].decode('utf-8')
    sheet1 = parts[SHEET1].decode('utf-8')

    for rec in accepted:
        rid = wc.find_ats_row(sheet2, rec['id'])
        if wc.cell_text(sheet2, rid, 'N') != '待审核':
            raise SystemExit(f"{rec['id']}: workbook status drifted from 待审核")
        sheet2 = wc.set_cell_in_row(sheet2, rid, 'N', '已完成')
        sheet2 = wc.set_cell_in_row(sheet2, rid, 'O', '1', numeric=True)
        sheet2 = wc.set_cell_in_row(sheet2, rid, 'P', '0', numeric=True)

    parts[SHEET2] = sheet2.encode('utf-8')
    d = wc.totals(parts)
    sheet1 = wc.set_cell_in_row(sheet1, 8, 'B', str(d['completed']), numeric=True)
    sheet1 = wc.set_cell_in_row(sheet1, 9, 'B', wc.format_rate(d['completion_rate']), numeric=True)
    sheet1 = wc.set_cell_in_row(sheet1, 10, 'B', repr(int(d['sum_remaining'])), numeric=True)
    parts[SHEET1] = sheet1.encode('utf-8')

    audit_rows = [{
        'authorizationSha256': digest, 'authorizationFile': str(src),
        'contract': 'ai-wbs-owner-authorization-audit/v1', 'dryRun': args.dry_run,
        **rec,
    } for rec in accepted + rejected]
    print(f'authorization={digest[:12]} accepted={len(accepted)} rejected={len(rejected)} '
          f'completed={d["completed"]} remaining={d["sum_remaining"]:g} '
          f'rate={d["completion_rate"]:.4f}')
    if args.dry_run:
        print('DRY RUN: no files written')
        return 0
    wc.write_parts(target, parts, infos)
    with AUDIT.open('a', encoding='utf-8', newline='\n') as f:
        for row in audit_rows:
            f.write(json.dumps(row, ensure_ascii=False) + '\n')
    print(f'audited {len(audit_rows)} owner authorizations -> {AUDIT.relative_to(ROOT)} '
          f'(real-name signatures: 0)')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
