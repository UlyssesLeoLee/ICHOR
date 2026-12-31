#!/usr/bin/env python3
"""One-command human-authorized WBS sign-off pipeline (no agent forgery).

The signed waiver text MUST be authored by a named human outside this
automation. This script never invents, infers or defaults a reviewer name; it
only transcribes the human-signed text verbatim and runs the existing strict
validation, ingestion and governance gates in one step.

Usage:
  python tools/human_signoff_oneclick.py --waiver <human-signed-text> [--commit]

Hard refusals:
  - waiver text located under tools/ (automation-owned path)
  - placeholder / bot / automated reviewer names
  - missing explicit positive risk acceptance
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


def archive_signed_waiver(src: Path) -> tuple[Path, str]:
    """Preserve the human-signed original bytes verbatim with SHA-256 provenance."""
    if not src.is_file():
        raise SystemExit(f'human-signed waiver file not found: {src}')
    rel = src.resolve().relative_to(ROOT).as_posix() if src.resolve().is_relative_to(ROOT) else ''
    if rel.startswith('tools/') or rel.startswith('.workbuddy/'):
        raise SystemExit('refuse to accept a waiver authored under an automation-owned path')
    raw = src.read_bytes()
    text = raw.decode('utf-8')
    packet = json.loads(w2s.PACKET.read_text(encoding='utf-8'))
    # Strict human-signature validation: name, waiver id, positive acceptance, scope.
    preview = w2s.parse_waiver(text, packet)
    waiver = preview['waivers'][0]
    wid = waiver['id']
    dest = EVIDENCE / f'WBS-HUMAN-WAIVER-{wid}.txt'
    if dest.exists() and dest.read_bytes() != raw:
        raise SystemExit(f'existing archived waiver differs: {dest}')
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    digest = hashlib.sha256(raw).hexdigest()
    print(f'human waiver archived verbatim: {dest.relative_to(ROOT).as_posix()} sha256={digest[:12]}', flush=True)
    print(f'  approver={waiver["approvedBy"]} scope={len(waiver["scope"])} ids={",".join(waiver["scope"])}', flush=True)
    return dest, digest


def main() -> int:
    ap = argparse.ArgumentParser(description='one-command human-signed WBS sign-off pipeline')
    ap.add_argument('--waiver', required=True, help='human-signed UTF-8 waiver text file')
    ap.add_argument('--commit', action='store_true', help='commit after every gate passes')
    args = ap.parse_args()

    archived, digest = archive_signed_waiver(Path(args.waiver))
    with tempfile.TemporaryDirectory(prefix='ats-human-signoff-') as td:
        signoff = Path(td) / 'signoff.json'
        run([sys.executable, 'tools/waiver_to_signoff.py',
             '--waiver', str(archived), '--out', str(signoff)])
        # Validate the complete batch before any workbook write.
        run([sys.executable, 'tools/ingest_review_signoff.py',
             '--signoff', str(signoff), '--dry-run'])
        # Apply per-item verdicts with SHA-256 provenance in the audit ledger.
        run([sys.executable, 'tools/ingest_review_signoff.py', '--signoff', str(signoff)])

    if not AUDIT.is_file():
        raise SystemExit('audit ledger missing after ingestion')
    run([sys.executable, 'tools/wbs_review_packet.py'])
    run([sys.executable, 'tools/wbs_completion_proof.py'])
    run([sys.executable, 'tools/wbs_review_evidence_audit.py'])
    run([sys.executable, 'tools/update_checksums.py'])
    run([sys.executable, 'tools/verify_checksums.py'])
    run(['bash', 'tools/ats301-probes/check-ats301-gate.sh'])

    proof = json.loads((EVIDENCE / 'WBS-COMPLETION-PROOF.json').read_text(encoding='utf-8'))
    print(f'ONE-CLICK HUMAN SIGNOFF OK: approverVerified=True '
          f'pendingReview={proof["wbs"]["pendingReviewCount"]} '
          f'factorySignoff={proof["factorySignoff"]} sourceSha256={digest[:12]}', flush=True)
    if args.commit:
        run(['git', 'add', '-A'])
        run(['git', 'commit', '-m',
             f'docs(signoff): apply named human waiver (sourceSha256={digest[:12]})'])
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
