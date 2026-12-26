/**
 * W5 integration regression -- the ATS-407 wiring added by the integrator
 * after the two parallel lanes merged (docs/67 §4):
 *
 *   /api/diff-review/*  (parse ATS-406 worktree result -> two-column review;
 *                        no adopt / apply / merge / commit path)
 *   apps/studio/app/page.tsx mounts DiffReviewPanel inside the existing
 *   evidence destination (ATS-313's seven NAV_TABS stay unchanged).
 *
 * Real Bridge IT: freePort() + ATS_DATA_DIR isolation + ATS_PORT. No
 * hardcoded port literals. The lanes' own suites remain the authority for
 * behaviour; THIS file proves the wiring and its security boundaries.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

import { freePort } from './helpers/free-port.mjs';
import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator, writeDraft } from '../server/ai/generator.mjs';
import { createWorktreeService } from '../server/ai/worktree/candidate.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'w5-routes-'));
const port = await freePort();
let cp, token, worktreeResult, serverStderr = '';

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];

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
  // Transport-level ECONNRESET on Windows loopback is occasional right after
  // Bridge boot; retry ONLY socket errors, never a received HTTP status.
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
let fixtureRepo, fixtureDir, service;

test('IT-W5-SETUP: bridge boots with the wired ATS-407 route', async () => {
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  cp.stderr.on('data', (chunk) => { serverStderr += String(chunk); });
  await ready();
  token = (await api('/api/session'))[1].token;
  assert.ok(token);

  // Build a REAL ATS-405 -> ATS-406 result in an isolated temp git repo.
  fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w5-fixture-'));
  fixtureRepo = path.join(fixtureDir, 'repo');
  const candidates = path.join(fixtureDir, 'candidates');
  const worktrees = path.join(fixtureDir, 'worktrees');
  fs.mkdirSync(fixtureRepo); fs.mkdirSync(candidates); fs.mkdirSync(worktrees);
  git(fixtureRepo, ['init', '-q']);
  fs.writeFileSync(path.join(fixtureRepo, 'README.md'), '# fixture\n');
  git(fixtureRepo, ['add', '.']);
  git(fixtureRepo, ['-c', 'user.name=ATS-407', '-c', 'user.email=ats407@local', 'commit', '-q', '-m', 'base']);
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  const { draft } = await createGenerator().generate({ intent, requirements: REQUIREMENTS });
  const written = writeDraft(draft, { candidateDir: candidates });
  service = createWorktreeService({ repoRoot: fixtureRepo, candidateRoot: candidates, worktreeRoot: worktrees });
  worktreeResult = await service.create({ draftPath: written.path });
});

test('IT-W5-01: diff-review routes sit behind the session token gate', async () => {
  for (const endpoint of ['/api/diff-review/contract', '/api/diff-review/review', '/api/diff-review/adopt']) {
    const [status, body] = await api(endpoint, 'GET', undefined, false);
    assert.equal(status, 401);
    assert.equal(body.error, 'INVALID_SESSION');
  }
});

test('IT-W5-02: contract is wired and states the no-adoption policy', async () => {
  const [status, body] = await api('/api/diff-review/contract');
  assert.equal(status, 200);
  assert.equal(body.contract, 'ai-diff-review/v1');
  assert.ok(body.errorCodes.includes('DIFF_REVIEW_ADOPTION_FORBIDDEN'));
  assert.match(JSON.stringify(body), /human-only|not-adopted/);
  noLeak(body);
});

test('IT-W5-03: adopt is always refused with 403', async () => {
  const [status, body] = await api('/api/diff-review/adopt', 'POST', { review: {} });
  assert.equal(status, 403);
  assert.equal(body.error, 'DIFF_REVIEW_ADOPTION_FORBIDDEN');
  noLeak(body);
});

test('IT-W5-04: real ATS-406 result becomes a two-column review without leaking paths', async () => {
  const [status, body] = await api('/api/diff-review/review', 'POST', {
    worktreeResult,
    tests: [{ uid: 'TC-REQ-1', title: '昵称长度边界', tags: ['@REQ-1'] }],
  });
  assert.equal(status, 200);
  assert.equal(body.contract, 'ai-diff-review/v1');
  assert.equal(body.defaultDisposition, 'not-adopted');
  assert.ok(Array.isArray(body.files) && body.files.length >= 1);
  assert.ok(body.files[0].hunks.length >= 1);
  assert.ok(body.files[0].hunks[0].rows.some((r) => r.kind === 'add'));
  assert.ok(body.evidenceRefs.length >= 4);
  const canonical = (v) => v === null || typeof v !== 'object' ? JSON.stringify(v ?? null)
    : Array.isArray(v) ? `[${v.map(canonical).join(',')}]`
      : `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  const { digest, ...withoutDigest } = body;
  assert.equal(digest, sha(canonical(withoutDigest)), 'review digest must be recomputable from the response');
  noLeak(body);
});

test('IT-W5-05: invalid review input produces structured 400', async () => {
  const [status, body] = await api('/api/diff-review/review', 'POST', { worktreeResult: {} });
  assert.equal(status, 400);
  assert.ok(typeof body.error === 'string' && body.error.startsWith('DIFF_REVIEW_'));
  noLeak(body);
});

test('IT-W5-06: foreign POST bodies still reach their own handler', async () => {
  const [status, body] = await api('/api/projects', 'POST', { path: path.join(data, 'not-a-repo') });
  assert.ok([400, 404].includes(status), `structured refusal, got ${status}`);
  assert.ok(typeof body.error === 'string');
  noLeak(body);
});

test('IT-W5-07: UI mount keeps ATS-313 seven destinations and has no adopt control', () => {
  const page = fs.readFileSync(path.join(root, 'apps/studio/app/page.tsx'), 'utf8');
  assert.match(page, /DiffReviewPanel/);
  assert.match(page, /\/api\/diff-review\/review/);
  const ia = fs.readFileSync(path.join(root, 'apps/studio/app/components/workbench-ia.mjs'), 'utf8');
  assert.equal((ia.match(/tab: '/g) || []).length, 7, 'ATS-313 NAV_TABS must remain seven');
  const panel = fs.readFileSync(path.join(root, 'apps/studio/app/components/diff-review/DiffReviewPanel.tsx'), 'utf8');
  assert.equal(/采纳按钮|onAdopt|applyReview|mergeReview/.test(panel), false);
});

test.after(() => {
  try { cp?.kill(); } catch { /* already gone */ }
  try { if (service && worktreeResult?.worktreePath) service.cleanup({ worktreePath: worktreeResult.worktreePath }); } catch { /* ignore */ }
  fs.rmSync(data, { recursive: true, force: true });
  fs.rmSync(fixtureDir, { recursive: true, force: true });
});
