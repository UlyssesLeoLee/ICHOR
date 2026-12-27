/**
 * W6 integration regression -- the ATS-408 wiring added by the integrator
 * after the two parallel lanes merged (docs/68 §4):
 *
 *   /api/approval-loop/*  (human-only approval state machine, event chain,
 *                          no auto-merge / apply / commit / push path)
 *   apps/studio/app/page.tsx mounts ApprovalPanel inside the existing
 *   evidence destination (ATS-313's seven NAV_TABS stay unchanged).
 *
 * Real Bridge IT: freePort() + ATS_DATA_DIR isolation + ATS_PORT. No
 * hardcoded port literals. The lanes' own suites remain the authority for
 * behaviour; THIS file proves the wiring and its security boundaries.
 *
 * The Bridge mounts the handler with NO injected command runners: a real
 * HTTP step request must honestly return APPROVAL_LOOP_STEP_UNAVAILABLE
 * rather than pretending a check passed. Lane A's IT proves real runners.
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
import { buildDiffReview } from '../server/ai/diff-review/index.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'w6-routes-'));
const port = await freePort();
let cp, token, review, sessionId, serverStderr = '';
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

test('IT-W6-SETUP: bridge boots with the wired ATS-408 route', async () => {
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  cp.stderr.on('data', (chunk) => { serverStderr += String(chunk); });
  await ready();
  token = (await api('/api/session'))[1].token;
  assert.ok(token);

  // Build a REAL ATS-405 -> ATS-406 -> ATS-407 review chain in an isolated repo.
  fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w6-fixture-'));
  fixtureRepo = path.join(fixtureDir, 'repo');
  const candidates = path.join(fixtureDir, 'candidates');
  const worktrees = path.join(fixtureDir, 'worktrees');
  fs.mkdirSync(fixtureRepo); fs.mkdirSync(candidates); fs.mkdirSync(worktrees);
  git(fixtureRepo, ['init', '-q']);
  fs.writeFileSync(path.join(fixtureRepo, 'README.md'), '# fixture\n');
  git(fixtureRepo, ['add', '.']);
  git(fixtureRepo, ['-c', 'user.name=ATS-408', '-c', 'user.email=ats408@local', 'commit', '-q', '-m', 'base']);
  const requirements = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
  const { intent } = await createPlanner().plan({ requirements });
  const { draft } = await createGenerator().generate({ intent, requirements });
  const written = writeDraft(draft, { candidateDir: candidates });
  service = createWorktreeService({ repoRoot: fixtureRepo, candidateRoot: candidates, worktreeRoot: worktrees });
  worktreeResult = await service.create({ draftPath: written.path });
  review = buildDiffReview({ worktreeResult, tests: [{ uid: 'TC-REQ-1', title: '昵称长度边界', tags: ['@REQ-1'] }] });
});

test('IT-W6-01: approval-loop routes sit behind the session token gate', async () => {
  for (const endpoint of ['/api/approval-loop/contract', '/api/approval-loop/sessions', '/api/approval-loop/auto-merge']) {
    const [status, body] = await api(endpoint, 'GET', undefined, false);
    assert.equal(status, 401);
    assert.equal(body.error, 'INVALID_SESSION');
  }
});

test('IT-W6-02: contract is wired and states the human-only policy', async () => {
  const [status, body] = await api('/api/approval-loop/contract');
  assert.equal(status, 200);
  assert.equal(body.contract, 'ai-approval-loop/v1');
  assert.ok(body.errorCodes.includes('APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN'));
  assert.match(JSON.stringify(body), /human-only|AI 不可直接改主分支|no-auto-merge/);
  noLeak(body);
});

test('IT-W6-03: auto-merge is always refused with 403', async () => {
  const [status, body] = await api('/api/approval-loop/auto-merge', 'POST', { sessionId });
  assert.equal(status, 403);
  assert.equal(body.error, 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN');
  noLeak(body);
});

test('IT-W6-04: real ATS-407 review creates a deterministic approval session', async () => {
  const [status, body] = await api('/api/approval-loop/sessions', 'POST', {
    review,
    approvers: ['reviewer-1'],
    producedBy: 'generator-1',
  });
  assert.equal(status, 201);
  assert.equal(body.state, 'pending-approval');
  assert.equal(body.reviewDigest, review.digest);
  assert.ok(Array.isArray(body.events) && body.events.length >= 1);
  assert.match(body.sessionId, /^al_[0-9a-f]{24}$/);
  sessionId = body.sessionId;
  noLeak(body);
});

test('IT-W6-05: AI and self approvals are refused; human approval leaves an event', async () => {
  const [aiStatus, aiBody] = await api(`/api/approval-loop/sessions/${sessionId}/approve`, 'POST', {
    approver: 'generator-1', reviewDigest: review.digest, reason: 'auto',
  });
  assert.equal(aiStatus, 403);
  assert.equal(aiBody.error, 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN');

  const [badStatus, badBody] = await api(`/api/approval-loop/sessions/${sessionId}/approve`, 'POST', {
    approver: 'reviewer-1', reviewDigest: '0'.repeat(64), reason: 'stale',
  });
  assert.ok([400, 409].includes(badStatus));
  assert.equal(badBody.error, 'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH');

  const [status, body] = await api(`/api/approval-loop/sessions/${sessionId}/approve`, 'POST', {
    approver: 'reviewer-1', reviewDigest: review.digest, reason: '人工逐文件审查通过',
  });
  assert.equal(status, 200);
  assert.equal(body.state, 'approved');
  assert.ok(body.events.length >= 2);
  assert.equal(body.events.at(-1).eventDigest.length, 64);
  noLeak(body);
});

test('IT-W6-06: step without an injected runner is unavailable, never a silent pass', async () => {
  const [status, body] = await api(`/api/approval-loop/sessions/${sessionId}/steps/typecheck`, 'POST', { actor: { kind: 'human', id: 'reviewer-1' } });
  assert.equal(status, 400);
  assert.equal(body.error, 'APPROVAL_LOOP_STEP_UNAVAILABLE');
  noLeak(body);
});

test('IT-W6-07: events endpoint replays the same chain', async () => {
  const [status, body] = await api(`/api/approval-loop/sessions/${sessionId}/events`);
  assert.equal(status, 200);
  assert.equal(body.sessionId, sessionId);
  assert.ok(Array.isArray(body.events) && body.events.length >= 2);
  assert.equal(body.events[0].prevEventDigest, '0'.repeat(64));
  noLeak(body);
});

test('IT-W6-08: foreign POST bodies still reach their own handler', async () => {
  const [status, body] = await api('/api/projects', 'POST', { path: path.join(data, 'not-a-repo') });
  assert.ok([400, 404].includes(status), `structured refusal, got ${status}`);
  assert.ok(typeof body.error === 'string');
  noLeak(body);
});

test('IT-W6-09: UI mount keeps ATS-313 seven destinations and has no merge control', () => {
  const page = fs.readFileSync(path.join(root, 'apps/studio/app/page.tsx'), 'utf8');
  assert.match(page, /ApprovalPanel/);
  assert.match(page, /\/api\/approval-loop/);
  const ia = fs.readFileSync(path.join(root, 'apps/studio/app/components/workbench-ia.mjs'), 'utf8');
  assert.equal((ia.match(/tab: '/g) || []).length, 7, 'ATS-313 NAV_TABS must remain seven');
  const panel = fs.readFileSync(path.join(root, 'apps/studio/app/components/approval/ApprovalPanel.tsx'), 'utf8');
  assert.equal(/autoMerge|onMerge|onApply|mergeToMain|采纳按钮/.test(panel), false);
});

test.after(() => {
  try { cp?.kill(); } catch { /* already gone */ }
  try { if (service && worktreeResult?.worktreePath) service.cleanup({ worktreePath: worktreeResult.worktreePath }); } catch { /* ignore */ }
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(fixtureDir, { recursive: true, force: true });
});
