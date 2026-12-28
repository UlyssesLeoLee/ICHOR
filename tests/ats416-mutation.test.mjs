/**
 * ATS-416 注入缺陷负控：M1–M13 每项核心断言在 os.tmpdir() 临时副本内注入缺陷，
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

import { unifiedDiff } from '../server/ai/worktree/candidate.mjs';
import { parseUnifiedDiff } from '../server/ai/diff-review/diff.mjs';
import * as clean from '../server/ai/assertion-guard/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PATH = `candidates/ti_${'a'.repeat(24)}.spec.mjs.draft`;
const CANARY = 'C:\\ats416-mutation-canary\\never-echo-this\\workspace';
const REFS = Object.freeze([
  Object.freeze({ kind: 'diff-sha256', label: 'diff.sha256', value: 'b'.repeat(64), source: 'ats406-result' }),
]);
const codeOf = (fn) => {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
};

function makeReview(oldText, newText, mutate = {}) {
  const { text: diffText } = unifiedDiff({
    oldText, newText, fromLabel: `a/${PATH}`, toLabel: `b/${PATH}`,
  });
  const parsed = parseUnifiedDiff(diffText);
  const body = {
    contract: 'ai-diff-review/v1',
    defaultDisposition: 'not-adopted',
    adoptionPolicy: 'human-only; no apply, merge, commit or execution',
    evidenceRefs: REFS,
    files: parsed.files.map((f) => ({
      ...f,
      hunks: f.hunks.map((h) => ({ ...h, evidenceRefs: REFS, impactedTests: [] })),
      evidenceRefs: REFS,
      impactedTests: [],
    })),
    impactedTests: [],
    stats: parsed.stats,
    summary: {},
    ...mutate,
  };
  return Object.freeze({ ...body, digest: clean.reviewDigest(body) });
}

/** copies = [{ file: 'analyze.mjs', from, to }, ...] */
async function mutated(copies) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats416-mut-'));
  fs.cpSync(path.join(ROOT, 'server', 'ai', 'assertion-guard'), dir, { recursive: true });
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

const EXPECT_REMOVED = makeReview(
  "expect(locator).toBeVisible();\n",
  'console.log(locator);\n',
);
const TIMEOUT_RELAXED = makeReview(
  'await page.waitForURL("/home", { timeout: 1000 });\n',
  'await page.waitForURL("/home", { timeout: 30000 });\n',
);
const FIXME_ADDED = makeReview(
  'const x = 1;\n',
  "test.fixme('not ready', async () => {});\n",
);
const SOFT_ADDED = makeReview(
  'const x = 1;\n',
  'expect.soft(value).toBeVisible();\n',
);
const SWALLOW_ADDED = makeReview(
  'const x = 1;\n',
  'try { await act(); } catch (e) {}\n',
);
const CLEAN = makeReview('const x = 1;\n', 'const x = 2;\n');

