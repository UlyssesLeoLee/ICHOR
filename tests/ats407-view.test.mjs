/**
 * ATS-407 泳道 B -- view-model & component-source unit tests.
 *
 * Run: node --test tests/ats407-view.test.mjs
 * Mutation probe overrides: ATS407_COLUMNS_PATH / ATS407_PANEL_PATH.
 *
 * The fixture is a self-contained `ai-diff-review/v1` review object: this
 * lane must not depend on the server-side model or a live Bridge.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const COLUMNS_PATH = resolve(process.env.ATS407_COLUMNS_PATH
  ?? resolve(ROOT, 'apps/studio/app/components/diff-review/columns.mjs'));
const PANEL_PATH = resolve(process.env.ATS407_PANEL_PATH
  ?? resolve(ROOT, 'apps/studio/app/components/diff-review/DiffReviewPanel.tsx'));

const model = await import(`${pathToFileURL(COLUMNS_PATH).href}?v=${Date.now()}-${Math.random()}`);
const {
  DIFF_REVIEW_VIEW_CONTRACT_VERSION,
  NO_IMPACTED_TESTS_LABEL,
  buildColumns,
  selectFile,
  displayRefValue,
} = model;

const FILE_A = 'candidates/aaaaaaaaaaaaaaaaaaaaaaaa.spec.mjs.draft';
const FILE_B = 'ats406-candidate.diff';
const HEX = (ch, n) => ch.repeat(n);

function makeReview() {
  return {
    contract: 'ai-diff-review/v1',
    defaultDisposition: 'not-adopted',
    adoptionPolicy: 'human-only; no apply, merge, commit or execution',
    evidenceRefs: [
      { kind: 'commit', label: 'baseCommit', value: HEX('a', 40), source: 'ats406-result' },
      { kind: 'digest', label: 'draft.sha256', value: HEX('b', 64), source: 'ats406-result' },
    ],
    impactedTests: [
      { uid: 'TC-1', title: '基础用例', reason: 'provenance', matchedIn: 'intentId' },
    ],
    files: [
      {
        path: FILE_A,
        status: 'added',
        evidenceRefs: [
          { kind: 'digest', label: 'candidate.sha256', value: HEX('c', 64), source: 'ats406-result' },
          { kind: 'digest', label: 'draft.sha256', value: HEX('b', 64), source: 'ats406-result' },
        ],
        impactedTests: [
          { uid: 'TC-2', title: '文件级测试', reason: 'provenance', matchedIn: 'draft.provenance' },
          { uid: 'TC-1', title: '基础用例', reason: 'provenance', matchedIn: 'intentId' },
        ],
        hunks: [
          {
            header: '@@ -0,0 +1,3 @@', oldStart: 0, oldCount: 0, newStart: 1, newCount: 3,
            rows: [
              { kind: 'add', oldLine: null, newLine: 1, text: 'export const a = 1;' },
              { kind: 'add', oldLine: null, newLine: 2, text: 'export const b = 2;' },
              { kind: 'context', oldLine: 1, newLine: 3, text: '// tail' },
            ],
            evidenceRefs: [
              { kind: 'digest', label: 'diff.sha256', value: HEX('d', 64), source: 'ats406-result' },
            ],
            impactedTests: [
              { uid: 'TC-3', title: 'hunk 级测试', reason: 'diff-content', matchedIn: 'line:2', line: 2 },
            ],
          },
          {
            header: '@@ -5,3 +7,2 @@', oldStart: 5, oldCount: 3, newStart: 7, newCount: 2,
            rows: [
              { kind: 'context', oldLine: 5, newLine: 7, text: 'const x = 1;' },
              { kind: 'del', oldLine: 6, newLine: null, text: 'const old = 2;' },
              { kind: 'add', oldLine: null, newLine: 8, text: 'const next = 3;' },
            ],
            evidenceRefs: [
              { kind: 'provenance', label: 'provider.id', value: 'local-template', source: 'ats406-result' },
            ],
            impactedTests: [
              { uid: 'TC-3', title: 'hunk 级测试', reason: 'diff-content', matchedIn: 'line:8', line: 8 },
            ],
          },
        ],
      },
      {
        path: FILE_B,
        status: 'added',
        evidenceRefs: [
          { kind: 'digest', label: 'other-file', value: HEX('e', 64), source: 'ats406-result' },
        ],
        impactedTests: [
          { uid: 'TC-OTHER', title: '其他文件测试', reason: 'diff-content', matchedIn: FILE_B },
        ],
        hunks: [
          {
            header: '@@ -0,0 +1,1 @@', oldStart: 0, oldCount: 0, newStart: 1, newCount: 1,
            rows: [{ kind: 'add', oldLine: null, newLine: 1, text: 'diff --git a/x b/x' }],
            evidenceRefs: [],
            impactedTests: [],
          },
        ],
      },
    ],
    summary: { files: 2, impactedTestsUnknown: false },
  };
}

/** Independent canonical SHA-256 used to falsify the model's own digest. */
function canonical(value) {
  if (value === undefined || value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function digestOf(value) {
  return createHash('sha256').update(canonical(value), 'utf8').digest('hex');
}

function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).reverse().map((k) => [k, reverseKeys(value[k])]));
  }
  return value;
}

