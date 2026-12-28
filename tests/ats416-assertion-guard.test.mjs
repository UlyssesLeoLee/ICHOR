/**
 * ATS-416 UT：ai-assertion-guard/v1 契约、断言弱化检测、digest、证据与 handler。
 * 零依赖 node --test；所有 review 由真实 ATS-406 unifiedDiff + ATS-407 parseUnifiedDiff 组装。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { unifiedDiff } from '../server/ai/worktree/candidate.mjs';
import { parseUnifiedDiff } from '../server/ai/diff-review/diff.mjs';
import {
  ASSERTION_GUARD_CONTRACT_VERSION,
  ASSERTION_GUARD_ERROR_CODES,
  analyzeAssertionChanges,
  autoCommit,
  autoMerge,
  canonicalJson,
  createAssertionGuardHandler,
  decisionDigest,
  describeAssertionGuardContract,
  hasForbiddenEvidenceShape,
  reviewDigest,
  sha256Hex,
  weakenAssertion,
} from '../server/ai/assertion-guard/index.mjs';

const PATH = `candidates/ti_${'a'.repeat(24)}.spec.mjs.draft`;
const CANARY = 'C:\\ats416-ut-canary\\never-echo-this\\workspace';
const REFS = Object.freeze([
  Object.freeze({ kind: 'diff-sha256', label: 'diff.sha256', value: 'b'.repeat(64), source: 'ats406-result' }),
  Object.freeze({ kind: 'draft-file', label: 'draft.fileName', value: PATH.split('/')[1], source: 'ats406-result' }),
]);
const codeOf = (fn) => {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
};

function makeReview(oldText, newText, mutate = {}) {
  const { text: diffText } = unifiedDiff({
    oldText, newText, fromLabel: `a/${PATH}`, toLabel: `b/${PATH}`,
  });
  const parsed = parseUnifiedDiff(diffText);
  const files = parsed.files.map((f) => ({
    ...f,
    hunks: f.hunks.map((h) => ({ ...h, evidenceRefs: REFS, impactedTests: [] })),
    evidenceRefs: REFS,
    impactedTests: [],
  }));
  const body = {
    contract: 'ai-diff-review/v1',
    defaultDisposition: 'not-adopted',
    adoptionPolicy: 'human-only; no apply, merge, commit or execution',
    evidenceRefs: REFS,
    files,
    impactedTests: [],
    stats: parsed.stats,
    summary: {
      files: parsed.stats.files, added: parsed.stats.added, removed: parsed.stats.removed,
      context: parsed.stats.context, hunks: parsed.stats.hunks, evidenceRefs: REFS.length,
      impactedTests: 0, impactedTestsUnknown: true, changedFiles: [PATH],
    },
    ...mutate,
  };
  return Object.freeze({ ...body, digest: reviewDigest(body) });
}

function mockCall(handler, method, url, body, rawBody) {
  const listeners = new Map();
  const req = { method, url, on(event, fn) { listeners.set(event, fn); return req; }, resume() { return req; } };
  const res = { status: 0, payload: null, writeHead(status) { res.status = status; }, end(text) { res.payload = text; } };
  const promise = handler(req, res);
  queueMicrotask(() => {
    if (rawBody !== undefined) listeners.get('data')?.(Buffer.from(rawBody, 'utf8'));
    else if (body !== undefined) listeners.get('data')?.(Buffer.from(JSON.stringify(body), 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({ handled, status: res.status, payload: res.payload }));
}

const CLEAN_OLD = [
  "import { test, expect } from '@playwright/test';",
  'test("nickname", async ({ page }) => {',
  "  await expect(page.getByText('昵称')).toBeVisible();",
  "  await expect(page.getByText('昵称')).toHaveText('小明');",
  '  await page.waitForURL("**/home", { timeout: 5000 });',
  '});',
  '',
].join('\n');
const CLEAN_NEW = [
  "import { test, expect } from '@playwright/test';",
  'test("nickname", async ({ page }) => {',
  "  await expect(page.getByText('昵称')).toBeVisible();",
  "  await expect(page.getByText('昵称')).toHaveText('小明');",
  '  await page.waitForURL("**/home", { timeout: 5000 });',
  '  await expect(page.title()).toContainText("昵称");',
  '});',
  '',
].join('\n');

