/**
 * ATS-313 -- the UNIFIED WORKBENCH INFORMATION ARCHITECTURE model.
 *
 * WHAT THIS MODULE IS
 * -------------------
 * A plain ES module (no React, no JSX) that holds the three things ATS-313
 * adds on top of ATS-111:
 *
 *   1. the NAVIGATION SECTIONS -- seven destinations in three NAMED groups;
 *   2. ONE text query that filters both the navigation and the workbench
 *      entries (runs / failures / requirements; the catalogue keeps using
 *      the ATS-214 shared `filterCases`, fed by the SAME query);
 *   3. the SEARCH RESULT annotation, which is ORTHOGONAL to ATS-111's four
 *      request states and never replaces them.
 *
 * ATS-111's `apps/studio/lib/workbench-state.mjs` stays the authority on the
 * four states, the key commands and FOCUS_ORDER. This module IMPORTS that
 * order instead of re-declaring it: a second copy would drift.
 *
 * NO NEW STATE WORDS
 * ------------------
 * `searchResultState` never returns one of 「暂无内容 / 加载失败 / 已取消 /
 * 加载中」. A filter that matched nothing is not "the catalogue is empty",
 * and a search annotation must not appear while a request is loading,
 * failed, cancelled or has no project at all.
 */

import {
  FOCUS_ORDER,
  NO_PROJECT_STATE,
  WORKBENCH_STATES,
  observedFocusOrderIsConsistent,
} from '../../lib/workbench-state.mjs';

/**
 * The three navigation sections, in the order they are rendered.
 * Every tab appears EXACTLY once: a destination that is missing from the
 * rail is a dead end, and one that appears twice is two homes for one page.
 */
export const NAV_SECTIONS = Object.freeze([
  Object.freeze({
    id: 'execute',
    label: '测试与执行',
    entries: Object.freeze([
      Object.freeze({tab: 'catalog', label: '测试目录', keywords: Object.freeze(['用例', '脚本', 'catalog'])}),
      Object.freeze({tab: 'runs', label: '执行中心', keywords: Object.freeze(['运行', '日志', 'runs'])}),
    ]),
  }),
  Object.freeze({
    id: 'assess',
    label: '质量与证据',
    entries: Object.freeze([
      Object.freeze({tab: 'quality', label: '质量概览', keywords: Object.freeze(['指标', '失败', 'quality'])}),
      Object.freeze({tab: 'evidence', label: '证据工作台', keywords: Object.freeze(['trace', '附件', 'evidence'])}),
      Object.freeze({tab: 'trace', label: '需求追踪', keywords: Object.freeze(['requirement', '血缘', '需求'])}),
    ]),
  }),
  Object.freeze({
    id: 'govern',
    label: '边界与配置',
    entries: Object.freeze([
      Object.freeze({tab: 'security', label: 'AI 数据安全', keywords: Object.freeze(['密钥', '授权', 'security'])}),
      Object.freeze({tab: 'architecture', label: '架构和限制', keywords: Object.freeze(['边界', '说明', 'architecture'])}),
    ]),
  }),
]);

/** The seven tabs, derived from the sections -- never typed twice. */
export const NAV_TABS = Object.freeze(
  NAV_SECTIONS.flatMap((s) => s.entries.map((e) => e.tab)),
);

/** A single entry by tab id, or null when the tab is not registered. */
export function navEntryOf(tab) {
  for (const section of NAV_SECTIONS) {
    const entry = section.entries.find((e) => e.tab === tab);
    if (entry) return entry;
  }
  return null;
}

/** The section a tab belongs to, or null when the tab is not registered. */
export function navSectionOf(tab) {
  for (const section of NAV_SECTIONS) {
    if (section.entries.some((e) => e.tab === tab)) return section;
  }
  return null;
}

/** Trim and case-fold a query. An empty query means "no search annotation". */
export function normalizeQuery(query) {
  return typeof query === 'string' ? query.trim().toLowerCase() : '';
}

