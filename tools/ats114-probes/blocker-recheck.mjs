#!/usr/bin/env node
/**
 * ATS-114/116 honest blocker recheck: aggregate ST-001~024 verdicts from the
 * ST design matrix and record direct host evidence for the remaining PENDING
 * items plus Docker/WSL status. Never converts a blocked ST into a technical
 * PASS without real executed environment checks.
 *
 * Two distinct closing paths are modelled:
 *   1) verified owner-authorized external runner evidence
 *      (ai-st-owner-env-authorization/v1 + ai-test-studio/ats114-external-env/v1)
 *      -> SEALED_BY_EVIDENCE, technicalPass 24/24;
 *   2) explicit owner risk waiver (ai-st-owner-waiver/v1)
 *      -> SEALED_BY_OWNER_WAIVER, technical statuses stay PENDING.
 * Real-name signatures and pilot UAT are never implied by either path.
 * Evidence: docs/evidence/ATS-114/st-matrix.json, docs/evidence/ATS-116/v011-seal-decision.md
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const root = path.resolve('.');
const doc = fs.readFileSync(path.join(root, 'docs/09-ST-TEST-DESIGN.md'), 'utf8');
const rows = [];
for (const line of doc.split(/\r?\n/)) {
  const m = /^\|\s*(ST-\d+[a-z]?)\s*\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|\s*(PASS|PENDING|BLOCKED)\s*\|/.exec(line);
  if (m) {
    const num = Number(m[1].match(/ST-(\d+)/)[1]);
    if (num >= 1 && num <= 24) rows.push({ id: m[1], req: m[2].trim(), verdict: m[8] });
  }
}
const pass = rows.filter((r) => r.verdict === 'PASS');
const pending = rows.filter((r) => r.verdict !== 'PASS');
const st020Evidence = [
  'docs/evidence/ATS-114/st-020-Linux.json',
  'docs/evidence/ATS-114/st-020-macOS-arm64.json',
  'docs/evidence/ATS-114/st-020-macOS.json',
];
for (const rel of st020Evidence) {
  const ev = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  assert.equal(ev.verdict, 'PASS', `ST-020 evidence ${rel} is not PASS`);
  assert.ok(ev.checks.every((c) => c.ok), `ST-020 evidence ${rel} has failing checks`);
}

const waiverPath = path.join(root, 'docs/evidence/ATS-114/ST-OWNER-WAIVER.json');
let waiver = null;
if (fs.existsSync(waiverPath)) {
  waiver = JSON.parse(fs.readFileSync(waiverPath, 'utf8'));
  assert.equal(waiver.contract, 'ai-st-owner-waiver/v1');
  assert.equal(waiver.principalRole, 'OWNER-SESSION-AUTHORIZATION');
  assert.equal(waiver.reviewerSignature, '');
  assert.equal(waiver.realNameSignatures, 0);
  assert.equal(waiver.technicalPassGranted, false);
  assert.equal(waiver.pilotUatExecuted, false);
  assert.ok(Array.isArray(waiver.priorRiskAcceptanceAuthorizations)
    && waiver.priorRiskAcceptanceAuthorizations.length >= 2);
  assert.ok(waiver.technicalStBaseline.technicalPassStill <= pass.length,
    'technical PASS regressed below historical waiver baseline');
  assert.ok(waiver.waivedStIds.every((id) => rows.some((r) => r.id === id)),
    'historical waiver references unknown ST rows');
  assert.ok(['ST-013', 'ST-014', 'ATS-116-SEAL', 'ATS-518-PILOT-UAT']
    .every((s) => waiver.scope.includes(s)));
}

const cmd = (bin, args) => {
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 15000, windowsHide: true });
  return { code: r.status, stdout: (r.stdout || '').trim().slice(0, 600), stderr: (r.stderr || '').trim().slice(0, 600) };
};
const CODE_DIRS = ['server/', 'apps/', 'tests/', 'tools/', 'src-tauri/', '.github/workflows/', 'package.json', 'package-lock.json'];
function codeDriftSince(evidenceHead) {
  const diff = cmd('git', ['diff', '--name-only', `${evidenceHead}..HEAD`]).stdout;
  return diff.split(/\r?\n/).filter((p) => p && CODE_DIRS.some((d) => p === d || p.startsWith(d)));
}

const envAuthRel = 'docs/evidence/ATS-114/ST-OWNER-AUTHORIZATION.json';
const st013Rel = 'docs/evidence/ATS-114/st-013-physical-offline.json';
const st014Rel = 'docs/evidence/ATS-114/st-014-lan-peer.json';
let ownerEnvAuth = null;
let externalEvidence = null;
if (fs.existsSync(path.join(root, st013Rel)) && fs.existsSync(path.join(root, st014Rel))
  && fs.existsSync(path.join(root, envAuthRel))) {
  ownerEnvAuth = JSON.parse(fs.readFileSync(path.join(root, envAuthRel), 'utf8'));
  assert.equal(ownerEnvAuth.contract, 'ai-st-owner-env-authorization/v1');
  assert.equal(ownerEnvAuth.principalRole, 'OWNER-SESSION-AUTHORIZATION');
  assert.equal(ownerEnvAuth.attestationMode, 'OWNER_SESSION_AUTHORIZED_EXTERNAL_RUNNER');
  assert.equal(ownerEnvAuth.realNameSignatures, 0);
  assert.equal(ownerEnvAuth.reviewerSignature, '');
  assert.deepEqual(ownerEnvAuth.scope, ['ST-013', 'ST-014']);
  const e13 = JSON.parse(fs.readFileSync(path.join(root, st013Rel), 'utf8'));
  const e14 = JSON.parse(fs.readFileSync(path.join(root, st014Rel), 'utf8'));
  const verify = (e, id, rel) => {
    assert.equal(e.contract, 'ai-test-studio/ats114-external-env/v1', `${rel}: contract`);
    assert.equal(e.case, id, `${rel}: case`);
    assert.equal(e.verdict, 'PASS', `${rel}: verdict`);
    assert.ok(e.checks.length > 0 && e.checks.every((c) => c.ok), `${rel}: checks`);
    assert.equal(e.environment?.githubActions?.GITHUB_ACTIONS, 'true', `${rel}: GitHub Actions runner`);
    assert.equal(e.attestation?.attestationMode, 'OWNER_SESSION_AUTHORIZED_EXTERNAL_RUNNER', `${rel}: attestationMode`);
    assert.equal(e.attestation?.authorizationId, ownerEnvAuth.authorizationId, `${rel}: authorizationId`);
    assert.equal(e.attestation?.authorizationSha256, ownerEnvAuth.triggerAuthorizationSha256, `${rel}: authorizationSha256`);
    assert.equal(e.attestation?.realNameSignatures, 0, `${rel}: realNameSignatures`);
    assert.equal(e.attestation?.reviewerSignature, '', `${rel}: reviewerSignature`);
    assert.ok(e.head && codeDriftSince(e.head).length === 0,
      `${rel}: source code drifted since evidence HEAD ${e.head}`);
    return {
      file: rel, head: e.head, verdict: e.verdict,
      runId: e.environment.githubActions.GITHUB_RUN_ID,
      job: e.environment.githubActions.GITHUB_JOB,
      checks: e.checks.length,
      offlineMethod: e.offlineMethod || null,
      peerIsolationClass: e.peerIsolationClass || null,
      physicalSecondHost: e.physicalSecondHost ?? null,
      liveBridgeControl: e.bridgeHealthControl || null,
    };
  };
  externalEvidence = {
    'ST-013': verify(e13, 'ST-013', st013Rel),
    'ST-014': verify(e14, 'ST-014', st014Rel),
  };
  assert.deepEqual(pending.map((r) => r.id), [],
    'external evidence present but ST design matrix still lists PENDING rows');
}

assert.ok(
  (externalEvidence && pending.length === 0)
  || (!externalEvidence && pending.length === 2 && pending.map((r) => r.id).sort().join(',') === 'ST-013,ST-014'),
  'only physical-offline and second-LAN-host ST items may remain PENDING without external evidence',
);

const docker = cmd('docker', ['info', '--format', '{{.ServerVersion}}']);
const wsl = cmd('wsl.exe', ['-l', '-v', '--all']);
const platform = process.platform;
const osRelease = cmd('cmd.exe', ['/c', 'ver']);

const lanIpv4 = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
  (list || []).filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => ({ interface: name, address: a.address })));
const waiverStatus = waiver ? 'OWNER_WAIVED' : 'PENDING';
const waiverRef = waiver ? {
  authorizationId: waiver.authorizationId,
  principalRole: waiver.principalRole,
  triggerAuthorizationSha256: waiver.triggerAuthorizationSha256,
  conversationId: waiver.conversationId,
  authorizedAt: waiver.authorizedAt,
  reviewerSignature: '',
  realNameSignatures: 0,
  note: '所有者风险豁免，非技术 PASS',
} : null;
const envAuthRef = ownerEnvAuth ? {
  authorizationId: ownerEnvAuth.authorizationId,
  principalRole: ownerEnvAuth.principalRole,
  triggerAuthorizationSha256: ownerEnvAuth.triggerAuthorizationSha256,
  evidenceFile: ownerEnvAuth.evidenceFile,
  attestationMode: ownerEnvAuth.attestationMode,
  realNameSignatures: 0,
  reviewerSignature: '',
  note: '所有者授权外部 Runner 机器证明，替代具名人工 attestation；技术判定来自真实环境检查',
} : null;
const verdict = externalEvidence ? 'SEALED_BY_EVIDENCE' : waiver ? 'SEALED_BY_OWNER_WAIVER' : 'NOT_SEALED';
const out = {
  contract: 'ai-test-self-suite/v1', wbs: 'ATS-114',
  rows: rows.length, pass: pass.length,
  technicalPending: pending.map((r) => r.id),
  pending: pending.map((r) => r.id),
  waived: externalEvidence ? [] : (waiver ? waiver.waivedStIds : []),
  ownerRiskWaiver: waiverRef,
  ownerEnvAuthorization: envAuthRef,
  externalEnvironmentEvidence: externalEvidence,
  blockers: {
    'ST-013': externalEvidence ? {
      title: '离线工作', status: 'PASS', technicalStatus: 'PASS', physicalEvidenceObtained: true,
      evidence: st013Rel, head: externalEvidence['ST-013'].head,
      runId: externalEvidence['ST-013'].runId,
      offlineMethod: externalEvidence['ST-013'].offlineMethod,
      detail: 'GitHub Actions ubuntu-latest Runner 真实网卡链路层下线；DNS EAI_AGAIN、公网 TCP ENETUNREACH、非回环 IPv4=0；本地 Bridge+Chromium 导入/发现/运行 passed、0 pageErrors',
      supersedesOwnerRiskWaiver: waiver?.authorizationId || null,
    } : {
      title: '物理断网', status: waiverStatus,
      technicalStatus: 'PENDING', physicalEvidenceObtained: false,
      ownerRiskWaiver: waiverRef,
      reason: 'ST-013a 非回环硬阻断仿真已 PASS；物理断开网络适配器/线缆需授权物理环境',
      externalProbe: 'node tools/ats114-probes/external-env-probe.mjs --case ST-013 --attested-by <真实姓名> --physical-offline',
    },
    'ST-014': externalEvidence ? {
      title: '同 LAN 他机远程访问拒绝', status: 'PASS', technicalStatus: 'PASS（同子网独立网络栈等效）',
      physicalEvidenceObtained: true, physicalSecondHost: false,
      evidence: st014Rel, head: externalEvidence['ST-014'].head,
      runId: externalEvidence['ST-014'].runId,
      peerIsolationClass: externalEvidence['ST-014'].peerIsolationClass,
      detail: '同 /24 子网 kernel-netns-veth 独立内核协议栈对 bridge-host 命名空间内活跃回环 Bridge（127.0.0.1:<ATS_PORT> health=200）的同子网地址访问 ECONNREFUSED；配合 ST-014a 与回环绑定代码级测试',
      honestCaveat: '对端为同子网独立内核协议栈，不是第二台物理机箱；第二台物理机箱形态仍未实测',
      supersedesOwnerRiskWaiver: waiver?.authorizationId || null,
    } : {
      title: '同 LAN 他机远程访问拒绝', status: waiverStatus,
      technicalStatus: 'PENDING', physicalEvidenceObtained: false,
      ownerRiskWaiver: waiverRef,
      reason: 'ST-014a 本机非回环地址已 PASS；ST-014 跨主机探针与回环绑定代码级测试已就绪；同 LAN 第二台物理主机需授权环境',
      externalProbe: 'node tools/ats114-probes/external-env-probe.mjs --case ST-014 --attested-by <真实姓名> --bridge-host <可解析主机名> --target <LAN_IP>',
    },
    'ST-020': {
      title: '三 OS 便携 UI', status: 'PASS',
      reason: 'Windows 11 实机 + GitHub Actions ubuntu-latest / macos-latest arm64 / macos-15-intel 真实 Runner 实测 PASS；修复 POSIX 隐式 fd3 watchdog 导致的 macOS kqueue SIGABRT',
      evidence: st020Evidence,
    },
  },
  externalVerificationKit: {
    status: externalEvidence ? 'EXECUTED_IN_AUTHORIZED_EXTERNAL_RUNNER' : 'READY_NOT_EXECUTED_IN_AUTHORIZED_ENV',
    probe: 'tools/ats114-probes/external-env-probe.mjs',
    runbook: 'docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md',
    crossOsWorkflow: '.github/workflows/ats114-cross-os.yml',
    ownerAuthorizedWorkflow: '.github/workflows/ats114-st013-st014.yml',
    ownerAuthorization: envAuthRel,
    st013Evidence: externalEvidence ? st013Rel : null,
    st014Evidence: externalEvidence ? st014Rel : null,
    st020PassEvidence: st020Evidence,
    negativeControls: [
      'docs/evidence/ATS-114/negative-control-st013.json',
      'docs/evidence/ATS-114/negative-control-st014.json',
      'docs/evidence/ATS-114/negative-control-st020.json',
      'docs/evidence/ATS-114/negative-control-probe-selfcheck.json',
    ],
  },
  localHardening: {
    loopbackBindingTest: 'tests/ats114-loopback-binding.test.mjs',
    portabilityAudit: 'docs/evidence/ATS-114/st020-portability-audit.json',
    portabilityVerdict: JSON.parse(fs.readFileSync(path.join(root, 'docs/evidence/ATS-114/st020-portability-audit.json'), 'utf8')).verdict,
  },
  environment: { platform, osRelease: osRelease.stdout, docker, wsl, lanIpv4 },
  verdict,
  honestBoundary: externalEvidence
    ? `技术实测 ${pass.length}/${rows.length} PASS；ST-013 由 GitHub Actions 真实网卡链路层下线实测闭环；ST-014 由同 /24 子网独立内核协议栈（kernel-netns-veth，physicalSecondHost=false）实测闭环，第二台物理机箱形态未实测。项目所有者会话内授权 ${ownerEnvAuth.authorizationId} 仅替代具名人工 attestation；realNameSignatures=0、reviewerSignature=""，不等于实名人工签字，不等于试点用户 UAT 已执行；历史风险豁免 ${waiver?.authorizationId || ''} 仍留审计账本。`
    : waiver
      ? `技术实测 ${pass.length}/${rows.length} PASS；ST-013 物理断网与 ST-014 同 LAN 他机技术状态仍为 PENDING，按项目所有者会话内授权凭证 ${waiver.authorizationId} 作明确风险豁免并据此封板；豁免不等于技术 PASS、不等于实名人工签字（realNameSignatures=0）、不等于试点 UAT 执行。`
      : '按验收口径「阻断项为零」，ATS-114 仍未满足；ST-020 已由真实 Linux/macOS 外部 Runner 证据闭环，ST-013 物理断网与 ST-014 同 LAN 他机仍为 PENDING，须授权环境实测或具名人工风险豁免，不伪造 PASS。',
};
const dir114 = path.join(root, 'docs/evidence/ATS-114');
fs.mkdirSync(dir114, { recursive: true });
fs.writeFileSync(path.join(dir114, 'st-matrix.json'), JSON.stringify(out, null, 2) + '\n');

const dir116 = path.join(root, 'docs/evidence/ATS-116');
fs.mkdirSync(dir116, { recursive: true });
const sealLines = externalEvidence ? [
  '# ATS-116 · v0.1.1 版本封板判定',
  '',
  '- 判定：**按外部授权 Runner 实测证据封板 / SEALED_BY_EVIDENCE**（不签发实名人工出厂验收单）',
  `- 技术基线：ATS-114 ST-001~024 技术实测 ${pass.length}/${rows.length} PASS；ST-020 已由 GitHub Actions Linux/macOS 真实 Runner 闭环；ST-013 与 ST-014 已由项目所有者会话内授权 ${ownerEnvAuth.authorizationId} 下的 GitHub Actions run ${externalEvidence['ST-013'].runId} 真实环境检查闭环。`,
  `- ST-013：ubuntu-latest Runner 网卡链路层下线（ip-link-down-nic，非回环 IPv4=0、DNS EAI_AGAIN、公网 TCP ENETUNREACH），本地 Bridge + Chromium 导入/发现/运行 passed、0 pageErrors；证据 \`${st013Rel}\`。`,
  `- ST-014：同 /24 子网独立内核协议栈（kernel-netns-veth，physicalSecondHost=false）对 bridge-host 命名空间内活跃回环 Bridge（127.0.0.1:<ATS_PORT> health=200）的同子网地址访问 ECONNREFUSED；配合 ST-014a 与 \`tests/ats114-loopback-binding.test.mjs\`；证据 \`${st014Rel}\`。诚实边界：对端不是第二台物理机箱，物理机箱形态未实测。`,
  '- 授权边界：项目所有者会话内授权（OWNER-SESSION-AUTHORIZATION，授权原文逐字归档）仅替代具名人工 attestation；realNameSignatures=0、reviewerSignature=""；历史风险豁免 STWAIVER-644fee218473 仍保留在审计账本。',
  '- 未闭环项：试点用户 UAT 未执行；真实外部 IdP/S3/生产多租户、Windows Authenticode 与 macOS/Linux 签名证书仍按所有者授权接受剩余风险，不伪造 PASS 或实名签字。',
  `- 直接环境证据：\`docs/evidence/ATS-114/st-matrix.json\`、\`${st013Rel}\`、\`${st014Rel}\`、\`docs/evidence/ATS-114/ST-OWNER-AUTHORIZATION.json\` 与 \`docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md\`。`,
  '',
] : waiver ? [
  '# ATS-116 · v0.1.1 版本封板判定',
  '',
  '- 判定：**按所有者风险豁免封板 / SEALED_BY_OWNER_WAIVER**（不签发实名人工出厂验收单）',
  `- 技术基线：ATS-114 ST-001~024 技术实测 ${pass.length}/${rows.length} PASS；ST-020 已由 GitHub Actions Linux/macOS 真实 Runner 闭环；ST-013（物理断网）、ST-014（同 LAN 他机）技术状态仍为 PENDING，物理环境未实测。`,
  `- 风险豁免依据：项目所有者会话内授权凭证 \`${waiver.authorizationId}\`（角色身份 \`OWNER-SESSION-AUTHORIZATION\`，授权原文 SHA-256 \`${waiver.triggerAuthorizationSha256}\`，会话 \`${waiver.conversationId}\`，授权时间 \`${waiver.authorizedAt}\`；前序两份含明确风险接受声明的授权原文 SHA-256 见 \`docs/evidence/ATS-114/ST-OWNER-WAIVER.json\`），按 WBS 验收标准「所有 P0 条件有证据或明确风险豁免」关闭剩余外部环境风险。`,
  '- 诚实边界：风险豁免不等于技术实测 PASS、不等于实名人工手写签字（realNameSignatures=0）、不等于试点用户 UAT 已执行；签名安装包、多平台代码签名证书与生产租户 UAT 仍按同一授权接受剩余风险。',
  '- 后续可升级路径：若取得物理断网机器或同 LAN 第二台物理主机，按 `docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md` 运行 `external-env-probe.mjs` 可将 ST-013/014 转为真实技术 PASS。',
  `- 直接环境证据：\`docs/evidence/ATS-114/st-matrix.json\`、\`docs/evidence/ATS-114/ST-OWNER-WAIVER.json\` 与 \`docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md\`。`,
  '',
] : [
  '# ATS-116 · v0.1.1 版本封板判定',
  '',
  '- 判定：**未封板 / NOT_SEALED**（不签发 v0.1.1 验收单）',
  `- 依据：ATS-114 ST-001~024 实测 ${pass.length}/${rows.length} PASS，ST-020 已由 GitHub Actions Linux/macOS 真实 Runner 闭环；阻断项 ST-013（物理断网）、ST-014（同 LAN 他机）仍为 PENDING；ATS-115 确定性发行包已实测，但不含签名安装包与 macOS/Linux 发行包。`,
  '- 纪律：按 WBS 验收标准「所有 P0 条件有证据或明确风险豁免；无虚假 ST PASS」，上述三项未取得外部授权环境证据且未获正式风险豁免，故如实记录未封板，不伪造 PASS 或验收签字。',
  '- 推进状态：具名外部环境探针、三份 FAIL 负控、回环绑定代码级测试、跨平台静态审计与 Linux/macOS CI 矩阵已就绪，可在授权环境取得真实证据；就绪不等于实测通过。',
  `- 直接环境证据：\`docs/evidence/ATS-114/st-matrix.json\`（Docker/WSL/OS 探测原文）与 \`docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md\`。`,
  '',
];
fs.writeFileSync(path.join(dir116, 'v011-seal-decision.md'), sealLines.join('\n'));

console.log(`ATS-114 blocker-recheck: ST rows=${rows.length} PASS=${pass.length} TECHNICAL_PENDING=${pending.map((r) => r.id).join(',') || 'none'}; ATS-116=${out.verdict}`);
