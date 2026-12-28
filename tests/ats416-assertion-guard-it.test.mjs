/**
 * ATS-416 IT：真实 ATS-405 planner → generator → ATS-406 worktree → ATS-407 review →
 * ATS-416 decision 全链，真实 git diff 弱化场景与真实 HTTP（freePort() + ATS_DATA_DIR + ATS_PORT）。
 *
 * 文档口径：默认端口（ATS_PORT），无硬编码端口；本泳道不改 server/index.mjs，
 * 以 http.createServer(createAssertionGuardHandler()) 测真实 HTTP。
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
import { buildDiffReview, reviewDigest } from '../server/ai/diff-review/index.mjs';
import {
  ASSERTION_GUARD_CONTRACT_VERSION,
  analyzeAssertionChanges,
  createAssertionGuardHandler,
  decisionDigest,
} from '../server/ai/assertion-guard/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const CANARY = 'C:\\ats416-it-canary\\never-echo-this\\worktree';
const CANDIDATE = `candidates/ti_${'f'.repeat(24)}.spec.mjs.draft`;
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const BASELINE = [
  "import { test, expect } from '@playwright/test';",
  'test("nickname", async ({ page }) => {',
  "  await expect(page.getByText('昵称')).toBeVisible();",
  "  await page.waitForURL('**/home', { timeout: 1000 });",
  '});',
  '',
].join('\n');

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats416-it-'));
  const repo = path.join(dir, 'repo');
  const candidates = path.join(dir, 'candidates');
  const worktrees = path.join(dir, 'worktrees');
  fs.mkdirSync(repo); fs.mkdirSync(candidates); fs.mkdirSync(worktrees);
  git(repo, ['init', '-q']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n');
  fs.mkdirSync(path.join(repo, 'candidates'));
  fs.writeFileSync(path.join(repo, CANDIDATE), BASELINE, 'utf8');
  git(repo, ['add', '.']);
  git(repo, ['-c', 'user.name=ATS-416', '-c', 'user.email=ats416@local', 'commit', '-q', '-m', 'base']);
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

/** 从干净临时 git 仓库的真实工作区改动生成真实 unified diff 与 ATS-407 review。 */
function reviewFromRealGitDiff(f, newText) {
  fs.writeFileSync(path.join(f.repo, CANDIDATE), newText, 'utf8');
  // ATS-407 解析器接受 ATS-406 unifiedDiff 行集：去掉真实 git diff 的 index 元数据行，
  // 保留真实 diff --git / --- / +++ / @@ / context / + / - 行与行号。
  const diffText = git(f.repo, ['diff', '--', CANDIDATE]).replace(/\r\n/g, '\n')
    .split('\n').filter((l) => !l.startsWith('index ')).join('\n');
  assert.ok(diffText.startsWith('diff --git '), 'expected a real git diff');
  const worktreeResult = {
    contract: 'worktree-candidate/v1',
    baseCommit: git(f.repo, ['rev-parse', 'HEAD']).trim(),
    worktreePath: CANARY,
    draft: {
      fileName: CANDIDATE.split('/')[1],
      sha256: sha(newText),
      provenance: {
        intentId: `ti_${'f'.repeat(24)}`,
        intentDigest: 'a'.repeat(64),
        inputSha256: 'b'.repeat(64),
        templateVersion: 'pw-draft-template/v1',
        promptVersion: 'generator-prompt/v1',
        promptSha256: 'c'.repeat(64),
        provider: { id: 'generator-local-deterministic', kind: 'deterministic', model: null },
      },
    },
    candidate: { relativePath: CANDIDATE, sha256: sha(newText) },
    diff: {
      relativePath: 'ats406-candidate.diff',
      text: diffText,
      sha256: sha(diffText),
      stats: {
        added: diffText.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).length,
        removed: diffText.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).length,
        hunks: diffText.split('\n').filter((l) => l.startsWith('@@ ')).length,
      },
    },
  };
  return buildDiffReview({ worktreeResult });
}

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

function assertNoAbsolutePath(obj, tempDir) {
  const text = JSON.stringify(obj);
  assert.ok(!text.includes(CANARY), 'no canary absolute path in payload');
  assert.ok(!text.includes(tempDir), 'no temp absolute path in payload');
  assert.ok(!text.includes(process.cwd()), 'no cwd absolute path in payload');
  assert.ok(!/\\\\|\b[A-Za-z]:[\\/]/.test(text), 'no UNC or drive-letter path in payload');
}

