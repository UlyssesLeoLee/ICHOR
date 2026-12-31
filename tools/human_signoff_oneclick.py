#!/usr/bin/env python3
"""One-command WBS closure pipeline: named human waiver OR owner authorization.

Two strictly separated compliance paths, neither of which invents a personal
name:
  --waiver <human-signed-text>       named human risk waiver (ai-wbs-human-signoff/v1)
  --authorization <owner-text>       project owner in-conversation authorization
                                     (ai-wbs-owner-authorization/v1), recorded as
                                     OWNER-SESSION-AUTHORIZATION with 授权通过,
                                     never as a human signature.

Usage:
  python tools/human_signoff_oneclick.py --waiver <text> [--commit]
  python tools/human_signoff_oneclick.py --authorization <text> [--commit]

Hard refusals:
  - input text located under tools/ (automation-owned path)
  - placeholder / bot / automated names; role mismatch; negated acceptance
  - missing explicit positive acceptance or explicit scope
  - any failing gate (dry-run, checksums, evidence audit, ATS-301)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import signoff_common as sc
import owner_authorization as oa
import waiver_to_signoff as w2s

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / 'docs' / 'evidence'
AUDIT = EVIDENCE / 'WBS-SIGNOFF-AUDIT.jsonl'


def run(cmd: list[str], *, check: bool = True) -> subprocess.CompletedProcess:
    print(f'+ {" ".join(cmd)}', flush=True)
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True)
    out = (r.stdout or '').strip()
    err = (r.stderr or '').strip()
    if out:
        print(out, flush=True)
    if err and r.returncode != 0:
        print(err, file=sys.stderr, flush=True)
    if check and r.returncode != 0:
        raise SystemExit(f'GATE FAILED (rc={r.returncode}): {" ".join(cmd)}')
    return r


def commit_all(message: str) -> None:
    run(['git', 'add', '-A'])
    staged = subprocess.run(['git', 'diff', '--cached', '--quiet'], cwd=ROOT)
    if staged.returncode == 0:
        print('nothing to commit', flush=True)
        return
    run(['git', 'commit', '-m', message])


def archive_verbatim(src: Path, kind: str) -> tuple[Path, str, str]:
    """Preserve the human/owner original bytes verbatim with SHA-256 provenance."""
    if not src.is_file():
        raise SystemExit(f'{kind} text file not found: {src}')
    rel = src.resolve().relative_to(ROOT).as_posix() if src.resolve().is_relative_to(ROOT) else ''
    if rel.startswith('tools/') or rel.startswith('.workbuddy/'):
        raise SystemExit(f'refuse to accept {kind} authored under an automation-owned path')
    raw = src.read_bytes()
    text = raw.decode('utf-8')
    packet = json.loads(w2s.PACKET.read_text(encoding='utf-8'))
    if kind == 'human waiver':
        doc = w2s.parse_waiver(text, packet)
        rec = doc['waivers'][0]
        rid = rec['id']
        who = f'approver={rec["approvedBy"]}'
        prefix = 'WBS-HUMAN-WAIVER'
    else:
        doc = oa.parse_authorization(text, packet)
        rec = doc['authorizations'][0]
        rid = rec['id']
        who = f'principalRole={rec["principalRole"]} conversationId={rec["conversationId"]}'
        prefix = 'WBS-OWNER-AUTHORIZATION'
    dest = EVIDENCE / f'{prefix}-{rid}.txt'
    if dest.exists() and dest.read_bytes() != raw:
        raise SystemExit(f'existing archived {kind} differs: {dest}')
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    digest = hashlib.sha256(raw).hexdigest()
    print(f'{kind} archived verbatim: {dest.relative_to(ROOT).as_posix()} sha256={digest[:12]}', flush=True)
    print(f'  {who} scope={len(rec["scope"])} ids={",".join(rec["scope"])}', flush=True)
    return dest, digest, rid


def main() -> int:
    ap = argparse.ArgumentParser(description='one-command WBS closure pipeline')
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument('--waiver', help='human-signed UTF-8 waiver text file')
    g.add_argument('--authorization', help='owner in-conversation authorization text file')
    ap.add_argument('--commit', action='store_true', help='commit after every gate passes')
    args = ap.parse_args()

    is_owner = args.authorization is not None
    kind = 'owner authorization' if is_owner else 'human waiver'
    archived, digest, rid = archive_verbatim(Path(args.authorization if is_owner else args.waiver), kind)
    with tempfile.TemporaryDirectory(prefix='ats-wbs-closure-') as td:
        doc = Path(td) / 'verdicts.json'
        if is_owner:
            run([sys.executable, 'tools/owner_authorization.py',
                 '--authorization', str(archived), '--out', str(doc)])
            ingest = 'tools/ingest_owner_authorization.py'
            ingest_flag = '--authorization'
        else:
            run([sys.executable, 'tools/waiver_to_signoff.py',
                 '--waiver', str(archived), '--out', str(doc)])
            ingest = 'tools/ingest_review_signoff.py'
            ingest_flag = '--signoff'
        run([sys.executable, ingest, ingest_flag, str(doc), '--dry-run'])
        run([sys.executable, ingest, ingest_flag, str(doc)])

    ledger = EVIDENCE / ('WBS-OWNER-AUTHORIZATION-AUDIT.jsonl' if is_owner else 'WBS-SIGNOFF-AUDIT.jsonl')
    if not ledger.is_file():
        raise SystemExit(f'audit ledger missing after ingestion: {ledger}')
    run([sys.executable, 'tools/wbs_review_packet.py'])
    if not args.commit:
        raise SystemExit(
            '--commit is required: CHECKSUMS.sha256 is derived from committed git blobs, '
            'so the ingested workbook, proof and manifest must be committed in sequence'
        )

    # CHECKSUMS.sha256 hashes HEAD blobs (tools/update_checksums.py), and the
    # completion proof anchors both its checksum verdict and HEAD to commits.
    # Therefore commit content -> refresh manifest -> refresh proof/audit ->
    # refresh manifest -> run final gates.
    commit_all(f'docs(signoff): apply {kind} {rid} (sourceSha256={digest[:12]})')
    run([sys.executable, 'tools/update_checksums.py'])
    commit_all(f'chore(checksums): manifest after {kind} {rid}')
    run([sys.executable, 'tools/wbs_completion_proof.py'])
    run([sys.executable, 'tools/wbs_review_evidence_audit.py'])
    commit_all(f'docs(evidence): sync proof and audit after {kind} {rid}')
    run([sys.executable, 'tools/update_checksums.py'])
    commit_all(f'chore(checksums): final manifest for {kind} {rid}')
    run([sys.executable, 'tools/verify_checksums.py'])
    run(['bash', 'tools/ats301-probes/check-ats301-gate.sh'])

    proof = json.loads((EVIDENCE / 'WBS-COMPLETION-PROOF.json').read_text(encoding='utf-8'))
    print(f'ONE-CLICK {kind.upper()} OK: pendingReview={proof["wbs"]["pendingReviewCount"]} '
          f'factorySignoff={proof["factorySignoff"]} sourceSha256={digest[:12]} '
          f'(real-name signatures recorded: {"0" if is_owner else "per ledger"})', flush=True)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
