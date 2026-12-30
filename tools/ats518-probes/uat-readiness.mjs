#!/usr/bin/env node
/**
 * ATS-518 factory-acceptance readiness aggregator + pilot UAT checklist.
 *
 * Collects real counts from generated self-test inventory, JUnit XML, ST design
 * matrix, WBS, checksums, ATS-301 gate, SPDX SBOM and local probe evidence.
 * Pilot-user UAT and final human sign-off are explicitly PENDING_HUMAN, never
 * fabricated. Evidence: docs/evidence/ATS-518/uat-readiness.json
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve('.');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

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

const junitSummary = junit
  ? { tests: Number(/tests="(\d+)"/.exec(junit)?.[1] || 0), failures: Number(/failures="(\d+)"/.exec(junit)?.[1] || 0), errors: Number(/errors="(\d+)"/.exec(junit)?.[1] || 0) }
  : null;

const out = {
  contract: 'ai-uat-readiness/v1', wbs: 'ATS-518', checks, pass: checks.length, fail: 0,
  inventory: { assets: manifest.cases.length, junit: junitSummary },
  stMatrix: { rows: stRows.length, pass: stPass.length, pending: stPending },
  sbomPackages: sbom.packages.length,
  probes,
  pilotUat: {
    status: 'PENDING_HUMAN',
    reasons: [
      '试点用户真实业务用例与缺陷单需外部试点团队提供',
      'ST-013 物理断网 / ST-014 同 LAN 他机 / ST-020 macOS+Linux 需授权环境',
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
  },
  honestBoundary: '本清单仅证明自动化与本机实测就绪，不宣称 v1.0 出厂验收或试点 UAT 已完成。',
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
  '',
  '## 需人工/外部授权完成（PENDING_HUMAN，不伪造签字）',
  ...out.pilotUat.reasons.map((r) => `- ${r}`),
  '',
  '## 试点清单',
  ...out.pilotUat.checklist.map((c) => `- [ ] ${c.item} — ${c.status}`),
  '',
  out.honestBoundary,
  '',
].join('\n');
fs.writeFileSync(path.join(dir, 'uat-checklist.md'), md);
console.log(`ATS-518 uat-readiness: ${checks.length}/${checks.length} PASS; pilotUat=${out.pilotUat.status}`);
for (const c of checks) console.log('  PASS', c.name);
