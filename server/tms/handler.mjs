/**
 * ATS-TMS / ai-test-tms/v1 -- HTTP handler. Mounted by the integrator AFTER
 * the Bridge's `X-ATS-Token` gate:
 *
 *   const tmsApi = createTmsHandler({ store, requirementsFor });
 *   if (await tmsApi(req, res)) return;
 *
 * Foreign paths return false so other handlers / the Bridge fallback still
 * run. All mutations require an explicit human `actor`; auto-commit,
 * auto-merge, auto-approve, auto-release, release and bypass are ALWAYS 403.
 */
import { TMS_CONTRACT_VERSION, TMS_ERROR_CODES, RESULT_STATUS, DEFECT_STATUS,
  DEFECT_SEVERITY, PRIORITY, CASE_TYPE, REVIEW_STATUS, VERDICT, PLAN_STATUS,
  RESULT_SOURCE, IMPORT_FORMAT, EXPORT_FORMAT, FORBIDDEN_AUTO_ACTIONS } from './contract.mjs';
import {
  replayAudit, computeReleaseReadiness, computeTrend, buildTraceabilityMatrix,
  hasForbiddenAction, isAutomatedActor,
} from './model.mjs';
import {
  compareRuns, analyzeStability, analyzeCoverageGaps, prioritizeCases,
  handleMcpJsonRpc, mcpHttpStatus,
} from './competitor.mjs';

const FAMILY = '/api/tms';
const BODY_LIMIT = 4 * 1024 * 1024;

function respond(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(obj));
  return true;
}
function err(res, status, code, extra = {}) { return respond(res, status, { error: code, ...extra }); }
async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > BODY_LIMIT) throw Object.assign(new Error('body too large'), { code: 'TMS_INVALID_INPUT' });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('object required');
    return v;
  } catch { throw Object.assign(new Error('invalid JSON body'), { code: 'TMS_INVALID_INPUT' }); }
}
function codeOf(e) {
  return TMS_ERROR_CODES.includes(e?.code) ? e.code : 'TMS_INVALID_INPUT';
}
function describeContract() {
  return {
    contract: TMS_CONTRACT_VERSION,
    localFirst: true,
    humanOnlyMutations: true,
    forbiddenActions: [...FORBIDDEN_AUTO_ACTIONS],
    vocabulary: {
      resultStatus: RESULT_STATUS, defectStatus: DEFECT_STATUS, severity: DEFECT_SEVERITY,
      priority: PRIORITY, caseType: CASE_TYPE, reviewStatus: REVIEW_STATUS,
      verdict: VERDICT, planStatus: PLAN_STATUS, resultSource: RESULT_SOURCE,
      importFormat: IMPORT_FORMAT, exportFormat: EXPORT_FORMAT,
    },
    benchmark: {
      caseLibrary: ['suite', 'customFields', 'steps', 'reviewStatus', 'tags', 'refs', 'archived'],
      planning: ['plans', 'milestone', 'environment', 'build', 'step-results'],
      automationIngest: ['junit-xml', 'cases-csv'],
      traceability: ['matrix', 'defect-link', 'audit-chain'],
      analytics: ['release-readiness', 'trend', 'markdown-report', 'regression-delta', 'flaky-stability', 'coverage-gaps', 'risk-prioritization', 'failed-only-rerun'],
      agentAccess: ['local-readonly-mcp'],
    },
  };
}