/** Substring match over every word the reader could plausibly type. */
function entryMatches(query, haystacks) {
  const q = normalizeQuery(query);
  if (!q) return true;
  return haystacks.some((h) => typeof h === 'string' && h.toLowerCase().includes(q));
}

/**
 * Filter the NAVIGATION by the one query.
 *
 * The sections are returned in their canonical order with only the matched
 * entries. `matched` counts entries, not sections; `total` is the number of
 * entries before filtering. A query with no match returns every section with
 * an empty `entries` array so the view can say 「导航中没有匹配的分区」
 * instead of rendering a blank rail.
 */
export function filterNavEntries(query) {
  const sections = NAV_SECTIONS.map((s) => ({
    id: s.id,
    label: s.label,
    entries: s.entries.filter((e) => entryMatches(query, [e.tab, e.label, ...e.keywords])),
  }));
  const total = NAV_TABS.length;
  const matched = sections.reduce((n, s) => n + s.entries.length, 0);
  return {query: normalizeQuery(query), total, matched, sections};
}

/**
 * Filter a list of workbench entries (runs / failures / requirements).
 *
 * `total` is deliberately the count BEFORE filtering and `matched` the
 * count AFTER: a predicate that writes `total` into both fields would make
 * 「找到 N 条」 a lie the moment a query is typed. The view asserts the two
 * numbers against the DOM.
 *
 * `items` are the ORIGINAL entry objects, not re-wrapped copies: a view
 * builds each entry once with its real key and a reference to the record
 * it renders, and then renders the returned items directly. There is no
 * synthetic positional key to parse back into an index.
 */
export function filterWorkbenchEntries(query, entries) {
  const list = Array.isArray(entries) ? entries : [];
  const items = list.filter((e) => entryMatches(query, [e?.title, e?.detail, e?.key, ...(e?.keywords ?? [])]));
  return {query: normalizeQuery(query), total: list.length, matched: items.length, items};
}

/**
 * The search-result VOCABULARY. It is disjoint from WORKBENCH_STATES by
 * construction and the unit test asserts that disjointness. `no-match` is
 * NOT 「暂无内容」: the latter says "the project has no cases", the former
 * says "there are cases, but none matches what you typed".
 */
export const SEARCH_RESULT_LABELS = Object.freeze({
  matches: '找到',
  'no-match': '没有匹配的条目',
  hint: '清空搜索可恢复全部条目',
  navEmpty: '导航中没有匹配的分区',
});

/**
 * The search annotation for a filterable panel.
 *
 * Returns null when there is nothing to ANNOTATE (no query, or the panel is
 * already speaking through an ATS-111 state). A request that is loading,
 * failed, cancelled, or a workspace with no project outranks the search:
 * 「加载失败」 must not be replaced by 「没有匹配的条目」 just because a
 * query happens to be in the box.
 *
 * @param {{query?:string,total?:number,matched?:number,panelKind?:string|null}} state
 */
export function searchResultState(state) {
  const s = state || {};
  const query = normalizeQuery(s.query);
  if (!query) return null;
  const outranked = ['loading', 'error', 'cancelled', 'no-project', 'empty'];
  if (outranked.includes(s.panelKind)) return null;
  const total = Number(s.total) || 0;
  const matched = Number(s.matched) || 0;
  if (total > 0 && matched === 0) {
    return Object.freeze({
      kind: 'no-match',
      token: 'search-no-match',
      label: SEARCH_RESULT_LABELS['no-match'],
      hint: SEARCH_RESULT_LABELS.hint,
      total,
      matched,
    });
  }
  if (matched > 0) {
    return Object.freeze({
      kind: 'matches',
      token: 'search-matches',
      label: `${SEARCH_RESULT_LABELS.matches} ${matched} 条`,
      hint: SEARCH_RESULT_LABELS.hint,
      total,
      matched,
    });
  }
  // A query over an empty data set is not a search result at all: the
  // ATS-111 empty panel (or the run list's own empty state) owns the words.
  return null;
}

