/**
 * ATS-406 IT：planner → generator → worktree → diff 全链 + handler 真实 HTTP。
 *
 * 零外部依赖、零外网；HTTP 端口由 tests/helpers/free-port.mjs 的 freePort()
 * 动态取得（文档口径：默认端口（ATS_PORT），本测试不写任何端口字面量）。
 * ATS_DATA_DIR 指向临时目录并在测试后复原，避免碰到用户数据。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { freePort } from './helpers/free-port.mjs';
import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator, writeDraft } from '../server/ai/generator.mjs';
import { createWorktreeService, createWorktreeHandler } from '../server/ai/worktree/candidate.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats406-it-'));
  const repo = path.join(dir, 'repo');
  const candidates = path.join(dir, 'candidates');
  const worktrees = path.join(dir, 'worktrees');
  fs.mkdirSync(repo); fs.mkdirSync(candidates); fs.mkdirSync(worktrees);
  git(repo, ['init', '-q']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n');
  git(repo, ['add', '.']);
  git(repo, ['-c', 'user.name=ATS-406', '-c', 'user.email=ats406@local', 'commit', '-q', '-m', 'base']);
  return { dir, repo, candidates, worktrees };
}

function snapshot(repo) {
  const out = new Map();
  const walk = (dir, rel = '') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const abs = path.join(dir, entry.name);
      const key = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(abs, key);
      else out.set(key, sha(fs.readFileSync(abs, 'utf8')));
    }
  };
  walk(repo);
  return out;
}

/** 真实 node HTTP 服务：handler 路径不匹配时返回 false 由本包装器继续处理。 */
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

