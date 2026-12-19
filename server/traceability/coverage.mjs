/**
 * ATS-312 -- the UT/IT/ST COVERAGE MATRIX, its reconciliation and its
 * report exports.
 *
 * WHAT THIS PROBLEM IS
 * ---------------------
 * ATS-307's `coverageReport()` summarises the chains by `bestCoverage`:
 * a requirement whose case passed ONCE is `verified`, even if its most
 * recent execution failed. That answers "how far did the chain ever
 * reach". ATS-312 asks the question a release decision needs TODAY:
 *
 *   covered     the requirement has linked tests and their LATEST runs passed
 *   unverified  no run at all, or the engine did not report an outcome
 *               (environment-blocked) -- "never ran" is not "passed"
 *   failed      the LATEST run of at least one linked test failed
 *
 * THE RULES THIS MODULE FOLLOWS
 * ------------------------------
 *   1. EVERY TOTAL IS RECOMPUTABLE FROM THE DETAIL. Each row carries its
 *      cases (state, outcome, latest run), and `reconcileCoverage()`
 *      re-derives every bucket and every total FROM THE ROWS, trusting
 *      nothing the summary claims. A matrix that cannot be recomputed
 *      declares itself untrustworthy (`reconciliation.ok:false`) instead
 *      of quietly shipping a wrong number.
 *   2. A FAILURE IS NEVER COUNTED AS COVERAGE. Failed outranks everything:
 *      one failing case makes the requirement `failed`, no matter how
 *      many other cases passed. The negative control mutates exactly
 *      this branch and must go red.
 *   3. "LATEST" IS A DOCUMENTED ORDER, NOT A GUESS. Runs are ordered by
 *      `startedAt ?? finishedAt ?? ''` (ISO strings sort chronologically).
 *      Transcript runs carry no clock and sort BELOW any timestamped run.
 *      All runs tied at the maximum timestamp form the latest GROUP; the
 *      group aggregates failed > unknown > passed, so a failure is never
 *      hidden by a tie. No arbitrary key tie-break, no traversal-order
 *      dependence.
 *   4. ONE OUTCOME DIALECT. The edge -> outcome mapping is the builder's
 *      `attemptOutcome` rule verbatim: `ok` boolean, then the attempt
 *      status (`passed/expected` vs `failed/unexpected`), else UNKNOWN.
 *      Unknown is not passed.
 *   5. EVERY FUNCTION IS PURE except the handler's graph read. The same
 *      tree and state always produce the same matrix, byte for byte.
 */
import { EDGE_TYPE, NODE_KIND } from './model.mjs';
import { buildGraph } from './builder.mjs';
import { indexGraph } from './query.mjs';

export const COVERAGE_MATRIX_VERSION = 1;

/** The three buckets of the acceptance criterion. A CLOSED vocabulary. */
export const COVERAGE_BUCKET = Object.freeze({
  COVERED: 'covered',
  UNVERIFIED: 'unverified',
  FAILED: 'failed',
});

/** The state of ONE case, derived from its latest execution. */
export const CASE_STATE = Object.freeze({
  COVERED: 'covered',
  UNVERIFIED: 'unverified',
  FAILED: 'failed',
});

/* ------------------------------------------------------------------ */
/* The latest execution of one case                                    */
/* ------------------------------------------------------------------ */

/**
 * The outcome of ONE attempted edge -- the builder's dialect, verbatim.
 * 'unknown' is NOT 'passed': an edge that does not say must not be read
 * as a pass.
 */
export function edgeOutcome(edge) {
  if (typeof edge.ok === 'boolean') return edge.ok ? 'passed' : 'failed';
  const status = String(edge.status ?? '').toLowerCase();
  if (status === 'passed' || status === 'expected') return 'passed';
  if (status === 'failed' || status === 'unexpected') return 'failed';
  return 'unknown';
}

/** The sort key of a run: its own clock, or '' when it carries none. */
export function runTimestamp(run) {
  return String(run?.startedAt ?? run?.finishedAt ?? '');
}

/**
 * The latest execution of a case: the group of runs tied at the maximum
 * timestamp, and the group's aggregated outcome (failed > unknown >
 * passed -- a failure is never hidden by a tie).
 *
 * @returns {{outcome:'passed'|'failed'|'unknown'|'none',
 *            latestRuns:object[], at:string|null, executions:number}}
 */