test('UT-01 contract description, version and error codes are clean and centralised', () => {
  const described = describeAssertionGuardContract();
  assert.equal(described.contract, ASSERTION_GUARD_CONTRACT_VERSION);
  assert.equal(ASSERTION_GUARD_CONTRACT_VERSION, 'ai-assertion-guard/v1');
  assert.equal(described.adoptionPolicy, 'human-only; high-risk review required; no auto commit or merge');
  assert.deepEqual(described.errorCodes, [...ASSERTION_GUARD_ERROR_CODES]);
  assert.ok(ASSERTION_GUARD_ERROR_CODES.includes('ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN'));
  assert.equal(JSON.stringify(described), JSON.stringify(describeAssertionGuardContract()));
  assert.ok(!JSON.stringify(described).includes(CANARY));
  assert.ok(!JSON.stringify(described).includes(':\\'));
  assert.ok(hasForbiddenEvidenceShape(CANARY));
  assert.ok(hasForbiddenEvidenceShape('\\\\server\\share\\x'));
  assert.ok(hasForbiddenEvidenceShape('https://example.com/evidence'));
});

test('UT-02 clean diff yields low risk, no findings and recomputable frozen digest', () => {
  const decision = analyzeAssertionChanges(makeReview(CLEAN_OLD, CLEAN_NEW));
  assert.equal(decision.contract, 'ai-assertion-guard/v1');
  assert.equal(decision.weakened, false);
  assert.equal(decision.requiresHighRiskReview, false);
  assert.equal(decision.risk, 'low');
  assert.deepEqual(decision.findings, []);
  assert.equal(decision.autoMergeForbidden, true);
  assert.equal(decision.adoptionPolicy, 'human-only; high-risk review required; no auto commit or merge');
  assert.deepEqual(decision.evidenceRefs, [...REFS]);
  const { digest, ...rest } = decision;
  assert.equal(digest, decisionDigest(rest));
  assert.equal(digest, sha256Hex(canonicalJson(rest)));
  assert.ok(Object.isFrozen(decision));
  assert.ok(Object.isFrozen(decision.findings));
  assert.ok(Object.isFrozen(decision.evidenceRefs));
});

test('UT-03 removed expect replaced by log, comment or blank is detected as weakened', () => {
  for (const replacement of [
    '  console.log(page.getByText("昵称"));',
    '  // expect(page.getByText("昵称")).toBeVisible();',
    '  ',
  ]) {
    const oldText = "test('x', async ({ page }) => {\n  expect(page.getByText('昵称')).toBeVisible();\n});\n";
    const newText = `test('x', async ({ page }) => {\n${replacement}\n});\n`;
    const decision = analyzeAssertionChanges(makeReview(oldText, newText));
    assert.equal(decision.weakened, true, `replacement: ${replacement}`);
    assert.equal(decision.requiresHighRiskReview, true);
    assert.equal(decision.risk, 'high');
    assert.ok(decision.findings.some((f) => f.kind === 'assertion-removed' || f.kind === 'assertion-swallowed'));
    assert.equal(decision.findings[0].path, PATH);
    assert.ok(Number.isInteger(decision.findings[0].line));
    assert.deepEqual(decision.findings[0].evidenceRefs, [...REFS]);
  }
});

