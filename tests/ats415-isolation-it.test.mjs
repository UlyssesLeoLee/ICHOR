/**
 * ATS-415 IT：真实只读宿主能力探测 + os.tmpdir() 注入隔离 runner 真实受控命令
 * + 真实 HTTP（freePort() + ATS_DATA_DIR + ATS_PORT，无硬编码端口）。
 *
 * 文档口径：默认端口（ATS_PORT）。本泳道不改 server/index.mjs，
 * 因此在 IT 中以 http.createServer(createIsolationPolicyHandler(...)) 测真实 HTTP。
 * 绝不启动 Docker 守护进程，绝不调用 wsl.exe。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { freePort } from './helpers/free-port.mjs';
import { probeHostCapabilities } from '../tools/ats415-probes/host-capabilities.mjs';
import {
  classifyProjectTrust, containsAbsolutePath, createIsolationPolicyHandler,
  executeWithIsolation, planIsolation,
} from '../server/ai/isolation/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CANARY = 'C:\\ats415-it-canary\\never-echo-this\\workspace';
const REMOTE = 'https://github.com/UlyssesLeoLee/ICHOR.git';
const VERIFIED_DOCKER = {
  local: { available: true, allowed: true },
  isolation: {
    kind: 'docker', available: true, verified: true,
    imagePolicy: { nonPrivileged: true, readOnly: true },
  },
};
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** 在 os.tmpdir() 的隔离沙箱里跑真实受控 node 命令，产物只留在沙箱内。 */
function makeSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats415-it-sandbox-'));
  const artifact = path.join(dir, 'isolated-artifact.txt');
  const runner = () => {
    const script = [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      `const target = path.join(process.cwd(), 'isolated-artifact.txt');`,
      "fs.writeFileSync(target, 'ats415-controlled-command:' + process.pid, 'utf8');",
      "process.stdout.write('controlled command completed');",
    ].join('\n');
    const r = spawnSync(process.execPath, ['-e', script], {
      cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 15000,
    });
    const content = r.status === 0 ? fs.readFileSync(artifact, 'utf8') : '';
    const digest = content ? sha(content) : sha(`exit:${r.status}`);
    return {
      ok: r.status === 0,
      digest,
      evidenceRefs: [
        { kind: 'check', label: 'controlled-command.exit', value: String(r.status), source: 'injected-isolated-runner' },
        { kind: 'digest', label: 'artifact.sha256', value: digest.slice(0, 24), source: 'injected-isolated-runner' },
      ],
    };
  };
  return { dir, artifact, runner };
}

async function withServer(handler, fn) {
  const port = await freePort();
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).then((handled) => {
      if (!handled) { res.writeHead(404); res.end(); }
    }).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('IT-01 real read-only host capability probe: non-trusted projects block', () => {
  const caps = probeHostCapabilities();
  assert.equal(caps.readOnly, true);
  assert.deepEqual(caps.invokedCommands, []);
  assert.equal(caps.host.wslInvoked, false, 'wsl.exe must never be invoked');
  assert.ok(caps.isolation.diagnostics.includes('daemonUnavailable'), 'daemonUnavailable must be recorded');
  if (process.platform === 'win32') {
    assert.ok(caps.isolation.diagnostics.includes('wslBlockedByPolicy'), 'wslBlockedByPolicy must be recorded');
  }
  assert.equal(caps.isolation.verified, false, 'real host isolation must not be claimed verified');

  const classified = classifyProjectTrust({
    path: CANARY, declaredTrust: 'untrusted', source: 'local-trusted', dirty: false, gitRemote: REMOTE,
  });
  assert.equal(classified.trust, 'untrusted');
  assert.equal(containsAbsolutePath(JSON.stringify(classified)), false);

  for (const trust of ['untrusted', 'unknown']) {
    const plan = planIsolation({ trust, capabilities: caps });
    assert.equal(plan.decision, 'block', `${trust} must block under current host capabilities`);
    assert.equal(plan.executionAllowed, false);
    assert.equal(plan.errorCode, 'ISOLATION_REQUIRED_UNAVAILABLE');
  }
  const trusted = planIsolation({ trust: 'trusted', capabilities: caps });
  assert.equal(trusted.decision, 'allow-local');
  assert.equal(trusted.executionAllowed, true);
});

test('IT-02 injected isolated runner executes a real controlled command in os.tmpdir()', async () => {
  const sandbox = makeSandbox();
  const before = Date.now();
  try {
    const host = probeHostCapabilities();
    const blocked = planIsolation({ trust: 'untrusted', capabilities: host });
    assert.equal(blocked.decision, 'block');

    // 注入已验证隔离能力后，非可信项目仅经注入 runner 在隔离环境执行。
    const plan = planIsolation({ trust: 'untrusted', capabilities: VERIFIED_DOCKER });
    assert.equal(plan.decision, 'require-isolation');
    assert.equal(plan.isolationKind, 'docker');
    const result = await executeWithIsolation(plan, { runner: sandbox.runner, actor: 'it-actor' });
    assert.equal(result.ok, true);
    assert.equal(result.decision, 'require-isolation');
    assert.equal(result.planDigest, plan.digest);
    assert.equal(fs.existsSync(sandbox.artifact), true, 'controlled command must have run in the sandbox');
    const content = fs.readFileSync(sandbox.artifact, 'utf8');
    assert.ok(content.startsWith('ats415-controlled-command:'));
    assert.equal(result.outcomeDigest, sha(content));
    assert.equal(result.evidenceRefs.length, 2);
    assert.equal(containsAbsolutePath(JSON.stringify(result)), false);

    // 主工作区没有产生任何受控命令产物
    assert.equal(fs.existsSync(path.join(ROOT, 'isolated-artifact.txt')), false);
    assert.ok(sandbox.dir.startsWith(os.tmpdir()));
    assert.ok(Date.now() >= before);
  } finally {
    fs.rmSync(sandbox.dir, { recursive: true, force: true });
  }
});

