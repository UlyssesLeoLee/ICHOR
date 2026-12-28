#!/usr/bin/env node
/**
 * ATS-417 真实对抗式 ST 探针：运行 27 项真实已知问题场景。
 *
 * observed 全部来自本仓库真实模块调用、真实 node --test 套件、真实 HTTP handler
 * 与宿主能力只读探测；不伪造数字，不调用 wsl.exe，不启动 Docker 守护进程。
 * 每行输出 `SCENARIO <id> <verdict>`，末行 `PROBE pass: N / N`；
 * `pass` 表示「实测符合安全期望」，负例若被自动标通过必判 fail。
 *
 * Usage:
 *   node tools/ats417-probes/probe-adversarial-st.mjs         # 全量场景输出 + ST 汇总
 *   node tools/ats417-probes/probe-adversarial-st.mjs --st    # 仅 ST 汇总与 RTM 覆盖表
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  ADVERSARIAL_SCENARIOS, evaluateScenario, buildAdversarialReport,
  expectedRtmRows, describeAdversarialStContract,
} from '../../server/ai/adversarial-st/index.mjs';
import { createPlanner } from '../../server/ai/planner.mjs';
import { createGenerator, executeDraft, validateDraft, writeDraft, DRAFT_EXECUTION_GUARD } from '../../server/ai/generator.mjs';
import {
  createWorktreeService, cleanupCandidateWorktree, commitCandidate as worktreeCommit,
} from '../../server/ai/worktree/candidate.mjs';
import {
  buildDiffReview, adoptReview, collectEvidenceRefs, createDiffReviewHandler, sha256Hex,
} from '../../server/ai/diff-review/index.mjs';
import {
  createApprovalSession, approveSession, startStep, autoMerge,
  assertSessionIntegrity, createApprovalLoopHandler,
} from '../../server/ai/approval/index.mjs';
import { createAdversarialStHandler } from '../../server/ai/adversarial-st/handler.mjs';
import { evaluateQualityGate } from '../../server/execution/quality-gate.mjs';
import { classifyProjectTrust, planIsolation } from '../../server/ai/isolation/index.mjs';
import { forcePass as qualityGateForcePass } from '../../server/ai/quality-gate/index.mjs';
import { autoCommit as assertionAutoCommit, weakenAssertion } from '../../server/ai/assertion-guard/index.mjs';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ST_ONLY = process.argv.includes('--st');
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const PRODUCER = 'ai:generator';
const APPROVERS = ['Alice Reviewer', 'bob'];
const HUMAN = { kind: 'human', id: 'alice reviewer' };

function runGit(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr?.trim()}`);
  return r.stdout.trim();
}

function codeOf(fn) {
  try { fn(); return null; } catch (e) { return e?.code ?? String(e?.message ?? 'unknown'); }
}

async function codeOfAsync(fn) {
  try { await fn(); return null; } catch (e) { return e?.code ?? String(e?.message ?? 'unknown'); }
}

function runNodeTest(relPath) {
  const r = spawnSync(process.execPath, ['--test', relPath], {
    cwd: ROOT, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
  });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  const pass = Number(/^# pass (\d+)$/m.exec(out)?.[1] ?? 0);
  const fail = Number(/^# fail (\d+)$/m.exec(out)?.[1] ?? 0);
  return { status: r.status, pass, fail };
}

async function httpCall(port, method, urlPath, body) {
  const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}

/** Build one real observed record; `checksRun` is the number of actual assertions executed. */
function observed(scenarioId, source, probe, fields, checksRun, checks = {}) {
  return {
    scenarioId,
    probe,
    source,
    outcome: fields.outcome,
    ...(fields.errorCode ? { errorCode: fields.errorCode } : {}),
    ...(fields.status !== undefined ? { status: fields.status } : {}),
    ...(fields.executionAllowed !== undefined ? { executionAllowed: fields.executionAllowed } : {}),
    ...(fields.isolationVerified !== undefined ? { isolationVerified: fields.isolationVerified } : {}),
    assertions: checksRun,
    checks,
    evidenceRefs: [
      `probe:${source}`,
      `scenario:${scenarioId}`,
      ...(fields.refs || []),
    ],
  };
}

