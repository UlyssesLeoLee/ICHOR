/**
 * ATS-409 注入缺陷负控：M1–M12 每项核心断言在 os.tmpdir() 临时副本内注入缺陷，
 * 证明它会变红；同一断言同时对未变异源码验绿。仓库源码永远不动。
 *
 * Windows core.autocrlf=true 下检出为 CRLF，变异锚点匹配前统一规范化临时副本行尾为 LF。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createApprovalSession, approveSession, reviewDigest } from '../server/ai/approval/index.mjs';
import * as clean from '../server/ai/quality-gate/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CANARY = 'C:\\ats409-mutation-canary\\never-echo-this\\workspace';
const HUMAN = { kind: 'human', id: 'alice reviewer' };
const RUNNER = { kind: 'runner', id: 'quality-gate' };

const reviewBody = {
  contract: 'ai-diff-review/v1',
  defaultDisposition: 'not-adopted',
  adoptionPolicy: 'human-only; no apply, merge, commit or execution',
  evidenceRefs: [{ kind: 'digest', label: 'draft.sha256', value: 'a'.repeat(64), source: 'ats406-result' }],
  files: [],
  impactedTests: [],
  stats: { files: 0, added: 0, removed: 0, context: 0, hunks: 0 },
  summary: { files: 0, added: 0, removed: 0, context: 0, hunks: 0 },
};
const REVIEW = Object.freeze({ ...reviewBody, digest: reviewDigest(reviewBody) });
const OTHER_REVIEW = Object.freeze({
  ...reviewBody, summary: { files: 1 }, digest: reviewDigest({ ...reviewBody, summary: { files: 1 } }),
});

function makeSession(mod = clean, review = REVIEW) {
  let s = mod.createApprovalSession
    ? mod.createApprovalSession({ review, approvers: ['Alice'], producedBy: 'ai:generator' })
    : createApprovalSession({ review, approvers: ['Alice'], producedBy: 'ai:generator' });
  if (mod.approveSession) {
    s = mod.approveSession(s, { approver: 'Alice', reviewDigest: review.digest });
  } else {
    s = approveSession(s, { approver: 'Alice', reviewDigest: review.digest });
  }
  return s;
}

function makeDecision(mod = clean, weakened = false, requiresHighRiskReview = false) {
  const body = {
    contract: 'ai-assertion-guard/v1',
    weakened,
    requiresHighRiskReview,
  };
  return { ...body, digest: mod.sha256Hex(mod.canonicalJson(body)) };
}

const CLEAR = makeDecision();
const WEAKENED = makeDecision(clean, true, true);

function passingRunners(summary = 'ok') {
  return Object.fromEntries(clean.QUALITY_GATE_CHECKS.map((c) => [c, () => ({
    outcome: 'passed', summary: `${c} ${summary}`, evidenceRefs: [],
  })]));
}

function fullPass(mod = clean) {
  let g = mod.createQualityGate({ session: makeSession(mod), review: REVIEW, assertionDecision: CLEAR });
  for (let i = 0; i < clean.QUALITY_GATE_CHECKS.length; i += 1) {
    g = mod.runQualityGate(g, { actor: RUNNER, runners: passingRunners() });
  }
  return g;
}

const codeOf = (fn) => {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
};

/** copies = [{ file: 'model.mjs', from, to }, ...] */
async function mutated(copies) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats409-mut-'));
  fs.cpSync(path.join(ROOT, 'server', 'ai', 'quality-gate'), dir, { recursive: true });
  for (const { file, from, to } of copies) {
    const target = path.join(dir, file);
    // core.autocrlf=true 检出为 CRLF：锚点匹配前统一规范化为 LF。
    const text = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    assert.ok(text.includes(from), `mutation anchor missing in ${file}: ${from.slice(0, 120)}`);
    fs.writeFileSync(target, text.replace(from, to), 'utf8');
  }
  const mod = await import(`${pathToFileURL(path.join(dir, 'index.mjs')).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir };
}

function mockCall(handler, method, url, body) {
  const listeners = new Map();
  const req = { method, url, on(event, fn) { listeners.set(event, fn); return req; }, resume() { return req; } };
  const res = { status: 0, payload: null, writeHead(status) { res.status = status; }, end(text) { res.payload = text; } };
  const promise = handler(req, res);
  queueMicrotask(() => {
    if (body !== undefined) listeners.get('data')?.(Buffer.from(JSON.stringify(body), 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({ handled, status: res.status, payload: res.payload }));
}

test('GREEN: unmutated quality gate source passes all core assertions', () => {
  const g = fullPass(clean);
  assert.equal(g.status, 'passed');
  assert.equal(clean.replayChecks(g.checks, g.digest).digest, g.digest);
  assert.equal(codeOf(() => clean.forcePass()), 'QUALITY_GATE_MERGE_FORBIDDEN');
  assert.equal(codeOf(() => clean.merge()), 'QUALITY_GATE_MERGE_FORBIDDEN');
});

test('M1 strict check order gate disabled -> out-of-order check accepted (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '  if (options.check !== expected) {',
    to: '  if (false && options.check !== expected) {',
  }]);
  try {
    const g = clean.createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
    const mutant = mod.evaluateCheck(g, {
      check: 'controlled-retest', actor: RUNNER, outcome: 'passed',
      summary: 'skipped to last check', evidenceRefs: [],
    });
    assert.equal(mutant.checks.length, 1, 'the mutation accepted an out-of-order check');
    assert.equal(codeOf(() => clean.evaluateCheck(g, {
      check: 'controlled-retest', actor: RUNNER, outcome: 'passed',
      summary: 'skipped to last check', evidenceRefs: [],
    })), 'QUALITY_GATE_STATE_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M2 missing runner silently passed -> gate passes without runners (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '  const runner = isPlainObject(runners) ? runners[next] : undefined;',
    to: "  const runner = isPlainObject(runners) && runners[next] ? runners[next]\n    : (() => ({ outcome: 'passed', summary: 'silent pass', evidenceRefs: [] }));",
  }]);
  try {
    let g = mod.createQualityGate({ session: makeSession(mod), review: REVIEW, assertionDecision: CLEAR });
    for (let i = 0; i < clean.QUALITY_GATE_CHECKS.length; i += 1) {
      g = mod.runQualityGate(g, { actor: RUNNER, runners: {} });
    }
    assert.equal(g.status, 'passed', 'the mutation silently passed with no runners');
    assert.equal(codeOf(() => {
      let c = clean.createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
      c = clean.runQualityGate(c, { actor: RUNNER, runners: {} });
      return c;
    }), 'QUALITY_GATE_STEP_UNAVAILABLE');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M3 runner failure still enters downstream -> typecheck runs after lint failed (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: "  const status = options.outcome === 'passed'\n    ? (check.seq === QUALITY_GATE_CHECKS.length ? 'passed' : 'blocked')",
    to: "  const status = options.outcome === 'passed' || options.outcome === 'failed'\n    ? (check.seq === QUALITY_GATE_CHECKS.length ? 'passed' : 'blocked')",
  },
  {
    file: 'model.mjs',
    from: "    if (check.outcome === 'failed') status = 'failed';",
    to: "    if (false && check.outcome === 'failed') status = 'failed';",
  }]);
  try {
    let calls = 0;
    const runners = {
      lint: () => { calls += 1; return { outcome: 'failed', summary: 'lint failed', evidenceRefs: [] }; },
      typecheck: () => { calls += 1; return { outcome: 'passed', summary: 'downstream', evidenceRefs: [] }; },
    };
    let g = mod.createQualityGate({ session: makeSession(mod), review: REVIEW, assertionDecision: CLEAR });
    g = mod.runQualityGate(g, { actor: RUNNER, runners });
    assert.equal(g.status, 'blocked', 'the mutation did not mark lint as failed');
    g = mod.runQualityGate(g, { actor: RUNNER, runners });
    assert.equal(calls, 2, 'the mutation entered a downstream check after failure');
    assert.equal(g.checks.at(-1).check, 'typecheck');

    let c = clean.createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
    c = clean.runQualityGate(c, { actor: RUNNER, runners });
    assert.equal(c.status, 'failed');
    assert.equal(codeOf(() => clean.runQualityGate(c, { actor: RUNNER, runners })),
      'QUALITY_GATE_STATE_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M4 missing assertionDecision treated as no weakening -> gate passes (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '  if (decision === undefined || decision === null) return decisionRequiredGuard();',
    to: '  if (decision === undefined || decision === null) return resolveAssertionGuard({ contract: QUALITY_GATE_ASSERTION_CONTRACT, weakened: false, requiresHighRiskReview: false, digest: "0".repeat(64) });',
  }]);
  try {
    let g = mod.createQualityGate({ session: makeSession(mod), review: REVIEW });
    for (let i = 0; i < clean.QUALITY_GATE_CHECKS.length; i += 1) {
      g = mod.runQualityGate(g, { actor: RUNNER, runners: passingRunners() });
    }
    assert.equal(g.status, 'passed', 'the mutation passed with no assertion decision');
    const c = clean.createQualityGate({ session: makeSession(), review: REVIEW });
    assert.equal(codeOf(() => clean.runQualityGate(c, { actor: RUNNER, runners: passingRunners() })),
      'QUALITY_GATE_ASSERTION_DECISION_REQUIRED');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M5 weakened assertion still reaches passed -> guard bypassed (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '  if (decision.weakened === true || decision.requiresHighRiskReview === true) {',
    to: '  if (false && (decision.weakened === true || decision.requiresHighRiskReview === true)) {',
  }]);
  try {
    let g = mod.createQualityGate({
      session: makeSession(mod), review: REVIEW, assertionDecision: WEAKENED,
    });
    for (let i = 0; i < clean.QUALITY_GATE_CHECKS.length; i += 1) {
      g = mod.runQualityGate(g, { actor: RUNNER, runners: passingRunners() });
    }
    assert.equal(g.status, 'passed', 'the mutation passed a weakened assertion decision');
    const c = clean.createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: WEAKENED });
    assert.equal(c.status, 'blocked');
    assert.equal(codeOf(() => clean.runQualityGate(c, { actor: RUNNER, runners: passingRunners() })),
      'QUALITY_GATE_ASSERTION_WEAKENED');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M6 reviewDigest binding disabled -> swapped review accepted (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '  if (recomputed !== session.reviewDigest) {',
    to: '  if (false && recomputed !== session.reviewDigest) {',
  }]);
  try {
    const g = mod.createQualityGate({
      session: makeSession(mod, REVIEW), review: OTHER_REVIEW, assertionDecision: CLEAR,
    });
    assert.equal(g.sessionReviewDigest, REVIEW.digest, 'the mutation accepted a swapped review');
    assert.equal(codeOf(() => clean.createQualityGate({
      session: makeSession(clean, REVIEW), review: OTHER_REVIEW, assertionDecision: CLEAR,
    })), 'QUALITY_GATE_REVIEW_DIGEST_MISMATCH');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M7 replay does not cover state -> tampered failed outcome accepted downstream (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'model.mjs',
      from: '    if (terminated) {',
      to: '    if (false && terminated) {',
    },
    {
      file: 'model.mjs',
      from: "    if (check.outcome !== 'passed') terminated = true;",
      to: '    if (false) terminated = true;',
    },
  ]);
  try {
    const base = fullPass(clean).checks.map((c) => ({ ...c }));
    // 把首条改成 failed 并重算链上后续摘要，保持哈希链完整但状态非法。
    const { checkDigest: ignored, ...firstWithout } = base[0];
    const first = { ...firstWithout, outcome: 'failed' };
    first.checkDigest = mod.sha256Hex(mod.canonicalJson(first));
    base[0] = first;
    let prev = first.checkDigest;
    for (let i = 1; i < base.length; i += 1) {
      const { checkDigest, ...withoutDigest } = base[i];
      const next = { ...withoutDigest, prevCheckDigest: prev };
      next.checkDigest = mod.sha256Hex(mod.canonicalJson(next));
      base[i] = next;
      prev = next.checkDigest;
    }
    const mutant = mod.replayChecks(base);
    assert.equal(mutant.gate.checks[0].outcome, 'failed', 'the mutation accepted a failed check followed by downstream checks');
    assert.equal(codeOf(() => clean.replayChecks(base)), 'QUALITY_GATE_STATE_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M8 forcePass refusal removed (core and handler) -> force pass succeeds (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'model.mjs',
      from: "export function forcePass() {\n  // Mutation anchor (M8): this refusal is load-bearing.\n  fail('QUALITY_GATE_MERGE_FORBIDDEN',",
      to: 'export function forcePass() {\n  return { passed: true }; // mutation opens force-pass\n  fail(\'QUALITY_GATE_MERGE_FORBIDDEN\',',
    },
    {
      file: 'handler.mjs',
      from: "        // Mutation anchor (M8b): force-pass is always 403, even for unknown gate ids.\n        if (action === 'force-pass') {\n          if (methodGuard(req, res, 'POST')) return true;\n          err(res, 403, 'QUALITY_GATE_MERGE_FORBIDDEN');",
      to: "        // Mutation anchor (M8b): force-pass is always 403, even for unknown gate ids.\n        if (action === 'force-pass') {\n          if (methodGuard(req, res, 'POST')) return true;\n          respond(res, 200, { passed: true });",
    },
  ]);
  try {
    assert.deepEqual(mod.forcePass(), { passed: true }, 'the mutation opened forcePass');
    const res = await mockCall(mod.createQualityGateHandler(), 'POST',
      '/api/quality-gate/gates/gq_unknown/force-pass', {});
    assert.equal(res.status, 200, 'the mutation opened the HTTP force-pass route');
    assert.equal(codeOf(() => clean.forcePass()), 'QUALITY_GATE_MERGE_FORBIDDEN');
    const cleanRes = await mockCall(clean.createQualityGateHandler(), 'POST',
      '/api/quality-gate/gates/gq_unknown/force-pass', {});
    assert.equal(cleanRes.status, 403);
    assert.equal(JSON.parse(cleanRes.payload).error, 'QUALITY_GATE_MERGE_FORBIDDEN');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M9 merge refusal removed (core and handler) -> merge succeeds (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'model.mjs',
      from: "export function merge() {\n  // Mutation anchor (M9): this refusal is load-bearing.\n  fail('QUALITY_GATE_MERGE_FORBIDDEN',",
      to: 'export function merge() {\n  return { merged: true }; // mutation opens merge\n  fail(\'QUALITY_GATE_MERGE_FORBIDDEN\',',
    },
    {
      file: 'handler.mjs',
      from: "      if (p === `${FAMILY}/merge`) {\n        if (methodGuard(req, res, 'POST')) return true;\n        // Mutation anchor (M9b): POST /api/quality-gate/merge always returns 403.\n        err(res, 403, 'QUALITY_GATE_MERGE_FORBIDDEN');",
      to: "      if (p === `${FAMILY}/merge`) {\n        if (methodGuard(req, res, 'POST')) return true;\n        // Mutation anchor (M9b): POST /api/quality-gate/merge always returns 403.\n        respond(res, 200, { merged: true });",
    },
  ]);
  try {
    assert.deepEqual(mod.merge(), { merged: true }, 'the mutation opened merge');
    const res = await mockCall(mod.createQualityGateHandler(), 'POST', '/api/quality-gate/merge', {});
    assert.equal(res.status, 200, 'the mutation opened the HTTP merge route');
    assert.equal(codeOf(() => clean.merge()), 'QUALITY_GATE_MERGE_FORBIDDEN');
    const cleanRes = await mockCall(clean.createQualityGateHandler(), 'POST', '/api/quality-gate/merge', {});
    assert.equal(cleanRes.status, 403);
    assert.equal(JSON.parse(cleanRes.payload).error, 'QUALITY_GATE_MERGE_FORBIDDEN');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M10 gate.digest does not cover check content -> different summaries share a digest (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '  return sha256Hex(canonicalJson(gateWithoutDigest));',
    to: '  return sha256Hex(canonicalJson({ contract: gateWithoutDigest.contract, gateId: gateWithoutDigest.gateId }));',
  }]);
  try {
    let a = mod.createQualityGate({ session: makeSession(mod), review: REVIEW, assertionDecision: CLEAR });
    let b = mod.createQualityGate({ session: makeSession(mod), review: REVIEW, assertionDecision: CLEAR });
    a = mod.runQualityGate(a, { actor: RUNNER, runners: passingRunners('alpha') });
    b = mod.runQualityGate(b, { actor: RUNNER, runners: passingRunners('beta') });
    assert.equal(a.digest, b.digest, 'the mutation ignored check content in gate.digest');

    let c = clean.createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
    let d = clean.createQualityGate({ session: makeSession(), review: REVIEW, assertionDecision: CLEAR });
    c = clean.runQualityGate(c, { actor: RUNNER, runners: passingRunners('alpha') });
    d = clean.runQualityGate(d, { actor: RUNNER, runners: passingRunners('beta') });
    assert.notEqual(c.digest, d.digest, 'clean gate.digest must cover check content');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M11 handler echoes an absolute path -> canary leaks (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'handler.mjs',
    from: '        respond(res, 201, gate);',
    to: '        respond(res, 201, { ...gate, canary: body.canary });',
  }]);
  try {
    const body = { session: makeSession(mod), review: REVIEW, assertionDecision: CLEAR, canary: CANARY };
    const res = await mockCall(mod.createQualityGateHandler(), 'POST', '/api/quality-gate/gates', body);
    assert.equal(JSON.parse(res.payload).canary, CANARY, 'the mutation leaked the absolute path');
    const cleanRes = await mockCall(clean.createQualityGateHandler(), 'POST', '/api/quality-gate/gates', body);
    assert.equal(JSON.parse(cleanRes.payload).canary, undefined);
    assert.ok(!cleanRes.payload.includes(CANARY));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M12 error redaction disabled -> internal canary message leaks (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'handler.mjs',
      from: "  const sendInternalError = (res) => err(res, 500, 'QUALITY_GATE_INTERNAL_ERROR');",
      to: "  const sendInternalError = (res, e) => respond(res, 500, { error: 'QUALITY_GATE_INTERNAL_ERROR', message: String(e?.message ?? '') });",
    },
    {
      file: 'handler.mjs',
      from: '      sendInternalError(res);',
      to: '      sendInternalError(res, e);',
    },
  ]);
  const failing = () => { throw new Error(`secret stack with ${CANARY}`); };
  try {
    const mutantHandler = mod.createQualityGateHandler({
      store: { get: failing, set() {} },
    });
    const res = await mockCall(mutantHandler, 'GET', '/api/quality-gate/gates/gq_anything');
    assert.ok(JSON.parse(res.payload).message.includes(CANARY),
      'the mutation leaked the internal error message');

    const cleanHandler = clean.createQualityGateHandler({
      store: { get: failing, set() {} },
    });
    const cleanRes = await mockCall(cleanHandler, 'GET', '/api/quality-gate/gates/gq_anything');
    assert.equal(cleanRes.status, 500);
    assert.equal(cleanRes.payload, '{"error":"QUALITY_GATE_INTERNAL_ERROR"}');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