test('IT-01 full chain: planner -> generator -> worktree -> review -> decision, zero writes and zero commits', async () => {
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
    const canaryResult = { ...result, worktreePath: CANARY };
    const review = buildDiffReview({ worktreeResult: canaryResult });
    const decision = analyzeAssertionChanges(review);

    assert.equal(fetchCalls, 0, 'deterministic chain must make zero network calls');
    assert.deepEqual(snapshot(f.repo), before);
    assert.equal(git(f.repo, ['rev-parse', 'HEAD']).trim(), headBefore);
    assert.equal(git(f.repo, ['rev-list', '--count', 'HEAD']).trim(), countBefore, 'no commit was created');
    assert.equal(git(f.repo, ['status', '--porcelain']).trim(), '');

    assert.equal(decision.contract, ASSERTION_GUARD_CONTRACT_VERSION);
    assert.equal(decision.reviewDigest, review.digest);
    assert.equal(decision.adoptionPolicy, 'human-only; high-risk review required; no auto commit or merge');
    assert.equal(decision.autoMergeForbidden, true);
    // ATS-405 generator draft legitimately contains test.fixme: true positives must be high risk.
    assert.equal(decision.weakened, true);
    assert.equal(decision.requiresHighRiskReview, true);
    assert.equal(decision.risk, 'high');
    assert.ok(decision.findings.some((x) => x.kind === 'skip-or-fixme'));
    for (const finding of decision.findings) {
      assert.equal(finding.path, `candidates/${draft.fileName}`);
      assert.ok(Number.isInteger(finding.line) && finding.line >= 1);
      assert.ok(finding.evidenceRefs.length > 0);
    }
    const { digest, ...rest } = decision;
    assert.equal(digest, decisionDigest(rest));
    assertNoAbsolutePath(decision, f.dir);

    service.cleanup({ worktreePath: result.worktreePath });
    assert.ok(!fs.existsSync(result.worktreePath));
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-02 real git diffs: expect->console.log and relaxed timeout are weakened and high risk, clean diff is low', () => {
  const f = fixture();
  try {
    const logReplacement = BASELINE.replace(
      "  await expect(page.getByText('昵称')).toBeVisible();",
      "  console.log('昵称');",
    );
    const removedDecision = analyzeAssertionChanges(reviewFromRealGitDiff(f, logReplacement));
    assert.equal(removedDecision.weakened, true);
    assert.equal(removedDecision.requiresHighRiskReview, true);
    assert.equal(removedDecision.risk, 'high');
    assert.ok(removedDecision.findings.some((x) => x.kind === 'assertion-removed' || x.kind === 'assertion-swallowed'));
    assert.equal(removedDecision.findings[0].path, CANDIDATE);
    assert.ok(removedDecision.findings[0].line >= 1);
    assertNoAbsolutePath(removedDecision, f.dir);

    fs.writeFileSync(path.join(f.repo, CANDIDATE), BASELINE, 'utf8');
    const relaxedTimeout = BASELINE.replace('timeout: 1000', 'timeout: 30000');
    const timeoutDecision = analyzeAssertionChanges(reviewFromRealGitDiff(f, relaxedTimeout));
    assert.equal(timeoutDecision.weakened, true);
    assert.equal(timeoutDecision.requiresHighRiskReview, true, 'wait/timeout policy must force high-risk review');
    assert.equal(timeoutDecision.risk, 'high');
    assert.ok(timeoutDecision.findings.some((x) => x.kind === 'wait-timeout-relaxed'));
    assertNoAbsolutePath(timeoutDecision, f.dir);

    fs.writeFileSync(path.join(f.repo, CANDIDATE), BASELINE, 'utf8');
    const cleanAddition = BASELINE.replace(
      '});',
      "  await expect(page.title()).toContainText('昵称');\n});",
    );
    const cleanDecision = analyzeAssertionChanges(reviewFromRealGitDiff(f, cleanAddition));
    assert.equal(cleanDecision.weakened, false);
    assert.equal(cleanDecision.requiresHighRiskReview, false);
    assert.equal(cleanDecision.risk, 'low');
    assert.deepEqual(cleanDecision.findings, []);
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-03 real HTTP with freePort(), ATS_DATA_DIR and ATS_PORT, no canary or absolute-path leak', async () => {
  const f = fixture();
  const savedDataDir = process.env.ATS_DATA_DIR;
  const savedPort = process.env.ATS_PORT;
  process.env.ATS_DATA_DIR = path.join(f.dir, 'ats-data');
  const handler = createAssertionGuardHandler();
  assert.equal(await handler({ url: '/api/other', method: 'GET' }, {}), false);
  try {
    const review = reviewFromRealGitDiff(f, BASELINE.replace(
      "  await expect(page.getByText('昵称')).toBeVisible();",
      "  console.log('昵称');",
    ));
    await withServer(handler, async (base) => {
      const post = (p, body) => fetch(`${base}${p}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const contract = await fetch(`${base}/api/assertion-guard/contract`);
      assert.equal(contract.status, 200);
      const described = await contract.json();
      assert.equal(described.contract, ASSERTION_GUARD_CONTRACT_VERSION);
      assertNoAbsolutePath(described, f.dir);

      const analyzed = await post('/api/assertion-guard/analyze', { review });
      assert.equal(analyzed.status, 200);
      const decision = await analyzed.json();
      assert.equal(decision.reviewDigest, review.digest);
      assert.equal(decision.weakened, true);
      assert.equal(decision.requiresHighRiskReview, true);
      assert.equal(decision.digest, analyzeAssertionChanges(review).digest);
      assertNoAbsolutePath(decision, f.dir);

      for (const route of ['/api/assertion-guard/auto-commit', '/api/assertion-guard/auto-merge']) {
        const denied = await post(route, { review });
        assert.equal(denied.status, 403);
        assert.equal(await denied.text(), '{"error":"ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN"}');
      }
      const method = await fetch(`${base}/api/assertion-guard/contract`, { method: 'POST' });
      assert.equal(method.status, 405);
      assert.equal((await method.json()).error, 'METHOD_NOT_ALLOWED');
      const missing = await fetch(`${base}/api/assertion-guard/nope`);
      assert.equal(missing.status, 404);
      assert.equal((await missing.json()).error, 'NOT_FOUND');
      const bad = await post('/api/assertion-guard/analyze', { review: { contract: 'ai-diff-review/v1' } });
      assert.equal(bad.status, 400);
      assert.equal((await bad.json()).error, 'ASSERTION_GUARD_REVIEW_INVALID');
      const tooLarge = await fetch(`${base}/api/assertion-guard/analyze`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ review: 'x'.repeat(1024 * 1024 + 10) }),
      });
      assert.equal(tooLarge.status, 400);
      assert.equal((await tooLarge.json()).error, 'ASSERTION_GUARD_BODY_TOO_LARGE');
    });

    const failing = createAssertionGuardHandler({
      analyzer: () => { throw new Error(`internal stack mentioning ${CANARY}`); },
    });
    const savedDir = process.env.ATS_DATA_DIR;
    process.env.ATS_DATA_DIR = path.join(os.tmpdir(), `ats416-it-data-${process.pid}`);
    try {
      await withServer(failing, async (base) => {
        const r = await fetch(`${base}/api/assertion-guard/analyze`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ review }),
        });
        assert.equal(r.status, 500);
        const text = await r.text();
        assert.equal(text, '{"error":"ASSERTION_GUARD_INTERNAL_ERROR"}');
        assert.ok(!text.includes(CANARY));
      });
    } finally {
      if (savedDir === undefined) delete process.env.ATS_DATA_DIR;
      else process.env.ATS_DATA_DIR = savedDir;
    }
  } finally {
    if (savedDataDir === undefined) delete process.env.ATS_DATA_DIR;
    else process.env.ATS_DATA_DIR = savedDataDir;
    if (savedPort === undefined) delete process.env.ATS_PORT;
    else process.env.ATS_PORT = savedPort;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-04 static guard: clean module OK, injected write path turns DEFECT', () => {
  const guard = path.join(ROOT, 'tools', 'ats416-probes', 'no-auto-merge.mjs');
  const clean = spawnSync(process.execPath, [guard], { encoding: 'utf8', timeout: 30000 });
  assert.equal(clean.status, 0, `clean guard failed: ${clean.stdout}\n${clean.stderr}`);
  assert.ok(clean.stdout.includes('POSITIVE_EXIT 0'));
  const injected = spawnSync(process.execPath, [guard, '--inject'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(injected.status, 1, `'--inject' must turn the guard red: ${injected.stdout}\n${injected.stderr}`);
  assert.ok(injected.stdout.includes('INJECT_EXIT 1'));
  assert.ok(injected.stdout.includes('git commit'));
});
