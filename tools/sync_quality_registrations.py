"""Sync `Source-SHA256` in .quality dual registrations to the LF blob hash.

The self-test suite (SELF-06) compares each registration's `Source-SHA256`
against HEAD's blob for `Source:`. While editing source files the working-tree
hash drifts; running this script after committing the sources recomputes every
registration's hash from the LF-normalised working tree (which equals the
git blob under core.autocrlf=true), so the next commit brings SELF-06 to zero
drift. Directory-level legacy registrations (Source ending in '/') are left
untouched, matching SELF-06's skip rule.

Usage: python tools/sync_quality_registrations.py
"""
import hashlib
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIRS = [ROOT / '.quality' / 'docs', ROOT / '.quality' / 'test-design']
SRC = re.compile(r'^Source: `([^`]+)`\r?$', re.M)
HASH = re.compile(r'^Source-SHA256: `([0-9a-f]{64})`\r?$', re.M)

changed = []
missing = []
for base in DIRS:
    for path in sorted(base.rglob('*.md')):
        text = path.read_text(encoding='utf-8')
        sm, hm = SRC.search(text), HASH.search(text)
        if not sm or not hm:
            continue
        rel = sm.group(1).replace('\\', '/')
        if rel.endswith('/'):
            continue
        source = ROOT / rel
        if not source.is_file():
            missing.append((str(path.relative_to(ROOT)), rel))
            continue
        # SELF-06 hashes the exact HEAD blob bytes (some legacy blobs carry
        # CRLF). For a committed path use HEAD; only untracked/new sources
        # fall back to the LF-normalised working tree (which becomes the blob
        # under core.autocrlf=true on commit).
        try:
            blob = subprocess.check_output(['git', 'cat-file', 'blob', f'HEAD:{rel}'],
                                           cwd=ROOT, stderr=subprocess.DEVNULL)
            digest = hashlib.sha256(blob).hexdigest()
        except subprocess.CalledProcessError:
            digest = hashlib.sha256(source.read_bytes().replace(b'\r\n', b'\n')).hexdigest()
        if hm.group(1) != digest:
            text = text[:hm.start()] + f'Source-SHA256: `{digest}`' + text[hm.end():]
            path.write_text(text, encoding='utf-8', newline='\n')
            changed.append(str(path.relative_to(ROOT)))

print(f'updated={len(changed)} missing={len(missing)}')
for item in changed:
    print('  UPDATED', item)
for item in missing:
    print('  MISSING', item)
raise SystemExit(1 if missing else 0)
