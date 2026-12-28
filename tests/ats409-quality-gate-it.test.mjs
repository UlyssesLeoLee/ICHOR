/**
 * ATS-409 IT：真实 ATS-405 planner → generator → ATS-406 worktree → ATS-407 review →
 * ATS-408 approval → ATS-409 quality gate 全链；注入真实 runners（node --check 语法/lint、
 * 只读类型/结构检查、node --test 在 os.tmpdir() 隔离目录真跑受控复测），
 * 以及「无弱化」与「有弱化」两种 assertionDecision 对照。
 *
 * 文档口径：默认端口（ATS_PORT）。本泳道不改 server/index.mjs，
 * 因此在 IT 中以 http.createServer 挂 createQualityGateHandler 测真实 HTTP。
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
  approveSession, createApprovalSession, finishStep, replayEvents, reviewDigest, startStep,
} from '../server/ai/approval/index.mjs';
import {
  QUALITY_GATE_CHECKS, QUALITY_GATE_HANDOFF_ACTION, QUALITY_GATE_MERGE_FORBIDDEN,
  canonicalJson, createQualityGate, createQualityGateHandler, forcePass, merge,
  replayChecks, runQualityGate, sha256Hex,
} from '../server/ai/quality-gate/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const CANARY = 'C:\\ats409-it-canary\\never-echo-this\\workspace';
const APPROVERS = ['Alice Reviewer', 'bob'];
const PRODUCER = 'ai:generator';
const HUMAN = { kind: 'human', id: 'alice reviewer' };
const RUNNER = { kind: 'runner', id: 'quality-gate' };
const sha = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats409-it-'));
  const repo = path.join(dir, 'repo');
  const candidates = path.join(dir, 'candidates');
  const worktrees = path.join(dir, 'worktrees');
  const runDir = path.join(dir, 'runner-sandbox');
  fs.mkdirSync(repo); fs.mkdirSync(candidates); fs.mkdirSync(worktrees); fs.mkdirSync(runDir);
  git(repo, ['init', '-q']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n');
  git(repo, ['add', '.']);
  git(repo, ['-c', 'user.name=ATS-409', '-c', 'user.email=ats409@local', 'commit', '-q', '-m', 'base']);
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

function evidenceRefs(label, value, source) {
  return [{ kind: 'check', label, value, source }];
}

/** 构造 ATS-416 等价断言判定：digest 与 ai-assertion-guard/v1 同口径。 */
function assertionDecision(weakened, requiresHighRiskReview) {
  const body = {
    contract: 'ai-assertion-guard/v1',
    reviewDigest: undefined,
    weakened,
    requiresHighRiskReview,
    risk: weakened || requiresHighRiskReview ? 'high' : 'low',
    findings: [],
    evidenceRefs: [],
    adoptionPolicy: 'human-only; high-risk review required; no auto commit or merge',
    autoMergeForbidden: true,
  };
  return { ...body, digest: sha256Hex(canonicalJson(body)) };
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
    { uid: 'ATS-409', title: '质量门用例' },
    { uid: 'ATS-999', title: '不相关用例' },
  ];
  const review = buildDiffReview({ worktreeResult: canaryResult, tests });
  const candidateFile = path.join(result.worktreePath, 'candidates', draft.fileName);
  const candidateSource = fs.readFileSync(candidateFile, 'utf8');
  const candidateDigest = result.candidate.sha256;

  // 上游 ATS-408 真实人工审批 + 已批准但尚未 closed 的步骤（typecheck → test-passed）。
  let session = createApprovalSession({ review, approvers: APPROVERS, producedBy: PRODUCER });
  session = approveSession(session, { approver: 'Alice Reviewer', reviewDigest: review.digest });
  const approvalCopy = path.join(f.runDir, 'approval-candidate.mjs');
  fs.copyFileSync(candidateFile, approvalCopy);
  const check = spawnSync(process.execPath, ['--check', approvalCopy], {
    encoding: 'utf8', cwd: f.runDir, windowsHide: true,
  });
  session = startStep(session, { step: 'typecheck', actor: HUMAN });
  session = finishStep(session, {
    step: 'typecheck', actor: HUMAN,
    outcome: check.status === 0 ? 'passed' : 'failed',
    summary: check.status === 0 ? 'node --check passed' : 'node --check failed',
    evidenceRefs: evidenceRefs('node --check', `exit=${check.status}`, 'runner:typecheck'),
  });
  const upstreamTest = path.join(f.runDir, 'approval-upstream.test.mjs');
  fs.writeFileSync(upstreamTest, [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import fs from 'node:fs';",
    "import crypto from 'node:crypto';",
    `const EXPECTED = '${candidateDigest}';`,
    "test('upstream approved candidate matches review digest', () => {",
    "  const text = fs.readFileSync(new URL('./approval-candidate.mjs', import.meta.url), 'utf8');",
    "  assert.equal(crypto.createHash('sha256').update(text, 'utf8').digest('hex'), EXPECTED);",
    '});',
    '',
  ].join('\n'), 'utf8');
  const upstreamRun = spawnSync(process.execPath, ['--test', upstreamTest], {
    encoding: 'utf8', cwd: f.runDir, windowsHide: true,
  });
  session = startStep(session, { step: 'test-run', actor: HUMAN });
  session = finishStep(session, {
    step: 'test-run', actor: HUMAN,
    outcome: upstreamRun.status === 0 ? 'passed' : 'failed',
    summary: upstreamRun.status === 0 ? 'node --test passed' : 'node --test failed',
    evidenceRefs: evidenceRefs('node --test', `exit=${upstreamRun.status}`, 'runner:test-run'),
  });
  assert.equal(session.state, 'test-passed');
  assert.equal(replayEvents(session.events).digest, session.digest);

  f.service = service;
  f.review = review;
  f.session = session;
  f.worktree = result.worktreePath;
  f.candidateFile = candidateFile;
  f.candidateDigest = candidateDigest;
  return review;
}

