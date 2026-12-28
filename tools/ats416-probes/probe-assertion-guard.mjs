#!/usr/bin/env node
/**
 * ATS-416 只读可行性探针（纯内存、零网络、零写入）。
 * 实测 ai-assertion-guard/v1 的干净/弱化 diff、digest、证据校验、恒拒落地与 handler。
 * 末行输出 PROBE pass: N / N。
 */
import { unifiedDiff } from '../../server/ai/worktree/candidate.mjs';
import { parseUnifiedDiff } from '../../server/ai/diff-review/diff.mjs';
import {
  ASSERTION_GUARD_CONTRACT_VERSION,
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
} from '../../server/ai/assertion-guard/index.mjs';

const PATH = `candidates/ti_${'a'.repeat(24)}.spec.mjs.draft`;
const REFS = Object.freeze([
  Object.freeze({ kind: 'diff-sha256', label: 'diff.sha256', value: 'c'.repeat(64), source: 'ats406-result' }),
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
  return Object.freeze({ ...body, digest: reviewDigest(body) });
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

console.log('=== ATS-416 assertion guard feasibility probe ===');
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch}`);
console.log('network   : NONE -- pure in-memory deterministic fixture');

const checks = [];

// P1 clean diff
{
  const clean = analyzeAssertionChanges(makeReview('const x = 1;\n', 'const x = 2;\n'));
  const ok = clean.weakened === false && clean.requiresHighRiskReview === false
    && clean.risk === 'low' && clean.findings.length === 0
    && clean.adoptionPolicy === 'human-only; high-risk review required; no auto commit or merge'
    && clean.autoMergeForbidden === true;
  checks.push(['P1 clean diff has no weakening and stays low risk', ok,
    `weakened=${clean.weakened} risk=${clean.risk} findings=${clean.findings.length}`]);
}

// P2 removed expect replaced by console.log
{
  const review = makeReview("expect(locator).toBeVisible();\n", 'console.log(locator);\n');
  const d = analyzeAssertionChanges(review);
  const ok = d.weakened === true && d.requiresHighRiskReview === true && d.risk === 'high'
    && d.findings.some((f) => f.kind === 'assertion-removed' || f.kind === 'assertion-swallowed')
    && d.findings[0].path === PATH && d.reviewDigest === review.digest;
  checks.push(['P2 deleted expect replaced by logging is high risk', ok,
    `kinds=${d.findings.map((f) => f.kind).join(',') || 'none'}`]);
}

// P3 relaxed matcher and relaxed timeout
{
  const matcher = analyzeAssertionChanges(makeReview("expect(a).toEqual('ok');\n", "expect(a).toContain('ok');\n"));
  const timeout = analyzeAssertionChanges(makeReview(
    'await page.waitForURL("/home", { timeout: 1000 });\n',
    'await page.waitForURL("/home", { timeout: 30000 });\n',
  ));
  const ok = matcher.weakened === true && matcher.requiresHighRiskReview === true
    && timeout.weakened === true && timeout.requiresHighRiskReview === true
    && timeout.findings.some((f) => f.kind === 'wait-timeout-relaxed');
  checks.push(['P3 relaxed matcher and relaxed timeout both hit high risk', ok,
    `matcher=${matcher.findings.length} timeout=${timeout.findings.length}`]);
}

// P4 skip/fixme/only, expect.soft and swallowed catch
{
  const d = analyzeAssertionChanges(makeReview('const x = 1;\n',
    "test.fixme('x', async () => {});\nexpect.soft(v).toBeVisible();\ntry { await act(); } catch (e) {}\n"));
  const kinds = new Set(d.findings.map((f) => f.kind));
  const ok = d.weakened === true && kinds.has('skip-or-fixme') && kinds.has('expect-soft') && kinds.has('swallowed-error');
  checks.push(['P4 skip/fixme, expect.soft and catch{} are detected', ok,
    `kinds=${[...kinds].join(',') || 'none'}`]);
}

// P5 digest recomputation and deep freeze
{
  const d = analyzeAssertionChanges(makeReview("expect(a).toEqual('ok');\n", "expect(a).toContain('ok');\n"));
  const { digest, ...rest } = d;
  const ok = digest === decisionDigest(rest) && digest === sha256Hex(canonicalJson(rest))
    && Object.isFrozen(d) && Object.isFrozen(d.findings) && Object.isFrozen(d.evidenceRefs);
  checks.push(['P5 decision digest is recomputable and deeply frozen', ok, `digest=${digest.slice(0, 16)}...`]);
}

// P6 review digest binding and unsafe evidence rejection
{
  const review = makeReview('const x = 1;\n', 'const x = 2;\n');
  const tampered = { ...review, digest: '0'.repeat(64) };
  const badRefs = [{ ...REFS[0], value: 'C:\\canary\\absolute\\path' }];
  const { digest: _d, ...rest } = review;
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
  const ok = codeOf(() => analyzeAssertionChanges(tampered)) === 'ASSERTION_GUARD_REVIEW_INVALID'
    && codeOf(() => analyzeAssertionChanges(review, { expectedReviewDigest: 'f'.repeat(64) })) === 'ASSERTION_GUARD_REVIEW_INVALID'
    && codeOf(() => analyzeAssertionChanges(bad)) === 'ASSERTION_GUARD_EVIDENCE_INVALID'
    && hasForbiddenEvidenceShape(badRefs[0].value)
    && analyzeAssertionChanges(review).weakened === false;
  checks.push(['P6 review digest binding and unsafe evidenceRefs are refused', ok,
    'reviewDigest + expectedReviewDigest + absolute-path evidence']);
}

// P7 auto landing always throws
{
  const codes = [autoCommit, autoMerge, weakenAssertion].map((fn) => codeOf(() => fn()));
  const ok = codes.every((c) => c === 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN');
  checks.push(['P7 autoCommit / autoMerge / weakenAssertion always refuse', ok, codes.join(',')]);
}

// P8 handler routes, 403 landing, redaction and clean contract
{
  const handler = createAssertionGuardHandler();
  const review = makeReview("expect(a).toEqual('ok');\n", 'console.log(a);\n');
  const contract = describeAssertionGuardContract();
  const analyzed = await mockCall(handler, 'POST', '/api/assertion-guard/analyze', { review });
  const auto = await mockCall(handler, 'POST', '/api/assertion-guard/auto-merge', {});
  const failing = createAssertionGuardHandler({
    analyzer: () => { throw new Error('C:\\ats416-canary\\internal-error'); },
  });
  const internal = await mockCall(failing, 'POST', '/api/assertion-guard/analyze', { review });
  const ok = contract.contract === ASSERTION_GUARD_CONTRACT_VERSION
    && !JSON.stringify(contract).includes(':\\')
    && analyzed.status === 200 && JSON.parse(analyzed.payload).weakened === true
    && auto.status === 403 && auto.payload === '{"error":"ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN"}'
    && internal.status === 500 && internal.payload === '{"error":"ASSERTION_GUARD_INTERNAL_ERROR"}'
    && await handler({ url: '/api/other', method: 'GET' }, {}) === false;
  checks.push(['P8 handler routes, 403 landing and 500 redaction', ok,
    `analyze=${analyzed.status} auto-merge=${auto.status} internal=${internal.status}`]);
}

let passed = 0;
for (const [label, ok, detail] of checks) {
  if (ok) passed += 1;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}`);
  console.log(`  ${detail}`);
}
console.log(`PROBE pass: ${passed} / ${checks.length}`);
if (passed !== checks.length) process.exitCode = 1;
