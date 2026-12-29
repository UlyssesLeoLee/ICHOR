"""ATS-101: regenerate CHECKSUMS.sha256 so the release manifest stays accurate.

Rule reproduced from the committed manifest (validated by regenerating it and
diffing against the original before touching the file):
  * one line per project file, `<sha256><2 spaces><path>`
  * plain ASCII sort by path
  * the manifest itself, docs/WBS.xlsx, AGENTS.md and .multica/ are excluded
  * the hashed bytes are the **git blob** content, i.e. the working-tree file
    after git's autocrlf clean filter (CRLF -> LF for text files, raw bytes
    for binary files).

Two properties this generator guarantees:

  1. **Only tracked files are listed.** The file set comes from
     `git ls-files`; untracked files are never hashed. Probe and build
     artefacts therefore never leak into the release manifest.
  2. **Every digest is the digest of the committed blob.** Working-tree
     normalisation is verified through `git hash-object --stdin-paths` and
     compared against `git rev-parse --stdin` for `HEAD:<path>`. A file that
     is not committed yet, or whose working tree drifted from the commit,
     stops the generator instead of producing a manifest that describes a
     tree nobody can check out.

All git work is done through five batched subprocesses rather than thousands
of per-file invocations (avoids Windows WinError 1455 / pagefile pressure).
Consequence for the workflow: commit the content first, then regenerate the
manifest, then commit the manifest.
"""
import hashlib
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / 'CHECKSUMS.sha256'
EXCLUDE = {'CHECKSUMS.sha256', 'docs/WBS.xlsx', 'AGENTS.md'}
SKIP_DIRS = ('.multica/',)


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def git(*args, data=None):
    """Run a git command, returning stdout as bytes."""
    return subprocess.run(
        ['git', '-C', str(ROOT), *args],
        input=data, capture_output=True, check=True,
    ).stdout


def git_text(*args, data=None):
    return git(*args, data=data).decode('utf-8')


def cat_file_batch(oids):
    """Fetch many blobs via one `git cat-file --batch` process."""
    payload = ('\n'.join(oids) + '\n').encode('utf-8')
    out = git('cat-file', '--batch', data=payload)
    blobs = []
    pos = 0
    for oid in oids:
        nl = out.index(b'\n', pos)
        header = out[pos:nl].decode('ascii')
        parts = header.split(' ')
        if len(parts) < 3 or parts[1] != 'blob':
            raise SystemExit(f'cat-file --batch unexpected header for {oid}: {header}')
        size = int(parts[2])
        start = nl + 1
        end = start + size
        blobs.append(out[start:end])
        if out[end:end + 1] != b'\n':
            raise SystemExit(f'cat-file --batch frame mismatch for {oid}')
        pos = end + 1
    return blobs


def main():
    # 1) tracked files only -- untracked artefacts must not enter the manifest
    tracked = [p for p in git_text('ls-files').splitlines() if p]
    paths = sorted({
        p for p in tracked
        if p and p not in EXCLUDE and not p.startswith(SKIP_DIRS)
    })
    for rel in paths:
        if not (ROOT / rel).is_file():
            raise SystemExit(f'{rel}: tracked by git but missing from the working tree')

    # 2) working-tree hashes under git's clean filter (one batched call)
    work_lines = git_text('hash-object', '--stdin-paths', data=('\n'.join(paths) + '\n').encode('utf-8')).splitlines()
    if len(work_lines) != len(paths):
        raise SystemExit('hash-object --stdin-paths returned an unexpected line count')
    work_hashes = [ln.strip() for ln in work_lines]

    # 3) committed OIDs (one batched call)
    spec = [f'HEAD:{rel}' for rel in paths]
    commit_lines = git_text('cat-file', '--batch-check', data=('\n'.join(spec) + '\n').encode('utf-8')).splitlines()
    if len(commit_lines) != len(paths):
        raise SystemExit('cat-file --batch-check returned an unexpected line count')
    commit_oids = [ln.split(' ')[0] for ln in commit_lines]
    if any(len(oid) != 40 or set(oid) - set('0123456789abcdef') for oid in commit_oids):
        raise SystemExit('cat-file --batch-check returned a missing or invalid committed blob')

    # 4) committed blob bytes (one batched call)
    blobs = cat_file_batch(commit_oids)

    lines = []
    for rel, work_hash, commit_oid, blob in zip(paths, work_hashes, commit_oids, blobs):
        if work_hash != commit_oid:
            # Some historical files were committed with CRLF bytes while this
            # checkout has core.autocrlf=true. `hash-object --stdin-paths`
            # normalises the working tree to LF, so it cannot equal a CRLF
            # blob even when no content changed. Accept ONLY the case where
            # normalising the committed blob itself produces exactly that hash;
            # any other difference is real drift and still stops the generator.
            normalised = blob.replace(b'\r\n', b'\n') if b'\0' not in blob else blob
            normalised_hash = hashlib.sha1(
                b'blob ' + str(len(normalised)).encode() + b'\0' + normalised
            ).hexdigest()
            if normalised == blob or work_hash != normalised_hash:
                raise SystemExit(
                    f'{rel}: the working tree differs from the committed blob -- '
                    f'commit the change before regenerating the manifest'
                )
        lines.append(f'{sha256(blob)}  {rel}')

    # The manifest uses LF line terminators, so its bytes are the SAME on
    # every machine and in every checkout.
    lf = chr(10)
    MANIFEST.write_bytes((lf.join(lines) + lf).encode('utf-8'))
    print(f'{MANIFEST.name}: {len(lines)} entries')


if __name__ == '__main__':
    main()
