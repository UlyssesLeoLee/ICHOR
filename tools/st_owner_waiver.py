#!/usr/bin/env python3
"""Record an OWNER in-conversation authorization of residual ST / seal / pilot-UAT risk.

Governance boundary (strict):
  * This path is DISTINCT from real-name human sign-off. The identity is the
    role OWNER-SESSION-AUTHORIZATION; reviewerSignature is always empty and
    realNameSignatures is always 0.
  * A risk waiver NEVER converts a PENDING/BLOCKED ST into a technical PASS.
    The technical ST baseline stays at its measured 22/24 PASS.
  * The verbatim owner instruction is archived together with its SHA-256,
    the real conversation id, the authorization timestamp, and the SHA-256 of
    prior archived owner authorizations that carry the explicit risk-acceptance
    statement. No personal name, no extra statement, and no extra verdict text
    is invented by this tool.
  * Scope is a fixed enumeration; wildcards are rejected.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import signoff_common as sc

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / 'docs' / 'evidence'
AUDIT = EVIDENCE / 'ATS-114' / 'ST-OWNER-WAIVER-AUDIT.jsonl'
CURRENT = EVIDENCE / 'ATS-114' / 'ST-OWNER-WAIVER.json'
WBS_AUDIT = EVIDENCE / 'WBS-OWNER-AUTHORIZATION-AUDIT.jsonl'
CONTRACT = 'ai-st-owner-waiver/v1'
IDENTITY = 'OWNER-SESSION-AUTHORIZATION'
ALLOWED_SCOPE = ('ST-013', 'ST-014', 'ATS-116-SEAL', 'ATS-518-PILOT-UAT')
ST_TESTED = {'ST-013': 'ST-013a', 'ST-014': 'ST-014a'}


def sha256_bytes(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def verify_prior_auth(paths: list[Path], conversation_id: str) -> list[dict]:
    if WBS_AUDIT.is_file():
        ledger = [json.loads(line) for line in WBS_AUDIT.read_text(encoding='utf-8').splitlines() if line.strip()]
    else:
        ledger = []
    known = {row['sourceAuthorizationSha256']: row for row in ledger
             if row.get('principalRole') == IDENTITY and row.get('verdict') == '授权通过'}
    if len(known) < 2:
        raise SystemExit('prior owner authorization ledger must contain at least two accepted role authorizations')
    prior = []
    for p in paths:
        raw = p.read_bytes()
        digest = sha256_bytes(raw)
        row = known.get(digest)
        if not row:
            raise SystemExit(f'prior authorization {p} is not in the accepted owner ledger: {digest[:12]}')
        if row.get('conversationId') != conversation_id:
            raise SystemExit(f'prior authorization {digest[:12]} belongs to a different conversation')
        prior.append({
            'file': p.name,
            'sourceAuthorizationSha256': digest,
            'conversationId': row['conversationId'],
            'authorizedAt': row['authorizedAt'],
            'acceptedWbsCount': sum(1 for r in ledger if r.get('sourceAuthorizationSha256') == digest),
        })
    if len({r['sourceAuthorizationSha256'] for r in prior}) < 2:
        raise SystemExit('require two distinct prior owner authorizations for the risk-acceptance chain')
    return prior


def build(trigger: str, conversation_id: str, authorized_at: str, priors: list[dict]) -> dict:
    text = trigger.strip()
    if not text or len(text) > 4000 or sc.NAME_PLACEHOLDER.search(text) or sc.NEGATED_ACCEPTANCE.search(text):
        raise SystemExit('owner trigger text is empty, placeholder, or negated')
    if '授权' not in text:
        raise SystemExit('owner trigger text must contain an explicit 授权 instruction')
    if not (4 <= len(conversation_id) <= 128) or sc.NAME_PLACEHOLDER.search(conversation_id):
        raise SystemExit('a real conversation id is required')
    if len(authorized_at) < 8 or sc.NAME_PLACEHOLDER.search(authorized_at):
        raise SystemExit('a real authorization timestamp is required')
    digest = sha256_bytes(trigger.encode('utf-8'))
    auth_id = f'STWAIVER-{digest[:12]}'
    return {
        'contract': CONTRACT,
        'authorizationId': auth_id,
        'principalRole': IDENTITY,
        'declaredPrincipal': '项目所有者',
        'triggerAuthorizationText': text,
        'triggerAuthorizationSha256': digest,
        'priorRiskAcceptanceAuthorizations': priors,
        'conversationId': conversation_id,
        'authorizedAt': authorized_at,
        'recordedAtUtc': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
        'scope': list(ALLOWED_SCOPE),
        'waivedStIds': ['ST-013', 'ST-014'],
        'technicalStBaseline': {'rows': 24, 'technicalPass': 22, 'technicalPassStill': 22,
                                'technicalPendingUnchanged': ['ST-013', 'ST-014'],
                                'localHardeningPass': ST_TESTED},
        'sealDecision': 'SEALED_BY_OWNER_WAIVER',
        'pilotUatOwnerWaiver': 'OWNER_AUTHORIZED_RISK_ACCEPTED',
        'technicalPassGranted': False,
        'pilotUatExecuted': False,
        'realNameSignatures': 0,
        'reviewerSignature': '',
        'verdict': '授权通过',
        'boundary': ('所有者风险豁免仅按 WBS 验收标准「有证据或明确风险豁免」关闭未实测外部环境项；'
                     '不等于 ST 技术实测 PASS、不等于实名人工签字、不等于试点用户 UAT 已执行。'),
    }


def main() -> int:
    ap = argparse.ArgumentParser(description='record owner risk waiver for residual ST / seal / pilot UAT')
    ap.add_argument('--authorization', required=True, help='UTF-8 file containing the verbatim owner instruction')
    ap.add_argument('--prior-auth', action='append', required=True, help='archived prior owner authorization text file')
    ap.add_argument('--conversation-id', required=True)
    ap.add_argument('--authorized-at', required=True)
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    raw = Path(args.authorization).read_bytes()
    trigger = raw.decode('utf-8')
    priors = verify_prior_auth([Path(p) for p in args.prior_auth], args.conversation_id)
    record = build(trigger, args.conversation_id, args.authorized_at, priors)
    payload = json.dumps(record, ensure_ascii=False, indent=2) + '\n'

    if args.dry_run:
        print(f'DRY RUN: {record["authorizationId"]} scope={",".join(record["scope"])}')
        return 0

    archive = EVIDENCE / 'ATS-114' / f'ST-OWNER-WAIVER-AUTH-{record["triggerAuthorizationSha256"][:12]}.txt'
    archive.write_bytes(raw)
    CURRENT.write_text(payload, encoding='utf-8', newline='\n')
    with AUDIT.open('a', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(record, ensure_ascii=False) + '\n')
    print(f'ST owner waiver: {record["authorizationId"]} '
          f'triggerSha256={record["triggerAuthorizationSha256"][:12]} '
          f'prior={len(priors)} scope={",".join(record["scope"])} '
          f'technicalPass={record["technicalStBaseline"]["technicalPassStill"]}/24 '
          f'realNameSignatures=0 -> {CURRENT.relative_to(ROOT)}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