/** 真实 runners：所有命令都在 os.tmpdir() 隔离目录执行，主工作区零写入。 */
function makeQualityRunners(f, invocation = {}) {
  const sandbox = f.runDir;
  const copy = (name) => {
    const dest = path.join(sandbox, name);
    fs.copyFileSync(f.candidateFile, dest);
    return dest;
  };

  const lint = () => {
    invocation[QUALITY_GATE_CHECKS[0]] = (invocation[QUALITY_GATE_CHECKS[0]] ?? 0) + 1;
    const target = copy('lint-candidate.mjs');
    const r = spawnSync(process.execPath, ['--check', target], {
      encoding: 'utf8', cwd: sandbox, windowsHide: true,
    });
    const source = fs.readFileSync(target, 'utf8');
    const clean = !/\beval\s*\(|\bnew\s+Function\s*\(/.test(source)
      && !source.includes(CANARY) && !source.includes(f.dir);
    const ok = r.status === 0 && clean;
    return {
      outcome: ok ? 'passed' : 'failed',
      summary: ok ? 'node --check and lint rules passed in isolated sandbox' : 'lint failed',
      evidenceRefs: evidenceRefs('node --check', `exit=${r.status}`, 'runner:lint'),
    };
  };

  const typecheck = () => {
    invocation[QUALITY_GATE_CHECKS[1]] = (invocation[QUALITY_GATE_CHECKS[1]] ?? 0) + 1;
    const target = copy('typecheck-candidate.mjs');
    const r = spawnSync(process.execPath, ['--check', target], {
      encoding: 'utf8', cwd: sandbox, windowsHide: true,
    });
    const source = fs.readFileSync(target, 'utf8');
    const structural = source.includes('provenance')
      && source.includes('ATS-405 candidate draft')
      && source.includes('throw new Error(');
    const ok = r.status === 0 && structural;
    return {
      outcome: ok ? 'passed' : 'failed',
      summary: ok ? 'read-only type/structure check passed' : 'structure check failed',
      evidenceRefs: evidenceRefs('structure', ok ? 'provenance+exports' : 'missing', 'runner:typecheck'),
    };
  };

  const controlledRetest = () => {
    invocation[QUALITY_GATE_CHECKS[2]] = (invocation[QUALITY_GATE_CHECKS[2]] ?? 0) + 1;
    const target = copy('candidate.mjs');
    const testFile = path.join(sandbox, 'controlled-retest.test.mjs');
    fs.writeFileSync(testFile, [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import fs from 'node:fs';",
      "import crypto from 'node:crypto';",
      `const EXPECTED = '${f.candidateDigest}';`,
      `const REVIEW_DIGEST = '${f.review.digest}';`,
      "test('controlled retest verifies reviewed candidate digest', () => {",
      "  const text = fs.readFileSync(new URL('./candidate.mjs', import.meta.url), 'utf8');",
      "  assert.equal(crypto.createHash('sha256').update(text, 'utf8').digest('hex'), EXPECTED);",
      "  assert.ok(REVIEW_DIGEST.length === 64);",
      "  assert.ok(text.includes('provenance'));",
      '});',
      '',
    ].join('\n'), 'utf8');
    const r = spawnSync(process.execPath, ['--test', testFile], {
      encoding: 'utf8', cwd: sandbox, windowsHide: true,
    });
    return {
      outcome: r.status === 0 ? 'passed' : 'failed',
      summary: r.status === 0 ? 'node --test controlled retest passed in isolated sandbox' : 'retest failed',
      evidenceRefs: evidenceRefs('node --test', `exit=${r.status}`, 'runner:controlled-retest'),
    };
  };

  return { lint, typecheck, 'controlled-retest': controlledRetest };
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

function assertSanitized(text, f) {
  assert.ok(!text.includes(CANARY), 'canary absolute path leaked');
  assert.ok(!text.includes(f.dir), 'temp root absolute path leaked');
  assert.ok(!text.includes(f.worktree), 'worktree absolute path leaked');
  assert.ok(!text.includes(f.repo), 'repo absolute path leaked');
}

test('IT-01 full chain planner -> generator -> worktree -> review -> approval -> quality gate', async () => {
  const f = fixture();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (...args) => { fetchCalls += 1; return originalFetch(...args); };
  try {
    const before = snapshot(f.repo);
    const headBefore = git(f.repo, ['rev-parse', 'HEAD']).trim();
    const countBefore = git(f.repo, ['rev-list', '--count', 'HEAD']).trim();
    await buildChain(f);
    const invocation = {};
    const runners = makeQualityRunners(f, invocation);
    const decision = assertionDecision(false, false);

    let g = createQualityGate({ session: f.session, review: f.review, assertionDecision: decision });
    assert.equal(g.status, 'blocked');
    assert.equal(g.sessionReviewDigest, f.review.digest);
    assert.equal(g.assertionGuard.status, 'clear');
    for (const check of QUALITY_GATE_CHECKS) {
      g = runQualityGate(g, { actor: RUNNER, runners });
      assert.equal(g.checks.at(-1).check, check);
      assert.equal(g.checks.at(-1).outcome, 'passed');
    }
    assert.deepEqual(invocation, { lint: 1, typecheck: 1, 'controlled-retest': 1 });
    assert.equal(g.status, 'passed');
    assert.equal(g.handoff.mergeAction, QUALITY_GATE_HANDOFF_ACTION);
    assert.equal(g.handoff.reviewDigest, f.review.digest);
    assert.equal(g.handoff.assertionDigest, decision.digest);
    assert.equal(replayChecks(g.checks, g.digest).digest, g.digest);
    assert.equal(replayEvents(f.session.events).digest, f.session.digest);
    assertSanitized(JSON.stringify(g), f);
    assert.equal(fetchCalls, 0, 'deterministic path must make zero network calls');
    assert.deepEqual(snapshot(f.repo), before, 'main repo file tree must be byte-identical');
    assert.equal(git(f.repo, ['rev-parse', 'HEAD']).trim(), headBefore);
    assert.equal(git(f.repo, ['rev-list', '--count', 'HEAD']).trim(), countBefore, 'no commit created');
    assert.equal(git(f.repo, ['status', '--porcelain']).trim(), '');
    assert.throws(() => forcePass(), { code: QUALITY_GATE_MERGE_FORBIDDEN });
    assert.throws(() => merge(), { code: QUALITY_GATE_MERGE_FORBIDDEN });
    f.service.cleanup({ worktreePath: f.worktree });
  } finally {
    globalThis.fetch = originalFetch;
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-02 weakened vs clean assertionDecision contrast on the real chain', async () => {
  const f = fixture();
  try {
    const before = snapshot(f.repo);
    const headBefore = git(f.repo, ['rev-parse', 'HEAD']).trim();
    await buildChain(f);
    const invocation = {};
    const runners = makeQualityRunners(f, invocation);
    const weakened = assertionDecision(true, true);
    const blocked = createQualityGate({
      session: f.session, review: f.review, assertionDecision: weakened,
    });
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.assertionGuard.verdict, 'QUALITY_GATE_ASSERTION_WEAKENED');
    assert.throws(() => runQualityGate(blocked, { actor: RUNNER, runners }),
      { code: 'QUALITY_GATE_ASSERTION_WEAKENED' });
    assert.deepEqual(invocation, {}, 'no runner may run under a weakened assertion decision');

    const missing = createQualityGate({ session: f.session, review: f.review });
    assert.equal(missing.status, 'blocked');
    assert.throws(() => runQualityGate(missing, { actor: RUNNER, runners }),
      { code: 'QUALITY_GATE_ASSERTION_DECISION_REQUIRED' });

    const clean = createQualityGate({
      session: f.session, review: f.review, assertionDecision: assertionDecision(false, false),
    });
    assert.notEqual(clean.digest, blocked.digest, 'gate.digest must cover the assertion guard');
    let passed = clean;
    for (let i = 0; i < QUALITY_GATE_CHECKS.length; i += 1) {
      passed = runQualityGate(passed, { actor: RUNNER, runners });
    }
    assert.equal(passed.status, 'passed');
    assert.deepEqual(snapshot(f.repo), before);
    assert.equal(git(f.repo, ['rev-parse', 'HEAD']).trim(), headBefore);
    f.service.cleanup({ worktreePath: f.worktree });
  } finally {
    fs.rmSync(f.dir, { recursive: true, force: true });
  }
});

test('IT-03 real HTTP handler with freePort(), ATS_DATA_DIR, ATS_PORT and real runners', async () => {
  const f = fixture();
  const savedDataDir = process.env.ATS_DATA_DIR;
  const savedPort = process.env.ATS_PORT;
  process.env.ATS_DATA_DIR = path.join(f.dir, 'ats-data');
  try {
    const before = snapshot(f.repo);
    const headBefore = git(f.repo, ['rev-parse', 'HEAD']).trim();
    await buildChain(f);
    const handler = createQualityGateHandler({ runners: makeQualityRunners(f) });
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
        const contract = await fetch(`${base}/api/quality-gate/contract`);
        assert.equal(contract.status, 200);
        const described = await contract.json();
        assert.equal(described.contract, 'ai-quality-gate/v1');
        assertSanitized(JSON.stringify(described), f);

        const created = await post('/api/quality-gate/gates', {
          session: f.session, review: f.review, assertionDecision: assertionDecision(false, false),
        });
        assert.equal(created.status, 201);
        const gate = await created.json();
        const id = gate.gateId;
        assertSanitized(JSON.stringify(gate), f);

        const forced = await post(`/api/quality-gate/gates/${id}/force-pass`, {});
        assert.equal(forced.status, 403);
        assert.deepEqual(await forced.json(), { error: QUALITY_GATE_MERGE_FORBIDDEN });
        const merged = await post('/api/quality-gate/merge', {});
        assert.equal(merged.status, 403);
        assert.deepEqual(await merged.json(), { error: QUALITY_GATE_MERGE_FORBIDDEN });

        for (let i = 0; i < QUALITY_GATE_CHECKS.length; i += 1) {
          const run = await post(`/api/quality-gate/gates/${id}/run`, {
            actor: RUNNER,
            runners: { lint: () => ({ outcome: 'passed', summary: 'body injected' }) },
          });
          assert.equal(run.status, 200);
          assertSanitized(await run.text(), f);
        }
        const final = await (await fetch(`${base}/api/quality-gate/gates/${id}`)).json();
        assert.equal(final.status, 'passed');
        assert.equal(final.handoff.mergeAction, QUALITY_GATE_HANDOFF_ACTION);
        const checksRes = await (await fetch(`${base}/api/quality-gate/gates/${id}/checks`)).json();
        assert.equal(checksRes.digest, final.digest);
        const replayed = replayChecks(checksRes.checks, checksRes.digest);
        assert.equal(replayed.gate.digest, final.digest);
        const wrongMethod = await fetch(`${base}/api/quality-gate/contract`, { method: 'POST' });
        assert.equal(wrongMethod.status, 405);
        assert.equal((await wrongMethod.json()).error, 'METHOD_NOT_ALLOWED');
        const missing = await fetch(`${base}/api/quality-gate/nope`);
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

test('IT-04 static guard: clean model OK, injected git commit + execSync turns DEFECT', () => {
  const guard = path.join(ROOT, 'tools', 'ats409-probes', 'no-force-pass.mjs');
  const clean = spawnSync(process.execPath, [guard], { encoding: 'utf8', timeout: 30000 });
  assert.equal(clean.status, 0, `clean guard failed: ${clean.stdout}\n${clean.stderr}`);
  assert.ok(clean.stdout.includes('POSITIVE_EXIT 0'));
  const injected = spawnSync(process.execPath, [guard, '--inject'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(injected.status, 1, `'--inject' must turn the guard red: ${injected.stdout}\n${injected.stderr}`);
  assert.ok(injected.stdout.includes('INJECT_EXIT 1'));
  assert.ok(injected.stdout.includes('git commit'));
});
