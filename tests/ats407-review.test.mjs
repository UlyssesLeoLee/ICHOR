/**
 * ATS-407 UT：ai-diff-review/v1 纯内存审查模型与 handler 契约。
 *
 * 零外部依赖、零网络、零仓库写；用真实 ATS-404 planner + ATS-405 generator +
 * ATS-406 unifiedDiff 产出确定性夹具。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator } from '../server/ai/generator.mjs';
import { unifiedDiff } from '../server/ai/worktree/candidate.mjs';
import {
  DIFF_REVIEW_ADOPTION_POLICY,
  DIFF_REVIEW_CONTRACT_VERSION,
  DIFF_REVIEW_DEFAULT_DISPOSITION,
  DIFF_REVIEW_ERROR_CODES,
  adoptReview,
  buildDiffReview,
  canonicalJson,
  collectEvidenceRefs,
  createDiffReviewHandler,
  describeDiffReviewContract,
  identifyImpactedTests,
  parseUnifiedDiff,
  reviewDigest,
  sha256Hex,
} from '../server/ai/diff-review/index.mjs';

const CANARY = 'C:\\ats407-canary\\never-echo-this\\worktree';
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const INTENT_ID = 'ti_0123456789abcdef01234567';
const CANDIDATE = `candidates/${INTENT_ID}.spec.mjs.draft`;

function codeOf(fn) {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
}

function mockCall(handler, method, url, body, rawBody) {
  const listeners = new Map();
  const req = {
    method, url,
    on(event, fn) { listeners.set(event, fn); return req; },
    resume() { return req; },
  };
  const res = {
    status: 0, payload: null, headers: null,
    writeHead(status, headers) { res.status = status; res.headers = headers; },
    end(text) { res.payload = text; },
  };
  const promise = handler(req, res);
  queueMicrotask(() => {
    if (rawBody !== undefined) listeners.get('data')?.(Buffer.from(rawBody, 'utf8'));
    else if (body !== undefined) listeners.get('data')?.(Buffer.from(JSON.stringify(body), 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({ handled, status: res.status, payload: res.payload, headers: res.headers }));
}

const { intent, draft } = await createPlanner().plan({ requirements: REQUIREMENTS })
  .then(async ({ intent: planned }) => ({
    intent: planned,
    draft: (await createGenerator().generate({ intent: planned, requirements: REQUIREMENTS })).draft,
  }));

/** 用真实 planner/generator 结果组装 ATS-406 result；允许覆盖 diff.text 与 stats。 */
function makeResult({ diffText, stats, override = {} } = {}) {
  const text = diffText ?? unifiedDiff({
    oldText: '', newText: draft.code, fromLabel: '/dev/null',
    gitFromLabel: `a/${CANDIDATE}`, toLabel: `b/${CANDIDATE}`,
  }).text;
  const parsed = parseUnifiedDiff(text);
  const { generatedAt, ...reproducible } = draft.provenance;
  return {
    contract: 'worktree-candidate/v1',
    worktreePath: CANARY,
    baseCommit: 'a'.repeat(40),
    draft: { fileName: draft.fileName, sha256: sha256Hex(draft.code), provenance: reproducible },
    candidate: {
      relativePath: `candidates/${draft.fileName}`,
      sha256: sha256Hex(draft.code),
      bytes: Buffer.byteLength(draft.code, 'utf8'),
    },
    diff: {
      text,
      relativePath: 'ats406-candidate.diff',
      sha256: sha256Hex(text),
      stats: stats ?? {
        added: parsed.stats.added, removed: parsed.stats.removed, hunks: parsed.stats.hunks,
      },
    },
    createdAt: 1700000000000,
    ...override,
  };
}

const singleHeader = (path) => [
  `diff --git a/${path} b/${path}`,
  'new file mode 100644',
  '--- /dev/null',
  `+++ b/${path}`,
];
const gitDiff = (lines, path = CANDIDATE) => `${singleHeader(path).join('\n')}\n${lines.join('\n')}\n`;