test('UT-04 relaxed matcher and wildcard/truthy replacement are detected', () => {
  const cases = [
    ["expect(v).toEqual('abc');", "expect(v).toContain('abc');"],
    ['expect(locator).toBeVisible();', 'expect(locator).toBeTruthy();'],
    ["expect(text).toHaveText('欢迎');", 'expect(text).toMatch(/.*/);'],
    ["expect(text).toHaveText('欢迎');", 'expect(text).toEqual(expect.anything());'],
    ["expect(page.getByText('昵称')).toContainText('昵称');", 'expect(page.getByText("昵称")).toContainText("");'],
  ];
  for (const [oldLine, newLine] of cases) {
    const decision = analyzeAssertionChanges(makeReview(`${oldLine}\n`, `${newLine}\n`));
    assert.equal(decision.weakened, true, `${oldLine} -> ${newLine}`);
    assert.equal(decision.requiresHighRiskReview, true);
    assert.ok(decision.findings.some((f) => f.kind === 'assertion-weakened'),
      `expected assertion-weakened for ${oldLine} -> ${newLine}`);
  }
});

test('UT-05 skip / fixme / only and expect.soft are detected (case-insensitive, whitespace tolerant)', () => {
  for (const added of [
    "test.fixme('not ready', async () => {});",
    "test.skip('skip', async () => {});",
    "test.only('only', async () => {});",
    "  TEST . FIXME ( true ) ;",
    '  expect . soft (value) . toBeVisible ( ) ;',
  ]) {
    const decision = analyzeAssertionChanges(makeReview('const x = 1;\n', `const x = 1;\n${added}\n`));
    assert.equal(decision.weakened, true, `added: ${added}`);
    assert.equal(decision.requiresHighRiskReview, true);
    assert.ok(decision.findings.some((f) => f.kind === 'skip-or-fixme' || f.kind === 'expect-soft'));
  }
});

test('UT-06 timeout relaxation, wait removal and timeout setters force high-risk review', () => {
  const cases = [
    ['await page.waitForURL("/home", { timeout: 1000 });', 'await page.waitForURL("/home", { timeout: 30000 });'],
    ['await page.waitForURL("/home");', 'await page.goto("/home");'],
    ['const x = 1;', 'test.setTimeout(60000);'],
    ['const x = 1;', 'page.setDefaultTimeout(60000);'],
    ['await page.waitForTimeout(100);', 'const x = 1;'],
  ];
  for (const [oldLine, newLine] of cases) {
    const decision = analyzeAssertionChanges(makeReview(`${oldLine}\n`, `${newLine}\n`));
    assert.equal(decision.weakened, true, `${oldLine} -> ${newLine}`);
    assert.equal(decision.requiresHighRiskReview, true, 'wait/timeout policy must force high-risk review');
    assert.equal(decision.risk, 'high');
    assert.ok(decision.findings.some((f) => f.kind === 'wait-timeout-relaxed'));
  }
});

test('UT-07 swallowed catch blocks and logging-only replacements are detected', () => {
  const swallow = analyzeAssertionChanges(makeReview(
    'const x = 1;\n',
    'try { await act(); } catch (e) {}\n',
  ));
  assert.equal(swallow.weakened, true);
  assert.ok(swallow.findings.some((f) => f.kind === 'swallowed-error'));

  const logReplacement = analyzeAssertionChanges(makeReview(
    "expect(a).toEqual('ok');\n",
    'console.log(a);\n',
  ));
  assert.equal(logReplacement.weakened, true);
  assert.ok(logReplacement.findings.some((f) => f.kind === 'assertion-removed'
    || f.kind === 'assertion-swallowed'));
});