test('UT-407-V01 contract version and pure ES module boundaries', () => {
  assert.equal(DIFF_REVIEW_VIEW_CONTRACT_VERSION, 'ai-diff-review-view/v1');
  assert.equal(NO_IMPACTED_TESTS_LABEL, '无自动识别的影响测试');
  const src = readFileSync(COLUMNS_PATH, 'utf8');
  assert.ok(!/\bimport\s+.*\bfrom\b/.test(src), 'columns.mjs must not import anything');
  assert.ok(!/\brequire\s*\(/.test(src), 'columns.mjs must not require()');
  for (const banned of ['node:fs', 'node:child_process', 'fetch(', 'document.', 'window.']) {
    assert.ok(!src.includes(banned), `columns.mjs must not depend on ${banned}`);
  }
  assert.ok(!/from ['"]react['"]|React\./.test(src), 'columns.mjs must not depend on React');
});

test('UT-407-V02 two-column row alignment, semantics, line numbers and immutability', () => {
  const review = makeReview();
  const before = JSON.stringify(review);
  const view = buildColumns(review);
  assert.equal(JSON.stringify(review), before, 'buildColumns must not mutate review');
  assert.equal(view.selectedPath, FILE_A);
  assert.equal(view.columns.left.length, view.columns.right.length);
  assert.equal(view.columns.left.length, 7);
  const { left, right } = view.columns;
  for (let i = 0; i < left.length; i++) {
    assert.equal(left[i].path, FILE_A);
    assert.equal(right[i].path, FILE_A);
    assert.equal(left[i].hunk, right[i].hunk);
    assert.equal(left[i].row, right[i].row);
  }
  // add: left empty pad, right carries the new line
  assert.deepEqual(
    { kind: left[0].kind, oldLine: left[0].oldLine, newLine: left[0].newLine, text: left[0].text },
    { kind: 'empty', oldLine: null, newLine: null, text: '' },
  );
  assert.deepEqual(
    { kind: right[0].kind, oldLine: right[0].oldLine, newLine: right[0].newLine, text: right[0].text },
    { kind: 'add', oldLine: null, newLine: 1, text: 'export const a = 1;' },
  );
  // context: identical text and line numbers on both sides
  for (const i of [2, 4]) {
    assert.equal(left[i].kind, 'context');
    assert.equal(right[i].kind, 'context');
    assert.equal(left[i].text, right[i].text);
    assert.equal(left[i].oldLine, right[i].oldLine);
    assert.equal(left[i].newLine, right[i].newLine);
  }
  assert.equal(left[2].oldLine, 1);
  assert.equal(left[2].newLine, 3);
  // del: left carries old line, right empty pad
  assert.deepEqual(
    { kind: left[5].kind, oldLine: left[5].oldLine, newLine: left[5].newLine, text: left[5].text },
    { kind: 'del', oldLine: 6, newLine: null, text: 'const old = 2;' },
  );
  assert.deepEqual(
    { kind: right[5].kind, oldLine: right[5].oldLine, newLine: right[5].newLine, text: right[5].text },
    { kind: 'empty', oldLine: null, newLine: null, text: '' },
  );
  assert.equal(right[6].kind, 'add');
  assert.equal(right[6].newLine, 8);
  assert.equal(left[6].kind, 'empty');
  assert.deepEqual(view.files[0], {
    path: FILE_A, status: 'added', hunks: 2, added: 3, deleted: 1, context: 2, changed: 4,
  });
  assert.deepEqual(view.files[1], {
    path: FILE_B, status: 'added', hunks: 1, added: 1, deleted: 0, context: 0, changed: 1,
  });
});

test('UT-407-V03 cross-hunk separator keeps both columns aligned', () => {
  const view = buildColumns(makeReview());
  const sepLeft = view.columns.left[3];
  const sepRight = view.columns.right[3];
  assert.equal(sepLeft.kind, 'empty');
  assert.equal(sepRight.kind, 'empty');
  assert.equal(sepLeft.separator, true);
  assert.equal(sepRight.separator, true);
  assert.equal(sepLeft.hunk, 1);
  assert.equal(sepRight.hunk, 1);
  assert.equal(sepLeft.text, '');
  assert.equal(sepRight.text, '');
  assert.equal(view.columns.left.length, view.columns.right.length);
});

test('UT-407-V04 default first file and exact selectFile switching', () => {
  const review = makeReview();
  assert.equal(buildColumns(review).selectedPath, FILE_A);
  assert.equal(selectFile(review, FILE_B).path, FILE_B);
  const switched = buildColumns(review, FILE_B);
  assert.equal(switched.selectedPath, FILE_B);
  assert.equal(switched.columns.left.length, 1);
  assert.equal(switched.columns.left[0].path, FILE_B);
  assert.equal(switched.columns.right[0].text, 'diff --git a/x b/x');
  assert.equal(switched.summary.rows, 1);
});

test('UT-407-V05 out-of-bounds and non-string paths are rejected structurally', () => {
  const review = makeReview();
  const bad = [
    '', '../' + FILE_A, 'candidates/../' + FILE_A, 'C:/tmp/' + FILE_A,
    '/tmp/' + FILE_A, '..\\' + FILE_A, 'candidates\\' + FILE_A,
    'candidates/bbbbbbbbbbbbbbbbbbbbbbbb.spec.mjs.draft', 'unknown',
    null, 42, {}, [], true,
  ];
  for (const path of bad) {
    assert.throws(() => selectFile(review, path),
      (e) => e instanceof Error && e.code === 'DIFF_REVIEW_VIEW_PATH_INVALID',
      `selectFile accepted ${String(path)}`);
    assert.throws(() => buildColumns(review, path),
      (e) => e instanceof Error && e.code === 'DIFF_REVIEW_VIEW_PATH_INVALID',
      `buildColumns accepted ${String(path)}`);
  }
});

test('UT-407-V06 evidence refs and impacted tests aggregate with dedup and honest empty label', () => {
  const review = makeReview();
  const view = buildColumns(review);
  const refLabels = view.evidenceRefs.map((r) => r.label);
  assert.deepEqual(refLabels, ['baseCommit', 'draft.sha256', 'candidate.sha256', 'diff.sha256', 'provider.id']);
  assert.equal(new Set(refLabels).size, refLabels.length, 'evidenceRefs must be deduplicated');
  assert.deepEqual(view.evidenceRefs.map((r) => r.origin), ['review', 'review', 'file', 'hunk:0', 'hunk:1']);
  assert.ok(view.evidenceRefs.every((r) => r.source === 'ats406-result'), 'source must be preserved');
  assert.ok(!refLabels.includes('other-file'), 'unselected file refs must not leak');
  assert.deepEqual(
    view.impactedTests.map((t) => t.uid), ['TC-1', 'TC-2', 'TC-3'],
    'impactedTests must be deduplicated by uid',
  );
  assert.equal(view.impactedTests[2].line, 2);
  assert.equal(view.impactedTests[2].origin, 'hunk:0');
  assert.ok(!view.impactedTests.some((t) => t.uid === 'TC-OTHER'), 'unselected file tests must not leak');

  // Honest empty state: no invented impacted tests.
  const emptyReview = {
    contract: 'ai-diff-review/v1',
    files: [{
      path: FILE_A, status: 'added', evidenceRefs: [], impactedTests: [],
      hunks: [{ header: '@@ -0,0 +1,1 @@', rows: [{ kind: 'add', oldLine: null, newLine: 1, text: 'x' }],
        evidenceRefs: [], impactedTests: [] }],
    }],
    evidenceRefs: [], impactedTests: [], summary: { impactedTestsUnknown: true },
  };
  const emptyView = buildColumns(emptyReview);
  assert.deepEqual(emptyView.impactedTests, []);
  assert.deepEqual(emptyView.evidenceRefs, []);
  assert.equal(emptyView.summary.impactedTestsUnknown, true);
  assert.equal(emptyView.summary.noImpactedTestsLabel, '无自动识别的影响测试');
  assert.equal(NO_IMPACTED_TESTS_LABEL, '无自动识别的影响测试');
  assert.equal(displayRefValue('C:\\Users\\leo19\\secret'), '[已隐藏本机路径]');
  assert.equal(displayRefValue('/home/leo19/secret'), '[已隐藏本机路径]');
  assert.equal(displayRefValue(HEX('f', 64)), HEX('f', 64));
});

test('UT-407-V07 banner is always not-adopted with no adoption controls', () => {
  const view = buildColumns(makeReview());
  assert.deepEqual(view.banner, {
    kind: 'not-adopted',
    label: '默认不采纳：请人工逐文件审查',
    adoptionControls: false,
  });
  assert.equal(view.summary.defaultDisposition, 'not-adopted');
  for (const key of Object.keys(view)) {
    assert.ok(!/^(adopt|apply|merge|commit)/i.test(key), `unexpected adoption key ${key}`);
  }
});

test('UT-407-V08 digest is reproducible under canonical JSON and content-sensitive', () => {
  const view = buildColumns(makeReview());
  const { digest, ...withoutDigest } = view;
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(digest, digestOf(withoutDigest));
  assert.equal(digestOf(reverseKeys(withoutDigest)), digest, 'key order must not affect digest');

  const changed = makeReview();
  changed.files[0].hunks[0].rows[0].text = 'export const a = 999;';
  const changedView = buildColumns(changed);
  assert.notEqual(changedView.digest, digest, 'digest must cover column content');

  const changedRefs = makeReview();
  changedRefs.evidenceRefs[0].value = HEX('9', 40);
  assert.notEqual(buildColumns(changedRefs).digest, digest, 'digest must cover evidence refs');

  const changedTests = makeReview();
  changedTests.impactedTests.push({ uid: 'TC-9', title: '新增', reason: 'provenance', matchedIn: 'x' });
  assert.notEqual(buildColumns(changedTests).digest, digest, 'digest must cover impacted tests');
});

test('UT-407-V09 component source: model import, ARIA, no adoption controls, no I/O', () => {
  const src = readFileSync(PANEL_PATH, 'utf8');
  assert.match(src, /from '\.\/columns\.mjs'/);
  for (const name of [
    'DIFF_REVIEW_VIEW_CONTRACT_VERSION', 'NO_IMPACTED_TESTS_LABEL',
    'buildColumns', 'selectFile', 'displayRefValue',
  ]) {
    assert.ok(src.includes(name), `component does not use ${name}`);
  }
  assert.match(src, /role="region"/);
  assert.match(src, /aria-label="AI 生成 Diff 双栏审查"/);
  assert.match(src, /<table className="diff-review-columns"/);
  assert.match(src, /aria-current=/);
  assert.match(src, /data-adoption-controls=\{String\(view\.banner\.adoptionControls\)\}/);
  assert.match(src, /data-default-disposition="not-adopted"/);
  assert.match(src, /\{displayRefValue\(ref\.value\)\}/, 'evidence values must be path-sanitised');
  assert.match(src, /\{NO_IMPACTED_TESTS_LABEL\}/, 'empty impacted tests must use the honest label');

  // No button may carry an adoption/apply/merge/commit label or handler.
  for (const m of src.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
    assert.ok(!/(采纳|应用|合并|提交)/.test(m[1]), 'a button offers a forbidden action');
  }
  assert.ok(!/(adoptReview|applyDiff|mergeReview|commitCandidate|onAdopt|onApply|onMerge|onCommit)/.test(src),
    'no adoption callback may exist');
  assert.ok(!/(fetch\s*\(|XMLHttpRequest|axios|\bapi\s*\(|writeFile|node:fs|child_process|execSync|spawnSync)/.test(src),
    'component must not do I/O or write files');
  const studioPkg = JSON.parse(readFileSync(resolve(ROOT, 'apps/studio/package.json'), 'utf8'));
  assert.ok(studioPkg.dependencies['lucide-react'], 'lucide-react must be declared');
});

test('UT-407-V10 read-only frozen projection', () => {
  const view = buildColumns(makeReview());
  assert.equal(Object.isFrozen(view), true);
  assert.equal(Object.isFrozen(view.files), true);
  assert.equal(Object.isFrozen(view.files[0]), true);
  assert.equal(Object.isFrozen(view.columns), true);
  assert.equal(Object.isFrozen(view.columns.left), true);
  assert.equal(Object.isFrozen(view.columns.right), true);
  assert.equal(Object.isFrozen(view.banner), true);
  assert.equal(Object.isFrozen(view.evidenceRefs), true);
  assert.equal(Object.isFrozen(view.impactedTests), true);
  assert.throws(() => { view.banner.adoptionControls = true; }, TypeError);
});
