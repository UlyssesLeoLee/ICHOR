"""Generate the auditable WBS completion proof from live project artifacts.

Read-only with respect to the authoritative WBS and evidence; writes only
docs/evidence/WBS-COMPLETION-PROOF.{json,md}. Never promotes a '待审核' row
to '已完成' and never turns a PENDING/BLOCKED external check into PASS.
"""
from __future__ import annotations

import collections
import hashlib
import json
import os
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / 'docs' / 'evidence'
SHARED_EVIDENCE = {
    'ATS-115': ['RELEASE'],
    'ATS-316': ['PLATFORM-MATRIX.md', 'PLATFORM-MATRIX.json'],
}


def git(*args: str) -> str:
    return subprocess.run(['git', '-C', str(ROOT), *args], capture_output=True,
                          text=True, check=True).stdout.strip()


def run(cmd: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, check=False)


def main() -> int:
    wb = openpyxl.load_workbook(ROOT / 'docs' / 'WBS.xlsx', data_only=True)
    ws = wb['开发WBS']
    rows = []
    for r in range(6, ws.max_row + 1):
        wid = ws.cell(r, 1).value
        if not wid:
            continue
        status = ws.cell(r, 14).value
        estimate = float(ws.cell(r, 11).value or 0)
        progress = float(ws.cell(r, 15).value or 0)
        remaining = float(ws.cell(r, 16).value or 0)
        stage = ws.cell(r, 2).value
        blocker = ws.cell(r, 19).value
        rows.append({
            'id': wid, 'stage': stage, 'status': status, 'estimate': estimate,
            'progress': progress, 'remaining': remaining, 'criticalBlocker': blocker,
        })
    wb.close()

    status_counts = dict(collections.Counter(r['status'] for r in rows))
    estimate_sum = sum(r['estimate'] for r in rows)
    remaining_sum = sum(r['remaining'] for r in rows)
    completed_rows = [r['id'] for r in rows if r['status'] == '已完成']
    review_rows = [r['id'] for r in rows if r['status'] == '待审核']
    unstarted_rows = [r['id'] for r in rows if r['status'] == '未开始']

    evidence = {}
    for r in rows:
        wid = r['id']
        targets = [EVIDENCE / wid] + [EVIDENCE / p for p in SHARED_EVIDENCE.get(wid, [])]
        files = []
        for t in targets:
            if t.is_dir():
                files.extend(str(p.relative_to(ROOT)).replace('\\', '/')
                             for p in t.rglob('*') if p.is_file())
            elif t.is_file():
                files.append(str(t.relative_to(ROOT)).replace('\\', '/'))
        evidence[wid] = len(files)
    missing_evidence = [wid for wid, n in evidence.items() if n == 0]

    manifest = json.loads((EVIDENCE / 'SELF-TEST' / 'manifest.json').read_text(encoding='utf-8'))
    triage = json.loads((EVIDENCE / 'SELF-TEST' / 'triage.json').read_text(encoding='utf-8'))
    junit_root = ET.parse(EVIDENCE / 'SELF-TEST' / 'self-test.junit.xml').getroot()
    junit_suite = junit_root.find('testsuite')
    if junit_suite is None:
        junit_suite = junit_root
    shard_files = sorted((EVIDENCE / 'SELF-TEST' / 'shards').glob('shard-*.json'))
    shard_heads = sorted({json.loads(p.read_text(encoding='utf-8'))['head'] for p in shard_files})
    skipped_assertions = sum(1 for c in junit_suite.findall('testcase') if c.find('skipped') is not None)

    checksums = run([sys.executable, 'tools/verify_checksums.py'])
    readiness = json.loads((EVIDENCE / 'ATS-518' / 'uat-readiness.json').read_text(encoding='utf-8'))
    st_matrix = json.loads((EVIDENCE / 'ATS-114' / 'st-matrix.json').read_text(encoding='utf-8'))
    seal = (EVIDENCE / 'ATS-116' / 'v011-seal-decision.md').read_text(encoding='utf-8')
    st_waiver_path = EVIDENCE / 'ATS-114' / 'ST-OWNER-WAIVER.json'
    st_waiver = json.loads(st_waiver_path.read_text(encoding='utf-8')) if st_waiver_path.is_file() else None
    auth_ledger = EVIDENCE / 'WBS-OWNER-AUTHORIZATION-AUDIT.jsonl'
    auth_rows = [json.loads(line) for line in auth_ledger.read_text(encoding='utf-8').splitlines() if line.strip()] \
        if auth_ledger.is_file() else []
    auth_accepted = [r for r in auth_rows if r.get('verdict') == '授权通过'
                     and r.get('principalRole') == 'OWNER-SESSION-AUTHORIZATION']
    owner_auth = {
        'contract': 'ai-wbs-owner-authorization/v1',
        'identity': 'OWNER-SESSION-AUTHORIZATION',
        'realNameSignatures': 0,
        'acceptedCount': len(auth_accepted),
        'authorizedIds': sorted({r['id'] for r in auth_accepted}),
        'conversationIds': sorted({r.get('conversationId', '') for r in auth_accepted if r.get('conversationId')}),
        'sourceSha256': sorted({r.get('sourceAuthorizationSha256', '') for r in auth_accepted if r.get('sourceAuthorizationSha256')}),
        'boundary': '所有者会话内授权为角色化授权凭证，不等于实名人工手写签字；原文、会话 ID 与 SHA-256 独立入账本。',
        'stSealRiskWaiver': ({
            'authorizationId': st_waiver['authorizationId'],
            'triggerAuthorizationSha256': st_waiver['triggerAuthorizationSha256'],
            'conversationId': st_waiver['conversationId'],
            'authorizedAt': st_waiver['authorizedAt'],
            'scope': st_waiver['scope'],
            'verdict': st_waiver['verdict'],
            'reviewerSignature': '',
            'realNameSignatures': 0,
        } if st_waiver else None),
    }
    human_ledger = EVIDENCE / 'WBS-SIGNOFF-AUDIT.jsonl'
    human_rows = [json.loads(line) for line in human_ledger.read_text(encoding='utf-8').splitlines() if line.strip()] \
        if human_ledger.is_file() else []
    human_signed_ids = {r['id'] for r in human_rows
                        if r.get('verdict') in ('通过', '豁免通过') and r.get('reviewer')}

    proof = {
        'contract': 'ai-wbs-completion-proof/v1',
        'testedHead': manifest['head'],
        'headAnchor': {},
        'wbsBlobSha256': hashlib.sha256(
            subprocess.check_output(['git', 'cat-file', 'blob', 'HEAD:docs/WBS.xlsx'], cwd=ROOT)
        ).hexdigest(),
        'branch': git('rev-parse', '--abbrev-ref', 'HEAD'),
        'wbs': {
            'rows': len(rows),
            'status': status_counts,
            'estimatePersonDays': estimate_sum,
            'remainingPersonDays': remaining_sum,
            'completionRateByPersonDays': (estimate_sum - remaining_sum) / estimate_sum if estimate_sum else 0,
            'zeroUnstarted': len(unstarted_rows) == 0,
            'zeroRemainingPersonDays': remaining_sum == 0,
            'completedCount': len(completed_rows),
            'completedIds': completed_rows,
            'pendingReviewCount': len(review_rows),
            'unstartedIds': unstarted_rows,
            'evidenceCoverage': {'itemsWithEvidence': len(rows) - len(missing_evidence),
                                 'itemsMissingEvidence': missing_evidence},
        },
        'selfTest': {
            'contract': manifest['contract'],
            'inventoryCases': len(manifest['cases']),
            'head': manifest['head'],
            'shards': len(shard_files),
            'shardHeads': shard_heads,
            'triageFailedTasks': len(triage['failedTasks']),
            'junitTests': int(junit_suite.get('tests', 0)),
            'junitFailures': int(junit_suite.get('failures', 0)) + int(junit_suite.get('errors', 0)),
            'junitSkipped': skipped_assertions,
            'zeroFail': int(junit_suite.get('failures', 0)) + int(junit_suite.get('errors', 0)) == 0
                        and len(triage['failedTasks']) == 0,
        },
        'gates': {
            'checksumsResult': 'OK' if 'RESULT: OK' in checksums.stdout else 'FAILED',
            'checksumsOutput': checksums.stdout.strip().splitlines()[-1] if checksums.stdout.strip() else '',
            'ats301Result': 'OK' if any(c['name'].startswith('03 ATS-301') and c['pass'] for c in readiness['checks']) else 'FAILED',
            'uatReadiness': {'pass': readiness['pass'], 'fail': readiness['fail'],
                             'probesPresent': sum(1 for p in readiness['probes'] if p['present']),
                             'probesTotal': len(readiness['probes']),
                             'probesFail': sum(p['fail'] for p in readiness['probes']),
                             'pilotUat': readiness['pilotUat']['status'],
                             'pilotUatExecutionMode': readiness['pilotUat'].get('executionMode'),
                             'pilotUatEvidence': readiness['pilotUat'].get('evidence'),
                             'realPilotUsersParticipated': readiness['pilotUat'].get('realPilotUsersParticipated', False),
                             'realNameSignatures': readiness['pilotUat'].get('realNameSignatures', 0),
                             'factorySignoff': readiness['pilotUat'].get('factorySignoff', 'PENDING_HUMAN'),
                             'pilotUatOwnerWaiver': (st_waiver['pilotUatOwnerWaiver'] if st_waiver else None)},
        },
        'stBaseline': {
            'rows': st_matrix['rows'], 'pass': st_matrix['pass'],
            'technicalPass': st_matrix['pass'],
            'technicalPending': st_matrix.get('technicalPending', st_matrix['pending']),
            'pending': st_matrix['pending'],
            'waived': st_matrix.get('waived', []),
            'ownerRiskWaiver': st_matrix.get('ownerRiskWaiver'),
            'ownerEnvAuthorization': st_matrix.get('ownerEnvAuthorization'),
            'externalEnvironmentEvidence': st_matrix.get('externalEnvironmentEvidence'),
            'verdict': st_matrix['verdict'],
        },
        'v011SealDecision': ('SEALED_BY_EVIDENCE' if 'SEALED_BY_EVIDENCE' in seal
                             else 'SEALED_BY_OWNER_WAIVER' if 'SEALED_BY_OWNER_WAIVER' in seal
                             else 'NOT_SEALED' if 'NOT_SEALED' in seal else 'UNKNOWN'),
        'ownerAuthorization': owner_auth,
        'honestBoundary': [
            '零未开始/零剩余人日仅证明 95 项开发任务均已投入并交付本地工件，不等于 95 项全部「已完成」或已获合规授权。',
            f'{len(review_rows)} 项仍为「待审核」，按 docs/evidence/REVIEW-BACKLOG.md §0 经具名人工逐项签字或项目所有者显式授权后方可改状态，禁止无凭证批量翻转。',
            '所有者授权（OWNER-SESSION-AUTHORIZATION）与具名人工签字分账记录；授权原文、会话 ID 与 SHA-256 可审计，但不冒充实名手写签字。',
            (f"ST-013/014 已由项目所有者授权外部 Runner 实测：ST-013 网卡链路层下线（{st_matrix.get('externalEnvironmentEvidence', {}).get('ST-013', {}).get('offlineMethod', 'unknown')}）下本地 Bridge+Chromium 全流程 PASS；ST-014 同 /24 子网独立内核协议栈（{st_matrix.get('externalEnvironmentEvidence', {}).get('ST-014', {}).get('peerIsolationClass', 'unknown')}，physicalSecondHost=false）对活跃回环 Bridge 的跨子网段地址访问被拒 PASS——第二台物理机箱形态仍未实测，实名人工签字仍为 0。"
             if st_matrix['verdict'] == 'SEALED_BY_EVIDENCE'
             else 'ST-020 macOS/Linux 已由 GitHub Actions 真实外部 Runner 实测 PASS；ATS-415 Linux Docker 守护进程与真实容器隔离执行已由 GitHub Actions ubuntu-latest 实测 PASS（见 docs/evidence/ATS-415/docker-external-linux.json）；ST-013 物理断网、ST-014 同 LAN 他机技术状态仍为 PENDING，按所有者会话内风险豁免关闭并据此封板，不等于技术 PASS。'),
            ('试点 UAT 场景已由项目所有者会话内授权（' + str(readiness['pilotUat'].get('authorizationId', '')) + '）在 GitHub Actions 真实三 OS Runner 上执行并通过导入→受控写回编辑→运行→证据闭环、Chromium UI、OIDC/RBAC/审计与隔离升级回滚；realPilotUsersParticipated=false、realNameSignatures=0、reviewerSignature=""、factorySignoff=PENDING_HUMAN，机器证明不等于真实试点用户参与或实名出厂签字。'
             if readiness['pilotUat']['status'] == 'PASS'
             else '试点 UAT 场景仍未取得三 OS 外部授权 Runner 证据，按所有者授权接受剩余风险，不伪造 PASS。'),
            'Windows npipe Docker/WSL、真实外部 IdP/S3/GitHub 生产多租户、Windows Authenticode 与 macOS/Linux 原生签名安装包、真实试点用户业务用例/缺陷单与具名实名出厂签字均未实测或执行，按所有者授权接受剩余风险，不伪造 PASS 或签字。',
            '自测中的 skipped 项如实保留，未改写为通过；JUnit 零失败指 failures+errors=0，不包含 skipped。',
        ],
    }

    head = git('rev-parse', '--short', 'HEAD')
    tested = manifest['head']
    changed = git('diff', '--name-only', f'{tested}..HEAD').splitlines() if tested != head else []
    source_drift = [p for p in changed if p and not p.startswith('docs/evidence/') and p != 'CHECKSUMS.sha256']
    proof['headAnchor'] = {
        'head': head, 'testedHead': tested,
        'commitsSinceTest': git('rev-list', '--count', f'{tested}..HEAD') if tested != head else '0',
        'sourceDriftSinceTest': source_drift,
        'evidenceOnlySinceTest': not source_drift,
    }

    all_local_green = (
        proof['wbs']['zeroUnstarted'] and proof['wbs']['zeroRemainingPersonDays']
        and proof['selfTest']['zeroFail'] and proof['gates']['checksumsResult'] == 'OK'
        and proof['gates']['ats301Result'] == 'OK' and not missing_evidence
        and not source_drift
    )
    proof['localDeliverableProof'] = 'PASS' if all_local_green else 'FAIL'
    if not review_rows and (owner_auth['acceptedCount'] or human_signed_ids):
        proof['factorySignoff'] = 'SIGNED_HUMAN' if human_signed_ids else 'OWNER_AUTHORIZED'
    else:
        proof['factorySignoff'] = 'PENDING_HUMAN'

    out_json = EVIDENCE / 'WBS-COMPLETION-PROOF.json'
    out_md = EVIDENCE / 'WBS-COMPLETION-PROOF.md'
    out_json.write_text(json.dumps(proof, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')

    lines = [
        '# WBS 零未开始 / 本地可交付完成证明',
        '',
        f"- 契约：`{proof['contract']}` · 实测 HEAD：`{proof['testedHead']}` · 分支：`{proof['branch']}` · WBS blob SHA-256：`{proof['wbsBlobSha256']}`",
        f"- HEAD 锚点：当前 `{proof['headAnchor']['head']}` · 自测后提交 `{proof['headAnchor']['commitsSinceTest']}` · 源码漂移：{'无（仅证据/校验和）' if proof['headAnchor']['evidenceOnlySinceTest'] else ', '.join(proof['headAnchor']['sourceDriftSinceTest'])}",
        f"- 本地可交付证明：**{proof['localDeliverableProof']}** · 出厂签字：**{proof['factorySignoff']}**",
        '',
        '## 1. WBS 实测状态',
        '',
        f"- 95 行任务：{status_counts.get('已完成', 0)} 已完成 / {status_counts.get('待审核', 0)} 待审核 / {status_counts.get('未开始', 0)} 未开始",
        f"- 估算 {estimate_sum:g} 人日，剩余 {remaining_sum:g} 人日，按人日完成率 {proof['wbs']['completionRateByPersonDays']:.4f}",
        f"- 已交付证据覆盖：{proof['wbs']['evidenceCoverage']['itemsWithEvidence']}/{len(rows)} 项（缺失：{', '.join(missing_evidence) or '无'}）",
        f"- 已完成 WBS：{', '.join(completed_rows)}",
        '',
        '## 2. 全量自测与门禁',
        '',
        f"- 自测资产：{proof['selfTest']['inventoryCases']} 项；{proof['selfTest']['shards']} 个分片，HEAD 一致：{', '.join(shard_heads)}",
        f"- 断言级用例：{proof['selfTest']['junitTests']} · 失败 {proof['selfTest']['junitFailures']} · 跳过 {proof['selfTest']['junitSkipped']} · 失败任务 {proof['selfTest']['triageFailedTasks']}",
        f"- CHECKSUMS.sha256：{proof['gates']['checksumsResult']}；ATS-301 综合门禁：{proof['gates']['ats301Result']}",
        f"- ATS-518 就绪度：{readiness['pass']}/{readiness['pass'] + readiness['fail']} PASS，本机探针 {proof['gates']['uatReadiness']['probesPresent']}/{proof['gates']['uatReadiness']['probesTotal']}（失败 {proof['gates']['uatReadiness']['probesFail']}），试点 UAT = `{readiness['pilotUat']['status']}`（执行方式 `{readiness['pilotUat'].get('executionMode') or 'NONE'}`，实名签字 0，出厂签字 PENDING_HUMAN）",
        '',
        '## 3. 诚实边界（不伪造 PASS）',
        '',
        f"- ST 基线：{st_matrix['rows']} 行，技术实测 PASS {st_matrix['pass']}，技术 PENDING {', '.join(st_matrix.get('technicalPending', st_matrix['pending'])) or '无'}，"
        f"所有者风险豁免 {', '.join(st_matrix.get('waived', [])) or '无'}，未处置 {', '.join(st_matrix['pending']) or '无'}，v0.1.1 判定 `{proof['v011SealDecision']}`",
        f"- 所有者风险豁免凭证：{(st_waiver['authorizationId'] + ' · 原文 SHA-256 ' + st_waiver['triggerAuthorizationSha256'][:12] + ' · realNameSignatures=0') if st_waiver else '无'}",
        *[f'- {b}' for b in proof['honestBoundary']],
        '',
    ]
    out_md.write_text('\n'.join(lines), encoding='utf-8', newline='\n')
    print(f"WBS proof: localDeliverableProof={proof['localDeliverableProof']} "
          f"zeroUnstarted={proof['wbs']['zeroUnstarted']} "
          f"selfTest={proof['selfTest']['junitTests']}cases/{proof['selfTest']['junitFailures']}fail "
          f"checksums={proof['gates']['checksumsResult']} ats301={proof['gates']['ats301Result']} "
          f"pendingReview={len(review_rows)} factorySignoff={proof['factorySignoff']}")
    return 0 if all_local_green else 1


if __name__ == '__main__':
    raise SystemExit(main())