test('IT-01 full chain: offline planner/generator -> worktree -> diff, source tree untouched', async () => {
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
    assert.equal(fetchCalls, 0, 'the deterministic path must make zero network calls');
    assert.deepEqual(snapshot(f.repo), before);
    assert.equal(git(f.repo, ['rev-parse', 'HEAD']).trim(), headBefore);
    assert.equal(git(f.repo, ['rev-list', '--count', 'HEAD']).trim(), countBefore, 'no commit was created');
    assert.equal(git(f.repo, ['status', '--porcelain']).trim(), '');
    assert.equal(result.diff.sha256, sha(result.diff.text));
    assert.ok(result.diff.text.includes('// provenance:'));
    assert.ok(result.diff.text.includes('test.fixme'));
    assert.equal(fs.readFileSync(path.join(result.worktreePath, 'ats406-candidate.diff'), 'utf8'), result.diff.text);
    service.cleanup({ worktreePath: result.worktreePath });
    assert.ok(!fs.existsSync(result.worktreePath));
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-02 handler over real HTTP with freePort() and ATS_DATA_DIR isolation', async () => {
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
  const handler = createWorktreeHandler({ service });
  assert.equal(await handler({ url: '/api/other', method: 'GET' }, {}), false, 'unrelated paths return false');

  try {
    await withServer(handler, async (base) => {
      const post = (p, body) => fetch(`${base}${p}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const contract = await fetch(`${base}/api/worktree/contract`);
      assert.equal(contract.status, 200);
      const described = await contract.json();
      assert.ok(described.commitPolicy.includes('WORKTREE_COMMIT_FORBIDDEN'));
      assert.ok(!JSON.stringify(described).includes(f.repo));

      const created = await post('/api/worktree/candidates', { draftPath: written.path });
      assert.equal(created.status, 200);
      const body = await created.json();
      assert.equal(body.worktree, `ats406-${intent.id}`);
      assert.equal(body.candidate.sha256, sha(draft.code));
      assert.ok(body.diff.text.includes('@@ -0,0 +1,'));
      assert.ok(!JSON.stringify(body).includes(f.worktrees), 'no absolute path in the response');

      const duplicate = await post('/api/worktree/candidates', { draftPath: written.path });
      assert.equal(duplicate.status, 409);
      assert.equal((await duplicate.json()).error, 'WORKTREE_ALREADY_EXISTS');

      const method = await fetch(`${base}/api/worktree/candidates`);
      assert.equal(method.status, 405);
      const missing = await fetch(`${base}/api/worktree/nope`);
      assert.equal(missing.status, 404);
      const malformed = await fetch(`${base}/api/worktree/cleanup`, { method: 'POST', body: '{' });
      assert.equal(malformed.status, 400);
      assert.equal((await malformed.json()).error, 'INVALID_REQUEST_BODY');

      const cleaned = await post('/api/worktree/cleanup', {
        worktreePath: path.join(f.worktrees, body.worktree),
      });
      assert.equal(cleaned.status, 200);
      assert.equal((await cleaned.json()).removed, true);
      const cleanedAgain = await post('/api/worktree/cleanup', {
        worktreePath: path.join(f.worktrees, body.worktree),
      });
      assert.equal(cleanedAgain.status, 400);
      assert.equal((await cleanedAgain.json()).error, 'WORKTREE_NOT_MANAGED');
    });
  } finally {
    if (savedDataDir === undefined) delete process.env.ATS_DATA_DIR;
    else process.env.ATS_DATA_DIR = savedDataDir;
    if (savedPort === undefined) delete process.env.ATS_PORT;
    else process.env.ATS_PORT = savedPort;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-03 static guard: clean source OK, injected git commit turns DEFECT', () => {
  const guard = path.join(ROOT, 'tools', 'ats406-probes', 'no-auto-commit.mjs');
  const clean = spawnSync(process.execPath, [guard], { encoding: 'utf8', timeout: 30000 });
  assert.equal(clean.status, 0, `clean guard failed: ${clean.stdout}\n${clean.stderr}`);
  assert.ok(clean.stdout.includes('RESULT: OK'));
  const injected = spawnSync(process.execPath, [guard, '--inject'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(injected.status, 1, `'--inject' must turn the guard red: ${injected.stdout}\n${injected.stderr}`);
  assert.ok(injected.stdout.includes('RESULT: DEFECT'));
  assert.ok(injected.stdout.includes('git commit') || injected.stdout.includes("'commit'"));
});

test('IT-04 ATS-405 source files are read-only upstream fixtures', () => {
  const generator = path.join(ROOT, 'server', 'ai', 'generator.mjs');
  const before = sha(fs.readFileSync(generator, 'utf8'));
  const worktree = path.join(ROOT, 'server', 'ai', 'worktree', 'candidate.mjs');
  const source = fs.readFileSync(worktree, 'utf8');
  assert.ok(source.includes("from '../generator.mjs'"), 'reuses ATS-405 by import, not by copying');
  assert.equal(sha(fs.readFileSync(generator, 'utf8')), before);
  assert.ok(!fs.existsSync(path.join(ROOT, 'server', 'index.mjs.tmp')));
});

test('IT-05 handler rejects invalid parameters structurally, never leaks paths and leaves repo root intact', async () => {
  const f = fixture();
  const savedDataDir = process.env.ATS_DATA_DIR;
  const savedPort = process.env.ATS_PORT;
  process.env.ATS_DATA_DIR = path.join(f.dir, 'ats-data');
  const service = createWorktreeService({
    repoRoot: f.repo, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
  });
  const handler = createWorktreeHandler({ service });
  try {
    await withServer(handler, async (base) => {
      const post = (p, body) => fetch(`${base}${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const cases = [
        ['relative draftPath', '/api/worktree/candidates', { draftPath: 'candidates/relative.spec.mjs.draft' }],
        ['empty draftPath', '/api/worktree/candidates', { draftPath: '' }],
        ['missing draftPath', '/api/worktree/candidates', {}],
        ['bad baseCommit', '/api/worktree/candidates', {
          draftPath: path.join(f.candidates, 'missing.spec.mjs.draft'), baseCommit: 'deadbeef',
        }],
        ['null body', '/api/worktree/candidates', null],
        ['array body', '/api/worktree/candidates', []],
        ['missing worktreePath', '/api/worktree/cleanup', {}],
        ['relative worktreePath', '/api/worktree/cleanup', { worktreePath: 'worktrees/relative' }],
        ['null cleanup body', '/api/worktree/cleanup', null],
        ['array cleanup body', '/api/worktree/cleanup', []],
      ];
      for (const [label, p, body] of cases) {
        const r = await post(p, body);
        assert.equal(r.status, 400, `${label}: expected 400, got ${r.status}`);
        const json = await r.json();
        assert.equal(json.error, 'WORKTREE_REQUEST_INVALID', `${label}: ${JSON.stringify(json)}`);
        assert.ok(!JSON.stringify(json).includes(f.dir), `${label}: response leaked an absolute path`);
      }

      const rootCleanup = await post('/api/worktree/cleanup', { worktreePath: f.worktrees });
      assert.equal(rootCleanup.status, 400);
      assert.equal((await rootCleanup.json()).error, 'WORKTREE_NOT_MANAGED');
      assert.ok(fs.existsSync(f.worktrees));

      const repoCleanup = await post('/api/worktree/cleanup', { worktreePath: f.repo });
      assert.equal(repoCleanup.status, 400);
      const repoBody = await repoCleanup.json();
      assert.equal(repoBody.error, 'WORKTREE_NOT_MANAGED');
      assert.ok(!JSON.stringify(repoBody).includes(f.dir));
      assert.ok(fs.existsSync(path.join(f.repo, '.git')));
      assert.ok(fs.existsSync(path.join(f.repo, 'README.md')));
    });

    const parentService = createWorktreeService({
      repoRoot: f.repo, candidateRoot: f.candidates, worktreeRoot: f.dir,
    });
    const parentHandler = createWorktreeHandler({ service: parentService });
    await withServer(parentHandler, async (base) => {
      const r = await fetch(`${base}/api/worktree/cleanup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ worktreePath: f.repo }),
      });
      assert.equal(r.status, 400);
      const body = await r.json();
      assert.equal(body.error, 'WORKTREE_NOT_MANAGED');
      assert.ok(!JSON.stringify(body).includes(f.dir));
    });
    assert.ok(fs.existsSync(path.join(f.repo, '.git')), 'source repository survives cleanup refusals');
    assert.ok(fs.existsSync(path.join(f.repo, 'README.md')));
  } finally {
    if (savedDataDir === undefined) delete process.env.ATS_DATA_DIR;
    else process.env.ATS_DATA_DIR = savedDataDir;
    if (savedPort === undefined) delete process.env.ATS_PORT;
    else process.env.ATS_PORT = savedPort;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});
