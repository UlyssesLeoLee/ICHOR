/**
 * ATS-313 unit tests -- the unified workbench IA / search / keyboard model.
 *
 * The model is a plain ES module, so these tests run under `node --test`
 * without React, a browser or a Bridge. Every assertion states the value it
 * expects: the mutation probe (tests/ats313-mutation.mjs) breaks the model
 * in eight ways and requires the matching test to go RED.
 *
 * Run: node --test tests/ats313-ia.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CONTEXT_KEYS,
  NAV_SECTIONS,
  NAV_TABS,
  SEARCH_RESULT_LABELS,
  contextSnapshot,
  filterNavEntries,
  filterWorkbenchEntries,
  focusOrderIsVisible,
  iaFocusStops,
  navDestinationFor,
  navEntryOf,
  navSectionOf,
  searchResultState,
  searchVocabularyIsDisjoint,
  switchTabContext,
} from '../apps/studio/app/components/workbench-ia.mjs';
import {FOCUS_ORDER, WORKBENCH_STATES} from '../apps/studio/lib/workbench-state.mjs';

/* UT-313-01 -- the three sections and seven destinations */
test('UT-313-01 the navigation is exactly three NAMED sections with seven unique tabs', () => {
  assert.equal(NAV_SECTIONS.length, 3);
  assert.deepEqual(NAV_SECTIONS.map((s) => s.id), ['execute', 'assess', 'govern']);
  assert.deepEqual(NAV_SECTIONS.map((s) => s.label), ['测试与执行', '质量与证据', '边界与配置']);
  assert.equal(new Set(NAV_SECTIONS.map((s) => s.label)).size, 3, 'two sections share a visible label');
  assert.deepEqual([...NAV_TABS], [
    'catalog', 'runs', 'quality', 'evidence', 'trace', 'security', 'architecture',
  ]);
  assert.equal(new Set(NAV_TABS).size, 7);
  assert.equal(navSectionOf('catalog').id, 'execute');
  assert.equal(navSectionOf('trace').id, 'assess');
  assert.equal(navEntryOf('security').label, 'AI 数据安全');
  assert.equal(navSectionOf('not-a-tab'), null);
  assert.equal(navEntryOf('not-a-tab'), null);
});

/* UT-313-02 -- one query filters the navigation */
test('UT-313-02 navigation filtering is case-insensitive and counts entries, not sections', () => {
  const all = filterNavEntries('');
  assert.equal(all.total, 7);
  assert.equal(all.matched, 7);
  assert.equal(all.sections.length, 3);

  const exec = filterNavEntries('执行');
  assert.equal(exec.matched, 1);
  assert.deepEqual(exec.sections[0].entries.map((e) => e.tab), ['runs']);
  assert.equal(exec.sections[1].entries.length, 0);

  // 'trace' is a real keyword of BOTH 证据工作台 and 需求追踪: the test
  // asserts the exact set, not a convenient count that hides the overlap.
  const trace = filterNavEntries('TRACE');
  assert.equal(trace.matched, 2);
  assert.deepEqual(trace.sections[1].entries.map((e) => e.tab), ['evidence', 'trace']);

  const none = filterNavEntries('zzzz-no-match');
  assert.equal(none.total, 7);
  assert.equal(none.matched, 0);
  assert.equal(none.sections.length, 3, 'a no-match must still expose the section labels to the view');
  assert.ok(none.sections.every((s) => s.entries.length === 0));
});

/* UT-313-03 -- the same query filters workbench entries */
const RUNS = [
  {key: 'r1', title: 'Login flow', detail: 'tests/login.spec.ts', keywords: ['smoke']},
  {key: 'r2', title: 'Checkout', detail: 'tests/cart.spec.ts', keywords: ['api']},
];

test('UT-313-03 workbench filtering keeps total and matched independent', () => {
  const all = filterWorkbenchEntries('', RUNS);
  assert.equal(all.total, 2);
  assert.equal(all.matched, 2);

  const login = filterWorkbenchEntries('LOGIN', RUNS);
  assert.equal(login.total, 2);
  assert.equal(login.matched, 1, 'matched must shrink, not copy total');
  assert.deepEqual(login.items.map((i) => i.key), ['r1']);
  assert.equal(login.items[0], RUNS[0], 'items must be the ORIGINAL entry objects, not re-wrapped copies');

  // The view builds each entry once with its real key plus a reference to
  // the record it renders; the filter must preserve that reference.
  const rows = [
    {key: 'r9', title: 'Deep link', detail: 'tests/deep.spec.ts', keywords: ['smoke'], record: {id: 'r9'}},
  ];
  const linked = filterWorkbenchEntries('deep', rows);
  assert.equal(linked.items[0], rows[0]);
  assert.equal(linked.items[0].record.id, 'r9', 'the record reference must survive filtering');

  const byFile = filterWorkbenchEntries('cart.spec', RUNS);
  assert.equal(byFile.matched, 1);
  assert.equal(byFile.items[0].key, 'r2');

  const byTag = filterWorkbenchEntries('smoke', RUNS);
  assert.equal(byTag.matched, 1);
  assert.equal(byTag.items[0].key, 'r1');

  assert.equal(filterWorkbenchEntries('nothing', RUNS).matched, 0);
  assert.equal(filterWorkbenchEntries('x', null).total, 0);
});