/**
 * The focus-region sequence for what is actually VISIBLE.
 *
 * A hidden region must not produce a tab stop. Section headings are not
 * regions in FOCUS_ORDER at all -- they are <div>/<h3>, not controls -- so
 * adding three IA headings cannot perturb the ATS-111 focus order.
 */
export function iaFocusStops(visible = {}) {
  return FOCUS_ORDER.filter((region) => visible[region] !== false);
}

/**
 * Is an OBSERVED focus walk consistent with the visible state?
 *
 * Two independent checks, both falsifiable:
 *   1. every observed region is currently visible (a hidden stop fails);
 *   2. the sequence moves FORWARD through the ATS-111 FOCUS_ORDER using
 *      the model's own order-aware predicate (a scrambled walk fails).
 */
export function focusOrderIsVisible(observed, visible = {}) {
  if (!Array.isArray(observed)) return false;
  const stops = iaFocusStops(visible);
  if (!observed.every((r) => stops.includes(r))) return false;
  return observedFocusOrderIsConsistent(observed);
}

/**
 * Where each navigation entry lands, and what the panel says when the
 * destination has no data. Every entry has BOTH: an entry without a
 * fallback is a dead end.
 */
const DESTINATIONS = Object.freeze({
  catalog: Object.freeze({region: 'panel', emptyHint: '选择项目或导入本地 Git 项目后查看用例。'}),
  runs: Object.freeze({region: 'runs-panel', emptyHint: '从测试目录运行一次测试即可生成记录。'}),
  quality: Object.freeze({region: 'content', emptyHint: '运行测试后查看质量指标与原始结果对账。'}),
  evidence: Object.freeze({region: 'content', emptyHint: '选择一次运行查看失败用例与 Trace。'}),
  trace: Object.freeze({region: 'content', emptyHint: '在项目中建立 .aitest/requirements.json 后可查看需求关联。'}),
  security: Object.freeze({region: 'content', emptyHint: '尚未选择项目；导入项目后查看凭据引用。'}),
  architecture: Object.freeze({region: 'content', emptyHint: '本页为固定说明，始终可读。'}),
});

export function navDestinationFor(tab) {
  return DESTINATIONS[tab] ?? null;
}

/**
 * The state a reader must keep when they move between tabs.
 *
 * These names are the TOP-LEVEL state names of `page.tsx` (`caseFilter`
 * holds the one text query in `caseFilter.query`, see the search contract).
 * They are a MODEL-LEVEL CONTRACT: the unit test asserts a tab switch keeps
 * every one of them, and the view test asserts each is really declared as a
 * top-level `useState` in `page.tsx`. `page.tsx` holds them as separate
 * state variables and is not required to import these helpers.
 */
export const CONTEXT_KEYS = Object.freeze([
  'caseFilter',
  'selected',
  'source',
  'draft',
  'runDetail',
  'evidenceRunId',
  'view',
]);

/** Take only the context keys a view actually holds. */
export function contextSnapshot(view) {
  const v = view || {};
  return Object.fromEntries(CONTEXT_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(v, k)).map((k) => [k, v[k]]));
}

/** Switch tab WITHOUT dropping any context key. */
export function switchTabContext(snapshot, tab) {
  return {...contextSnapshot(snapshot), tab};
}

/**
 * Guard against a future edit that accidentally gives a search token the
 * same word as one of ATS-111's four states.
 */
export function searchVocabularyIsDisjoint() {
  const stateLabels = new Set([
    ...Object.values(WORKBENCH_STATES).map((s) => s.label),
    NO_PROJECT_STATE.label,
  ]);
  return Object.values(SEARCH_RESULT_LABELS).every((label) => !stateLabels.has(label));
}
