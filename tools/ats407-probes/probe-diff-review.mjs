#!/usr/bin/env node
/**
 * ATS-407 可行性只读探针（不写仓库树、不 spawn 进程、不发起网络）。
 *
 * 用真实 ATS-404 planner + ATS-405 generator + ATS-406 unifiedDiff 在内存中
 * 组装 worktree-candidate/v1 result，实测审查模型与 handler 的 8 项核心口径。
 * Usage: node tools/ats407-probes/probe-diff-review.mjs
 */
import { createPlanner } from '../../server/ai/planner.mjs';
import { createGenerator } from '../../server/ai/generator.mjs';
import { unifiedDiff } from '../../server/ai/worktree/candidate.mjs';
import {
  DIFF_REVIEW_CONTRACT_VERSION, DIFF_REVIEW_ERROR_CODES, adoptReview,
  buildDiffReview, canonicalJson, collectEvidenceRefs, createDiffReviewHandler,
  describeDiffReviewContract, identifyImpactedTests, parseUnifiedDiff, reviewDigest,
  sha256Hex,
} from '../../server/ai/diff-review/index.mjs';

const rows = [];
const record = (id, ok, detail) => {
  rows.push(Boolean(ok));
  console.log(`\n[${ok ? 'PASS' : 'FAIL'}] ${id}\n  ${String(detail).replace(/\n/g, '\n  ')}`);
};
const codeOf = (fn) => {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
};

