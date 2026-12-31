#!/usr/bin/env node
/**
 * ATS-114/116 honest blocker recheck: aggregate ST-001~024 verdicts from the
 * ST design matrix and record direct host evidence for the 3 remaining PENDING
 * items plus Docker/WSL status. Never converts a blocked ST into PASS.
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
assert.equal(pass.length, 21, 'ST PASS count drift');
assert.deepEqual(pending.map((r) => r.id).sort(), ['ST-013', 'ST-014', 'ST-020']);

const cmd = (bin, args) => {
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 15000, windowsHide: true });
  return { code: r.status, stdout: (r.stdout || '').trim().slice(0, 600), stderr: (r.stderr || '').trim().slice(0, 600) };
};
const docker = cmd('docker', ['info', '--format', '{{.ServerVersion}}']);
const wsl = cmd('wsl.exe', ['-l', '-v', '--all']);
const platform = process.platform;
const osRelease = cmd('cmd.exe', ['/c', 'ver']);

const lanIpv4 = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
  (list || []).filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => ({ interface: name, address: a.address })));
const out = {
  contract: 'ai-test-self-suite/v1', wbs: 'ATS-114',
  rows: rows.length, pass: pass.length, pending: pending.map((r) => r.id),
  blockers: {
    'ST-013': {
      title: '物理断网', status: 'PENDING',
      reason: 'ST-013a 非回环硬阻断仿真已 PASS；物理断开网络适配器/线缆需授权物理环境',
      externalProbe: 'node tools/ats114-probes/external-env-probe.mjs --case ST-013 --attested-by <真实姓名> --physical-offline',
    },
    'ST-014': {
      title: '同 LAN 他机远程访问拒绝', status: 'PENDING',
      reason: 'ST-014a 本机非回环地址已 PASS；ST-014 跨主机探针与回环绑定代码级测试已就绪；同 LAN 第二台物理主机需授权环境',
      externalProbe: 'node tools/ats114-probes/external-env-probe.mjs --case ST-014 --attested-by <真实姓名> --bridge-host <可解析主机名> --target <LAN_IP>',
    },
    'ST-020': {
      title: '三 OS 便携 UI', status: 'PENDING',
      reason: `当前实机 ${platform}；静态可移植性审计 CLEAN；Linux/macOS 实机与外部 runner 证据尚未归档`,
      externalProbe: 'node tools/ats114-probes/external-env-probe.mjs --case ST-020  (Linux/macOS) 或 .github/workflows/ats114-cross-os.yml',
    },
  },
  externalVerificationKit: {
    status: 'READY_NOT_EXECUTED_IN_AUTHORIZED_ENV',
    probe: 'tools/ats114-probes/external-env-probe.mjs',
    runbook: 'docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md',
    crossOsWorkflow: '.github/workflows/ats114-cross-os.yml',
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
  verdict: 'NOT_SEALED',
  honestBoundary: '按验收口径「阻断项为零」，ATS-114 未满足；21/24 PASS 如实保留，外部环境探针与 CI 矩阵只是就绪，不把 PENDING 改写为 PASS。',
};
const dir114 = path.join(root, 'docs/evidence/ATS-114');
fs.mkdirSync(dir114, { recursive: true });
fs.writeFileSync(path.join(dir114, 'st-matrix.json'), JSON.stringify(out, null, 2) + '\n');

const dir116 = path.join(root, 'docs/evidence/ATS-116');
fs.mkdirSync(dir116, { recursive: true });
fs.writeFileSync(path.join(dir116, 'v011-seal-decision.md'), [
  '# ATS-116 · v0.1.1 版本封板判定',
  '',
  '- 判定：**未封板 / NOT_SEALED**（不签发 v0.1.1 验收单）',
  '- 依据：ATS-114 ST-001~024 实测 21/24 PASS，阻断项 ST-013（物理断网）、ST-014（同 LAN 他机）、ST-020（macOS/Linux）仍为 PENDING；ATS-115 确定性发行包已实测，但不含签名安装包与 macOS/Linux 发行包。',
  '- 纪律：按 WBS 验收标准「所有 P0 条件有证据或明确风险豁免；无虚假 ST PASS」，上述三项未取得外部授权环境证据且未获正式风险豁免，故如实记录未封板，不伪造 PASS 或验收签字。',
  '- 推进状态：具名外部环境探针、三份 FAIL 负控、回环绑定代码级测试、跨平台静态审计与 Linux/macOS CI 矩阵已就绪，可在授权环境取得真实证据；就绪不等于实测通过。',
  `- 直接环境证据：\`docs/evidence/ATS-114/st-matrix.json\`（Docker/WSL/OS 探测原文）与 \`docs/evidence/ATS-114/EXTERNAL-ST-RUNBOOK.md\`。`,
  '',
].join('\n'));

console.log(`ATS-114 blocker-recheck: ST rows=${rows.length} PASS=${pass.length} PENDING=${pending.map((r) => r.id).join(',')}; ATS-116=NOT_SEALED`);
