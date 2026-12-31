"""Generate a blank per-item review sign-off packet for all 待审核 WBS rows.

This tool does NOT sign, approve, or flip any status. It gathers the live
evidence entry for each pending-review row so a human reviewer or an explicit
risk waiver can close them one by one per docs/evidence/REVIEW-BACKLOG.md §0.
"""
from __future__ import annotations

import collections
import hashlib
import json
import subprocess
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / 'docs' / 'evidence'
SHARED_EVIDENCE = {
    'ATS-115': ['RELEASE'],
    'ATS-316': ['PLATFORM-MATRIX.md', 'PLATFORM-MATRIX.json'],
}
BLOCKED_CHECKS = [
    'ST-013 物理断网（非回环硬阻断仿真已 PASS，物理适配器/线缆断开需授权物理环境）',
    'ST-014 同 LAN 他机（本机非回环地址已 PASS，第二台物理主机需授权环境）',
    'ST-020 macOS/Linux 实机（已由 GitHub Actions ubuntu-latest / macos-latest / macos-15-intel 实测 PASS）',
    'ATS-415 Linux Docker 隔离（已由 GitHub Actions ubuntu-latest 真实 Docker 守护进程与容器执行实测 PASS）',
    'Windows npipe Docker 守护进程 / wsl.exe（本机不可达/被安全策略阻断，需授权物理宿主）',
    '真实外部 IdP / S3 / GitHub 生产 Runner / 生产多租户',
    'Windows Authenticode 与 macOS/Linux 签名证书',
    '试点用户 UAT 与最终出厂评审签字',
]


def git(*args: str) -> str:
    return subprocess.run(['git', '-C', str(ROOT), *args], capture_output=True,
                          text=True, check=True).stdout.strip()


