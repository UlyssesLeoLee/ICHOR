#!/usr/bin/env python3
"""Verify the local evidence integrity of every 待审核 WBS row before human sign-off.

This tool NEVER flips status or signs a verdict. It checks that each entry in
docs/evidence/WBS-REVIEW-SIGNOFF-PACKET.json still has its review entry, that
evidence directories hold at least the recorded number of files, that the
workbook row is still 待审核, and that criticalBlocker=是 rows carry a
documented external-boundary note in their README. Output is deterministic and
anchored to the current HEAD and packet SHA-256.
"""
from __future__ import annotations

import collections
import hashlib
import json
import subprocess
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import wbs_common as wc

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / 'docs' / 'evidence'
PACKET = EVIDENCE / 'WBS-REVIEW-SIGNOFF-PACKET.json'
OUT_JSON = EVIDENCE / 'WBS-REVIEW-EVIDENCE-AUDIT.json'
OUT_MD = EVIDENCE / 'WBS-REVIEW-EVIDENCE-AUDIT.md'
SHEET2 = 'xl/worksheets/sheet2.xml'


def head_blob_sha256(rel_path: str) -> str | None:
    """Hash the committed HEAD blob so CRLF checkouts never drift from CHECKSUMS.sha256."""
    import subprocess
    try:
        blob = subprocess.check_output(
            ['git', 'show', f'HEAD:{rel_path}'], cwd=ROOT, stderr=subprocess.DEVNULL)
        return hashlib.sha256(blob).hexdigest()
    except (subprocess.CalledProcessError, OSError):
        return None


def main() -> int:
    packet = json.loads(PACKET.read_text(encoding='utf-8'))
    rel = PACKET.relative_to(ROOT).as_posix()
    packet_sha = head_blob_sha256(rel) or hashlib.sha256(PACKET.read_bytes()).hexdigest()
    with zipfile.ZipFile(ROOT / 'docs' / 'WBS.xlsx') as zin:
        sheet2 = zin.read(SHEET2).decode('utf-8')

    rows, issues = [], []
    for e in packet['entries']:
        wid = e['id']
        review = ROOT / e['reviewEntry']
        ev_dir = EVIDENCE / wid
        if ev_dir.is_dir():
            files = sorted(p for p in ev_dir.rglob('*') if p.is_file())
        elif review.parent != EVIDENCE:
            # Explicit-file entry inside a dedicated evidence folder (e.g. RELEASE/).
            files = sorted(p for p in review.parent.iterdir() if p.is_file())
        else:
            # Explicit-file entry in the shared evidence root (e.g. PLATFORM-MATRIX.md):
            # group by the entry's stem/prefix.
            stem = review.stem
            prefix = stem.split('-')[0]
            files = sorted(p for p in EVIDENCE.iterdir()
                           if p.is_file() and (p.stem.startswith(stem) or p.name.startswith(prefix)))
        actual_count = len(files)
        rid = wc.find_ats_row(sheet2, wid)
        row_status = wc.cell_text(sheet2, rid, 'N') if rid else 'MISSING_ROW'
        problems = []
        if not review.is_file() or review.stat().st_size == 0:
            problems.append('review_entry_missing')
        if actual_count < e['evidenceFileCount']:
            problems.append(f'evidence_file_count_regressed:{actual_count}<{e["evidenceFileCount"]}')
        if row_status != '待审核':
            problems.append(f'workbook_status_drifted:{row_status}')
        if e['criticalBlocker'] == '是':
            boundary_keys = ('unverified', 'honestBoundary', 'pending', 'blockers')
            boundary_words = ('未验证', '阻断', '未实测', 'PENDING', 'NOT_SEALED',
                              '未生成', '未做', '需授权', '未运行', '未执行')
            found = False
            for p in files:
                if p.suffix.lower() == '.json':
                    try:
                        doc = json.loads(p.read_text(encoding='utf-8'))
                        if isinstance(doc, dict) and any(
                            doc.get(k) for k in boundary_keys
                        ):
                            found = True
                            break
                    except (ValueError, OSError):
                        pass
                elif p.stat().st_size < 512 * 1024:
                    text = p.read_text(encoding='utf-8', errors='replace')
                    if any(k in text for k in boundary_words):
                        found = True
                        break
            if not found:
                problems.append('blocked_row_missing_boundary_note')
        rows.append({
            'id': wid, 'stage': e['stage'], 'evidenceFileCount': e['evidenceFileCount'],
            'actualFileCount': actual_count, 'reviewEntry': e['reviewEntry'],
            'criticalBlocker': e['criticalBlocker'], 'workbookStatus': row_status,
            'problems': problems,
        })
        if problems:
            issues.append({'id': wid, 'problems': problems})

    manifest = json.loads((EVIDENCE / 'SELF-TEST' / 'manifest.json').read_text(encoding='utf-8'))
    wbs_blob = hashlib.sha256(
        subprocess.check_output(['git', 'cat-file', 'blob', 'HEAD:docs/WBS.xlsx'], cwd=ROOT)
    ).hexdigest()
    result = {
        'contract': 'ai-wbs-review-evidence-audit/v1',
        'testedHead': manifest['head'],
        'wbsBlobSha256': wbs_blob,
        'packetSha256': packet_sha,
        'entries': len(rows),
        'cleanEntries': len(rows) - len(issues),
        'issueEntries': len(issues),
        'byStage': dict(collections.Counter(r['stage'] for r in rows)),
        'blockedCount': sum(1 for r in rows if r['criticalBlocker'] == '是'),
        'localEvidenceIntegrity': 'PASS' if not issues else 'FAIL',
        'signaturePolicy': '本审计不签署、不改状态；逐项人工签字或显式风险豁免后方可闭环。',
        'issues': issues,
        'rows': rows,
    }
    OUT_JSON.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    lines = [
        '# 待审核证据完整性审计',
        '',
        f"- 契约：`{result['contract']}` · 自测锚点：`{result['testedHead']}` · WBS blob SHA-256：`{wbs_blob[:16]}` · 签字清单 SHA-256：`{packet_sha[:16]}`",
        f"- 条目：**{result['entries']}**（干净 {result['cleanEntries']} / 有问题 {result['issueEntries']}） · 外部阻断项 {result['blockedCount']}",
        f"- 本地证据完整性：**{result['localEvidenceIntegrity']}** · 人工签字：**PENDING_HUMAN**",
        '',
        '> 本审计只验证复核入口与证据文件是否存在、是否退化、工作簿状态是否仍为「待审核」；',
        '> **不代签、不翻转状态**。外部授权环境或显式风险豁免仍需人工提供。',
        '',
        '| WBS | 阶段 | 登记文件数 | 实盘文件数 | 外部阻断 | 复核入口 | 问题 |',
        '|---|---|---:|---:|---|---|---|',
    ]
    for r in rows:
        lines.append(f"| {r['id']} | {r['stage']} | {r['evidenceFileCount']} | {r['actualFileCount']} | "
                     f"{r['criticalBlocker']} | `{r['reviewEntry']}` | {';'.join(r['problems']) or '无'} |")
    OUT_MD.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f'WBS review evidence audit: entries={result["entries"]} clean={result["cleanEntries"]} '
          f'issues={result["issueEntries"]} integrity={result["localEvidenceIntegrity"]} '
          f'testedHead={result["testedHead"]}')
    return 0 if not issues else 1


if __name__ == '__main__':
    raise SystemExit(main())
