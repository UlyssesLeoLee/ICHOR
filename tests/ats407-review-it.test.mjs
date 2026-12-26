/**
 * ATS-407 IT：真实全链 planner → generator → ATS-406 worktree → ATS-407 review，
 * 以及真实 HTTP（freePort() + ATS_DATA_DIR 隔离 + ATS_PORT，无硬编码端口）。
 *
 * 文档口径：默认端口（ATS_PORT）。本泳道不改 server/index.mjs，
 * 因此在 IT 中以 http.createServer 挂 createDiffReviewHandler 测真实 HTTP。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawnSync } from 'node:child_process';

import { freePort } from './helpers/free-port.mjs';
import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator, writeDraft } from '../server/ai/generator.mjs';
import { createWorktreeService } from '../server/ai/worktree/candidate.mjs';
import {
  DIFF_REVIEW_CONTRACT_VERSION, buildDiffReview, canonicalJson,
  createDiffReviewHandler, reviewDigest, sha256Hex,
} from '../server/ai/diff-review/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const CANARY = 'C:\\ats407-it-canary\\never-echo-this\\worktree';

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats407-it-'));
  const repo = path.join(dir, 'repo');
  const candidates = path.join(dir, 'candidates');
  const worktrees = path.join(dir, 'worktrees');
  fs.mkdirSync(repo); fs.mkdirSync(candidates); fs.mkdirSync(worktrees);
  git(repo, ['init', '-q']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n');
  git(repo, ['add', '.']);
  git(repo, ['-c', 'user.name=ATS-407', '-c', 'user.email=ats407@local', 'commit', '-q', '-m', 'base']);
  return { dir, repo, candidates, worktrees };
}

function snapshot(repo) {
  const out = new Map();
  const walk = (d, rel = '') => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const abs = path.join(d, entry.name);
      const key = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(abs, key);
      else out.set(key, sha(fs.readFileSync(abs, 'utf8')));
    }
  };
  walk(repo);
  return out;
}

/** 真实 node HTTP 服务：handler 路径不匹配时返回 false 由包装器继续处理。 */
async function withServer(handler, fn) {
  const port = await freePort();
  process.env.ATS_PORT = String(port);
  const server = http.createServer(async (req, res) => {
    if (await handler(req, res)) return;
    if (!res.writableEnded) { res.writeHead(404); res.end('not handled'); }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('IT-01 full chain: planner -> generator -> worktree -> diff review, zero network and zero commits', async () => {
  const f = fixture();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (...args) => { fetchCalls += 1; return originalFetch(...args); };
  try {
    const before = snapshot(f.repo);
    const headBefore = git(f.repo, ['rev-parse', 'HEAD']).trim();
    const countBefore = git(f.repo, ['rev-list', '--count', 'HEAD']).trim();

    const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
    const { draft } = await createGenerator().generate({ intent, requirements: REQUIREMENTS });
    const written = writeDraft(draft, { candidateDir: f.candidates });
    const service = createWorktreeService({
      repoRoot: f.repo, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
    });
    const result = await service.create({ draftPath: written.path });
    // worktreePath 带 canary：审查模型必须忽略它，不回显也不进摘要。
    const canaryResult = { ...result, worktreePath: CANARY };
    const tests = [
      { uid: intent.id, title: '来源意图用例' },
      { uid: 'ATS-408', title: '审批链用例' },
      { uid: 'ATS-999', title: '不相关用例' },
    ];
    const review = buildDiffReview({ worktreeResult: canaryResult, tests });

    assert.equal(fetchCalls, 0, 'the deterministic path must make zero network calls');
    assert.deepEqual(snapshot(f.repo), before);
    assert.equal(git(f.repo, ['rev-parse', 'HEAD']).trim(), headBefore);
    assert.equal(git(f.repo, ['rev-list', '--count', 'HEAD']).trim(), countBefore, 'no commit was created');
    assert.equal(git(f.repo, ['status', '--porcelain']).trim(), '');

    assert.equal(review.contract, DIFF_REVIEW_CONTRACT_VERSION);
    assert.equal(review.defaultDisposition, 'not-adopted');
    assert.equal(review.adoptionPolicy, 'human-only; no apply, merge, commit or execution');
    assert.equal(review.files.length, 1);
    assert.equal(review.files[0].path, `candidates/${draft.fileName}`);
    assert.equal(review.stats.added, result.diff.stats.added);
    assert.equal(review.summary.impactedTests, 2);
    assert.equal(review.summary.impactedTestsUnknown, false);
    const { digest, ...withoutDigest } = review;
    assert.equal(digest, reviewDigest(withoutDigest));
    assert.equal(digest, sha256Hex(canonicalJson(withoutDigest)));
    assert.ok(!JSON.stringify(review).includes(CANARY));
    assert.ok(!JSON.stringify(review).includes(f.dir));
    for (const file of review.files) {
      assert.ok(file.evidenceRefs.length > 0);
      for (const hunk of file.hunks) assert.ok(hunk.evidenceRefs.length > 0);
    }
    service.cleanup({ worktreePath: result.worktreePath });
    assert.ok(!fs.existsSync(result.worktreePath));
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-02 real HTTP handler with freePort(), ATS_DATA_DIR isolation and no canary/absolute-path leak', async () => {
  const f = fixture();
  const savedDataDir = process.env.ATS_DATA_DIR;
  const savedPort = process.env.ATS_PORT;
  process.env.ATS_DATA_DIR = path.join(f.dir, 'ats-data');
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  const { draft } = await createGenerator().generate({ intent, requirements: REQUIREMENTS });
  const written = writeDraft(draft, { candidateDir: f.candidates });
  const service = createWorktreeService({
    repoRoot: f.repo, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
  });
  const result = await service.create({ draftPath: written.path });
  const canaryResult = { ...result, worktreePath: CANARY };
  const handler = createDiffReviewHandler();
  assert.equal(await handler({ url: '/api/other', method: 'GET' }, {}), false);

  try {
    await withServer(handler, async (base) => {
      const post = (p, body) => fetch(`${base}${p}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const contract = await fetch(`${base}/api/diff-review/contract`);
      assert.equal(contract.status, 200);
      const described = await contract.json();
      assert.equal(described.contract, DIFF_REVIEW_CONTRACT_VERSION);
      assert.ok(!JSON.stringify(described).includes(f.dir));
      assert.ok(!JSON.stringify(described).includes(':\\'));

      const tests = [
        { uid: intent.id, title: '来源意图用例' },
        { uid: 'ATS-408', title: '审批链用例' },
        { uid: 'ATS-999', title: '不相关用例' },
      ];
      const reviewed = await post('/api/diff-review/review', { worktreeResult: canaryResult, tests });
      assert.equal(reviewed.status, 200);
      const body = await reviewed.json();
      assert.equal(body.digest, buildDiffReview({ worktreeResult: canaryResult, tests }).digest);
      assert.equal(body.summary.impactedTests, 2);
      assert.ok(!JSON.stringify(body).includes(CANARY), 'no canary path in the response');
      assert.ok(!JSON.stringify(body).includes(f.dir), 'no absolute path in the response');
      assert.ok(!JSON.stringify(body).includes(result.worktreePath));

      const adopt = await post('/api/diff-review/adopt', { worktreeResult: canaryResult });
      assert.equal(adopt.status, 403);
      assert.deepEqual(await adopt.json(), { error: 'DIFF_REVIEW_ADOPTION_FORBIDDEN' });

      const truncatedText = canaryResult.diff.text.split('\n').slice(0, -2).join('\n') + '\n';
      const invalidDiff = await post('/api/diff-review/review', {
        worktreeResult: {
          ...canaryResult,
          diff: { ...canaryResult.diff, text: truncatedText, sha256: sha(truncatedText) },
        },
      });
      assert.equal(invalidDiff.status, 400);
      assert.equal((await invalidDiff.json()).error, 'DIFF_REVIEW_DIFF_INVALID');

      const method = await fetch(`${base}/api/diff-review/contract`, { method: 'POST' });
      assert.equal(method.status, 405);
      assert.equal((await method.json()).error, 'METHOD_NOT_ALLOWED');
      const missing = await fetch(`${base}/api/diff-review/nope`);
      assert.equal(missing.status, 404);
      assert.equal((await missing.json()).error, 'NOT_FOUND');
      const malformed = await post('/api/diff-review/review', null);
      assert.equal(malformed.status, 400);
      assert.equal((await malformed.json()).error, 'DIFF_REVIEW_REQUEST_INVALID');
    });
    service.cleanup({ worktreePath: result.worktreePath });
  } finally {
    if (savedDataDir === undefined) delete process.env.ATS_DATA_DIR;
    else process.env.ATS_DATA_DIR = savedDataDir;
    if (savedPort === undefined) delete process.env.ATS_PORT;
    else process.env.ATS_PORT = savedPort;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-03 real HTTP 500 redaction with an injected failing builder', async () => {
  const savedDataDir = process.env.ATS_DATA_DIR;
  const savedPort = process.env.ATS_PORT;
  process.env.ATS_DATA_DIR = path.join(os.tmpdir(), `ats407-it-data-${process.pid}`);
  const handler = createDiffReviewHandler({ builder: () => {
    throw new Error(`internal stack mentioning ${CANARY}`);
  } });
  try {
    await withServer(handler, async (base) => {
      const r = await fetch(`${base}/api/diff-review/review`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ worktreeResult: { contract: 'worktree-candidate/v1' } }),
      });
      assert.equal(r.status, 500);
      const text = await r.text();
      assert.equal(text, '{"error":"DIFF_REVIEW_INTERNAL_ERROR"}');
      assert.ok(!text.includes(CANARY));
    });
  } finally {
    if (savedDataDir === undefined) delete process.env.ATS_DATA_DIR;
    else process.env.ATS_DATA_DIR = savedDataDir;
    if (savedPort === undefined) delete process.env.ATS_PORT;
    else process.env.ATS_PORT = savedPort;
  }
});

test('IT-04 static guard: clean model OK, injected git commit + execSync turns DEFECT', () => {
  const guard = path.join(ROOT, 'tools', 'ats407-probes', 'no-auto-adopt.mjs');
  const clean = spawnSync(process.execPath, [guard], { encoding: 'utf8', timeout: 30000 });
  assert.equal(clean.status, 0, `clean guard failed: ${clean.stdout}\n${clean.stderr}`);
  assert.ok(clean.stdout.includes('POSITIVE_EXIT 0'));
  const injected = spawnSync(process.execPath, [guard, '--inject'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(injected.status, 1, `'--inject' must turn the guard red: ${injected.stdout}\n${injected.stderr}`);
  assert.ok(injected.stdout.includes('INJECT_EXIT 1'));
  assert.ok(injected.stdout.includes('git commit'));
});
