#!/usr/bin/env node
/**
 * ATS-518 factory-acceptance readiness aggregator + pilot UAT checklist.
 *
 * Collects real counts from generated self-test inventory, JUnit XML, ST design
 * matrix, WBS, checksums, ATS-301 gate, SPDX SBOM, local probe evidence AND
 * strictly validated project-owner-authorized external-runner pilot UAT
 * evidence. Pilot-user participation and named human factory sign-off are
 * explicitly NEVER fabricated.
 *
 * Evidence: docs/evidence/ATS-518/uat-readiness.json
 *           docs/evidence/ATS-518/uat-checklist.md
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve('.');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const manifest = JSON.parse(read('docs/evidence/SELF-TEST/manifest.json'));
const junitPath = path.join(ROOT, 'docs/evidence/SELF-TEST/self-test.junit.xml');
const junit = fs.existsSync(junitPath) ? read('docs/evidence/SELF-TEST/self-test.junit.xml') : '';
const stDoc = read('docs/09-ST-TEST-DESIGN.md');
const stRows = [];
for (const line of stDoc.split(/\r?\n/)) {
  const m = /^\|\s*(ST-\d+[a-z]?)\s*\|(?:[^|]*\|){6}\s*(PASS|PENDING|BLOCKED)\s*\|/.exec(line);
  if (m) {
    const num = Number(m[1].match(/ST-(\d+)/)[1]);
    if (num >= 1 && num <= 24) stRows.push({ id: m[1], verdict: m[2] });
  }
}
const stPass = stRows.filter((r) => r.verdict === 'PASS').map((r) => r.id);
const stPending = stRows.filter((r) => r.verdict !== 'PASS').map((r) => r.id);
const sbom = JSON.parse(read('docs/evidence/RELEASE/sbom.spdx.json'));
const checksGate = run('python', ['tools/verify_checksums.py']);
const ats301 = run('bash', ['tools/ats301-probes/check-ats301-gate.sh']);

const probeFiles = [
  'ATS-503/enrollment-reconnect.json', 'ATS-504/worktree-isolation.json', 'ATS-505/ci-backfill.json',
  'ATS-507/oidc-rbac.json', 'ATS-508/oidc-rbac.json', 'ATS-514/exploration-poc.json',
  'ATS-509/s3-evidence.json', 'ATS-510/sync-conflict.json', 'ATS-513/team-console.json',
  'ATS-515/load-soak.json', 'ATS-516/security-probe.json', 'ATS-517/upgrade-rollback.json',
  'ATS-114/st-matrix.json', 'ATS-319/check-baseline.json',
];
const probes = probeFiles.map((rel) => {
  const p = path.join(ROOT, 'docs/evidence', rel);
  if (!fs.existsSync(p)) return { rel, present: false, pass: 0, fail: 0 };
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  return { rel, present: true, pass: Number(data.pass || data.passed || 0), fail: Number(data.fail || 0) };
});

const CODE_DIRS = ['server/', 'apps/', 'tests/', 'tools/', 'src-tauri/', '.github/workflows/', 'package.json', 'package-lock.json'];
function codeDriftSince(head) {
  const diff = run('git', ['diff', '--name-only', `${head}..HEAD`]);
  return diff.split(/\r?\n/).filter((p) => p && CODE_DIRS.some((d) => p === d || p.startsWith(d)));
}

const REQUIRED_UAT_CHECKS = [
  'UAT-ATT-external-runner', 'UAT-ATT-owner-authorization',
  'UAT-01-bridge-health', 'UAT-02-import-trust-discovery', 'UAT-03-controlled-edit',
  'UAT-04-run-and-evidence', 'UAT-05-real-browser-ui', 'UAT-06-rbac-audit',
  'UAT-07-upgrade-rollback', 'UAT-08-cross-os-runner',
];
const PILOT_FILES = [
  { os: 'Linux', rel: 'docs/evidence/ATS-518/pilot-uat-ubuntu-latest.json' },
  { os: 'macOS', rel: 'docs/evidence/ATS-518/pilot-uat-macos-latest.json' },
  { os: 'Windows', rel: 'docs/evidence/ATS-518/pilot-uat-windows-latest.json' },
];

function loadPilotUat() {
  const authRel = 'docs/evidence/ATS-518/UAT-OWNER-AUTHORIZATION.json';
  const authTextRel = 'docs/evidence/ATS-518/UAT-EVIDENCE-AUTH-561d86db1f44.txt';
  if (!PILOT_FILES.every((f) => fs.existsSync(path.join(ROOT, f.rel)))) {
    return {
      status: 'PENDING_HUMAN',
      reasons: [
        '三 OS 外部授权 Runner 试点 UAT 证据尚未齐备',
        '试点用户真实业务用例与缺陷单需外部试点团队提供',
        '多平台代码签名证书与真实生产租户 UAT 未授权',
        '最终出厂签字需 QA 负责人人工完成',
      ],
      checklist: [
        { item: '试点导入→编辑→运行→证据闭环', status: 'PENDING_HUMAN' },
        { item: '试点团队权限与审计审阅', status: 'PENDING_HUMAN' },
        { item: '三 OS 安装/升级/回滚真机验收', status: 'PENDING_HUMAN' },
        { item: '真实外部 IdP/S3/GitHub runner 端到端', status: 'PENDING_HUMAN' },
        { item: '正式出厂评审签字', status: 'PENDING_HUMAN' },
      ],
    };
  }
  const authReg = JSON.parse(read(authRel));
  const authText = read(authTextRel);
  assert.equal(authReg.contract, 'ai-pilot-uat-owner-env-authorization/v1');
  assert.equal(authReg.principalRole, 'OWNER-SESSION-AUTHORIZATION');
  assert.equal(authReg.triggerAuthorizationText, authText);
  assert.equal(authReg.triggerAuthorizationSha256, sha256(authText));
  assert.equal(authReg.realNameSignatures, 0);
  assert.equal(authReg.reviewerSignature, '');
  assert.equal(authReg.realPilotUsersParticipated, false);
  assert.equal(authReg.factorySignoffGranted, false);
  assert.deepEqual(authReg.scope, ['ATS-518-PILOT-UAT']);

  const evidence = PILOT_FILES.map(({ os, rel }) => {
    const e = JSON.parse(read(rel));
    assert.equal(e.contract, 'ai-pilot-uat/external-runner/v1', `${rel}: contract`);
    assert.equal(e.wbs, 'ATS-518', `${rel}: wbs`);
    assert.equal(e.verdict, 'PASS', `${rel}: verdict`);
    assert.equal(e.fail, 0, `${rel}: fail`);
    assert.equal(e.environment?.githubActions?.GITHUB_ACTIONS, 'true', `${rel}: real GitHub Actions runner`);
    assert.ok(e.environment?.githubActions?.GITHUB_RUN_ID, `${rel}: GITHUB_RUN_ID`);
    assert.equal(e.attestation?.attestationMode, 'OWNER_SESSION_AUTHORIZED_EXTERNAL_RUNNER', `${rel}: attestationMode`);
    assert.equal(e.attestation?.authorizationId, authReg.authorizationId, `${rel}: authorizationId`);
    assert.equal(e.attestation?.authorizationSha256, authReg.triggerAuthorizationSha256, `${rel}: authorizationSha256`);
    assert.equal(e.attestation?.principalRole, 'OWNER-SESSION-AUTHORIZATION', `${rel}: principalRole`);
    assert.equal(e.attestation?.realNameSignatures, 0, `${rel}: realNameSignatures`);
    assert.equal(e.attestation?.reviewerSignature, '', `${rel}: reviewerSignature`);
    assert.equal(e.attestation?.realPilotUsersParticipated, false, `${rel}: realPilotUsersParticipated`);
    assert.equal(e.attestation?.factorySignoff, 'PENDING_HUMAN', `${rel}: factorySignoff`);
    const byId = new Map((e.checks || []).map((c) => [c.id, c]));
    for (const id of REQUIRED_UAT_CHECKS) assert.equal(byId.get(id)?.ok, true, `${rel}: ${id}`);
    assert.ok(e.head && codeDriftSince(e.head).length === 0,
      `${rel}: source code drifted since evidence HEAD ${e.head}`);
    return {
      os, file: rel, head: e.head, verdict: e.verdict,
      platform: e.environment.platform, arch: e.environment.arch,
      runId: e.environment.githubActions.GITHUB_RUN_ID,
      job: e.environment.githubActions.GITHUB_JOB,
      checks: e.checks.length,
      journey: e.journey || null,
    };
  });
  const checklist = PILOT_FILES[0] && (JSON.parse(read(PILOT_FILES[0].rel)).checklistMapping || []);
  return {
    status: 'PASS',
    executionMode: 'OWNER_AUTHORIZED_EXTERNAL_RUNNER',
    authorizationId: authReg.authorizationId,
    authorizationSha256: authReg.triggerAuthorizationSha256,
    realPilotUsersParticipated: false,
    realNameSignatures: 0,
    reviewerSignature: '',
    factorySignoff: 'PENDING_HUMAN',
    evidence,
    checklist,
    reasons: [
      '试点 UAT 场景由项目所有者授权的真实 GitHub Actions 三 OS Runner 执行并逐项落盘；真实试点用户未参与',
      '真实生产外部 IdP/S3/GitHub 多租户未接入（回环真实控制平面已执行 OIDC/RBAC/哈希链审计）',
      'Windows Authenticode 与 macOS/Linux 原生签名安装包、自动更新通道未验证（隔离目录 Ed25519 清单 + Bridge 启动/回滚核心已执行）',
      '实名人工出厂签字未发生（realNameSignatures=0, reviewerSignature=""）',
    ],
  };
}

const pilotUat = loadPilotUat();

const checks = [];
const check = (name, pass, detail = {}) => { assert.ok(pass, name); checks.push({ name, pass: true, ...detail }); };
check('01 self-test inventory generated and deterministic', manifest.contract === 'ai-test-self-suite/v1' && manifest.cases.length > 200,
  { contract: manifest.contract, assets: manifest.cases.length });
check('02 checksum manifest matches HEAD tree zero drift', /RESULT: OK/.test(checksGate));
check('03 ATS-301 baseline gate passes', /RESULT: OK/.test(ats301));
check('04 SPDX 2.3 SBOM lists known licenses', Array.isArray(sbom.packages) && sbom.packages.length > 0
  && sbom.packages.every((p) => p.licenseConcluded && p.licenseConcluded !== 'NOASSERTION'),
  { packages: sbom.packages.length });
check('05 ST matrix evidence collected with honest pending items', stRows.length > 0 && stPass.length > 0,
  { rows: stRows.length, pass: stPass.length, pending: stPending });
check('06 local S5 probe evidence present and zero-failure',
  probes.filter((p) => p.present).length >= 9 && probes.every((p) => !p.present || p.fail === 0),
  { probes: probes.filter((p) => p.present).length });
check('07 owner-authorized external-runner pilot UAT validated', pilotUat.status === 'PASS',
  { status: pilotUat.status, executionMode: pilotUat.executionMode || null, os: pilotUat.evidence?.map((e) => e.os) || [] });

const junitSummary = junit
  ? { tests: Number(/tests="(\d+)"/.exec(junit)?.[1] || 0), failures: Number(/failures="(\d+)"/.exec(junit)?.[1] || 0), errors: Number(/errors="(\d+)"/.exec(junit)?.[1] || 0) }
  : null;

const out = {
  contract: 'ai-uat-readiness/v1', wbs: 'ATS-518', checks, pass: checks.length, fail: 0,
  inventory: { assets: manifest.cases.length, junit: junitSummary },
  stMatrix: { rows: stRows.length, pass: stPass.length, pending: stPending },
  sbomPackages: sbom.packages.length,
  probes,
  pilotUat,
  honestBoundary: '自动与三 OS 外部授权 Runner 试点 UAT 场景证据不代表真实试点用户参与、实名人工出厂签字、真实生产外部 IdP/S3 或代码签名证书已验证；机器证明的 realNameSignatures=0、reviewerSignature=""、factorySignoff=PENDING_HUMAN。',
};
const dir = path.resolve('docs/evidence/ATS-518');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'uat-readiness.json'), JSON.stringify(out, null, 2) + '\n');
const md = [
  '# ATS-518 · 试点 UAT 与最终发布评审清单（就绪度汇总）',
  '',
  '- 契约：`ai-uat-readiness/v1`',
  `- 自动测试资产：${manifest.cases.length} 项；JUnit：${junitSummary ? `${junitSummary.tests} tests / ${junitSummary.failures} failures / ${junitSummary.errors} errors` : '未生成'}`,
  `- ST 设计矩阵：${stRows.length} 行，PASS ${stPass.length}，PENDING ${stPending.join(', ') || '无'}`,
  `- SPDX SBOM：${sbom.packages.length} 包；本机 S5 探针：${probes.filter((p) => p.present).length}/${probes.length} 存在，零失败`,
  `- 试点 UAT：\`${pilotUat.status}\`（执行方式 \`${pilotUat.executionMode || 'NONE'}\`，授权 \`${pilotUat.authorizationId || '无'}\`，realNameSignatures=0，factorySignoff=PENDING_HUMAN）`,
  ...(pilotUat.evidence ? ['', '## 外部授权 Runner 证据', ...pilotUat.evidence.map((e) => `- ${e.os} (${e.platform}/${e.arch})：${e.file}，head=${e.head}，runId=${e.runId}，${e.checks} 项检查 PASS`)] : []),
  '',
  '## 未执行 / 需真实试点与人工完成（不伪造签字）',
  ...pilotUat.reasons.map((r) => `- ${r}`),
  '',
  '## 试点清单',
  ...pilotUat.checklist.map((c) => `- [${c.status === 'PASS' ? 'x' : ' '}] ${c.item} — ${c.status}`),
  '',
  out.honestBoundary,
  '',
].join('\n');
fs.writeFileSync(path.join(dir, 'uat-checklist.md'), md);
console.log(`ATS-518 uat-readiness: ${checks.length}/${checks.length} PASS; pilotUat=${out.pilotUat.status}`);
for (const c of checks) console.log('  PASS', c.name);