export function latestExecution(view, caseUid) {
  const attempts = (view.out.get(caseUid) ?? []).filter((e) => e.type === EDGE_TYPE.ATTEMPTED);
  const runs = [];
  for (const e of attempts) {
    const run = view.nodes.get(e.to);
    if (!run) continue; // a dangling edge is ATS-309's finding, not a run
    runs.push({ edge: e, run });
  }
  if (!runs.length) return { outcome: 'none', latestRuns: [], at: null, executions: 0 };

  let maxTs = '';
  for (const { run } of runs) {
    const ts = runTimestamp(run);
    if (ts > maxTs) maxTs = ts;
  }
  const latest = runs.filter(({ run }) => runTimestamp(run) === maxTs);
  const outcomes = latest.map(({ edge }) => edgeOutcome(edge));
  const outcome = outcomes.includes('failed') ? 'failed'
    : outcomes.includes('unknown') ? 'unknown'
      : 'passed';
  const latestRuns = latest
    .map(({ run }) => ({
      uid: run.uid,
      key: run.key,
      status: run.status ?? null,
      at: runTimestamp(run) || null,
      gitCommit: run.gitCommit ?? null,
    }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { outcome, latestRuns, at: maxTs || null, executions: runs.length };
}

/** The state of one case, from its latest execution (docs/57 §3.1). */
export function caseState(view, caseNode) {
  const exec = latestExecution(view, caseNode.uid);
  let state = CASE_STATE.UNVERIFIED;
  let reason = 'no-run';
  if (caseNode.present === false && exec.outcome === 'none') reason = 'no-testcase';
  if (exec.outcome === 'failed') { state = CASE_STATE.FAILED; reason = 'latest-run-failed'; }
  else if (exec.outcome === 'unknown') { state = CASE_STATE.UNVERIFIED; reason = 'outcome-unknown'; }
  else if (exec.outcome === 'passed') { state = CASE_STATE.COVERED; reason = 'latest-run-passed'; }
  return {
    testcase: caseNode.key,
    uid: caseNode.uid,
    present: caseNode.present !== false,
    level: caseNode.level ?? null,
    declaredStatus: caseNode.declaredStatus ?? null,
    state,
    reason,
    outcome: exec.outcome,
    latestRun: exec.latestRuns[0] ?? null,
    latestRuns: exec.latestRuns,
    executions: exec.executions,
  };
}

/* ------------------------------------------------------------------ */
/* The requirement bucket                                              */
/* ------------------------------------------------------------------ */

/**
 * The bucket of a requirement, from its case details. THE rule of the
 * acceptance criterion, in one place so the matrix and the reconciliation
 * share it -- but the reconciliation re-counts the TOTALS independently,
 * and the mutation controls attack both.
 */
export function bucketFromCases(cases) {
  if (!cases.length) return COVERAGE_BUCKET.UNVERIFIED;
  if (cases.some((c) => c.state === CASE_STATE.FAILED)) return COVERAGE_BUCKET.FAILED;
  if (cases.every((c) => c.state === CASE_STATE.COVERED)) return COVERAGE_BUCKET.COVERED;
  return COVERAGE_BUCKET.UNVERIFIED;
}

/* ------------------------------------------------------------------ */
/* The matrix                                                          */
/* ------------------------------------------------------------------ */

/**
 * Builds the coverage matrix from an indexed graph. Pure and deterministic:
 * rows sorted by requirement key, cases sorted by key, no clock.
 */
export function buildCoverageMatrix(view) {
  const rows = [];
  for (const chain of view.graph.chains) {
    const reqNode = view.nodes.get(chain.requirement);
    const cases = chain.testcases
      .map((uid) => view.nodes.get(uid))
      .filter(Boolean)
      .map((n) => caseState(view, n))
      .sort((a, b) => (a.testcase < b.testcase ? -1 : a.testcase > b.testcase ? 1 : 0));
    const bucket = bucketFromCases(cases);
    const reasons = cases.length
      ? [...new Set(cases.filter((c) => c.state !== CASE_STATE.COVERED).map((c) => `${c.testcase}:${c.reason}`))]
      : ['no-testcase'];
    rows.push({
      requirement: chain.requirementKey,
      uid: chain.requirement,
      title: reqNode?.title ?? null,
      bucket,
      reasons,
      cases,
      gaps: chain.gaps,
      // ATS-307's own summary stays visible for contrast: "ever verified"
      // and "latest run passed" are different questions.
      bestCoverage: chain.coverage,
    });
  }
  rows.sort((a, b) => (a.requirement < b.requirement ? -1 : a.requirement > b.requirement ? 1 : 0));

  const totals = {
    requirements: rows.length,
    covered: rows.filter((r) => r.bucket === COVERAGE_BUCKET.COVERED).length,
    unverified: rows.filter((r) => r.bucket === COVERAGE_BUCKET.UNVERIFIED).length,
    failed: rows.filter((r) => r.bucket === COVERAGE_BUCKET.FAILED).length,
  };

  // The UT/IT/ST level view: the same three states, counted over CASES.
  const byLevel = {};
  for (const r of rows) {
    for (const c of r.cases) {
      const level = c.level ?? 'UNKNOWN';
      if (!byLevel[level]) byLevel[level] = { cases: 0, covered: 0, unverified: 0, failed: 0 };
      byLevel[level].cases += 1;
      byLevel[level][c.state] += 1;
    }
  }

  const matrix = {
    version: COVERAGE_MATRIX_VERSION,
    rows,
    totals,
    byLevel,
    reconciliation: null,
  };
  matrix.reconciliation = reconcileCoverage(matrix);
  return matrix;
}

/**
 * THE RECONCILIATION: re-derive every bucket from the row's case detail
 * and every total from the re-derived buckets. Nothing of the summary is
 * trusted. A mismatch is named, never summarised away.
 *
 * @returns {{ok:boolean, mismatches:object[], recomputed:object}}
 */
export function reconcileCoverage(matrix) {
  const mismatches = [];
  const recomputed = { requirements: matrix.rows.length, covered: 0, unverified: 0, failed: 0 };
  for (const row of matrix.rows) {
    const bucket = bucketFromCases(row.cases);
    recomputed[bucket] += 1;
    if (bucket !== row.bucket) {
      mismatches.push({
        kind: 'bucket-mismatch',
        requirement: row.requirement,
        declared: row.bucket,
        recomputed: bucket,
      });
    }
  }
  for (const key of ['requirements', 'covered', 'unverified', 'failed']) {
    if ((matrix.totals?.[key] ?? null) !== recomputed[key]) {
      mismatches.push({
        kind: 'total-mismatch',
        field: key,
        declared: matrix.totals?.[key] ?? null,
        recomputed: recomputed[key],
      });
    }
  }
  return { ok: mismatches.length === 0, mismatches, recomputed };
}

/* ------------------------------------------------------------------ */
/* The report exports (docs/57 §5)                                     */
/* ------------------------------------------------------------------ */

/** Machine-readable: the matrix itself, pretty-printed, deterministic. */
export function coverageJson(matrix) {
  return JSON.stringify(matrix, null, 2);
}

/** RFC4180: quote a field when it contains a comma, a quote or a newline. */
function csvField(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const CSV_HEADER = Object.freeze([
  'requirement', 'title', 'bucket', 'testcase', 'present', 'level',
  'state', 'outcome', 'latest_run', 'latest_at', 'executions',
]);

/**
 * Human-readable CSV: ONE ROW PER (requirement, case) pair; a requirement
 * with no case gets one row with an empty testcase. The bucket repeats on
 * every row, so a reader recomputes the totals by counting DISTINCT
 * requirements per bucket -- the detail is the source of the number.
 */
export function coverageCsv(matrix) {
  const lines = [CSV_HEADER.join(',')];
  for (const row of matrix.rows) {
    const caseRows = row.cases.length ? row.cases : [null];
    for (const c of caseRows) {
      lines.push([
        row.requirement,
        row.title ?? '',
        row.bucket,
        c?.testcase ?? '',
        c ? String(c.present) : '',
        c?.level ?? '',
        c?.state ?? '',
        c?.outcome ?? '',
        c?.latestRun?.key ?? '',
        c?.latestRun?.at ?? '',
        c ? String(c.executions) : '',
      ].map(csvField).join(','));
    }
  }
  return lines.join('\n') + '\n';
}

/** Human-readable Markdown: totals, the reconciliation verdict, detail. */
export function coverageMd(matrix) {
  const t = matrix.totals;
  const out = [];
  out.push('# 测试追踪覆盖矩阵（ATS-312）');
  out.push('');
  if (matrix.reconciliation?.ok) {
    out.push('对账一致：总数可由明细复算。');
  } else {
    out.push('**对账不一致：本矩阵的总数不可信。**');
    for (const m of matrix.reconciliation?.mismatches ?? []) {
      out.push(`- ${m.kind}: ${m.requirement ?? m.field} 声明 ${m.declared} / 复算 ${m.recomputed}`);
    }
  }
  out.push('');
  out.push('| 判定 | 数量 |');
  out.push('|---|---|');
  out.push(`| 覆盖（最近运行通过） | ${t.covered} |`);
  out.push(`| 未验证（无运行/环境阻断） | ${t.unverified} |`);
  out.push(`| 失败（最近运行失败） | ${t.failed} |`);
  out.push(`| 需求总数 | ${t.requirements} |`);
  out.push('');
  out.push('## 按级别（用例数）');
  out.push('');
  out.push('| 级别 | 用例 | 覆盖 | 未验证 | 失败 |');
  out.push('|---|---|---|---|---|');
  for (const level of Object.keys(matrix.byLevel).sort()) {
    const l = matrix.byLevel[level];
    out.push(`| ${level} | ${l.cases} | ${l.covered} | ${l.unverified} | ${l.failed} |`);
  }
  out.push('');
  out.push('## 按需求明细');
  for (const row of matrix.rows) {
    out.push('');
    out.push(`### ${row.requirement} — ${row.bucket}${row.title ? `（${row.title}）` : ''}`);
    if (!row.cases.length) {
      out.push('');
      out.push('无关联用例（no-testcase）。');
      continue;
    }
    out.push('');
    out.push('| 用例 | 级别 | 状态 | 结果 | 最近运行 | 执行次数 |');
    out.push('|---|---|---|---|---|---|');
    for (const c of row.cases) {
      out.push(`| ${c.testcase} | ${c.level ?? ''} | ${c.state}（${c.reason}） | ${c.outcome} | ${c.latestRun?.key ?? '—'} | ${c.executions} |`);
    }
  }
  return out.join('\n') + '\n';
}

/* ------------------------------------------------------------------ */
/* The HTTP handler (docs/57 §6)                                       */
/* ------------------------------------------------------------------ */

const EXPORT_FORMATS = Object.freeze({
  json: { mediaType: 'application/json; charset=utf-8', filename: 'coverage-matrix.json', render: coverageJson },
  csv: { mediaType: 'text/csv; charset=utf-8', filename: 'coverage-matrix.csv', render: coverageCsv },
  md: { mediaType: 'text/markdown; charset=utf-8', filename: 'coverage-matrix.md', render: coverageMd },
});

/**
 * Creates the coverage API handler in the style of `createImpactHandler`.
 * `server/index.mjs` is NOT modified by this ticket; the integrator mounts
 * the handler AFTER the `/api/` session-token gate:
 *
 *   const coverage = createCoverageHandler({ store, root: ROOT });
 *   if (await coverage(req, res)) return;
 *
 * Routes (returns true when handled, false for foreign paths):
 *
 *   GET /api/coverage                          the matrix JSON
 *   GET /api/coverage/export?format=json|csv|md  the export envelope
 *
 * The export is an ENVELOPE `{format, mediaType, filename, content}`:
 * the session gate only accepts the X-ATS-Token HEADER, so the browser
 * cannot download via a plain link; `content` carries the exact file
 * bytes and the client saves them as a Blob. One dialect: the file text
 * is produced only by the serializers above.
 */
export function createCoverageHandler({ store = null, root } = {}) {
  if (!root) throw new TypeError('root is required');
  const respond = (res, status, obj) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(obj));
  };
  const err = (res, status, code) => respond(res, status, { error: code });
  const liveMatrix = () => buildCoverageMatrix(indexGraph(buildGraph({ root, runs: store?.runs ?? [] })));

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== '/api/coverage' && !p.startsWith('/api/coverage/')) return false;
    try {
      if (p === '/api/coverage') {
        if (req.method !== 'GET') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        respond(res, 200, liveMatrix());
        return true;
      }
      if (p === '/api/coverage/export') {
        if (req.method !== 'GET') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        const format = u.searchParams.get('format') ?? 'json';
        const spec = EXPORT_FORMATS[format];
        if (!spec) { err(res, 400, 'COVERAGE_UNKNOWN_FORMAT'); return true; }
        const matrix = liveMatrix();
        respond(res, 200, {
          format,
          mediaType: spec.mediaType,
          filename: spec.filename,
          content: spec.render(matrix),
          reconciliation: matrix.reconciliation,
        });
        return true;
      }
      err(res, 404, 'NOT_FOUND');
      return true;
    } catch {
      // Redaction: an unexpected failure never echoes the internal
      // message (it may carry an absolute path or a stack fragment).
      err(res, 500, 'COVERAGE_INTERNAL_ERROR');
      return true;
    }
  };
}