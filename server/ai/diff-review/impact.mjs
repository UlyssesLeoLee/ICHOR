/**
 * ATS-407 ｜ 影响测试识别（纯内存、只做精确匹配）。
 *
 * 只在 `draft.provenance` 与 diff 新增行中以整 token 精确匹配调用方注入的
 * `tests` 清单 `{uid,title,file?,tags?}`；绝不编造测试名。无注入或无命中返回
 * 空数组，由调用方置 `summary.impactedTestsUnknown = true`。
 */
import { canonicalJson, fail, isPlainObject } from './contract.mjs';

const TOKEN_RE = /[A-Za-z0-9_][A-Za-z0-9_.:-]*/g;

function tokensOf(text) {
  const set = new Set();
  const matches = String(text ?? '').match(TOKEN_RE);
  if (matches) for (const token of matches) set.add(token);
  return set;
}

function validateTests(tests) {
  if (!Array.isArray(tests)) fail('DIFF_REVIEW_REQUEST_INVALID', 'tests must be an array when provided');
  for (const entry of tests) {
    if (!isPlainObject(entry) || typeof entry.uid !== 'string' || !entry.uid.trim()
      || typeof entry.title !== 'string' || !entry.title.trim()) {
      fail('DIFF_REVIEW_REQUEST_INVALID', 'each test entry needs a non-empty uid and title');
    }
    if (entry.file !== undefined && typeof entry.file !== 'string') {
      fail('DIFF_REVIEW_REQUEST_INVALID', 'test.file must be a string when provided');
    }
    if (entry.tags !== undefined && (!Array.isArray(entry.tags)
      || entry.tags.some((t) => typeof t !== 'string'))) {
      fail('DIFF_REVIEW_REQUEST_INVALID', 'test.tags must be an array of strings when provided');
    }
  }
  return tests;
}

/**
 * 找出受影响的测试。
 * @param {{provenance?:object, files?:Array, tests?:Array}} options
 * @returns {Array<{uid:string,title:string,reason:'provenance'|'diff-content',matchedIn:string,line?:number}>}
 */
export function identifyImpactedTests(options = {}) {
  if (!isPlainObject(options)) {
    fail('DIFF_REVIEW_REQUEST_INVALID', 'identifyImpactedTests options must be an object');
  }
  const { provenance, files, tests } = options;
  // Mutation anchor (M11): an uninjected catalog must never produce hits.
  if (tests === undefined) return Object.freeze([]);
  const catalog = validateTests(tests);
  const byUid = new Map(catalog.map((t) => [t.uid, t]));
  const hits = [];
  const seen = new Set();

  // Mutation anchor (M5): no fabricated test outside the injected catalog.
  const addHit = (uid, reason, matchedIn, line) => {
    if (!byUid.has(uid) || seen.has(uid)) return;
    seen.add(uid);
    const entry = byUid.get(uid);
    const hit = { uid: entry.uid, title: entry.title, reason, matchedIn };
    if (line !== undefined) hit.line = line;
    hits.push(Object.freeze(hit));
  };

  if (isPlainObject(provenance)) {
    for (const key of Object.keys(provenance).sort()) {
      const tokens = tokensOf(canonicalJson(provenance[key]));
      for (const uid of byUid.keys()) {
        if (tokens.has(uid)) addHit(uid, 'provenance', `draft.provenance.${key}`);
      }
    }
  }

  if (Array.isArray(files)) {
    for (const file of files) {
      if (!isPlainObject(file) || !Array.isArray(file.hunks)) continue;
      for (const hunk of file.hunks) {
        if (!isPlainObject(hunk) || !Array.isArray(hunk.rows)) continue;
        for (const row of hunk.rows) {
          if (!isPlainObject(row) || row.kind !== 'add') continue;
          const tokens = tokensOf(row.text);
          for (const uid of byUid.keys()) {
            if (tokens.has(uid)) {
              addHit(uid, 'diff-content', file.path, row.newLine);
            }
          }
        }
      }
    }
  }

  hits.sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
  return Object.freeze(hits);
}
