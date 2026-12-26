/**
 * ATS-408 IT：真实全链 planner → generator → ATS-406 worktree → ATS-407 review →
 * ATS-408 approval，注入真实 runners（node --check / node --test / 只读 git 审计），
 * 以及真实 HTTP（freePort() + ATS_DATA_DIR 隔离 + ATS_PORT，无硬编码端口）。
 *
 * 文档口径：默认端口（ATS_PORT）。本泳道不改 server/index.mjs，
 * 因此在 IT 中以 http.createServer 挂 createApprovalLoopHandler 测真实 HTTP。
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
import { buildDiffReview } from '../server/ai/diff-review/index.mjs';
import {
  APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN, APPROVAL_LOOP_CONTRACT_VERSION,
  APPROVAL_LOOP_HANDOFF_ACTION, approveSession, autoMerge, createApprovalLoopHandler,
  createApprovalSession, finishStep, replayEvents, reviewDigest, sha256Hex, startStep,
} from '../server/ai/approval/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const CANARY = 'C:\\ats408-it-canary\\never-echo-this\\workspace';
const APPROVERS = ['Alice Reviewer', 'bob'];
const PRODUCER = 'ai:generator';
const HUMAN = { kind: 'human', id: 'alice reviewer' };
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats408-it-'));
  const repo = path.join(dir, 'repo');
  const candidates = path.join(dir, 'candidates');
  const worktrees = path.join(dir, 'worktrees');
  const runDir = path.join(dir, 'runner-sandbox');
  fs.mkdirSync(repo); fs.mkdirSync(candidates); fs.mkdirSync(worktrees); fs.mkdirSync(runDir);
  git(repo, ['init', '-q']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n');
  git(repo, ['add', '.']);
  git(repo, ['-c', 'user.name=ATS-408', '-c', 'user.email=ats408@local', 'commit', '-q', '-m', 'base']);
  return { dir, repo, candidates, worktrees, runDir };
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

/** 构造真实 runners：所有实际执行都在 os.tmpdir() 的隔离目录内完成。 */
function makeRunners(f, expectedDigest) {
  const candidateFile = () => path.join(f.worktree, 'candidates', f.candidateName);

  const typecheck = () => {
    const copy = path.join(f.runDir, 'candidate.mjs');
    fs.copyFileSync(candidateFile(), copy);
    const r = spawnSync(process.execPath, ['--check', copy], {
      encoding: 'utf8', cwd: f.runDir, windowsHide: true,
    });
    const source = fs.readFileSync(copy, 'utf8');
    return {
      ok: r.status === 0,
      summary: r.status === 0 ? 'node --check passed on candidate in isolated sandbox' : 'node --check failed',
      evidenceRefs: [
        { kind: 'check', label: 'node --check', value: `exit=${r.status}`, source: 'runner:typecheck' },
        { kind: 'digest', label: 'candidate.sha256', value: sha256Hex(source), source: 'ats406-result' },
      ],
      checks: { exitCode: r.status, bytes: Buffer.byteLength(source, 'utf8') },
    };
  };

  const testRun = () => {
    // 真实测试文件在 os.tmpdir() 隔离目录生成并由 node --test 真跑；不含绝对路径。
    const testFile = path.join(f.runDir, 'approval-chain.test.mjs');
    fs.writeFileSync(testFile, [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import fs from 'node:fs';",
      "import crypto from 'node:crypto';",
      `const EXPECTED = '${expectedDigest}';`,
      "test('candidate content matches the reviewed digest', () => {",
      "  const text = fs.readFileSync(new URL('./candidate.mjs', import.meta.url), 'utf8');",
      "  assert.equal(crypto.createHash('sha256').update(text, 'utf8').digest('hex'), EXPECTED);",
      "  assert.ok(text.includes('provenance'));",
      "});",
      '',
    ].join('\n'), 'utf8');
    const r = spawnSync(process.execPath, ['--test', testFile], {
      encoding: 'utf8', cwd: f.runDir, windowsHide: true,
    });
    return {
      ok: r.status === 0,
      summary: r.status === 0 ? 'node --test passed in isolated sandbox' : 'node --test failed',
      evidenceRefs: [
        { kind: 'check', label: 'node --test', value: `exit=${r.status}`, source: 'runner:test-run' },
        { kind: 'digest', label: 'reviewed.candidate.sha256', value: expectedDigest, source: 'ats407-review' },
      ],
      checks: { exitCode: r.status, sandbox: 'os.tmpdir' },
    };
  };

  const gitReview = () => {
    // 只读审计：绝不 stage / commit / merge / push。
    const status = spawnSync('git', ['-C', f.worktree, 'status', '--porcelain', '--untracked-files=all'], {
      encoding: 'utf8', windowsHide: true,
    });
    const diff = spawnSync('git', ['-C', f.worktree, 'diff'], {
      encoding: 'utf8', windowsHide: true,
    });
    const lines = status.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
    const expected = [`?? ats406-candidate.diff`, `?? candidates/${f.candidateName}`].sort();
    const onlyCandidate = lines.slice().sort().join('|') === expected.join('|')
      && diff.stdout.trim() === '';
    return {
      ok: onlyCandidate,
      summary: onlyCandidate
        ? 'read-only git audit passed; human-only merge handoff'
        : 'read-only git audit blocked',
      evidenceRefs: [
        { kind: 'status', label: 'git status', value: onlyCandidate ? 'candidate-only' : 'unexpected', source: 'runner:git-review' },
        { kind: 'count', label: 'git diff lines', value: String(diff.stdout.split('\n').length - 1), source: 'runner:git-review' },
      ],
      checks: { statusLines: lines.length, diffEmpty: diff.stdout.trim() === '' },
    };
  };

  return { typecheck, 'test-run': testRun, 'git-review': gitReview };
}