test('UT-01 parseUnifiedDiff parses ATS-406 diff deterministically with recomputable stats', () => {
  const result = makeResult();
  const first = parseUnifiedDiff(result.diff.text);
  const second = parseUnifiedDiff(result.diff.text);
  assert.deepEqual(first, second);
  assert.equal(first.files.length, 1);
  assert.equal(first.files[0].path, CANDIDATE);
  assert.equal(first.files[0].status, 'added');
  assert.equal(first.files[0].hunks.length, result.diff.stats.hunks);
  assert.equal(first.stats.added, result.diff.stats.added);
  assert.equal(first.stats.removed, 0);
  assert.equal(first.stats.hunks, result.diff.stats.hunks);
  assert.equal(first.stats.added, first.files[0].hunks.reduce(
    (sum, h) => sum + h.rows.filter((r) => r.kind === 'add').length, 0));
  assert.equal(first.files[0].hunks[0].rows[0].newLine, 1);
  assert.equal(first.files[0].hunks[0].rows[0].oldLine, null);
});

test('UT-02 multi-file / multi-hunk with context, del and add rows', () => {
  const text = [
    ...singleHeader(CANDIDATE),
    '@@ -0,0 +1,3 @@',
    '+line1',
    '+ATS-407 token',
    '+line3',
    'diff --git a/ats406-candidate.diff b/ats406-candidate.diff',
    '--- a/ats406-candidate.diff',
    '+++ b/ats406-candidate.diff',
    '@@ -1,3 +1,3 @@',
    ' context1',
    '-old1',
    '+new1',
    ' context2',
    '@@ -10,1 +10,3 @@',
    ' c10',
    '+add10',
    '+add11',
    '\\ No newline at end of file',
  ].join('\n') + '\n';
  const parsed = parseUnifiedDiff(text);
  assert.equal(parsed.files.length, 2);
  assert.equal(parsed.files[1].path, 'ats406-candidate.diff');
  assert.equal(parsed.files[1].status, 'modified');
  assert.equal(parsed.files[1].hunks.length, 2);
  assert.deepEqual(parsed.stats, {
    files: 2, added: 6, removed: 1, context: 3, hunks: 3,
  });
  assert.deepEqual(parsed.files[1].hunks[0].rows.map((r) => [r.kind, r.oldLine, r.newLine]), [
    ['context', 1, 1], ['del', 2, null], ['add', null, 2], ['context', 3, 3],
  ]);
  assert.deepEqual(parsed.files[1].hunks[1].rows.map((r) => [r.kind, r.oldLine, r.newLine]), [
    ['context', 10, 10], ['add', null, 11], ['add', null, 12],
  ]);
});

test('UT-03 unsafe paths are refused with DIFF_REVIEW_DIFF_INVALID', () => {
  const cases = [
    gitDiff(['+x'], '../escape'),
    gitDiff(['+x'], 'candidates/../evil.spec.mjs.draft'),
    gitDiff(['+x'], '/etc/passwd'),
    gitDiff(['+x'], 'C:\\evil\\file'),
    gitDiff(['+x'], `${INTENT_ID}.spec.mjs.draft`),
    gitDiff(['+x'], `candidates/${INTENT_ID}.spec.mjs.draft\\evil`),
    gitDiff(['+x\x01y']),
    gitDiff(['+x'], `candidates/${'a'.repeat(300)}.spec.mjs.draft`),
  ];
  for (const text of cases) {
    assert.equal(codeOf(() => parseUnifiedDiff(text)), 'DIFF_REVIEW_DIFF_INVALID');
  }
  const mismatched = [
    'diff --git a/foo b/candidates/' + INTENT_ID + '.spec.mjs.draft',
    '--- /dev/null',
    '+++ b/other',
    '@@ -0,0 +1,1 @@',
    '+x', '',
  ].join('\n');
  assert.equal(codeOf(() => parseUnifiedDiff(mismatched)), 'DIFF_REVIEW_DIFF_INVALID');
});

test('UT-04 truncated / count-mismatched / malformed diffs are refused', () => {
  const full = makeResult().diff.text;
  const truncated = full.split('\n').slice(0, -4).join('\n') + '\n';
  assert.equal(codeOf(() => parseUnifiedDiff(truncated)), 'DIFF_REVIEW_DIFF_INVALID');
  assert.equal(codeOf(() => parseUnifiedDiff('')), 'DIFF_REVIEW_DIFF_INVALID');
  assert.equal(codeOf(() => parseUnifiedDiff('not a diff\n')), 'DIFF_REVIEW_DIFF_INVALID');
  assert.equal(codeOf(() => parseUnifiedDiff(gitDiff(['+only-one'], CANDIDATE).replace('+1,1', '+1,9'))),
    'DIFF_REVIEW_DIFF_INVALID');
  assert.equal(codeOf(() => parseUnifiedDiff(gitDiff(['+a', '+b']))), 'DIFF_REVIEW_DIFF_INVALID');
  assert.equal(codeOf(() => parseUnifiedDiff(gitDiff(['+a', 'garbage']))), 'DIFF_REVIEW_DIFF_INVALID');
  assert.equal(codeOf(() => parseUnifiedDiff('+x\n'.repeat(20_001))), 'DIFF_REVIEW_DIFF_INVALID');
});