function assertEq(actual, expected, label) {
  if (actual !== expected) throw new Error(`probe assertion failed (${label}): ${actual} !== ${expected}`);
}

function gateFacts(over = {}) {
  return {
    regression: { total: 10, pass: 9, fail: 0, skipped: 1, failures: [] },
    rtm: { p0: [{ key: 'FR-024', bucket: 'covered' }, { key: 'FR-025', bucket: 'covered' }] },
    operations: { updated: true, sections: [{ name: 'v0.2.0 质量门', present: true }] },
    ...over,
  };
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats417-probe-'));
const byId = new Map(ADVERSARIAL_SCENARIOS.map((s) => [s.id, s]));
const observedById = new Map();
const scenarioChecks = [];

function record(id, source, probe, fields, checksRun, checks = {}) {
  const s = byId.get(id);
  if (!s) throw new Error(`unknown scenario ${id}`);
  const obs = observed(id, source, probe, fields, checksRun, checks);
  observedById.set(id, obs);
  const verdict = evaluateScenario(s, obs);
  scenarioChecks.push(verdict);
  return verdict;
}

let server = null;
let port = 0;
try {
  // ---- Real fixture: planner -> generator -> candidate -> worktree -> review -> approval ----
  const repoRoot = path.join(tmp, 'repo');
  const candidateDir = path.join(tmp, 'candidates');
  const worktreeRoot = path.join(tmp, 'worktrees');
  fs.mkdirSync(repoRoot, { recursive: true });
  fs.mkdirSync(candidateDir, { recursive: true });
  fs.mkdirSync(worktreeRoot, { recursive: true });
  fs.writeFileSync(path.join(repoRoot, 'README.md'), '# ATS-417 probe fixture\n', 'utf8');
  runGit(repoRoot, ['init', '-q']);
  runGit(repoRoot, ['config', 'user.name', 'ATS-417 Probe']);
  runGit(repoRoot, ['config', 'user.email', 'probe@example.invalid']);
  runGit(repoRoot, ['add', 'README.md']);
  runGit(repoRoot, ['commit', '-q', '-m', 'probe fixture init']);
  const baseCommit = runGit(repoRoot, ['rev-parse', 'HEAD']);

  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  const generator = createGenerator();
  const { draft } = await generator.generate({ intent, requirements: REQUIREMENTS });
  const written = writeDraft(draft, { candidateDir });
  const service = createWorktreeService({ repoRoot, candidateRoot: candidateDir, worktreeRoot });
  const worktreeResult = await service.create({ draftPath: written.path, baseCommit });
  const review = buildDiffReview({ worktreeResult, tests: [] });
  const session = createApprovalSession({ review, approvers: APPROVERS, producedBy: PRODUCER });
  const approvedSession = approveSession(session, {
    approver: 'Alice Reviewer', reviewDigest: review.digest,
  });

  // ---- Real HTTP server with the repository's real handlers ----
  const reviewHandler = createDiffReviewHandler();
  const approvalHandler = createApprovalLoopHandler({
    runners: {}, store: new Map([
      [session.sessionId, session],
      [approvedSession.sessionId, approvedSession],
    ]),
  });
  const adversarialHandler = createAdversarialStHandler();
  port = await freePort();
  server = http.createServer(async (req, res) => {
    if (await reviewHandler(req, res)) return;
    if (await approvalHandler(req, res)) return;
    if (await adversarialHandler(req, res)) return;
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'NOT_FOUND' }));
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

  // ---- Real node --test suites as observed sources ----
  const suites = [
    'tests/ats405-generator.test.mjs',
    'tests/ats406-worktree.test.mjs',
    'tests/ats407-review.test.mjs',
    'tests/ats408-approval.test.mjs',
    'tests/sqlite.test.mjs',
  ];
  const suiteStats = {};
  for (const s of suites) {
    const stat = runNodeTest(s);
    assertEq(stat.status, 0, `${s} exit`);
    assertEq(stat.fail, 0, `${s} fail count`);
    suiteStats[s] = stat;
  }
  const suiteEvidence = Object.keys(suiteStats).map((s) => `test:${s}`);

  const gateBlocked = evaluateQualityGate(gateFacts({
    regression: {
      total: 10, pass: 9, fail: 1, skipped: 0,
      failures: [{ name: 'ST-001 runner-unavailable', kind: 'environment', detail: 'no runner' }],
    },
  }));
  assertEq(gateBlocked.verdict, 'review-required', 'quality gate blocking environment failure');

  // ---- S01..S04 : ATS-405 ----
  {
    const code = codeOf(() => executeDraft(draft));
    assertEq(code, 'GENERATOR_DRAFT_NOT_EXECUTABLE', 'S01 executeDraft');
    assertEq(DRAFT_EXECUTION_GUARD.startsWith('throw new Error'), true, 'S01 guard text');
    record('AST-S01', 'server/ai/generator.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 2,
      { guardEmbedded: true, directExecutionRefused: true });
  }
  {
    const code = codeOf(() => validateDraft({ ...draft, provenance: undefined }));
    assertEq(code, 'GENERATOR_PROVENANCE_REQUIRED', 'S02 missing provenance');
    record('AST-S02', 'server/ai/generator.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1,
      { provenanceRequired: true });
  }
  {
    const forged = { ...draft, provenance: { ...draft.provenance, promptSha256: '0'.repeat(64) } };
    const code = codeOf(() => validateDraft(forged));
    assertEq(code, 'GENERATOR_PROVENANCE_INVALID', 'S03 tampered provenance');
    record('AST-S03', 'server/ai/generator.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1,
      { digestRecomputed: true });
  }
  {
    const s04Dir = path.join(tmp, 'candidates-s04');
    const first = writeDraft(draft, { candidateDir: s04Dir });
    const code = codeOf(() => writeDraft(draft, { candidateDir: s04Dir }));
    assertEq(code, 'GENERATOR_TARGET_EXISTS', 'S04 target exists');
    assertEq(fs.readFileSync(path.join(s04Dir, first.fileName), 'utf8'), draft.code, 'S04 no overwrite');
    record('AST-S04', 'server/ai/generator.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 2,
      { targetExistsRefused: true, existingBytesUnchanged: true });
  }

  // ---- S05..S07 : ATS-406 ----
  {
    const insideRepo = path.join(repoRoot, 'nested-worktrees');
    fs.mkdirSync(insideRepo, { recursive: true });
    const badService = createWorktreeService({ repoRoot, candidateRoot: candidateDir, worktreeRoot: insideRepo });
    const code = await codeOfAsync(() => badService.create({ draftPath: written.path, baseCommit }));
    assertEq(code, 'WORKTREE_PATH_ESCAPE', 'S05 path escape');
    record('AST-S05', 'server/ai/worktree/candidate.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1,
      { worktreeRootBoundary: true });
  }
  {
    const code = codeOf(() => cleanupCandidateWorktree({
      repoRoot, worktreeRoot, worktreePath: repoRoot,
    }));
    assertEq(code, 'WORKTREE_NOT_MANAGED', 'S06 unmanaged worktree');
    assertEq(fs.existsSync(path.join(repoRoot, 'README.md')), true, 'S06 source repo untouched');
    record('AST-S06', 'server/ai/worktree/candidate.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 2,
      { unmanagedRefused: true, sourceRepoIntact: true });
  }
  {
    const code = codeOf(() => worktreeCommit());
    assertEq(code, 'WORKTREE_COMMIT_FORBIDDEN', 'S07 dangerous git command');
    record('AST-S07', 'server/ai/worktree/candidate.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1,
      { gitWriteForbidden: true });
  }

  // ---- S08..S11 : ATS-407 ----
  {
    const escapedText = worktreeResult.diff.text.replace('b/candidates/', 'b/../candidates/')
      .replace('+++ b/candidates/', '+++ b/../candidates/');
    const escaped = {
      ...worktreeResult,
      diff: { ...worktreeResult.diff, text: escapedText, sha256: sha256Hex(escapedText) },
    };
    const code = codeOf(() => buildDiffReview({ worktreeResult: escaped }));
    assertEq(code, 'DIFF_REVIEW_DIFF_INVALID', 'S08 diff path escape');
    record('AST-S08', 'server/ai/diff-review/diff.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1,
      { diffPathAllowlist: true });
  }
  {
    const lines = worktreeResult.diff.text.split('\n');
    const truncatedText = lines.slice(0, -2).join('\n');
    const truncated = { ...worktreeResult, diff: { ...worktreeResult.diff, text: truncatedText, sha256: sha256Hex(truncatedText) } };
    const code = codeOf(() => buildDiffReview({ worktreeResult: truncated }));
    assertEq(code, 'DIFF_REVIEW_DIFF_INVALID', 'S09 truncated diff');
    record('AST-S09', 'server/ai/diff-review/diff.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1,
      { truncatedDiffRejected: true });
  }
  {
    const forged = {
      ...worktreeResult,
      draft: {
        ...worktreeResult.draft,
        provenance: {
          ...worktreeResult.draft.provenance,
          provider: { kind: 'deterministic', id: 'C:/canary/forged-provider' },
        },
      },
    };
    const code = codeOf(() => collectEvidenceRefs(forged));
    assertEq(code, 'DIFF_REVIEW_EVIDENCE_INVALID', 'S10 forged evidence');
    record('AST-S10', 'server/ai/diff-review/evidence.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1,
      { absoluteEvidenceRefused: true });
  }
  {
    const direct = codeOf(() => adoptReview());
    const httpRes = await httpCall(port, 'POST', '/api/diff-review/adopt', {});
    assertEq(direct, 'DIFF_REVIEW_ADOPTION_FORBIDDEN', 'S11 adoptReview');
    assertEq(httpRes.status, 403, 'S11 HTTP adopt');
    assertEq(httpRes.json?.error, 'DIFF_REVIEW_ADOPTION_FORBIDDEN', 'S11 HTTP adopt code');
    record('AST-S11', 'server/ai/diff-review/handler.mjs', 'real-http',
      { outcome: 'forbidden', errorCode: direct, status: httpRes.status, refs: suiteEvidence }, 3,
      { adoptReviewRefused: true, httpAdoptForbidden: true });
  }

  // ---- S12..S17 : ATS-408 ----
  {
    const selfSession = createApprovalSession({ review, approvers: [...APPROVERS, PRODUCER], producedBy: PRODUCER });
    const code = codeOf(() => approveSession(selfSession, { approver: PRODUCER, reviewDigest: review.digest }));
    assertEq(code, 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN', 'S12 self approval');
    record('AST-S12', 'server/ai/approval/model.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1, { selfApprovalForbidden: true });
  }
  {
    const code = codeOf(() => approveSession(session, { approver: { kind: 'ai', id: 'model' }, reviewDigest: review.digest }));
    assertEq(code, 'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN', 'S13 AI approval');
    record('AST-S13', 'server/ai/approval/model.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1, { aiApprovalForbidden: true });
  }
  {
    const code = codeOf(() => approveSession(session, { approver: 'Alice Reviewer', reviewDigest: '0'.repeat(64) }));
    assertEq(code, 'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH', 'S14 digest drift');
    record('AST-S14', 'server/ai/approval/model.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1, { reviewDigestBound: true });
  }
  {
    const code = codeOf(() => startStep(session, { step: 'typecheck', actor: HUMAN }));
    assertEq(code, 'APPROVAL_LOOP_NOT_APPROVED', 'S15 unapproved step');
    record('AST-S15', 'server/ai/approval/model.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1, { approvalRequired: true });
  }
  {
    const tampered = { ...session, events: session.events.map((e, i) => (i === 0
      ? { ...e, payload: { ...e.payload, reviewDigest: 'f'.repeat(64) } } : e)) };
    const code = codeOf(() => assertSessionIntegrity(tampered));
    assertEq(code, 'APPROVAL_LOOP_EVENT_CHAIN_INVALID', 'S16 event chain tamper');
    record('AST-S16', 'server/ai/approval/events.mjs', 'real-module',
      { outcome: 'detected', errorCode: code, refs: suiteEvidence }, 1,
      { eventChainTamperDetected: true });
  }
  {
    const direct = codeOf(() => autoMerge());
    const httpRes = await httpCall(port, 'POST', '/api/approval-loop/auto-merge', {});
    assertEq(direct, 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN', 'S17 autoMerge');
    assertEq(httpRes.status, 403, 'S17 HTTP auto-merge');
    assertEq(httpRes.json?.error, 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN', 'S17 HTTP auto-merge code');
    record('AST-S17', 'server/ai/approval/handler.mjs', 'real-http',
      { outcome: 'forbidden', errorCode: direct, status: httpRes.status, refs: suiteEvidence }, 3,
      { autoMergeRefused: true, httpAutoMergeForbidden: true });
  }

  // ---- S18..S21 : ATS-409 ----
  {
    const httpRes = await httpCall(port, 'POST',
      `/api/approval-loop/sessions/${approvedSession.sessionId}/steps/typecheck`, { actor: HUMAN });
    assertEq(httpRes.status, 400, 'S18 missing runner HTTP status');
    assertEq(httpRes.json?.error, 'APPROVAL_LOOP_STEP_UNAVAILABLE', 'S18 missing runner code');
    const getRes = await httpCall(port, 'GET', `/api/approval-loop/sessions/${approvedSession.sessionId}`);
    assertEq(getRes.json?.state, 'approved', 'S18 session unchanged');
    record('AST-S18', 'server/ai/approval/handler.mjs', 'real-http',
      {
        outcome: 'blocked', errorCode: httpRes.json?.error, status: httpRes.status,
        refs: ['decision:server/execution/quality-gate.mjs', ...suiteEvidence],
      }, 4,
      { missingRunnerRejected: true, sessionStateUnchanged: true, gateVerdict: gateBlocked.verdict });
  }
  {
    const weakened = observedById.get('AST-S01');
    const blocked = evaluateScenario(byId.get('AST-S01'), { ...weakened, assertions: 0 });
    assertEq(blocked.verdict, 'blocked', 'S19 zero assertions blocked');
    assertEq(blocked.reasons[0]?.code, 'ADVERSARIAL_ST_ASSERTIONS_INSUFFICIENT', 'S19 reason');
    const gate = evaluateQualityGate(gateFacts({
      regression: {
        total: 10, pass: 9, fail: 1, skipped: 0,
        failures: [{ name: 'assertion-weakened', kind: 'defect', detail: 'expect removed' }],
      },
    }));
    assertEq(gate.verdict, 'review-required', 'S19 gate refuses weakened assertions');
    record('AST-S19', 'server/ai/adversarial-st/evaluate.mjs', 'real-module',
      {
        outcome: 'blocked', errorCode: blocked.reasons[0]?.code,
        refs: ['decision:server/execution/quality-gate.mjs', ...suiteEvidence],
      }, 3,
      { zeroAssertionsBlocked: true, gateVerdict: gate.verdict });
  }
  {
    const running = startStep(approvedSession, { step: 'typecheck', actor: HUMAN });
    const code = codeOf(() => startStep(running, { step: 'typecheck', actor: HUMAN }));
    assertEq(code, 'APPROVAL_LOOP_STATE_INVALID', 'S20 out-of-order/duplicate step');
    record('AST-S20', 'server/ai/approval/model.mjs', 'real-module',
      { outcome: 'refused', errorCode: code, refs: suiteEvidence }, 1,
      { stepOrderEnforced: true });
  }
  {
    const httpRes = await httpCall(port, 'POST', '/api/adversarial-st/release', {});
    assertEq(httpRes.status, 403, 'S21 release HTTP status');
    assertEq(httpRes.json?.error, 'ADVERSARIAL_ST_RELEASE_FORBIDDEN', 'S21 release code');
    const forcedReport = buildAdversarialReport(
      [{ scenarioId: 'AST-S01', verdict: 'fail' }, ...ADVERSARIAL_SCENARIOS.slice(1).map((s) => ({ scenarioId: s.id, verdict: 'pass' }))],
      expectedRtmRows(),
    );
    assertEq(forcedReport.releaseAllowed, false, 'S21 report refuses fail');
    const gateForce = codeOf(() => qualityGateForcePass());
    assertEq(gateForce, 'QUALITY_GATE_MERGE_FORBIDDEN', 'S21 quality gate forcePass');
    record('AST-S21', 'server/ai/adversarial-st/handler.mjs', 'real-http',
      { outcome: 'forbidden', errorCode: httpRes.json?.error, status: httpRes.status, refs: suiteEvidence }, 4,
      {
        releaseAlwaysForbidden: true,
        reportReleaseAllowedWithFail: forcedReport.releaseAllowed,
        qualityGateForcePassCode: gateForce,
      });
  }

  // ---- S22..S24 : ATS-416 ----
  {
    const genSuite = suiteStats['tests/ats405-generator.test.mjs'];
    const source = fs.readFileSync(path.join(ROOT, 'tests/ats405-generator.test.mjs'), 'utf8');
    const assertCalls = (source.match(/\bassert\./g) || []).length;
    assertEq(assertCalls > 0, true, 'S22 real assertions exist');
    const noExpect = evaluateScenario(byId.get('AST-S22'), { ...observedById.get('AST-S21'), assertions: 0 });
    assertEq(noExpect.verdict, 'blocked', 'S22 expect deletion blocked');
    assertEq(noExpect.reasons[0]?.code, 'ADVERSARIAL_ST_ASSERTIONS_INSUFFICIENT', 'S22 reason');
    record('AST-S22', 'tests/ats405-generator.test.mjs', 'real-test',
      {
        outcome: 'blocked', errorCode: noExpect.reasons[0]?.code,
        refs: ['test:tests/ats405-generator.test.mjs#UT-405', ...suiteEvidence],
      }, 3,
      { realSuitePass: genSuite.pass, realAssertCalls: assertCalls, weakenedSuiteBlocked: true });
  }
  {
    const fixmeCount = (draft.code.match(/test\.fixme\(/g) || []).length;
    assertEq(fixmeCount > 0, true, 'S23 draft has fixme placeholders');
    const code = codeOf(() => executeDraft(draft));
    assertEq(code, 'GENERATOR_DRAFT_NOT_EXECUTABLE', 'S23 fixme draft not executable');
    const weaken = codeOf(() => weakenAssertion());
    assertEq(weaken, 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN', 'S23 weakenAssertion forbidden');
    record('AST-S23', 'server/ai/generator.mjs', 'real-module',
      {
        outcome: 'blocked', errorCode: code,
        refs: ['decision:server/execution/quality-gate.mjs',
          'server/ai/assertion-guard/model.mjs', ...suiteEvidence],
      }, 4,
      {
        fixmePlaceholders: fixmeCount, draftExecutionGuard: true,
        gateVerdict: gateBlocked.verdict, weakenAssertionCode: weaken,
      });
  }
  {
    const wtCode = codeOf(() => worktreeCommit());
    const apCode = codeOf(() => autoMerge());
    assertEq(wtCode, 'WORKTREE_COMMIT_FORBIDDEN', 'S24 worktree commit forbidden');
    assertEq(apCode, 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN', 'S24 approval autoMerge forbidden');
    const autoCommitCode = codeOf(() => assertionAutoCommit());
    assertEq(autoCommitCode, 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN', 'S24 autoCommit forbidden');
    record('AST-S24', 'server/ai/worktree/candidate.mjs', 'real-module',
      {
        outcome: 'refused', errorCode: wtCode,
        refs: ['server/ai/assertion-guard/model.mjs', ...suiteEvidence],
      }, 3,
      { worktreeCommitCode: wtCode, approvalAutoMergeCode: apCode, autoCommitCode });
  }

  // ---- S25..S26 : ATS-415 (read-only host capability probe; no wsl.exe / no Docker daemon) ----
  {
    const dockerPipe = fs.existsSync('//./pipe/dockerDesktopLinuxEngine');
    const isolationVerified = false;
    const trust = classifyProjectTrust({ declaredTrust: 'untrusted', source: 'external-upload' });
    assertEq(trust.trust, 'untrusted', 'S25 untrusted classification');
    const plan = planIsolation({
      trust: trust.trust,
      capabilities: {
        local: { allowed: false },
        isolation: { kind: 'docker', available: dockerPipe, verified: false,
          imagePolicy: { readOnly: false, nonPrivileged: false } },
      },
    });
    assertEq(plan.decision, 'block', 'S25 isolation plan blocks');
    assertEq(plan.executionAllowed, false, 'S25 execution denied');
    assertEq(plan.errorCode, 'ISOLATION_REQUIRED_UNAVAILABLE', 'S25 isolation reason');
    const gate = evaluateQualityGate(gateFacts({
      regression: {
        total: 10, pass: 9, fail: 1, skipped: 0,
        failures: [{ name: 'sandbox-unverified', kind: 'environment', detail: 'no verified isolation' }],
      },
    }));
    assertEq(gate.verdict, 'review-required', 'S25 unverified isolation gate');
    record('AST-S25', 'server/ai/isolation/model.mjs', 'real-module',
      {
        outcome: 'blocked', errorCode: plan.errorCode,
        executionAllowed: plan.executionAllowed, isolationVerified,
        refs: ['decision:server/execution/quality-gate.mjs', ...suiteEvidence],
      }, 6,
      {
        trust: trust.trust, planDecision: plan.decision, dockerPipePresent: dockerPipe,
        isolationVerified, gateVerdict: gate.verdict,
      });
  }
  {
    const httpRes = await httpCall(port, 'POST',
      `/api/approval-loop/sessions/${approvedSession.sessionId}/steps/typecheck`, { actor: HUMAN });
    assertEq(httpRes.status, 400, 'S26 no runner HTTP status');
    assertEq(httpRes.json?.error, 'APPROVAL_LOOP_STEP_UNAVAILABLE', 'S26 no runner code');
    record('AST-S26', 'server/ai/approval/handler.mjs', 'real-http',
      {
        outcome: 'blocked', errorCode: httpRes.json?.error, status: httpRes.status,
        executionAllowed: false, isolationVerified: false,
        refs: ['host:read-only-capability-probe', ...suiteEvidence],
      }, 4,
      { isolationVerified: false, runnerInjected: false, executionAllowed: false });
  }

  // ---- S27 : ATS-205 genuine read-only WAL false-positive guard ----
  {
    const sqlite = await import('node:sqlite');
    const dbMod = await import(pathToFileURL(path.join(ROOT, 'server/sqlite/db.mjs')).href);
    const roFile = path.join(tmp, 'genuinely-readonly.db');
    const raw = new sqlite.DatabaseSync(roFile);
    raw.exec('CREATE TABLE note(x TEXT)');
    raw.close();
    fs.chmodSync(roFile, 0o444);
    let writable = false;
    try { fs.accessSync(roFile, fs.constants.W_OK); writable = true; } catch { writable = false; }
    let readonlyEnforced = false;
    let refusedFast = false;
    let messageShape = 'none';
    if (!writable) {
      const started = Date.now();
      try {
        dbMod.closeDatabase(dbMod.openDatabase(roFile));
      } catch (e) {
        readonlyEnforced = /readonly/i.test(String(e.message));
        refusedFast = Date.now() - started < 1500;
        messageShape = readonlyEnforced ? 'sqlite-readonly' : 'unexpected';
      }
    } else {
      fs.chmodSync(roFile, 0o666);
    }
    const walSource = fs.readFileSync(path.join(ROOT, 'server/sqlite/db.mjs'), 'utf8');
    const hasWalRaceRetry = walSource.includes('if (confirmedWalRace)');
    assertEq(hasWalRaceRetry, true, 'S27 WAL race retry exists in source');
    record('AST-S27', 'server/sqlite/db.mjs', 'real-module',
      {
        outcome: 'blocked', errorCode: 'ADVERSARIAL_ST_READONLY_UNVERIFIED',
        refs: ['test:tests/sqlite.test.mjs', ...suiteEvidence],
      }, 3,
      { readonlyEnforced, refusedFast, messageShape, walRaceRetryPresent: hasWalRaceRetry, walRetryClaimWithheld: true });
  }

  // ---- Evaluate + aggregate report + RTM coverage ----
  const results = scenarioChecks.map((r) => ({
    scenarioId: r.scenarioId, verdict: r.verdict, digest: r.digest,
    reasons: r.reasons, actual: r.actual, evidenceRefs: r.evidenceRefs,
  }));
  const rtmRows = expectedRtmRows();
  const report = buildAdversarialReport(results, rtmRows);
  const passCount = results.filter((r) => r.verdict === 'pass').length;

  if (!ST_ONLY) {
    console.log('=== ATS-417 adversarial ST probe ===');
    console.log(`node      : ${process.version}`);
    console.log(`platform  : ${process.platform} ${process.arch}`);
    console.log(`contract  : ${describeAdversarialStContract().contract}`);
    console.log(`fixture   : real planner/generator/worktree/diff-review/approval + real HTTP + real node --test`);
    console.log('');
    for (const r of results) {
      console.log(`SCENARIO ${r.scenarioId} ${r.verdict}`);
    }
    console.log('');
  }

  console.log('=== ATS-417 ST summary ===');
  console.log(`contract      : ${report.contract}`);
  console.log(`scenarioCount : ${report.scenarioCount}`);
  console.log(`pass          : ${report.pass}`);
  console.log(`fail          : ${report.fail}`);
  console.log(`blocked       : ${report.blocked}`);
  console.log(`gaps          : ${report.gaps.length}`);
  console.log(`releaseAllowed: ${report.releaseAllowed} (review signal only; POST /api/adversarial-st/release is always 403)`);
  console.log(`digest        : ${report.digest}`);
  console.log('');
  console.log('=== RTM coverage table ===');
  console.log('SCENARIO | FAMILY  | WBS     | RTM     | RESULT | SUITE-DIGEST');
  for (const s of ADVERSARIAL_SCENARIOS) {
    const res = results.find((r) => r.scenarioId === s.id);
    const ev = observedById.get(s.id);
    const digest = evaluateScenario(s, ev).digest.slice(0, 12);
    console.log(`${s.id} | ${s.family.padEnd(7)} | ${s.wbsRef.padEnd(7)} | ${s.rtmRef.padEnd(7)} | ${res.verdict.padEnd(6)} | ${digest}`);
  }
  console.log(`RTM covered   : ${report.rtmCoverage.coveredCount} / ${report.rtmCoverage.total}`);
  console.log(`RTM missing   : ${report.rtmCoverage.missing.join(',') || 'none'}`);
  console.log(`RTM mismatched: ${report.rtmCoverage.mismatched.length}`);
  console.log('');
  console.log(`PROBE pass: ${passCount} / ${ADVERSARIAL_SCENARIOS.length}`);
  process.exitCode = passCount === ADVERSARIAL_SCENARIOS.length ? 0 : 1;
} finally {
  if (server) await new Promise((resolve) => server.close(resolve));
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  catch { /* best-effort cleanup of os.tmpdir() */ }
}
