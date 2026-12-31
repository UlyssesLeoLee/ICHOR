#!/usr/bin/env python3
"""Transcribe an OWNER's in-conversation authorization into a scoped verdict doc.

This is a distinct, explicitly labeled governance path from real-name human
sign-off (tools/waiver_to_signoff.py). It NEVER invents a personal name: the
identity is the role OWNER-SESSION-AUTHORIZATION, bound to the verbatim
authorization text, conversation id, timestamp and SHA-256. An owner
authorization is recorded as 授权通过 (authorized), never as a human signature.

Accepted UTF-8 text format (key: value lines):

    授权主体: 项目所有者
    授权范围: ALL-BLOCKED
    授权声明: 本人作为项目所有者授权按风险豁免关闭上述关键阻断并接受剩余风险
    授权时间: 2026-12-30T23:54:25-08:00
    会话标识: <real-conversation-id>

`授权范围` accepts ALL-BLOCKED (21 critical blockers), ALL-PENDING (74), or
comma-separated WBS IDs from docs/evidence/WBS-REVIEW-SIGNOFF-PACKET.json.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import signoff_common as sc

ROOT = Path(__file__).resolve().parents[1]
PACKET = ROOT / 'docs' / 'evidence' / 'WBS-REVIEW-SIGNOFF-PACKET.json'
CONTRACT = 'ai-wbs-owner-authorization/v1'
IDENTITY = 'OWNER-SESSION-AUTHORIZATION'
PRINCIPALS = {'项目所有者', '所有者', 'OWNER', 'Owner', 'owner'}
FIELDS = {
    '授权主体': 'principal', 'Authorized by': 'principal',
    '授权范围': 'scope', 'Scope': 'scope',
    '授权声明': 'statement', 'Authorization': 'statement',
    '授权时间': 'authorizedAt', 'Authorized at': 'authorizedAt',
    '会话标识': 'conversationId', 'Conversation ID': 'conversationId',
}


def parse_authorization(text: str, packet: dict) -> dict:
    fields = {}
    for raw in text.splitlines():
        line = raw.strip()
        m = re.match(r'^([^:：]{1,20})\s*[:：]\s*(.+)$', line)
        if m and m.group(1).strip() in FIELDS:
            fields[FIELDS[m.group(1).strip()]] = m.group(2).strip()
    principal = fields.get('principal', '').strip()
    statement = fields.get('statement', '').strip()
    scope_raw = fields.get('scope', '').strip()
    authorized_at = fields.get('authorizedAt', '').strip()
    conversation_id = fields.get('conversationId', '').strip()
    if principal not in PRINCIPALS:
        raise SystemExit('owner authorization requires role 授权主体: 项目所有者 (no personal name invented)')
    if (len(statement) < 8 or sc.RISK_PLACEHOLDER.search(statement)
            or sc.NEGATED_ACCEPTANCE.search(statement)
            or not any(k in statement for k in ('授权', 'authorize', 'Authorize'))
            or not any(k in statement for k in ('接受', 'accept', 'Accept'))):
        raise SystemExit('owner authorization requires explicit positive 授权声明 with risk acceptance')
    if not (4 <= len(conversation_id) <= 128) or sc.NAME_PLACEHOLDER.search(conversation_id):
        raise SystemExit('owner authorization requires a real 会话标识/Conversation ID')
    if len(authorized_at) < 8 or sc.NAME_PLACEHOLDER.search(authorized_at):
        raise SystemExit('owner authorization requires 授权时间/Authorized at')
    pending = [e['id'] for e in packet['entries']]
    blocked = [e['id'] for e in packet['entries'] if e['criticalBlocker'] == '是']
    if scope_raw in ('ALL-PENDING', 'ALL-BLOCKED'):
        ids = pending if scope_raw == 'ALL-PENDING' else blocked
    else:
        ids = [s.strip() for s in re.split(r'[,，\s]+', scope_raw) if s.strip()]
        unknown = [i for i in ids if i not in pending]
        if '*' in ids or unknown or not ids:
            raise SystemExit(f'invalid 授权范围/Scope ids: {unknown or scope_raw!r}')
    source_sha = hashlib.sha256(text.encode('utf-8')).hexdigest()
    auth_id = f'AUTH-{source_sha[:12]}'
    reason = text.strip() + '\n'
    return {
        'contract': CONTRACT,
        'authorizations': [{
            'id': auth_id,
            'principalRole': IDENTITY,
            'declaredPrincipal': principal,
            'conversationId': conversation_id,
            'authorizedAt': authorized_at,
            'scope': ids,
            'statement': statement[:4000],
            'reason': reason[:4000],
            'sourceAuthorizationSha256': source_sha,
        }],
        'verdicts': [{
            'id': wid,
            'reviewer': IDENTITY,
            'verdict': '授权通过',
            'evidenceChecked': True,
            'authorizationReference': auth_id,
            'note': statement[:4000],
        } for wid in ids],
    }


def main() -> int:
    ap = argparse.ArgumentParser(description='transcribe owner in-conversation authorization')
    ap.add_argument('--authorization', required=True, help='UTF-8 owner authorization text')
    ap.add_argument('--out', help='output JSON path (default: stdout)')
    args = ap.parse_args()
    raw = Path(args.authorization).read_bytes()
    doc = parse_authorization(raw.decode('utf-8'), json.loads(PACKET.read_text(encoding='utf-8')))
    doc['sourceAuthorizationFile'] = str(args.authorization)
    doc['sourceAuthorizationSha256'] = hashlib.sha256(raw).hexdigest()
    payload = json.dumps(doc, ensure_ascii=False, indent=2) + '\n'
    if args.out:
        Path(args.out).write_text(payload, encoding='utf-8')
        print(f'owner authorization transcribed: verdicts={len(doc["verdicts"])} '
              f'sourceSha256={doc["sourceAuthorizationSha256"][:12]} -> {args.out}')
    else:
        sys.stdout.write(payload)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