export function createTmsHandler({ store, requirementsFor, serverVersion = 'local' } = {}) {
  if (!store) throw new Error('createTmsHandler requires a store');
  const reqsOf = (projectId, explicit) => {
    if (Array.isArray(explicit)) return explicit;
    if (projectId && typeof requirementsFor === 'function') {
      try { return requirementsFor(projectId) || []; } catch { return []; }
    }
    return [];
  };

  return async function tmsApi(req, res) {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (!p.startsWith(FAMILY + '/') && p !== FAMILY) return false;
    const rest = p.slice(FAMILY.length).replace(/^\//, '');
    const method = req.method || 'GET';

    try {
      // Constant refusal: no AI/auto landing action may ever mutate the TMS.
      if (method === 'POST' && /(?:^|\/)(?:release|auto-[a-z-]+|bypass|force-[a-z-]+)$/.test(rest)) {
        return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
      }

      if (rest === 'contract' && method === 'GET') return respond(res, 200, describeContract());
      if (rest === 'state' && method === 'GET') {
        return respond(res, 200, store.snapshot({ requirements: reqsOf(u.searchParams.get('projectId')) }));
      }
      if (rest === 'audit' && method === 'GET') {
        const audit = store.load().audit;
        return respond(res, 200, { entries: audit, check: replayAudit(audit) });
      }
      if (rest === 'matrix' && method === 'GET') {
        const s = store.load();
        return respond(res, 200, buildTraceabilityMatrix({
          requirements: reqsOf(u.searchParams.get('projectId')),
          cases: s.cases, results: s.results, defects: s.defects,
        }));
      }
      if (rest === 'readiness' && method === 'GET') {
        const s = store.load();
        return respond(res, 200, computeReleaseReadiness({
          requirements: reqsOf(u.searchParams.get('projectId')),
          cases: s.cases, results: s.results, defects: s.defects,
        }));
      }
      if (rest === 'trend' && method === 'GET') {
        return respond(res, 200, computeTrend(store.load().results, { bucket: u.searchParams.get('bucket') === 'day' ? 'day' : 'run' }));
      }
      if (rest === 'compare' && method === 'GET') {
        const from = u.searchParams.get('from') || '';
        const to = u.searchParams.get('to') || '';
        const s = store.load();
        for (const pid of [from, to]) {
          if (!s.plans.some(p => p.id === pid)) return err(res, 404, 'TMS_UNKNOWN_PLAN', { message: `unknown plan ${pid}` });
        }
        return respond(res, 200, compareRuns({
          from: s.results.filter(r => r.planId === from),
          to: s.results.filter(r => r.planId === to),
          cases: s.cases, changesOnly: u.searchParams.get('changesOnly') === '1' || u.searchParams.get('changesOnly') === 'true',
        }));
      }
      if (rest === 'stability' && method === 'GET') {
        const s = analyzeStability(store.load().results, {
          ...(u.searchParams.get('window') ? { window: Number(u.searchParams.get('window')) } : {}),
        });
        const onlyFlaky = u.searchParams.get('flaky') === 'true' || u.searchParams.get('flaky') === '1';
        return respond(res, 200, onlyFlaky ? { ...s, cases: s.cases.filter(c => c.flaky) } : s);
      }
      if (rest === 'gaps' && method === 'GET') {
        const s = store.load();
        return respond(res, 200, analyzeCoverageGaps({
          requirements: reqsOf(u.searchParams.get('projectId')),
          cases: s.cases, results: s.results, defects: s.defects,
        }));
      }
      if (rest === 'prioritize' && (method === 'GET' || method === 'POST')) {
        if (method === 'POST') {
          const b = await readBody(req);
          if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
          return respond(res, 200, store.setPriorityOverrides(b));
        }
        const s = store.load();
        const stability = analyzeStability(s.results);
        return respond(res, 200, prioritizeCases({
          cases: s.cases, results: s.results, defects: s.defects,
          stability, overrides: s.priorityOverrides || {},
        }));
      }
      if (rest === 'mcp' && method === 'POST') {
        const b = await readBody(req);
        const mcpArgs = b?.params?.arguments || {};
        if (hasForbiddenAction(b) || hasForbiddenAction(mcpArgs)
            || isAutomatedActor(b?.actor || mcpArgs.actor)) {
          return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        }
        const rpc = handleMcpJsonRpc(b, {
          store, requirementsFor: reqsOf, projectId: u.searchParams.get('projectId') || '',
          serverVersion,
        });
        return respond(res, mcpHttpStatus(rpc), rpc);
      }
      if (rest === 'export' && method === 'GET') {
        const e = store.exportPayload(u.searchParams.get('format') || 'json', {
          planId: u.searchParams.get('planId') || undefined,
          requirements: reqsOf(u.searchParams.get('projectId')),
        });
        res.writeHead(200, {
          'Content-Type': e.contentType,
          'Content-Disposition': `attachment; filename="${e.filename}"`,
          'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        });
        return res.end(e.content);
      }
      if (rest === 'import' && method === 'POST') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 200, store.importPayload(b));
      }
      if (rest === 'cases' && method === 'POST') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 200, store.upsertCase(b));
      }
      let m;
      if ((m = rest.match(/^cases\/([^/]+)$/)) && method === 'PUT') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 200, store.upsertCase({ ...b, uid: decodeURIComponent(m[1]) }));
      }
      if ((m = rest.match(/^cases\/([^/]+)\/archive$/)) && method === 'POST') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 200, store.archiveCase(decodeURIComponent(m[1]), b));
      }
      if (rest === 'plans' && method === 'POST') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 201, store.addPlan(b));
      }
      if ((m = rest.match(/^plans\/([^/]+)\/close$/)) && method === 'POST') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 200, store.closeExistingPlan(decodeURIComponent(m[1]), b));
      }
      if ((m = rest.match(/^plans\/([^/]+)\/results$/)) && method === 'POST') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 201, store.addResult(decodeURIComponent(m[1]), b));
      }
      if ((m = rest.match(/^plans\/([^/]+)\/rerun$/)) && method === 'POST') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 201, store.rerunPlan(decodeURIComponent(m[1]), b));
      }
      if (rest === 'defects' && method === 'POST') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 201, store.addDefect(b));
      }
      if ((m = rest.match(/^defects\/([^/]+)$/)) && method === 'PUT') {
        const b = await readBody(req);
        if (hasForbiddenAction(b)) return err(res, 403, 'TMS_HUMAN_ONLY_REQUIRED');
        return respond(res, 200, store.editDefect(decodeURIComponent(m[1]), b));
      }
      return err(res, 405, 'METHOD_NOT_ALLOWED');
    } catch (e) {
      if (e?.code && TMS_ERROR_CODES.includes(e.code)) {
        const status = e.code === 'TMS_HUMAN_ONLY_REQUIRED' ? 403
          : (e.code.startsWith('TMS_UNKNOWN_') || e.code === 'TMS_CASE_NOT_IN_PLAN' ? 404 : 400);
        return err(res, status, e.code, { message: String(e.message || e.code).slice(0, 300) });
      }
      return err(res, 400, codeOf(e), { message: String(e.message || 'invalid request').slice(0, 300) });
    }
  };
}