test('UT-05 collectEvidenceRefs covers every required ATS-406 fact without absolute paths', () => {
  const refs = collectEvidenceRefs(makeResult());
  const byLabel = new Map(refs.map((r) => [r.label, r.value]));
  for (const label of [
    'baseCommit', 'draft.sha256', 'candidate.sha256', 'diff.sha256',
    'draft.provenance.intentId', 'draft.provenance.intentDigest',
    'draft.provenance.inputSha256', 'draft.provenance.templateVersion',
    'draft.provenance.promptVersion', 'draft.provenance.promptSha256',
    'draft.provenance.provider.id',
  ]) {
    assert.ok(byLabel.has(label), `missing evidence ref: ${label}`);
  }
  assert.ok(refs.every((r) => r.source === 'ats406-result' && Object.keys(r).sort().join(',') === 'kind,label,source,value'));
  assert.ok(!JSON.stringify(refs).includes(CANARY));
  assert.ok(!JSON.stringify(refs).includes('1700000000000'));
});

test('UT-06 missing or invalid ATS-406 evidence raises DIFF_REVIEW_EVIDENCE_INVALID', () => {
  const valid = makeResult();
  const invalidResults = [
    null,
    { ...valid, contract: 'other/v1' },
    { ...valid, baseCommit: 'short' },
    { ...valid, draft: { ...valid.draft, sha256: 'z'.repeat(64) } },
    { ...valid, draft: { ...valid.draft, provenance: undefined } },
    { ...valid, draft: { ...valid.draft, provenance: { ...valid.draft.provenance, promptSha256: null } } },
    { ...valid, draft: { ...valid.draft, provenance: { ...valid.draft.provenance, provider: {} } } },
    { ...valid, draft: { ...valid.draft, provenance: { ...valid.draft.provenance, intentId: 'ti_bad' } } },
    { ...valid, candidate: { ...valid.candidate, relativePath: '../escape' } },
    { ...valid, diff: { ...valid.diff, sha256: '0'.repeat(64) } },
    { ...valid, draft: { ...valid.draft, provenance: { ...valid.draft.provenance, templateVersion: CANARY } } },
  ];
  for (const candidate of invalidResults) {
    assert.equal(codeOf(() => collectEvidenceRefs(candidate)), 'DIFF_REVIEW_EVIDENCE_INVALID');
  }
});