console.log('=== ATS-407 diff review feasibility probe ===');
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch}`);
console.log('network   : NONE -- pure in-memory deterministic fixture');

const CANARY = 'C:\\ats407-canary\\never-echo-this\\worktree';
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];
const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
const { draft } = await createGenerator().generate({ intent, requirements: REQUIREMENTS });
const candidateRelative = `candidates/${draft.fileName}`;
const diff = unifiedDiff({
  oldText: '', newText: draft.code, fromLabel: '/dev/null',
  gitFromLabel: `a/${candidateRelative}`, toLabel: `b/${candidateRelative}`,
});
const { generatedAt, ...reproducible } = draft.provenance;
const result = {
  contract: 'worktree-candidate/v1',
  worktreePath: CANARY,
  baseCommit: 'a'.repeat(40),
  draft: { fileName: draft.fileName, sha256: sha256Hex(draft.code), provenance: reproducible },
  candidate: {
    relativePath: candidateRelative,
    sha256: sha256Hex(draft.code),
    bytes: Buffer.byteLength(draft.code, 'utf8'),
  },
  diff: {
    text: diff.text,
    relativePath: 'ats406-candidate.diff',
    sha256: sha256Hex(diff.text),
    stats: diff.stats,
  },
  createdAt: 1700000000000,
};

function mockCall(handler, method, url, body) {
  const listeners = new Map();
  const req = {
    method, url,
    on(event, fn) { listeners.set(event, fn); return req; },
  };
  const res = {
    status: 0, payload: null,
    writeHead(status) { res.status = status; },
    end(text) { res.payload = text; res.done = true; },
  };
  const promise = handler(req, res);
  if (body !== undefined) {
    queueMicrotask(() => {
      listeners.get('data')?.(Buffer.from(JSON.stringify(body), 'utf8'));
      listeners.get('end')?.();
    });
  } else {
    queueMicrotask(() => listeners.get('end')?.());
  }
  return promise.then((handled) => ({ handled, status: res.status, payload: res.payload }));
}

const P1 = parseUnifiedDiff(result.diff.text);
record('P1 ATS-406 unified diff parses with recomputable stats',
  P1.files.length === 1
  && P1.files[0].path === candidateRelative
  && P1.files[0].status === 'added'
  && P1.files[0].hunks.length === diff.stats.hunks
  && P1.stats.added === diff.stats.added
  && P1.stats.removed === diff.stats.removed
  && P1.stats.hunks === diff.stats.hunks
  && P1.stats.added === P1.files[0].hunks.reduce((s, h) => s + h.rows.filter((r) => r.kind === 'add').length, 0),
  `files=${P1.stats.files} added=${P1.stats.added} hunks=${P1.stats.hunks}`);

const escapes = [
  'diff --git a/candidates/../evil b/candidates/../evil\n--- /dev/null\n+++ b/candidates/../evil\n@@ -0,0 +1,1 @@\n+x\n',
  'diff --git a/x b//etc/passwd\n--- /dev/null\n+++ b//etc/passwd\n@@ -0,0 +1,1 @@\n+x\n',
  'diff --git a/x b/C:\\evil\n--- /dev/null\n+++ b/C:\\evil\n@@ -0,0 +1,1 @@\n+x\n',
  `diff --git a/x b/candidates/${intent.id}.spec.mjs.draft\n--- /dev/null\n+++ b/candidates/${intent.id}.spec.mjs.draft\n@@ -0,0 +1,1 @@\n+x\x01y\n`,
];
record('P2 unsafe paths are refused structurally',
  escapes.every((text) => codeOf(() => parseUnifiedDiff(text)) === 'DIFF_REVIEW_DIFF_INVALID'),
  `${escapes.length} escape/control cases -> DIFF_REVIEW_DIFF_INVALID`);

const truncated = result.diff.text.split('\n').slice(0, -3).join('\n') + '\n';
record('P3 truncated diff is refused',
  codeOf(() => parseUnifiedDiff(truncated)) === 'DIFF_REVIEW_DIFF_INVALID',
  'missing tail rows -> DIFF_REVIEW_DIFF_INVALID');

const refs = collectEvidenceRefs(result);
const labels = new Set(refs.map((r) => r.label));
const REQUIRED = [
  'baseCommit', 'draft.sha256', 'candidate.sha256', 'diff.sha256',
  'draft.provenance.intentId', 'draft.provenance.intentDigest', 'draft.provenance.inputSha256',
  'draft.provenance.templateVersion', 'draft.provenance.promptVersion',
  'draft.provenance.promptSha256', 'draft.provenance.provider.id',
];
record('P4 evidence refs complete, sourced and path-free',
  REQUIRED.every((l) => labels.has(l))
  && refs.every((r) => r.source === 'ats406-result' && !JSON.stringify(r).includes(CANARY)),
  `refs=${refs.length} required=${REQUIRED.length} source=ats406-result`);

const catalog = [
  { uid: intent.id, title: '来源意图影响用例' },
  { uid: 'ATS-408', title: '审批链用例' },
  { uid: 'ATS-999', title: '不相关用例' },
];
const impacted = identifyImpactedTests({
  provenance: result.draft.provenance, files: P1.files, tests: catalog,
});
record('P5 exact token matching on injected catalog only',
  impacted.length === 2
  && impacted[0].uid === 'ATS-408' && impacted[0].reason === 'diff-content'
  && Number.isInteger(impacted[0].line)
  && impacted[1].uid === intent.id && impacted[1].reason === 'provenance'
  && identifyImpactedTests({ provenance: result.draft.provenance, files: P1.files }).length === 0,
  `hits=${impacted.map((h) => `${h.uid}:${h.reason}`).join(', ')}`);

const review = buildDiffReview({ worktreeResult: result, tests: catalog });
const { digest, ...withoutDigest } = review;
record('P6 digest recomputes and every file/hunk carries evidence',
  review.contract === DIFF_REVIEW_CONTRACT_VERSION
  && review.defaultDisposition === 'not-adopted'
  && digest === reviewDigest(withoutDigest)
  && digest === sha256Hex(canonicalJson(withoutDigest))
  && review.files.every((f) => f.evidenceRefs.length > 0
    && f.hunks.every((h) => h.evidenceRefs.length > 0))
  && review.summary.impactedTests === 2
  && !JSON.stringify(review).includes(CANARY),
  `digest=${digest.slice(0, 16)}... evidenceRefs=${review.evidenceRefs.length}`);

const adoptCode = codeOf(() => adoptReview());
const handler = createDiffReviewHandler();
const adoptRes = await mockCall(handler, 'POST', '/api/diff-review/adopt', {});
record('P7 adopt is always forbidden',
  adoptCode === 'DIFF_REVIEW_ADOPTION_FORBIDDEN'
  && adoptRes.handled && adoptRes.status === 403
  && JSON.parse(adoptRes.payload).error === 'DIFF_REVIEW_ADOPTION_FORBIDDEN',
  `adoptReview=${adoptCode}, handler=${adoptRes.status}`);

const contractRes = await mockCall(handler, 'GET', '/api/diff-review/contract');
const reviewRes = await mockCall(handler, 'POST', '/api/diff-review/review', { worktreeResult: result });
const otherHandled = await handler({ url: '/api/other', method: 'GET' }, {});
const described = describeDiffReviewContract();
record('P8 handler routes, contract description and redaction',
  contractRes.status === 200
  && reviewRes.status === 200
  && JSON.parse(reviewRes.payload).digest === buildDiffReview({ worktreeResult: result }).digest
  && otherHandled === false
  && desired(described) && DIFF_REVIEW_ERROR_CODES.includes('DIFF_REVIEW_INTERNAL_ERROR'),
  `contract=200 review=200 unrelated=false`);

function desired(d) {
  return d.contract === DIFF_REVIEW_CONTRACT_VERSION
    && d.defaultDisposition === 'not-adopted'
    && !JSON.stringify(d).includes(CANARY)
    && !JSON.stringify(d).includes(':\\');
}

const pass = rows.filter(Boolean).length;
console.log(`\nPROBE pass: ${pass} / ${rows.length}`);
if (pass !== rows.length) process.exitCode = 1;