test('IT-03 real HTTP: default port (ATS_PORT), redacted responses and injected runner', async () => {
  const savedDataDir = process.env.ATS_DATA_DIR;
  const savedPort = process.env.ATS_PORT;
  const sandbox = makeSandbox();
  const port = await freePort();
  process.env.ATS_DATA_DIR = path.join(os.tmpdir(), `ats415-it-data-${process.pid}`);
  process.env.ATS_PORT = String(port);
  const host = probeHostCapabilities();
  const handler = createIsolationPolicyHandler({
    probe: () => host,
    runners: { docker: sandbox.runner },
  });
  try {
    await withServer(handler, async (base) => {
      const post = (p, body) => fetch(`${base}${p}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });

      const contractRes = await fetch(`${base}/api/isolation/contract`);
      assert.equal(contractRes.status, 200);
      const contractText = await contractRes.text();
      assert.equal(JSON.parse(contractText).contract, 'ai-isolation-policy/v1');
      assert.equal(containsAbsolutePath(contractText), false);

      const classifyRes = await post('/api/isolation/classify', {
        path: CANARY, declaredTrust: 'untrusted', source: 'local-trusted', dirty: false, gitRemote: REMOTE,
      });
      assert.equal(classifyRes.status, 200);
      const classifyText = await classifyRes.text();
      assert.equal(JSON.parse(classifyText).trust, 'untrusted');
      assert.equal(classifyText.includes('ats415-it-canary'), false);

      // 真实宿主能力下非可信项目 plan 为 block
      const planRes = await post('/api/isolation/plan', { trust: 'untrusted' });
      assert.equal(planRes.status, 200);
      assert.equal((await planRes.json()).decision, 'block');
      const blockedExec = await post('/api/isolation/execute', { trust: 'untrusted' });
      assert.equal(blockedExec.status, 403);
      assert.equal((await blockedExec.json()).error, 'ISOLATION_REQUIRED_UNAVAILABLE');

      // 注入已验证能力后仅经注入 runner 执行，产物落在 os.tmpdir()
      const verifiedPlan = await post('/api/isolation/plan', {
        trust: 'untrusted', capabilities: VERIFIED_DOCKER,
      });
      assert.equal((await verifiedPlan.json()).decision, 'require-isolation');
      const execRes = await post('/api/isolation/execute', {
        trust: 'untrusted', capabilities: VERIFIED_DOCKER, actor: 'http-it',
      });
      assert.equal(execRes.status, 200);
      const execText = await execRes.text();
      const outcome = JSON.parse(execText);
      assert.equal(outcome.ok, true);
      assert.equal(outcome.decision, 'require-isolation');
      assert.equal(outcome.outcomeDigest, sha(fs.readFileSync(sandbox.artifact, 'utf8')));
      assert.equal(containsAbsolutePath(execText), false);
      assert.equal(execText.includes(sandbox.dir), false);

      for (const route of ['/api/isolation/bypass', '/api/isolation/force-local']) {
        const r = await post(route, {});
        assert.equal(r.status, 403);
        assert.deepEqual(await r.json(), { error: 'ISOLATION_POLICY_BYPASS_FORBIDDEN' });
      }
      const wrongMethod = await fetch(`${base}/api/isolation/contract`, { method: 'POST' });
      assert.equal(wrongMethod.status, 405);
      assert.equal((await wrongMethod.json()).error, 'METHOD_NOT_ALLOWED');
      const missing = await fetch(`${base}/api/isolation/unknown`);
      assert.equal(missing.status, 404);
      assert.equal((await missing.json()).error, 'NOT_FOUND');

      const exploding = createIsolationPolicyHandler({
        probe: () => { throw new Error(`internal path ${CANARY}`); },
        runners: {},
      });
      await withServer(exploding, async (base2) => {
        const r = await fetch(`${base2}/api/isolation/plan`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
        });
        assert.equal(r.status, 500);
        const text = await r.text();
        assert.deepEqual(JSON.parse(text), { error: 'ISOLATION_POLICY_INTERNAL_ERROR' });
        assert.equal(text.includes('ats415-it-canary'), false);
      });
    });
  } finally {
    if (savedDataDir === undefined) delete process.env.ATS_DATA_DIR;
    else process.env.ATS_DATA_DIR = savedDataDir;
    if (savedPort === undefined) delete process.env.ATS_PORT;
    else process.env.ATS_PORT = savedPort;
    fs.rmSync(sandbox.dir, { recursive: true, force: true });
  }
});

test('IT-04 static guard: clean core passes, injected local exec turns DEFECT', () => {
  const guard = path.join(ROOT, 'tools', 'ats415-probes', 'no-local-exec.mjs');
  const clean = spawnSync(process.execPath, [guard], { encoding: 'utf8', timeout: 30000 });
  assert.equal(clean.status, 0, `clean guard failed: ${clean.stdout}\n${clean.stderr}`);
  assert.ok(clean.stdout.includes('POSITIVE_EXIT 0'));
  const injected = spawnSync(process.execPath, [guard, '--inject'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(injected.status, 1, `'--inject' must turn the guard red: ${injected.stdout}\n${injected.stderr}`);
  assert.ok(injected.stdout.includes('INJECT_EXIT 1'));
  assert.ok(injected.stdout.includes('git commit'));
});