test('UT-07 identifyImpactedTests matches exact injected tokens and never invents tests', () => {
  const result = makeResult();
  const parsed = parseUnifiedDiff(result.diff.text);
  const catalog = [
    { uid: 'ATS-408', title: '审批链用例' },
    { uid: intent.id, title: '当前意图用例' },
    { uid: 'ATS-999', title: '非相关用例' },
    { uid: 'ATS-405', title: '草稿守卫用例' },
  ];
  const hits = identifyImpactedTests({
    provenance: result.draft.provenance, files: parsed.files, tests: catalog,
  });
  assert.deepEqual(hits.map((h) => [h.uid, h.reason]), [
    ['ATS-408', 'diff-content'],
    ['ATS-405', 'diff-content'],
    [intent.id, 'provenance'],
  ].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  assert.ok(hits.every((h) => catalog.some((t) => t.uid === h.uid && t.title === h.title)));
  assert.equal(hits.find((h) => h.reason === 'diff-content').matchedIn, CANDIDATE);
  assert.ok(Number.isInteger(hits.find((h) => h.reason === 'diff-content').line));
  assert.equal(hits.find((h) => h.reason === 'provenance').matchedIn, 'draft.provenance.intentId');
  assert.equal(hits.find((h) => h.reason === 'provenance').line, undefined);
});

test('UT-08 no injected catalog or no hits yields empty impactedTests + impactedTestsUnknown', () => {
  const result = makeResult();
  const withoutCatalog = buildDiffReview({ worktreeResult: result });
  assert.deepEqual(withoutCatalog.impactedTests, []);
  assert.equal(withoutCatalog.summary.impactedTestsUnknown, true);
  const withMiss = buildDiffReview({
    worktreeResult: result,
    tests: [{ uid: 'ATS-999', title: '不相关' }],
  });
  assert.deepEqual(withMiss.impactedTests, []);
  assert.equal(withMiss.summary.impactedTestsUnknown, true);
});

test('UT-09 invalid injected tests catalog is structurally refused', () => {
  const result = makeResult();
  for (const tests of [null, 'ATS-408', [{}], [{ uid: 'X' }], [{ uid: 'X', title: 'T', tags: [1] }]]) {
    assert.equal(codeOf(() => buildDiffReview({ worktreeResult: result, tests })),
      'DIFF_REVIEW_REQUEST_INVALID');
  }
});

test('UT-10 buildDiffReview is deterministic and digest recomputes over all content', () => {
  const result = makeResult();
  const tests = [{ uid: 'ATS-408', title: '审批链用例' }];
  const a = buildDiffReview({ worktreeResult: result, tests });
  const b = buildDiffReview({ worktreeResult: result, tests });
  assert.deepEqual(a, b);
  assert.equal(a.contract, DIFF_REVIEW_CONTRACT_VERSION);
  assert.equal(a.defaultDisposition, DIFF_REVIEW_DEFAULT_DISPOSITION);
  assert.equal(a.adoptionPolicy, DIFF_REVIEW_ADOPTION_POLICY);
  const { digest, ...withoutDigest } = a;
  assert.equal(digest, reviewDigest(withoutDigest));
  assert.equal(digest, sha256Hex(canonicalJson(withoutDigest)));
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(a).includes(CANARY));
  assert.ok(!JSON.stringify(a).includes('createdAt'));

  const changed = makeResult({ diffText: result.diff.text.replace('ATS-405 candidate draft', 'ATS-405 candidate draft changed') });
  assert.notEqual(buildDiffReview({ worktreeResult: changed }).digest, digest);
});

test('UT-11 every file and hunk carries non-empty evidenceRefs and consistent impactedTests', () => {
  const result = makeResult();
  const tests = [
    { uid: 'ATS-408', title: '审批链用例' },
    { uid: intent.id, title: '当前意图用例' },
  ];
  const review = buildDiffReview({ worktreeResult: result, tests });
  assert.ok(review.evidenceRefs.length >= 11);
  for (const file of review.files) {
    assert.ok(file.evidenceRefs.length > 0);
    for (const hunk of file.hunks) {
      assert.ok(hunk.evidenceRefs.length > 0);
      assert.deepEqual(hunk.evidenceRefs, file.evidenceRefs);
      assert.ok(hunk.impactedTests.every((t) => file.impactedTests.some((f) => f.uid === t.uid)));
    }
    assert.ok(file.impactedTests.every((t) => t.reason === 'provenance' || t.matchedIn === file.path));
  }
  assert.deepEqual(review.summary.changedFiles, review.files.map((f) => f.path));
  assert.equal(review.summary.impactedTestsUnknown, false);
});

test('UT-12 tampered reported stats are rejected while actual rows define review.stats', () => {
  const result = makeResult();
  const tampered = { ...result, diff: { ...result.diff, stats: { ...result.diff.stats, added: 9999 } } };
  assert.equal(codeOf(() => buildDiffReview({ worktreeResult: tampered })), 'DIFF_REVIEW_DIFF_INVALID');
  const review = buildDiffReview({ worktreeResult: result });
  assert.equal(review.stats.added, result.diff.stats.added);
});

test('UT-13 adoptReview always throws DIFF_REVIEW_ADOPTION_FORBIDDEN', () => {
  assert.equal(codeOf(() => adoptReview()), 'DIFF_REVIEW_ADOPTION_FORBIDDEN');
  assert.equal(codeOf(() => adoptReview({})), 'DIFF_REVIEW_ADOPTION_FORBIDDEN');
});

