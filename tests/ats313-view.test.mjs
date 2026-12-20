/**
 * ATS-313 view-wiring tests -- source-level, no browser required.
 *
 * The model can be perfect while the screen is wrong. These checks read the
 * REAL `page.tsx` (or an env-overridden COPY used by the mutation probe) and
 * assert the wiring ATS-313 promises: the search box is always present, the
 * navigation is grouped, the result summary speaks the search vocabulary,
 * and ATS-111's four-state panel is still rendered from its own model.
 *
 * Run: node --test tests/ats313-view.test.mjs
 * Override the scanned file with ATS313_VIEW_PATH (mutation probe only).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {CONTEXT_KEYS} from '../apps/studio/app/components/workbench-ia.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const VIEW = resolve(process.env.ATS313_VIEW_PATH
  ?? resolve(HERE, '..', 'apps/studio/app/page.tsx'));
const src = readFileSync(VIEW, 'utf8');

test('VT-313-01a the view imports the IA model instead of re-declaring it', () => {
  assert.match(src, /from '\.\/components\/workbench-ia\.mjs'/);
  for (const name of ['NAV_SECTIONS', 'filterNavEntries', 'filterWorkbenchEntries', 'searchResultState', 'navDestinationFor']) {
    assert.ok(src.includes(name), `the view does not import/use ${name}`);
  }
  assert.match(src, /from '\.\.\/lib\/workbench-state\.mjs'/, 'ATS-111 must stay the state authority');
});

test('VT-313-01b the rail renders NAMED sections, not an unlabelled icon strip', () => {
  assert.match(src, /data-nav-section=\{/);
  assert.match(src, /role="group" aria-label=\{s\.label\}/);
  assert.match(src, /rail-section-label/);
  // The rail walks `filterNavEntries(...).sections`, which preserves the
  // NAV_SECTIONS order; a second hand-written list would drift.
  assert.match(src, /navFilter\.sections\.map\(/);
  // The current marker is only set for the visible, unfiltered entry.
  assert.match(src, /aria-current=\{navCurrentTab===e\.tab\?'page':undefined\}/);
  assert.ok(src.includes('nav-filter-note'), 'a no-match navigation must say so');
});

test('VT-313-01c the one search box is always present and keeps the ATS-111/214 contract', () => {
  const sidebar = src.indexOf('data-region="sidebar"');
  const search = src.indexOf('data-region="search"');
  const catalogOnly = src.indexOf("tab==='catalog'&&<>", sidebar);
  assert.ok(sidebar > -1 && search > sidebar, 'the search must live inside the sidebar');
  assert.ok(catalogOnly > -1 && search < catalogOnly,
    'the search must be OUTSIDE the tab===catalog conditional');
  const searchLine = src.split('\n').find((l) => l.includes('data-region="search"')) ?? '';
  assert.ok(!searchLine.includes("tab==='catalog'"),
    'the search line itself must not be wrapped in a tab conditional');
  assert.match(src, /aria-label="查找用例名、文件或标签"/, 'ATS-214 locates the input by this label');
  assert.match(src, /ref=\{searchRef\}/, 'Ctrl+P must still target the same input');
  assert.match(src, /searchRef\.current\?\.focus\(\)/);
  assert.match(src, /data-search-state=\{/);
  // The catalog still uses the shared criterion -- no second query state.
  assert.match(src, /caseFilter\.query/);
  assert.ok(!/useState<string>\(''\),\s*\[setSearchQuery\]/.test(src), 'a second query state would drift');
});

test('VT-313-01d the result summary uses the SEARCH vocabulary, not data-state', () => {
  const at = src.indexOf('data-region="search-result"');
  assert.ok(at > -1, 'there is no search-result summary');
  const window = src.slice(at, at + 900);
  assert.match(window, /data-search-state=\{searchResult\?\.token/);
  assert.match(window, /role="status" aria-live="polite"/);
  assert.ok(!window.includes('data-state='),
    'a search annotation must not claim an ATS-111 state token');
  assert.ok(!src.includes('data-state="search'), 'no fifth data-state word');
  assert.ok(src.includes('searchResult?.label'), 'the visible words must come from the model');
});

test('VT-313-01e the four ATS-111 states and their live regions are untouched', () => {
  assert.match(src, /data-state=\{kind\} data-state-token=\{s\.token\}/);
  assert.match(src, /role=\{s\.role\} aria-live=\{s\.ariaLive\}/);
  assert.match(src, /WORKBENCH_STATES\[kind\]/);
  for (const kind of ['loading', 'error', 'cancelled', 'empty']) {
    assert.ok(src.includes(`panel.kind==='${kind}'`), `the ${kind} panel was removed`);
  }
  assert.match(src, /data-region="panel" data-catalogue-state=\{panel\?panel\.kind:'ready'\}/);
});

test('VT-313-01f the same query filters runs, failures and requirements', () => {
  const uses = src.match(/filterWorkbenchEntries\(caseFilter\.query/g) ?? [];
  assert.ok(uses.length >= 3, `expected at least three filtered lists, saw ${uses.length}`);
  assert.match(src, /filterNavEntries\(caseFilter\.query\)/);
  assert.match(src, /navDestinationFor\(e\.tab\)/);

  // Each list builds its entries ONCE with a real key and a reference to
  // the record it renders, then filters those entries. The rendered rows
  // are the returned items themselves -- no synthetic 'f'+i key and no
  // parsing a key back into an index.
  assert.match(src, /filterWorkbenchEntries\(caseFilter\.query,runEntries\)/);
  assert.match(src, /filterWorkbenchEntries\(caseFilter\.query,requirementEntries\)/);
  assert.match(src, /filterWorkbenchEntries\(caseFilter\.query,failureEntries\)/);
  const lineOf = (needle) => src.split('\n').find((l) => l.includes(needle)) ?? '';
  const runLine = lineOf('const runEntries=useMemo(');
  assert.ok(runLine.includes('key:r.id') && runLine.includes(',run:r}'),
    'run entries must carry the real run id and the run record');
  const requirementLine = lineOf('const requirementEntries=useMemo(');
  assert.ok(requirementLine.includes('key:r.uid') && requirementLine.includes(',requirement:r}'),
    'requirement entries must carry the real uid and the requirement record');
  const failureLine = lineOf('const failureEntries=useMemo(');
  assert.ok(failureLine.includes('key:`${f.file}:') && failureLine.includes(',failure:f,index:i}'),
    'failure entries must carry a real composite key, the failure and its index');
  assert.ok(!/'f'\s*\+\s*i/.test(src), "the synthetic 'f'+i key must be gone");
  assert.ok(!/String\(it\.key\)\.slice\(1\)/.test(src), 'no parsing a synthetic key back into an index');
  assert.match(src, /filteredRuns\.items\.map\(\(\{run:r\}\)=>/);
  assert.match(src, /filteredFailures\.items\.map\(\(\{failure:f,index:i,key:k\}\)=>/);
  assert.match(src, /filteredRequirements\.items\.map\(\(\{requirement:r\}\)=>/);
});

test('VT-313-01g the tab-switch context keys are real top-level state in the view', () => {
  const declared = new Set(
    [...src.matchAll(/(?:const\s+|,\s*)\[([A-Za-z_$][\w$]*)\s*,\s*set[A-Za-z0-9_$]*\]\s*=\s*useState/g)].map((m) => m[1]),
  );
  for (const key of CONTEXT_KEYS) {
    assert.ok(declared.has(key), `CONTEXT_KEYS names ${key}, which page.tsx does not declare as top-level state`);
  }
  assert.ok(declared.has('tab'), 'the tab being switched is a top-level state too');
  assert.ok(!CONTEXT_KEYS.includes('tab'), 'tab is the one key a switch is allowed to change');
  assert.match(src, /const \[caseFilter,setCaseFilter\]=useState<CaseFilter>\(\{query:'',/,
    'the one search query lives in caseFilter.query');
  // contextSnapshot / switchTabContext are MODEL-LEVEL contract helpers
  // (docs/63 §2 / §5.8): page.tsx holds the keys as top-level state and is
  // not required to import them. The doc must not ask for an import the
  // view does not make.
  const importLine = src.split('\n').find((l) => l.includes("from './components/workbench-ia.mjs'")) ?? '';
  assert.ok(!importLine.includes('switchTabContext'), 'the view is not required to import switchTabContext');
  assert.ok(!importLine.includes('contextSnapshot'), 'the view is not required to import contextSnapshot');
});
