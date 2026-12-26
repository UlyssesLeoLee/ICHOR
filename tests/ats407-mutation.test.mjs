/**
 * ATS-407 注入缺陷负控：M1–M12 每项核心断言在 os.tmpdir() 临时副本内注入缺陷，
 * 证明它会变红；同一断言同时对未变异源码验绿。仓库源码永远不动。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator } from '../server/ai/generator.mjs';
import { unifiedDiff } from '../server/ai/worktree/candidate.mjs';
import * as clean from '../server/ai/diff-review/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CANARY = 'C:\\ats407-mutation-canary\\never-echo-this\\worktree';
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称长度最多 20 个字符。昵称不得为空。' }];

const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
const { draft } = await createGenerator().generate({ intent, requirements: REQUIREMENTS });
const CANDIDATE = `candidates/${draft.fileName}`;
const diff = unifiedDiff({
  oldText: '', newText: draft.code, fromLabel: '/dev/null',
  gitFromLabel: `a/${CANDIDATE}`, toLabel: `b/${CANDIDATE}`,
});
const { generatedAt, ...reproducible } = draft.provenance;

function makeResult() {
  return {
    contract: 'worktree-candidate/v1',
    worktreePath: CANARY,
    baseCommit: 'a'.repeat(40),
    draft: { fileName: draft.fileName, sha256: clean.sha256Hex(draft.code), provenance: reproducible },
    candidate: {
      relativePath: CANDIDATE,
      sha256: clean.sha256Hex(draft.code),
      bytes: Buffer.byteLength(draft.code, 'utf8'),
    },
    diff: {
      text: diff.text,
      relativePath: 'ats406-candidate.diff',
      sha256: clean.sha256Hex(diff.text),
      stats: { ...diff.stats },
    },
    createdAt: 1700000000000,
  };
}

/** copies = [{ file: 'contract.mjs', from, to }, ...] */
async function mutated(copies) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats407-mut-'));
  fs.cpSync(path.join(ROOT, 'server', 'ai', 'diff-review'), dir, { recursive: true });
  for (const { file, from, to } of copies) {
    const target = path.join(dir, file);
    const text = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    assert.ok(text.includes(from), `mutation anchor missing in ${file}: ${from.slice(0, 90)}`);
    fs.writeFileSync(target, text.replace(from, to), 'utf8');
  }
  const mod = await import(`${pathToFileURL(path.join(dir, 'index.mjs')).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir };
}

function codeOf(fn) {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
}

function mockCall(handler, method, url, body) {
  const listeners = new Map();
  const req = {
    method, url,
    on(event, fn) { listeners.set(event, fn); return req; },
    resume() { return req; },
  };
  const res = {
    status: 0, payload: null,
    writeHead(status) { res.status = status; },
    end(text) { res.payload = text; },
  };
  const promise = handler(req, res);
  queueMicrotask(() => {
    if (body !== undefined) listeners.get('data')?.(Buffer.from(JSON.stringify(body), 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({ handled, status: res.status, payload: res.payload }));
}

const escapeDiff = [
  `diff --git a/candidates/../evil b/candidates/../evil`,
  '--- /dev/null',
  '+++ b/candidates/../evil',
  '@@ -0,0 +1,1 @@',
  '+escape',
  '',
].join('\n');

test('M1 path whitelist disabled -> escape path is accepted (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'contract.mjs',
    from: '  if (typeof value !== \'string\' || !value || value.length > 200) return false;',
    to: '  if (typeof value !== \'string\' || !value || value.length > 200) return false; // anchor\n  return true;',
  }]);
  try {
    const mutant = mod.parseUnifiedDiff(escapeDiff);
    assert.equal(mutant.files[0].path, 'candidates/../evil', 'the mutation accepted the escape');
    assert.equal(codeOf(() => clean.parseUnifiedDiff(escapeDiff)), 'DIFF_REVIEW_DIFF_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M2 diff truncation detection disabled -> truncated diff is accepted (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'diff.mjs',
    from: "    if (!hunkComplete(hunk, oldSeen, newSeen)) invalid('truncated-hunk');",
    to: "    if (false && !hunkComplete(hunk, oldSeen, newSeen)) invalid('truncated-hunk');",
  }]);
  const truncated = makeResult().diff.text.split('\n').slice(0, -4).join('\n') + '\n';
  try {
    const mutant = mod.parseUnifiedDiff(truncated);
    assert.ok(mutant.stats.hunks >= 1, 'the mutation accepted the truncated diff');
    assert.equal(codeOf(() => clean.parseUnifiedDiff(truncated)), 'DIFF_REVIEW_DIFF_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M3 stats consistency gate disabled -> tampered stats are accepted (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '  assertStatsMatch(parsed.stats, worktreeResult.diff.stats);',
    to: '  // gate disabled by mutation',
  }]);
  const result = makeResult();
  const tampered = { ...result, diff: { ...result.diff, stats: { ...result.diff.stats, added: 9999 } } };
  try {
    const mutant = mod.buildDiffReview({ worktreeResult: tampered });
    assert.equal(mutant.stats.added, result.diff.stats.added, 'the mutation ignored the tampered stats');
    assert.equal(codeOf(() => clean.buildDiffReview({ worktreeResult: tampered })), 'DIFF_REVIEW_DIFF_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M4 required evidence ref dropped -> missing provenance ref passes (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'evidence.mjs',
    from: "    makeRef('provenance-prompt-sha256', 'draft.provenance.promptSha256', prov.promptSha256),",
    to: '    // required ref dropped by mutation',
  }]);
  try {
    const refs = mod.collectEvidenceRefs(makeResult());
    assert.ok(!refs.some((r) => r.label === 'draft.provenance.promptSha256'), 'the mutation dropped the ref');
    assert.ok(clean.collectEvidenceRefs(makeResult()).some((r) => r.label === 'draft.provenance.promptSha256'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M5 impacted tests fabricated -> invented test appears without matching (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'impact.mjs',
    from: '  hits.sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));',
    to: "  hits.push(Object.freeze({ uid: 'FABRICATED-1', title: '捏造的影响测试', reason: 'diff-content', matchedIn: 'candidates/x' }));\n"
      + '  hits.sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));',
  }]);
  try {
    const result = makeResult();
    const parsed = clean.parseUnifiedDiff(result.diff.text);
    const catalog = [{ uid: 'ATS-999', title: '不相关用例' }];
    const mutant = mod.identifyImpactedTests({ provenance: result.draft.provenance, files: parsed.files, tests: catalog });
    assert.equal(mutant.length, 1, 'the mutation fabricated a test');
    assert.equal(mutant[0].uid, 'FABRICATED-1');
    assert.deepEqual(clean.identifyImpactedTests({ provenance: result.draft.provenance, files: parsed.files, tests: catalog }), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M6 digest does not cover content -> different reviews share a digest (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '  return sha256Hex(canonicalJson(reviewWithoutDigest));',
    to: '  return sha256Hex(canonicalJson({ contract: DIFF_REVIEW_CONTRACT_VERSION }));',
  }]);
  const result = makeResult();
  const changed = {
    ...result,
    draft: { ...result.draft, provenance: { ...result.draft.provenance, promptVersion: 'mutated-prompt/v99' } },
  };
  try {
    const a = mod.buildDiffReview({ worktreeResult: result });
    const b = mod.buildDiffReview({ worktreeResult: changed });
    assert.equal(a.digest, b.digest, 'the mutation made the digest content-insensitive');
    assert.notEqual(
      clean.buildDiffReview({ worktreeResult: result }).digest,
      clean.buildDiffReview({ worktreeResult: changed }).digest);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M7 default disposition opened -> review defaults to adopted (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: '    defaultDisposition: DIFF_REVIEW_DEFAULT_DISPOSITION,',
    to: "    defaultDisposition: 'adopted',",
  }]);
  try {
    const mutant = mod.buildDiffReview({ worktreeResult: makeResult() });
    assert.equal(mutant.defaultDisposition, 'adopted', 'the mutation opened default adoption');
    assert.equal(clean.buildDiffReview({ worktreeResult: makeResult() }).defaultDisposition, 'not-adopted');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M8 adoptReview no longer refuses -> adoption path succeeds (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'model.mjs',
    from: "  fail('DIFF_REVIEW_ADOPTION_FORBIDDEN',",
    to: "  return { adopted: true }; // mutation opens adoption\n  fail('DIFF_REVIEW_ADOPTION_FORBIDDEN',",
  }]);
  try {
    const mutant = mod.adoptReview();
    assert.equal(mutant.adopted, true, 'the mutation opened adoptReview');
    assert.equal(codeOf(() => clean.adoptReview()), 'DIFF_REVIEW_ADOPTION_FORBIDDEN');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M9 handler echoes an absolute path -> canary leaks (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'handler.mjs',
    from: '        respond(res, 200, review);',
    to: '        respond(res, 200, { ...review, worktreePath: body.worktreeResult.worktreePath });',
  }]);
  try {
    const res = await mockCall(mod.createDiffReviewHandler(), 'POST', '/api/diff-review/review', {
      worktreeResult: makeResult(),
    });
    assert.equal(JSON.parse(res.payload).worktreePath, CANARY, 'the mutation leaked the absolute path');
    const cleanRes = await mockCall(clean.createDiffReviewHandler(), 'POST', '/api/diff-review/review', {
      worktreeResult: makeResult(),
    });
    assert.equal(JSON.parse(cleanRes.payload).worktreePath, undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M10 error redaction disabled -> internal canary message leaks (must be red)', async () => {
  const { mod, dir } = await mutated([
    {
      file: 'handler.mjs',
      from: "  const sendInternalError = (res) => err(res, 500, 'DIFF_REVIEW_INTERNAL_ERROR');",
      to: "  const sendInternalError = (res, e) => respond(res, 500, { error: 'DIFF_REVIEW_INTERNAL_ERROR', message: String(e?.message ?? '') });",
    },
    {
      file: 'handler.mjs',
      from: '      sendInternalError(res);',
      to: '      sendInternalError(res, e);',
    },
  ]);
  const failing = () => { throw new Error(`secret stack with ${CANARY}`); };
  try {
    const res = await mockCall(mod.createDiffReviewHandler({ builder: failing }),
      'POST', '/api/diff-review/review', { worktreeResult: makeResult() });
    assert.ok(JSON.parse(res.payload).message.includes(CANARY), 'the mutation leaked the internal error message');
    const cleanRes = await mockCall(clean.createDiffReviewHandler({ builder: failing }),
      'POST', '/api/diff-review/review', { worktreeResult: makeResult() });
    assert.equal(cleanRes.payload, '{"error":"DIFF_REVIEW_INTERNAL_ERROR"}');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M11 injected tests catalog ignored -> hits without catalog (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'impact.mjs',
    from: '  if (tests === undefined) return Object.freeze([]);',
    to: "  if (tests === undefined) return identifyImpactedTests({ provenance, files, tests: [{ uid: 'ATS-408', title: '未注入却命中' }] });",
  }]);
  try {
    const result = makeResult();
    const parsed = clean.parseUnifiedDiff(result.diff.text);
    const mutant = mod.identifyImpactedTests({ provenance: result.draft.provenance, files: parsed.files });
    assert.equal(mutant.length, 1, 'the mutation matched without an injected catalog');
    assert.deepEqual(clean.identifyImpactedTests({ provenance: result.draft.provenance, files: parsed.files }), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('M12 provenance validation disabled -> invalid provenance is accepted (must be red)', async () => {
  const { mod, dir } = await mutated([{
    file: 'evidence.mjs',
    from: "  requireNonEmptyString(prov.templateVersion, 'provenance.templateVersion');",
    to: '  // provenance version validation disabled by mutation',
  }]);
  const result = makeResult();
  const broken = { ...result, draft: { ...result.draft, provenance: { ...result.draft.provenance, templateVersion: 12345 } } };
  try {
    const mutant = mod.collectEvidenceRefs(broken);
    assert.ok(Array.isArray(mutant), 'the mutation accepted broken provenance');
    assert.equal(codeOf(() => clean.collectEvidenceRefs(broken)), 'DIFF_REVIEW_EVIDENCE_INVALID');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