test('UT-14 handler routes contract / review / adopt and returns false for foreign paths', async () => {
  const handler = createDiffReviewHandler();
  assert.equal(await handler({ url: '/api/other', method: 'GET' }, {}), false);
  assert.equal(await handler({ url: '/api/diff-review-other', method: 'GET' }, {}), false);

  const contract = await mockCall(handler, 'GET', '/api/diff-review/contract');
  assert.equal(contract.status, 200);
  assert.equal(JSON.parse(contract.payload).contract, DIFF_REVIEW_CONTRACT_VERSION);
  assert.equal(contract.headers['Cache-Control'], 'no-store');

  const result = makeResult();
  const reviewed = await mockCall(handler, 'POST', '/api/diff-review/review', { worktreeResult: result });
  assert.equal(reviewed.status, 200);
  assert.equal(JSON.parse(reviewed.payload).digest, buildDiffReview({ worktreeResult: result }).digest);
  assert.ok(!reviewed.payload.includes(CANARY));

  const adopt = await mockCall(handler, 'POST', '/api/diff-review/adopt', { worktreeResult: result });
  assert.equal(adopt.status, 403);
  assert.deepEqual(JSON.parse(adopt.payload), { error: 'DIFF_REVIEW_ADOPTION_FORBIDDEN' });
});

test('UT-15 handler 400/404/405/500 are structured, redacted and respect the 1MB body limit', async () => {
  const handler = createDiffReviewHandler();
  const failing = createDiffReviewHandler({ builder: () => {
    const e = new Error(`internal failure at ${CANARY}`);
    e.code = 'SECRET_INTERNAL_ERROR';
    throw e;
  } });
  const result = makeResult();
  const cases = [
    [handler, 'GET /review', 'GET', '/api/diff-review/review', undefined, 405, 'METHOD_NOT_ALLOWED'],
    [handler, 'POST /contract', 'POST', '/api/diff-review/contract', undefined, 405, 'METHOD_NOT_ALLOWED'],
    [handler, 'GET /adopt', 'GET', '/api/diff-review/adopt', undefined, 405, 'METHOD_NOT_ALLOWED'],
    [handler, 'unknown route', 'POST', '/api/diff-review/nope', {}, 404, 'NOT_FOUND'],
    [handler, 'invalid JSON', 'POST', '/api/diff-review/review', undefined, 400, 'INVALID_REQUEST_BODY'],
    [handler, 'missing worktreeResult', 'POST', '/api/diff-review/review', {}, 400, 'DIFF_REVIEW_REQUEST_INVALID'],
    [handler, 'invalid evidence', 'POST', '/api/diff-review/review', { worktreeResult: { contract: 'x' } }, 400, 'DIFF_REVIEW_EVIDENCE_INVALID'],
    [failing, 'internal error', 'POST', '/api/diff-review/review', { worktreeResult: result }, 500, 'DIFF_REVIEW_INTERNAL_ERROR'],
  ];
  for (const [h, label, method, url, body, status, code] of cases) {
    const r = await mockCall(h, method, url, body, label === 'invalid JSON' ? '{' : undefined);
    assert.equal(r.status, status, label);
    assert.deepEqual(JSON.parse(r.payload), { error: code }, label);
    assert.ok(!r.payload.includes(CANARY), `${label} leaked the canary path`);
    assert.ok(!r.payload.includes('internal failure'), `${label} leaked the internal message`);
  }
  const tooLarge = await mockCall(handler, 'POST', '/api/diff-review/review', undefined, 'x'.repeat(1024 * 1024 + 5));
  assert.equal(tooLarge.status, 400);
  assert.equal(JSON.parse(tooLarge.payload).error, 'DIFF_REVIEW_BODY_TOO_LARGE');
});

test('UT-16 contract description and error code list contain no absolute path or secret', () => {
  const described = describeDiffReviewContract();
  assert.equal(described.contract, DIFF_REVIEW_CONTRACT_VERSION);
  assert.equal(described.defaultDisposition, 'not-adopted');
  assert.ok(DIFF_REVIEW_ERROR_CODES.includes('DIFF_REVIEW_ADOPTION_FORBIDDEN'));
  assert.ok(DIFF_REVIEW_ERROR_CODES.includes('DIFF_REVIEW_INTERNAL_ERROR'));
  const text = JSON.stringify(described);
  assert.ok(!text.includes(CANARY));
  assert.ok(!text.includes(':\\'));
  assert.ok(!text.includes('sk-'));
});