test('M1 removed-expect detection disabled -> deleted assertion passes (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'analyze.mjs',
    from: '    if (delAssertions.length > 0 && addAssertions.length === 0) {',
    to: '    if (false && delAssertions.length > 0 && addAssertions.length === 0) {',
  }]);
  try {
    assert.equal(mod.analyzeAssertionChanges(EXPECT_REMOVED).weakened, false, 'mutation disabled removed-expect detection');
    assert.equal(clean.analyzeAssertionChanges(EXPECT_REMOVED).weakened, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M2 timeout relaxation detection disabled -> increased timeout passes (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'analyze.mjs',
    from: '      if (s.timeoutValue > maxDelTimeout) {',
    to: '      if (false && s.timeoutValue > maxDelTimeout) {',
  }]);
  try {
    assert.equal(mod.analyzeAssertionChanges(TIMEOUT_RELAXED).weakened, false, 'mutation disabled timeout detection');
    assert.equal(clean.analyzeAssertionChanges(TIMEOUT_RELAXED).weakened, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M3 skip/fixme detection disabled -> test.fixme passes (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'analyze.mjs',
    from: "    if (s.skip) emit('skip-or-fixme',",
    to: "    if (false && s.skip) emit('skip-or-fixme',",
  }]);
  try {
    assert.equal(mod.analyzeAssertionChanges(FIXME_ADDED).weakened, false, 'mutation disabled skip detection');
    assert.equal(clean.analyzeAssertionChanges(FIXME_ADDED).weakened, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M4 expect.soft detection disabled -> soft assertion passes (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'analyze.mjs',
    from: "    if (s.softExpect) emit('expect-soft',",
    to: "    if (false && s.softExpect) emit('expect-soft',",
  }]);
  try {
    assert.equal(mod.analyzeAssertionChanges(SOFT_ADDED).weakened, false, 'mutation disabled expect.soft detection');
    assert.equal(clean.analyzeAssertionChanges(SOFT_ADDED).weakened, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M5 swallowed-error detection disabled -> catch{} passes (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'analyze.mjs',
    from: "    if (s.swallow) emit('swallowed-error',",
    to: "    if (false && s.swallow) emit('swallowed-error',",
  }]);
  try {
    assert.equal(mod.analyzeAssertionChanges(SWALLOW_ADDED).weakened, false, 'mutation disabled swallow detection');
    assert.equal(clean.analyzeAssertionChanges(SWALLOW_ADDED).weakened, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M6 high-risk review flag disabled -> weakened decision is not high risk (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'analyze.mjs',
    from: '  const requiresHighRiskReview = weakened || hasWaitStrategyChange;',
    to: '  const requiresHighRiskReview = false;',
  }]);
  try {
    assert.equal(mod.analyzeAssertionChanges(TIMEOUT_RELAXED).requiresHighRiskReview, false,
      'mutation disabled high-risk review flag');
    assert.equal(clean.analyzeAssertionChanges(TIMEOUT_RELAXED).requiresHighRiskReview, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M7 autoCommit refusal disabled -> no error thrown (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: "  fail('ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN',\n    'AI auto commit is forbidden",
    to: "  if (false) fail('ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN',\n    'AI auto commit is forbidden",
  }]);
  try {
    assert.equal(codeOf(() => mod.autoCommit()), null, 'mutation allowed auto commit');
    assert.equal(codeOf(() => clean.autoCommit()), 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M8 autoMerge refusal disabled -> no error thrown (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: "  fail('ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN',\n    'AI auto merge is forbidden",
    to: "  if (false) fail('ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN',\n    'AI auto merge is forbidden",
  }]);
  try {
    assert.equal(codeOf(() => mod.autoMerge()), null, 'mutation allowed auto merge');
    assert.equal(codeOf(() => clean.autoMerge()), 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M9 reviewDigest binding disabled -> tampered digest accepted (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'diff.mjs',
    from: "  if (reviewDigest(withoutDigest) !== digest) invalidReview('digest-mismatch');",
    to: "  if (false && reviewDigest(withoutDigest) !== digest) invalidReview('digest-mismatch');",
  }]);
  const tampered = { ...CLEAN, digest: '0'.repeat(64) };
  try {
    assert.equal(mod.analyzeAssertionChanges(tampered).weakened, false, 'mutation accepted tampered review digest');
    assert.equal(codeOf(() => clean.analyzeAssertionChanges(tampered)), 'ASSERTION_GUARD_REVIEW_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M10 digest no longer covers findings -> findings changes are invisible (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'analyze.mjs',
    from: '  return sha256Hex(canonicalJson(decisionWithoutDigest));',
    to: '  return sha256Hex(canonicalJson({ ...decisionWithoutDigest, findings: [] }));',
  }]);
  const { digest: _d, ...withoutFindings } = clean.analyzeAssertionChanges(EXPECT_REMOVED);
  const stripped = { ...withoutFindings, findings: [] };
  try {
    assert.equal(mod.decisionDigest(withoutFindings), mod.decisionDigest(stripped),
      'mutation made digest ignore findings');
    assert.notEqual(clean.decisionDigest(withoutFindings), clean.decisionDigest(stripped));
    assert.equal(clean.analyzeAssertionChanges(EXPECT_REMOVED).digest, clean.decisionDigest(withoutFindings));
    assert.notEqual(clean.analyzeAssertionChanges(EXPECT_REMOVED).digest,
      clean.analyzeAssertionChanges(TIMEOUT_RELAXED).digest);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M11 handler echoes an absolute path -> canary leaked (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'handler.mjs',
    from: '        respond(res, 200, decision);',
    to: '        respond(res, 200, { ...decision, debugPath: process.cwd() });',
  }]);
  try {
    const mutant = await mockCall(mod.createAssertionGuardHandler(), 'POST', '/api/assertion-guard/analyze', { review: CLEAN });
    assert.equal(mutant.status, 200);
    assert.equal(JSON.parse(mutant.payload).debugPath, process.cwd(), 'mutation echoed an absolute path');
    const safe = await mockCall(clean.createAssertionGuardHandler(), 'POST', '/api/assertion-guard/analyze', { review: CLEAN });
    assert.equal(JSON.parse(safe.payload).debugPath, undefined);
    assert.ok(!safe.payload.includes(CANARY));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M12 internal-error redaction disabled -> 500 leaks canary (must be red)', async () => {
  const inject = () => { throw new Error(`internal stack mentioning ${CANARY}`); };
  const { mod, dir } = await mutated([{
    file: 'handler.mjs',
    from: "  const sendInternalError = (res) => err(res, 500, 'ASSERTION_GUARD_INTERNAL_ERROR');",
    to: "  const sendInternalError = (res) => respond(res, 500, { error: 'ASSERTION_GUARD_INTERNAL_ERROR', detail: String(process.cwd()) });",
  }]);
  try {
    const mutant = await mockCall(mod.createAssertionGuardHandler({ analyzer: inject }),
      'POST', '/api/assertion-guard/analyze', { review: CLEAN });
    assert.equal(mutant.status, 500);
    assert.equal(JSON.parse(mutant.payload).detail, process.cwd(), 'mutation leaked internal error detail');
    const safe = await mockCall(clean.createAssertionGuardHandler({ analyzer: inject }),
      'POST', '/api/assertion-guard/analyze', { review: CLEAN });
    assert.equal(safe.status, 500);
    assert.equal(safe.payload, '{"error":"ASSERTION_GUARD_INTERNAL_ERROR"}');
    assert.ok(!safe.payload.includes(CANARY));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M13 absolute-path evidence check disabled -> unsafe ref accepted (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'diff.mjs',
    from: '      if (hasForbiddenEvidenceShape(ref[key])) invalidEvidence(`${detail}-unsafe-${key}`);',
    to: '      if (false && hasForbiddenEvidenceShape(ref[key])) invalidEvidence(`${detail}-unsafe-${key}`);',
  }]);
  const badRefs = [{ ...REFS[0], value: CANARY }];
  const bad = makeReview('const x = 1;\n', 'const x = 2;\n', {
    evidenceRefs: badRefs,
    files: [{
      path: PATH, status: 'modified', stats: { added: 1, removed: 1, context: 0, hunks: 1 },
      hunks: [{
        header: '@@ -1,1 +1,1 @@', oldStart: 1, oldCount: 1, newStart: 1, newCount: 1,
        rows: [
          { kind: 'del', oldLine: 1, newLine: null, text: 'const x = 1;' },
          { kind: 'add', oldLine: null, newLine: 1, text: 'const x = 2;' },
        ],
        evidenceRefs: badRefs,
      }],
      evidenceRefs: badRefs,
    }],
    stats: { files: 1, added: 1, removed: 1, context: 0, hunks: 1 },
  });
  try {
    assert.equal(mod.analyzeAssertionChanges(bad).weakened, false, 'mutation accepted absolute-path evidence');
    assert.equal(codeOf(() => clean.analyzeAssertionChanges(bad)), 'ASSERTION_GUARD_EVIDENCE_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