async function buildChain(f) {
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  const { draft } = await createGenerator().generate({ intent, requirements: REQUIREMENTS });
  const written = writeDraft(draft, { candidateDir: f.candidates });
  const service = createWorktreeService({
    repoRoot: f.repo, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
  });
  const result = await service.create({ draftPath: written.path });
  const canaryResult = { ...result, worktreePath: CANARY };
  const tests = [
    { uid: intent.id, title: '来源意图用例' },
    { uid: 'ATS-408', title: '审批链用例' },
    { uid: 'ATS-999', title: '不相关用例' },
  ];
  const review = buildDiffReview({ worktreeResult: canaryResult, tests });
  f.service = service;
  f.result = result;
  f.worktree = result.worktreePath;
  f.candidateName = draft.fileName;
  f.review = review;
  f.expectedDigest = result.candidate.sha256;
  return review;
}

/** 真实 node HTTP 服务：handler 未处理时返回 404。 */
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

test('IT-01 full chain planner -> generator -> worktree -> review -> approval with injected real runners', async () => {
  const f = fixture();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (...args) => { fetchCalls += 1; return originalFetch(...args); };
  try {
    const before = snapshot(f.repo);
    const headBefore = git(f.repo, ['rev-parse', 'HEAD']).trim();
    const countBefore = git(f.repo, ['rev-list', '--count', 'HEAD']).trim();
    const review = await buildChain(f);
    const runners = makeRunners(f, f.expectedDigest);

    let s = createApprovalSession({ review, approvers: APPROVERS, producedBy: PRODUCER });
    assert.equal(s.state, 'pending-approval');
    assert.equal(s.reviewDigest, review.digest);
    s = approveSession(s, { approver: 'Alice Reviewer', reviewDigest: review.digest });
    for (const step of ['typecheck', 'test-run', 'git-review']) {
      s = startStep(s, { step, actor: HUMAN });
      const raw = await runners[step]();
      assert.equal(raw.ok, true, `real runner for ${step} must pass`);
      s = finishStep(s, { step, actor: HUMAN, outcome: raw.ok ? 'passed' : 'failed', ...raw });
    }

    assert.equal(fetchCalls, 0, 'the deterministic path must make zero network calls');
    assert.deepEqual(snapshot(f.repo), before, 'main repo file tree must be byte-identical');
    assert.equal(git(f.repo, ['rev-parse', 'HEAD']).trim(), headBefore);
    assert.equal(git(f.repo, ['rev-list', '--count', 'HEAD']).trim(), countBefore, 'no commit created');
    assert.equal(git(f.repo, ['status', '--porcelain']).trim(), '');
    assert.equal(s.state, 'closed');
    assert.equal(s.handoff.mergeAction, APPROVAL_LOOP_HANDOFF_ACTION);
    assert.equal(s.handoff.reviewDigest, review.digest);
    assert.equal(s.handoff.eventCount, s.events.length);
    assert.equal(replayEvents(s.events).digest, s.digest);
    assert.ok(!JSON.stringify(s).includes(CANARY), 'no canary absolute path in events');
    assert.ok(!JSON.stringify(s).includes(f.dir), 'no absolute path in events');
    assert.ok(!JSON.stringify(s).includes(f.worktree), 'no worktree path in events');
    assert.throws(() => autoMerge(), { code: APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN });
    f.service.cleanup({ worktreePath: f.worktree });
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-02 real HTTP handler with freePort(), ATS_DATA_DIR, ATS_PORT and real runners', async () => {
  const f = fixture();
  const savedDataDir = process.env.ATS_DATA_DIR;
  const savedPort = process.env.ATS_PORT;
  process.env.ATS_DATA_DIR = path.join(f.dir, 'ats-data');
  try {
    const before = snapshot(f.repo);
    const headBefore = git(f.repo, ['rev-parse', 'HEAD']).trim();
    const review = await buildChain(f);
    const handler = createApprovalLoopHandler({ runners: makeRunners(f, f.expectedDigest) });
    assert.equal(await handler({ url: '/api/other', method: 'GET' }, {}), false);

    await withServer(handler, async (base) => {
      const originalFetch = globalThis.fetch;
      let externalCalls = 0;
      globalThis.fetch = (...args) => {
        if (!String(args[0]).startsWith(base)) externalCalls += 1;
        return originalFetch(...args);
      };
      try {
      const post = (p, body) => fetch(`${base}${p}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const contract = await fetch(`${base}/api/approval-loop/contract`);
      assert.equal(contract.status, 200);
      const described = await contract.json();
      assert.equal(described.contract, APPROVAL_LOOP_CONTRACT_VERSION);
      assert.ok(!JSON.stringify(described).includes(CANARY));
      assert.ok(!JSON.stringify(described).includes(':\\'));

      const created = await post('/api/approval-loop/sessions', {
        review, approvers: APPROVERS, producedBy: PRODUCER,
      });
      assert.equal(created.status, 201);
      const session = await created.json();
      const id = session.sessionId;
      assert.equal(session.reviewDigest, review.digest);
      assert.ok(!JSON.stringify(session).includes(CANARY));

      // 审批前全部步骤一律 400 APPROVAL_LOOP_NOT_APPROVED。
      for (const step of ['typecheck', 'test-run', 'git-review']) {
        const denied = await post(`/api/approval-loop/sessions/${id}/steps/${step}`, { actor: HUMAN });
        assert.equal(denied.status, 400);
        assert.equal((await denied.json()).error, 'APPROVAL_LOOP_NOT_APPROVED');
      }
      const autoMergeRes = await post('/api/approval-loop/auto-merge', {});
      assert.equal(autoMergeRes.status, 403);
      assert.deepEqual(await autoMergeRes.json(), { error: APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN });
      const self = await post(`/api/approval-loop/sessions/${id}/approve`, {
        approver: PRODUCER, reviewDigest: review.digest,
      });
      assert.equal(self.status, 403);
      assert.equal((await self.json()).error, 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN');
      const approved = await post(`/api/approval-loop/sessions/${id}/approve`, {
        approver: 'Alice Reviewer', reviewDigest: review.digest, reason: 'human approval',
      });
      assert.equal(approved.status, 200);
      assert.equal((await approved.json()).state, 'approved');

      for (const step of ['typecheck', 'test-run', 'git-review']) {
        const done = await post(`/api/approval-loop/sessions/${id}/steps/${step}`, { actor: HUMAN });
        assert.equal(done.status, 200);
        const text = await done.text();
        assert.ok(!text.includes(CANARY));
        assert.ok(!text.includes(f.dir));
        assert.ok(!text.includes(f.worktree));
      }
      const final = await (await fetch(`${base}/api/approval-loop/sessions/${id}`)).json();
      assert.equal(final.state, 'closed');
      assert.equal(final.handoff.mergeAction, APPROVAL_LOOP_HANDOFF_ACTION);
      const eventsRes = await (await fetch(`${base}/api/approval-loop/sessions/${id}/events`)).json();
      assert.equal(eventsRes.digest, final.digest);
      assert.equal(replayEvents(eventsRes.events).digest, final.digest);
      assert.ok(!JSON.stringify(eventsRes).includes(CANARY));

      const wrongMethod = await fetch(`${base}/api/approval-loop/contract`, { method: 'POST' });
      assert.equal(wrongMethod.status, 405);
      assert.equal((await wrongMethod.json()).error, 'METHOD_NOT_ALLOWED');
      const missing = await fetch(`${base}/api/approval-loop/nope`);
      assert.equal(missing.status, 404);
      assert.equal((await missing.json()).error, 'NOT_FOUND');
      assert.equal(externalCalls, 0, 'no external network calls');
      } finally {
        globalThis.fetch = originalFetch;
      }
    });

    assert.deepEqual(snapshot(f.repo), before);
    assert.equal(git(f.repo, ['rev-parse', 'HEAD']).trim(), headBefore);
    assert.equal(git(f.repo, ['status', '--porcelain']).trim(), '');
    f.service.cleanup({ worktreePath: f.worktree });
  } finally {
    if (savedDataDir === undefined) delete process.env.ATS_DATA_DIR;
    else process.env.ATS_DATA_DIR = savedDataDir;
    if (savedPort === undefined) delete process.env.ATS_PORT;
    else process.env.ATS_PORT = savedPort;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-03 real HTTP 500 redaction with a failing injected runner', async () => {
  const savedDataDir = process.env.ATS_DATA_DIR;
  const savedPort = process.env.ATS_PORT;
  process.env.ATS_DATA_DIR = path.join(os.tmpdir(), `ats408-it-data-${process.pid}`);
  const handler = createApprovalLoopHandler({
    runners: { typecheck: () => { throw new Error(`internal stack mentioning ${CANARY}`); } },
  });
  try {
    await withServer(handler, async (base) => {
      const post = (p, body) => fetch(`${base}${p}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const minimal = {
        contract: 'ai-diff-review/v1',
        defaultDisposition: 'not-adopted',
        adoptionPolicy: 'human-only; no apply, merge, commit or execution',
      };
      const review = { ...minimal, digest: reviewDigest(minimal) };
      const created = await post('/api/approval-loop/sessions', {
        review, approvers: APPROVERS, producedBy: PRODUCER,
      });
      assert.equal(created.status, 201);
      const id = (await created.json()).sessionId;
      await post(`/api/approval-loop/sessions/${id}/approve`, {
        approver: 'Bob', reviewDigest: review.digest,
      });
      const crashed = await post(`/api/approval-loop/sessions/${id}/steps/typecheck`, {
        actor: HUMAN,
      });
      assert.equal(crashed.status, 500);
      const text = await crashed.text();
      assert.equal(text, '{"error":"APPROVAL_LOOP_INTERNAL_ERROR"}');
      assert.ok(!text.includes(CANARY));
      const events = await (await fetch(`${base}/api/approval-loop/sessions/${id}/events`)).json();
      assert.equal(events.events.at(-1).type, 'step-started', 'failed runner must not record a pass');
    });
  } finally {
    if (savedDataDir === undefined) delete process.env.ATS_DATA_DIR;
    else process.env.ATS_DATA_DIR = savedDataDir;
    if (savedPort === undefined) delete process.env.ATS_PORT;
    else process.env.ATS_PORT = savedPort;
  }
});

test('IT-04 static guard: clean model OK, injected git commit + execSync turns DEFECT', () => {
  const guard = path.join(ROOT, 'tools', 'ats408-probes', 'no-auto-merge.mjs');
  const clean = spawnSync(process.execPath, [guard], { encoding: 'utf8', timeout: 30000 });
  assert.equal(clean.status, 0, `clean guard failed: ${clean.stdout}\n${clean.stderr}`);
  assert.ok(clean.stdout.includes('POSITIVE_EXIT 0'));
  const injected = spawnSync(process.execPath, [guard, '--inject'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(injected.status, 1, `'--inject' must turn the guard red: ${injected.stdout}\n${injected.stderr}`);
  assert.ok(injected.stdout.includes('INJECT_EXIT 1'));
  assert.ok(injected.stdout.includes('git commit'));
});