/* UT-313-04 -- the search vocabulary is NOT the four-state vocabulary */
test('UT-313-04 search labels are disjoint from ATS-111 state words', () => {
  assert.equal(searchVocabularyIsDisjoint(), true);
  assert.equal(SEARCH_RESULT_LABELS['no-match'], '没有匹配的条目');
  assert.notEqual(SEARCH_RESULT_LABELS['no-match'], WORKBENCH_STATES.empty.label);
  for (const state of Object.values(WORKBENCH_STATES)) {
    assert.ok(!Object.values(SEARCH_RESULT_LABELS).includes(state.label),
      `the search vocabulary stole the state word ${state.label}`);
  }
  const noMatch = searchResultState({query: 'x', total: 5, matched: 0, panelKind: null});
  assert.equal(noMatch.label, '没有匹配的条目');
  assert.equal(noMatch.token, 'search-no-match');
});

/* UT-313-05 -- the annotation never outranks an ATS-111 state */
test('UT-313-05 loading / failure / cancel / no-project / empty suppress the search annotation', () => {
  for (const kind of ['loading', 'error', 'cancelled', 'no-project', 'empty']) {
    assert.equal(searchResultState({query: 'x', total: 9, matched: 0, panelKind: kind}), null,
      `${kind} must not be replaced by a search result`);
    assert.equal(searchResultState({query: 'x', total: 9, matched: 2, panelKind: kind}), null,
      `${kind} must not be decorated with a search result either`);
  }
  assert.equal(searchResultState({query: '', total: 9, matched: 0, panelKind: null}), null);
  const ready = searchResultState({query: 'x', total: 9, matched: 2, panelKind: null});
  assert.equal(ready.kind, 'matches');
  assert.equal(ready.label, '找到 2 条');
  assert.equal(ready.token, 'search-matches');
  // An empty data set belongs to the ATS-111 empty panel, not to the search.
  assert.equal(searchResultState({query: 'x', total: 0, matched: 0, panelKind: null}), null);
});

/* UT-313-06 -- focus order is order-aware and visibility-aware */
test('UT-313-06 focus stops follow ATS-111 and hidden regions never become stops', () => {
  assert.deepEqual(iaFocusStops(), [...FOCUS_ORDER]);
  assert.ok(!iaFocusStops().includes('nav-section'), 'section headings must not be tab stops');
  const hiddenPanel = iaFocusStops({panel: false});
  assert.ok(!hiddenPanel.includes('panel'));
  assert.equal(hiddenPanel.length, FOCUS_ORDER.length - 1);
  assert.equal(focusOrderIsVisible(FOCUS_ORDER, {}), true);
  assert.equal(focusOrderIsVisible(iaFocusStops({search: false}), {search: false}), true);
  assert.equal(focusOrderIsVisible(['rail', 'panel'], {panel: false}), false,
    'a hidden region cannot be observed as a focus stop');
  assert.equal(focusOrderIsVisible([...FOCUS_ORDER].reverse(), {}), false,
    'a scrambled walk must fail the order-aware comparison');
  assert.equal(focusOrderIsVisible(['rail', 'nowhere'], {}), false);
});

/* UT-313-07 -- no dead ends, and tab switches keep context */
test('UT-313-07 every destination has a fallback; switching tab keeps the context', () => {
  for (const tab of NAV_TABS) {
    const destination = navDestinationFor(tab);
    assert.ok(destination, `${tab} is a dead end`);
    assert.ok(destination.region, `${tab} has no landing region`);
    assert.ok(destination.emptyHint && destination.emptyHint.length > 3, `${tab} has no empty-state hint`);
  }
  assert.equal(navDestinationFor('not-a-tab'), null);

  assert.deepEqual([...CONTEXT_KEYS], ['caseFilter', 'selected', 'source', 'draft', 'runDetail', 'evidenceRunId', 'view'],
    'CONTEXT_KEYS must name the real top-level state of page.tsx');
  assert.ok(!CONTEXT_KEYS.includes('tab'), 'tab is the one key a switch is allowed to change');
  const caseFilter = {query: 'login', tags: ['smoke'], tagMode: 'any', files: [], statuses: []};
  const view = {
    caseFilter, selected: {uid: 'u1'}, source: {content: 'x'}, draft: 'dirty',
    runDetail: {id: 'r1'}, evidenceRunId: 'r1', view: 'code', tab: 'catalog', junk: 'drop',
  };
  const snap = contextSnapshot(view);
  assert.deepEqual(Object.keys(snap).sort(), [...CONTEXT_KEYS].sort());
  assert.equal(snap.caseFilter.query, 'login', 'the one search query lives in caseFilter.query');
  assert.equal(snap.junk, undefined);
  const next = switchTabContext(snap, 'evidence');
  assert.equal(next.tab, 'evidence');
  for (const key of CONTEXT_KEYS) assert.deepEqual(next[key], snap[key], `${key} was lost on tab switch`);
});
