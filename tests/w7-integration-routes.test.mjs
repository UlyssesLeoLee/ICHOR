/**
 * W7 integration regression -- the ATS-409 + ATS-416 wiring added by the
 * integrator after the two parallel lanes merged (docs/69 §4):
 *
 *   /api/assertion-guard/*  (weakened-assertion detection, high-risk review)
 *   /api/quality-gate/*     (lint -> typecheck -> controlled-retest, no force pass)
 *
 * Real Bridge IT: freePort() + ATS_DATA_DIR isolation + ATS_PORT. No
 * hardcoded port literals. The Bridge mounts the quality-gate handler with
 * NO injected command runners: a real HTTP run request must honestly return
 * QUALITY_GATE_STEP_UNAVAILABLE rather than pretending a check passed.
 * The lanes' own suites remain the authority for injected-runner behaviour.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

import { freePort } from './helpers/free-port.mjs';
import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator, writeDraft } from '../server/ai/generator.mjs';
import { createWorktreeService } from '../server/ai/worktree/candidate.mjs';
import { buildDiffReview, reviewDigest } from '../server/ai/diff-review/index.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'w7-routes-'));
const port = await freePort();
let cp, token, review, session, sessionId, decision, gateId, serverStderr = '';
let fixtureRepo, fixtureDir, service, worktreeResult;

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

async function ready() {
  for (let i = 0; i < 400; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('server did not boot');
}
async function api(endpoint, method = 'GET', payload, withToken = true) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}` + endpoint, {
        method,
        headers: { ...(withToken ? { 'X-ATS-Token': token } : {}), 'Content-Type': 'application/json' },
        body: payload ? JSON.stringify(payload) : undefined,
      });
      return [r.status, await r.json()];
    } catch (e) {
      last = e;
      if (!['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(e?.cause?.code)) break;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  throw new Error(`fetch ${method} ${endpoint} failed: ${last?.cause?.code ?? last?.cause?.message ?? last?.message}; server stderr: ${serverStderr.slice(-600)}`, { cause: last });
}
const noLeak = (body) => {
  const text = JSON.stringify(body);
  assert.equal(text.includes(data), false, `response leaked the data dir: ${text}`);
  assert.equal(text.includes(root), false, `response leaked the repo root: ${text}`);
  assert.equal(text.includes(fixtureRepo), false, `response leaked the fixture repo: ${text}`);
};

test('IT-W7-SETUP: bridge boots with the wired ATS-409/416 routes', async () => {
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  cp.stderr.on('data', (chunk) => { serverStderr += String(chunk); });
  await ready();
  token = (await api('/api/session'))[1].token;
  assert.ok(token);

  // Build a REAL ATS-405 -> ATS-406 -> ATS-407 chain in an isolated repo.
  fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w7-fixture-'));
  fixtureRepo = path.join(fixtureDir, 'repo');
  const candidates = path.join(fixtureDir, 'candidates');
  const worktrees = path.join(fixtureDir, 'worktrees');
  fs.mkdirSync(fixtureRepo); fs.mkdirSync(candidates); fs.mkdirSync(worktrees);
  git(fixtureRepo, ['init', '-q']);
  fs.writeFileSync(path.join(fixtureRepo, 'README.md'), '# fixture\n');
  git(fixtureRepo, ['add', '.']);
  git(fixtureRepo, ['-c', 'user.name=ATS-416', '-c', 'user.email=ats416@local', 'commit', '-q', '-m', 'base']);
  const requirements = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
  const { intent } = await createPlanner().plan({ requirements });
  const { draft } = await createGenerator().generate({ intent, requirements });
  const written = writeDraft(draft, { candidateDir: candidates });
  service = createWorktreeService({ repoRoot: fixtureRepo, candidateRoot: candidates, worktreeRoot: worktrees });
  worktreeResult = await service.create({ draftPath: written.path });
  review = buildDiffReview({ worktreeResult, tests: [{ uid: 'TC-REQ-1', title: '昵称长度边界', tags: ['@REQ-1'] }] });

  // Real ATS-408 human approval via Bridge HTTP.
  const [sStatus, sBody] = await api('/api/approval-loop/sessions', 'POST', {
    review, approvers: ['reviewer-1'], producedBy: 'generator-1',
  });
  assert.equal(sStatus, 201);
  sessionId = sBody.sessionId;
  const [aStatus, aBody] = await api(`/api/approval-loop/sessions/${sessionId}/approve`, 'POST', {
    approver: 'reviewer-1', reviewDigest: review.digest, reason: '人工逐文件审查通过',
  });
  assert.equal(aStatus, 200);
  session = aBody;
});

test('IT-W7-01: quality-gate and assertion-guard routes sit behind the session gate', async () => {
  for (const endpoint of ['/api/assertion-guard/contract', '/api/quality-gate/contract', '/api/quality-gate/merge', '/api/assertion-guard/auto-merge']) {
    const [status, body] = await api(endpoint, 'GET', undefined, false);
    assert.equal(status, 401);
    assert.equal(body.error, 'INVALID_SESSION');
  }
});

test('IT-W7-02: both contracts are wired and declare human-only / no-auto-merge', async () => {
  const [agStatus, agBody] = await api('/api/assertion-guard/contract');
  assert.equal(agStatus, 200);
  assert.equal(agBody.contract, 'ai-assertion-guard/v1');
  assert.ok(agBody.errorCodes.includes('ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN'));
  noLeak(agBody);

  const [qgStatus, qgBody] = await api('/api/quality-gate/contract');
  assert.equal(qgStatus, 200);
  assert.equal(qgBody.contract, 'ai-quality-gate/v1');
  assert.ok(qgBody.errorCodes.includes('QUALITY_GATE_MERGE_FORBIDDEN'));
  noLeak(qgBody);
});

test('IT-W7-03: forced pass and auto-merge routes are always 403', async () => {
  const cases = [
    ['/api/quality-gate/merge', 'POST', 'QUALITY_GATE_MERGE_FORBIDDEN'],
    ['/api/assertion-guard/auto-merge', 'POST', 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN'],
    ['/api/assertion-guard/auto-commit', 'POST', 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN'],
  ];
  for (const [endpoint, method, expected] of cases) {
    const [status, body] = await api(endpoint, method, {});
    assert.equal(status, 403);
    assert.equal(body.error, expected);
    noLeak(body);
  }
});

test('IT-W7-04: real ATS-407 review produces a deterministic assertion decision', async () => {
  const [status, body] = await api('/api/assertion-guard/analyze', 'POST', { review });
  assert.equal(status, 200);
  assert.equal(body.contract, 'ai-assertion-guard/v1');
  assert.equal(body.reviewDigest, review.digest);
  assert.equal(body.autoMergeForbidden, true);
  assert.equal(body.digest.length, 64);
  assert.equal(typeof body.weakened, 'boolean');
  assert.equal(typeof body.requiresHighRiskReview, 'boolean');
  assert.ok(Array.isArray(body.findings));
  decision = body;
  noLeak(body);
});

test('IT-W7-05: real ATS-408 approval + ATS-416 decision create a blocked quality gate', async () => {
  const [status, body] = await api('/api/quality-gate/gates', 'POST', {
    session, review, assertionDecision: decision,
  });
  assert.ok([200, 201].includes(status), `expected 200/201, got ${status}: ${JSON.stringify(body)}`);
  assert.match(body.gateId || body.id || '', /^qg_[0-9a-f]{24}$/);
  assert.equal(body.status, 'blocked');
  assert.equal(body.digest.length, 64);
  gateId = body.gateId || body.id;
  noLeak(body);
});

test('IT-W7-06: tampered or swapped review is refused by the quality gate', async () => {
  const [tamperStatus, tamperBody] = await api('/api/quality-gate/gates', 'POST', {
    session, review: { ...review, digest: '0'.repeat(64) }, assertionDecision: decision,
  });
  assert.ok([400, 409].includes(tamperStatus));
  assert.equal(tamperBody.error, 'QUALITY_GATE_REVIEW_INVALID');
  noLeak(tamperBody);

  // A self-consistent review of DIFFERENT content must fail the session binding.
  const other = { ...review, contract: review.contract, files: [] };
  const { digest: _old, ...withoutDigest } = other;
  const swapped = { ...withoutDigest, digest: reviewDigest(withoutDigest) };
  const [swapStatus, swapBody] = await api('/api/quality-gate/gates', 'POST', {
    session, review: swapped, assertionDecision: decision,
  });
  assert.ok([400, 409].includes(swapStatus));
  assert.equal(swapBody.error, 'QUALITY_GATE_REVIEW_DIGEST_MISMATCH');
  noLeak(swapBody);
});

test('IT-W7-07: gate run without injected runners is unavailable, never a silent pass', async () => {
  // A clear assertion decision isolates the runner gate from ATS-416's weakened check.
  const [cStatus, cBody] = await api('/api/quality-gate/gates', 'POST', {
    session, review,
    assertionDecision: {
      contract: 'ai-assertion-guard/v1', weakened: false,
      requiresHighRiskReview: false, digest: 'a'.repeat(64),
    },
  });
  assert.ok([200, 201].includes(cStatus));
  const clearId = cBody.gateId || cBody.id;
  const [status, body] = await api(`/api/quality-gate/gates/${clearId}/run`, 'POST', {
    actor: { kind: 'human', id: 'reviewer-1' },
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'QUALITY_GATE_STEP_UNAVAILABLE');
  noLeak(body);
  const [gStatus, gBody] = await api(`/api/quality-gate/gates/${clearId}`);
  assert.equal(gStatus, 200);
  assert.equal(gBody.status, 'blocked');
  noLeak(gBody);
});

test('IT-W7-08: force-pass on an existing gate is forbidden and checks replay', async () => {
  const [fStatus, fBody] = await api(`/api/quality-gate/gates/${gateId}/force-pass`, 'POST', {});
  assert.equal(fStatus, 403);
  assert.equal(fBody.error, 'QUALITY_GATE_MERGE_FORBIDDEN');
  const [cStatus, cBody] = await api(`/api/quality-gate/gates/${gateId}/checks`);
  assert.equal(cStatus, 200);
  assert.ok(Array.isArray(cBody.checks));
  noLeak(fBody); noLeak(cBody);
});

test('IT-W7-09: foreign POST bodies still reach their own handler', async () => {
  const [status, body] = await api('/api/projects', 'POST', { path: path.join(data, 'not-a-repo') });
  assert.ok([400, 404].includes(status), `structured refusal, got ${status}`);
  assert.ok(typeof body.error === 'string');
  noLeak(body);
});

test('IT-W7-10: ATS-313 seven destinations remain unchanged', () => {
  const ia = fs.readFileSync(path.join(root, 'apps/studio/app/components/workbench-ia.mjs'), 'utf8');
  assert.equal((ia.match(/tab: '/g) || []).length, 7, 'ATS-313 NAV_TABS must remain seven');
});

test.after(() => {
  try { cp?.kill(); } catch { /* already gone */ }
  try { if (service && worktreeResult?.worktreePath) service.cleanup({ worktreePath: worktreeResult.worktreePath }); } catch { /* ignore */ }
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(fixtureDir, { recursive: true, force: true });
});
