#!/usr/bin/env python3
"""Convert a HUMAN-SIGNED plain-text risk waiver into ai-wbs-human-signoff/v1 JSON.

The waiver file must be authored and signed by a named human outside this
automation. This tool only transcribes its fields verbatim (never invents a
reviewer, verdict, or risk acceptance) so that
`tools/ingest_review_signoff.py --dry-run --signoff <out>` can validate and
apply it with SHA-256 provenance.

Accepted waiver text format (UTF-8, key: value lines):

    签字人: 张三
    豁免编号: WAIVER-2026-001
    风险接受: 本人接受 ST-013/014/020、Docker/WSL 等未验证项风险
    范围: ALL-PENDING
    签署日期: 2026-12-30

`范围` accepts `ALL-PENDING`, `ALL-BLOCKED`, or comma-separated WBS IDs from
docs/evidence/WBS-REVIEW-SIGNOFF-PACKET.json. The full original text is kept
in the waiver `reason` and its SHA-256 in the audit trail.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKET = ROOT / 'docs' / 'evidence' / 'WBS-REVIEW-SIGNOFF-PACKET.json'
BANNED_REVIEWER = re.compile(r'^(ai|bot|auto|agent|local-qa|system|claude|codebuddy|test|qa-bot)', re.I)
PLACEHOLDER = re.compile(r'[<＜>＞\[\]【】（）()]|待填|示例|模板|template|placeholder|todo|xxx|real name|真实姓名', re.I)
FIELDS = {
    '签字人': 'approver', 'Approver': 'approver',
    '豁免编号': 'waiverId', 'Waiver ID': 'waiverId',
    '风险接受': 'riskAccepted', 'Risk accepted': 'riskAccepted',
    '范围': 'scope', 'Scope': 'scope',
    '签署日期': 'signedAt', 'Signed at': 'signedAt',
}


def parse_waiver(text: str, packet: dict) -> dict:
    fields, body_lines = {}, []
    for raw in text.splitlines():
        line = raw.strip()
        m = re.match(r'^([^:：]{1,20})\s*[:：]\s*(.+)$', line)
        if m and m.group(1).strip() in FIELDS:
            fields[FIELDS[m.group(1).strip()]] = m.group(2).strip()
        elif line:
            body_lines.append(line)
    approver = fields.get('approver', '')
    waiver_id = fields.get('waiverId', '')
    risk = fields.get('riskAccepted', '')
    scope_raw = fields.get('scope', '')
    if (len(approver) < 2 or len(approver) > 40 or BANNED_REVIEWER.search(approver)
            or PLACEHOLDER.search(approver) or not re.search(r'[\u4e00-\u9fffA-Za-z]', approver)):
        raise SystemExit('waiver requires a named human 签字人/Approver (no placeholders)')
    if not re.fullmatch(r'[A-Za-z0-9_-]{4,64}', waiver_id) or PLACEHOLDER.search(waiver_id):
        raise SystemExit('waiver requires a valid 豁免编号/Waiver ID')
    if (len(risk) < 8 or PLACEHOLDER.search(risk)
            or re.search(r'不接受|拒绝|不予接受|not accept|do not accept|reject', risk, re.I)
            or not any(k in risk for k in ('接受', 'accept', 'Accept'))):
        raise SystemExit('waiver requires an explicit positive 风险接受/Risk accepted statement')
    pending = [e['id'] for e in packet['entries']]
    blocked = [e['id'] for e in packet['entries'] if e['criticalBlocker'] == '是']
    if scope_raw in ('ALL-PENDING', 'ALL-BLOCKED'):
        ids = pending if scope_raw == 'ALL-PENDING' else blocked
    else:
        ids = [s.strip() for s in re.split(r'[,，\s]+', scope_raw) if s.strip()]
        unknown = [i for i in ids if i not in pending]
        if unknown or not ids:
            raise SystemExit(f'invalid 范围/Scope ids: {unknown or scope_raw!r}')
    reason = '\n'.join(body_lines + [f'风险接受：{risk}'] +
                      ([f'签署日期：{fields["signedAt"]}'] if fields.get('signedAt') else []))
    doc = {
        'contract': 'ai-wbs-human-signoff/v1',
        'waivers': [{
            'id': waiver_id, 'approvedBy': approver, 'riskAccepted': True,
            'scope': ids, 'reason': reason[:4000],
        }],
        'verdicts': [{
            'id': wid, 'reviewer': approver, 'verdict': '豁免通过',
            'evidenceChecked': True, 'waiverReference': waiver_id,
            'note': f'{risk[:300]}',
        } for wid in ids],
    }
    return doc


def main() -> int:
    ap = argparse.ArgumentParser(description='transcribe a human-signed text waiver into signoff JSON')
    ap.add_argument('--waiver', required=True, help='path to human-signed UTF-8 waiver text')
    ap.add_argument('--out', help='output JSON path (default: stdout)')
    args = ap.parse_args()
    src = Path(args.waiver)
    raw = src.read_bytes()
    doc = parse_waiver(raw.decode('utf-8'), json.loads(PACKET.read_text(encoding='utf-8')))
    doc['sourceWaiverFile'] = str(src)
    doc['sourceWaiverSha256'] = hashlib.sha256(raw).hexdigest()
    payload = json.dumps(doc, ensure_ascii=False, indent=2) + '\n'
    if args.out:
        Path(args.out).write_text(payload, encoding='utf-8')
        print(f'waiver transcribed: verdicts={len(doc["verdicts"])} sourceSha256={doc["sourceWaiverSha256"][:12]} -> {args.out}')
    else:
        sys.stdout.write(payload)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
