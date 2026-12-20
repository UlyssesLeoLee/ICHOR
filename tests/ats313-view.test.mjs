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
});