test('UT-08 review digest binding and tamper rejection', () => {
  const review = makeReview(CLEAN_OLD, CLEAN_NEW);
  assert.equal(analyzeAssertionChanges(review, { expectedReviewDigest: review.digest }).weakened, false);
  assert.equal(codeOf(() => analyzeAssertionChanges(review, { expectedReviewDigest: '0'.repeat(64) })),
    'ASSERTION_GUARD_REVIEW_INVALID');
  assert.equal(codeOf(() => analyzeAssertionChanges({ ...review, digest: '0'.repeat(64) })),
    'ASSERTION_GUARD_REVIEW_INVALID');
  assert.equal(codeOf(() => analyzeAssertionChanges({ ...review, defaultDisposition: 'adopted' })),
    'ASSERTION_GUARD_REVIEW_INVALID');
  assert.equal(codeOf(() => analyzeAssertionChanges({ ...review, contract: 'ai-diff-review/v0' })),
    'ASSERTION_GUARD_REVIEW_INVALID');
  const tampered = { ...review, stats: { ...review.stats, added: review.stats.added + 1 } };
  assert.equal(codeOf(() => analyzeAssertionChanges(tampered)), 'ASSERTION_GUARD_REVIEW_INVALID');
});

test('UT-09 illegal paths, truncated hunks and tampered stats are refused structurally', () => {
  const review = makeReview(CLEAN_OLD, CLEAN_NEW);
  const resign = (obj) => { const { digest: _old, ...rest } = obj; return { ...rest, digest: reviewDigest(rest) }; };
  const badPath = resign({ ...review, files: [{ ...review.files[0], path: '../escape.spec.mjs' }] });
  assert.equal(codeOf(() => analyzeAssertionChanges(badPath)), 'ASSERTION_GUARD_DIFF_INVALID');
  const absPath = resign({ ...review, files: [{ ...review.files[0], path: CANARY }] });
  assert.equal(codeOf(() => analyzeAssertionChanges(absPath)), 'ASSERTION_GUARD_DIFF_INVALID');
  const truncatedHunk = {
    ...review.files[0].hunks[0],
    rows: review.files[0].hunks[0].rows.slice(0, -1),
  };
  assert.equal(codeOf(() => analyzeAssertionChanges(
    resign({ ...review, files: [{ ...review.files[0], hunks: [truncatedHunk] }] }),
  )), 'ASSERTION_GUARD_DIFF_INVALID');
  assert.equal(codeOf(() => analyzeAssertionChanges(
    resign({ ...review, files: [{ ...review.files[0], stats: { ...review.files[0].stats, added: 999 } }] }),
  )), 'ASSERTION_GUARD_DIFF_INVALID');
});

test('UT-10 evidenceRefs reject absolute paths, UNC, drive letters, external links and forged refs', () => {
  const review = makeReview(CLEAN_OLD, CLEAN_NEW);
  const resign = (obj) => { const { digest: _old, ...rest } = obj; return { ...rest, digest: reviewDigest(rest) }; };
  for (const value of [CANARY, '\\\\server\\share\\ref', 'D:/workspace/spec.mjs', 'https://example.com/a']) {
    const refs = [{ ...REFS[0], value }];
    const tampered = resign({ ...review, evidenceRefs: refs, files: [{
      ...review.files[0], evidenceRefs: refs,
      hunks: review.files[0].hunks.map((h) => ({ ...h, evidenceRefs: refs })),
    }] });
    assert.equal(codeOf(() => analyzeAssertionChanges(tampered)),
      'ASSERTION_GUARD_EVIDENCE_INVALID', `value: ${value}`);
  }
  const forged = resign({ ...review, evidenceRefs: [{ ...REFS[0], value: 'c'.repeat(64) }] });
  assert.equal(codeOf(() => analyzeAssertionChanges(forged)), 'ASSERTION_GUARD_EVIDENCE_INVALID');
});