def main() -> int:
    wb = openpyxl.load_workbook(ROOT / 'docs' / 'WBS.xlsx', data_only=True)
    ws = wb['开发WBS']
    rows = []
    for r in range(6, ws.max_row + 1):
        wid = ws.cell(r, 1).value
        if not wid:
            continue
        rows.append({
            'id': wid, 'stage': ws.cell(r, 2).value, 'title': ws.cell(r, 5).value,
            'estimate': float(ws.cell(r, 11).value or 0),
            'status': ws.cell(r, 14).value,
            'progress': float(ws.cell(r, 15).value or 0),
            'remaining': float(ws.cell(r, 16).value or 0),
            'verify': ws.cell(r, 17).value,
            'criticalBlocker': ws.cell(r, 19).value,
            'risk': ws.cell(r, 20).value or '',
        })
    wb.close()

    pending = [r for r in rows if r['status'] == '待审核']
    by_stage = dict(collections.Counter(r['stage'] for r in pending))
    entries = []
    for r in pending:
        targets = [EVIDENCE / r['id']] + [EVIDENCE / p for p in SHARED_EVIDENCE.get(r['id'], [])]
        files = []
        for t in targets:
            if t.is_dir():
                files.extend(str(p.relative_to(ROOT)).replace('\\', '/')
                             for p in t.rglob('*') if p.is_file())
            elif t.is_file():
                files.append(str(t.relative_to(ROOT)).replace('\\', '/'))
        readme = next((f for f in files if f.rsplit('/', 1)[-1].lower() == 'readme.md'), None)
        entries.append({
            'id': r['id'], 'stage': r['stage'], 'title': r['title'],
            'estimate': r['estimate'], 'verify': r['verify'],
            'criticalBlocker': r['criticalBlocker'],
            'evidenceFileCount': len(files),
            'reviewEntry': readme or (files[0] if files else ''),
            'unverifiedBoundaryFromWbs': r['risk'].split('未验证')[-1][:240] if '未验证' in r['risk'] else '',
            'reviewerSignature': '', 'reviewVerdict': '', 'waiverReference': '',
        })

    out = {
        'contract': 'ai-wbs-review-packet/v1',
        'testedHead': json.loads((EVIDENCE / 'SELF-TEST' / 'manifest.json').read_text(encoding='utf-8'))['head'],
        'wbsBlobSha256': hashlib.sha256(
            subprocess.check_output(['git', 'cat-file', 'blob', 'HEAD:docs/WBS.xlsx'], cwd=ROOT)
        ).hexdigest(),
        'branch': git('rev-parse', '--abbrev-ref', 'HEAD'),
        'pendingReviewCount': len(entries),
        'pendingReviewByStage': by_stage,
        'signaturePolicy': '逐项具名人工签字/显式风险豁免，或项目所有者在会话内显式授权（OWNER-SESSION-AUTHORIZATION，原文与 SHA-256 独立入账本）后方可改状态；禁止无凭证批量翻转与代填姓名。',
        'blockedChecksRequiringApprovalOrWaiver': BLOCKED_CHECKS,
        'entries': entries,
    }
    (EVIDENCE / 'WBS-REVIEW-SIGNOFF-PACKET.json').write_text(
        json.dumps(out, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')

    lines = [
        '# 74 项待审核逐项复核与签字包',
        '',
        f"- 契约：`{out['contract']}` · 实测 HEAD：`{out['testedHead']}` · WBS blob SHA-256：`{out['wbsBlobSha256']}`",
        f"- 待审核：{len(entries)} 项（按阶段：{', '.join(f'{k} {v}' for k, v in by_stage.items())}）",
        f"- 签字纪律：{out['signaturePolicy']}",
        '',
        '## 需授权环境或显式风险豁免的外部检查',
        *[f'- {b}' for b in BLOCKED_CHECKS],
        '',
        '## 逐项签字表（签字栏留空，本工具不代签、不改状态）',
        '',
        '| WBS | 阶段 | 人日 | 复核入口 | 证据文件数 | 关键阻断 | 复核人签字 | 复核结论 | 豁免编号 |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ]
    for e in entries:
        cells = [e['id'], e['stage'], f"{e['estimate']:g}", f"`{e['reviewEntry']}`",
                 str(e['evidenceFileCount']), e['criticalBlocker'] or '否',
                 '（空）', '待复核', '（空）']
        lines.append('| ' + ' | '.join(cells) + ' |')
    lines += [
        '',
        '## 显式风险豁免模板（需责任人与 QA 负责人署名）',
        '',
        '- 豁免范围（WBS ID / ST ID / 平台）：',
        '- 未验证事实与风险等级：',
        '- 补偿控制（本地实测证据、上线后监控与回退方案）：',
        '- 有效期与复测条件：',
        '- 责任人签字 / 日期：',
        '- QA 负责人签字 / 日期：',
        '',
        '## 项目所有者会话内授权模板（无实名签字路径时）',
        '',
        '```text',
        '授权主体: 项目所有者',
        '授权范围: ALL-BLOCKED',
        '授权声明: 本人作为项目所有者授权按风险豁免关闭上述关键阻断并接受未验证外部环境的剩余风险',
        '授权时间: <真实时间戳>',
        '会话标识: <真实会话 ID>',
        '```',
        '',
        '归档后执行 `python tools/human_signoff_oneclick.py --authorization <授权文本> --commit`；',
        '授权以 `OWNER-SESSION-AUTHORIZATION` 角色身份记入 `docs/evidence/WBS-OWNER-AUTHORIZATION-AUDIT.jsonl`，不冒充实名人工签字。',
        '',
        '本包仅汇总真实证据与留空签字栏，不宣称任何待审核项已通过或已签字。',
        '',
    ]
    (EVIDENCE / 'WBS-REVIEW-SIGNOFF-PACKET.md').write_text('\n'.join(lines), encoding='utf-8', newline='\n')
    print(f"WBS review packet: pendingReview={len(entries)} evidenceCoverage="
          f"{sum(1 for e in entries if e['evidenceFileCount'] > 0)}/{len(entries)} "
          f"signaturesFilled={sum(1 for e in entries if e['reviewerSignature'])}")
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