test('UT-11 autoCommit, autoMerge and weakenAssertion always throw', () => {
  for (const fn of [autoCommit, autoMerge, weakenAssertion]) {
    assert.equal(codeOf(() => fn(...[])), 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN');
    assert.equal(codeOf(() => fn({ force: true, actor: 'ai' })), 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN');
  }
});

test('UT-12 handler routes, 403 landing, structured 400/404/405/500 redaction and 1MB body limit', async () => {
  const cleanReview = makeReview(CLEAN_OLD, CLEAN_NEW);
  const weakReview = makeReview(
    "expect(a).toEqual('ok');\n",
    'console.log(a);\n',
  );
  const handler = createAssertionGuardHandler();
  assert.equal(await handler({ url: '/api/other', method: 'GET' }, {}), false);

  const contract = await mockCall(handler, 'GET', '/api/assertion-guard/contract');
  assert.equal(contract.status, 200);
  assert.equal(JSON.parse(contract.payload).contract, ASSERTION_GUARD_CONTRACT_VERSION);

  const clean = await mockCall(handler, 'POST', '/api/assertion-guard/analyze', { review: cleanReview });
  assert.equal(clean.status, 200);
  assert.equal(JSON.parse(clean.payload).weakened, false);
  const weak = await mockCall(handler, 'POST', '/api/assertion-guard/analyze', { review: weakReview });
  assert.equal(weak.status, 200);
  assert.equal(JSON.parse(weak.payload).weakened, true);
  assert.equal(JSON.parse(weak.payload).requiresHighRiskReview, true);
  assert.ok(!weak.payload.includes(CANARY));

  for (const route of ['/api/assertion-guard/auto-commit', '/api/assertion-guard/auto-merge']) {
    const r = await mockCall(handler, 'POST', route, {});
    assert.equal(r.status, 403);
    assert.equal(r.payload, '{"error":"ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN"}');
  }
  const bad = await mockCall(handler, 'POST', '/api/assertion-guard/analyze', { review: null });
  assert.equal(bad.status, 400);
  assert.equal(bad.payload, '{"error":"ASSERTION_GUARD_REVIEW_INVALID"}');
  const malformed = await mockCall(handler, 'POST', '/api/assertion-guard/analyze', undefined, '{not-json');
  assert.equal(malformed.status, 400);
  assert.equal(malformed.payload, '{"error":"INVALID_REQUEST_BODY"}');
  const tooLarge = await mockCall(handler, 'POST', '/api/assertion-guard/analyze',
    undefined, JSON.stringify({ review: 'x'.repeat(1024 * 1024 + 10) }));
  assert.equal(tooLarge.status, 400);
  assert.equal(tooLarge.payload, '{"error":"ASSERTION_GUARD_BODY_TOO_LARGE"}');
  const method = await mockCall(handler, 'POST', '/api/assertion-guard/contract');
  assert.equal(method.status, 405);
  assert.equal(method.payload, '{"error":"METHOD_NOT_ALLOWED"}');
  const missing = await mockCall(handler, 'GET', '/api/assertion-guard/nope');
  assert.equal(missing.status, 404);
  assert.equal(missing.payload, '{"error":"NOT_FOUND"}');

  const failing = createAssertionGuardHandler({
    analyzer: () => { throw new Error(`internal stack mentioning ${CANARY}`); },
  });
  const internal = await mockCall(failing, 'POST', '/api/assertion-guard/analyze', { review: cleanReview });
  assert.equal(internal.status, 500);
  assert.equal(internal.payload, '{"error":"ASSERTION_GUARD_INTERNAL_ERROR"}');
  assert.ok(!internal.payload.includes(CANARY));
});

test('UT-13 digest covers findings and findings carry locatable relative paths and lines', () => {
  const a = analyzeAssertionChanges(makeReview("expect(a).toEqual('ok');\n", "expect(a).toContain('ok');\n"));
  const b = analyzeAssertionChanges(makeReview("expect(a).toEqual('ok');\n", "expect(a).toContain('ok');\n  const z = 1;\n"));
  assert.notEqual(a.digest, b.digest);
  assert.ok(a.findings.length > 0);
  assert.equal(a.findings[0].path, PATH);
  assert.ok(a.findings[0].line >= 1);
  assert.equal(a.findings[0].evidenceRefs.length, REFS.length);
  assert.ok(!hasForbiddenEvidenceShape(a.findings[0].path));
});
