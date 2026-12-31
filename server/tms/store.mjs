/**
 * ATS-TMS / ai-test-tms/v1 -- local-first persistence for the test
 * management centre. Lives inside `server/` so the desktop Bridge remains
 * self-contained (ATS-211 M3a copies the whole `server/` tree).
 *
 * Storage: <ATS_DATA_DIR>/tms/state.json (atomic rename) plus an append-only
 * audit.jsonl mirror. The audit chain is replay-verified on every load; a
 * tampered chain is refused with TMS_DIGEST_MISMATCH rather than repaired.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  appendAudit, replayAudit, canonicalJson, digestOf,
  createCaseMetadata, createPlan, closePlan, recordResult,
  createDefect, updateDefect, parseJUnitXml, parseCasesCsv,
  buildJUnitXml, buildCasesCsv, buildTraceabilityMatrix,
  computeReleaseReadiness, computeTrend, renderMarkdownReport,
} from './model.mjs';
import { analyzeStability, buildRerunPlan, prioritizeCases } from './competitor.mjs';
import { requireHuman } from './model.mjs';
import { TMS_CONTRACT_VERSION, EXPORT_FORMAT, IMPORT_FORMAT } from './contract.mjs';

const EMPTY = () => ({ contract: TMS_CONTRACT_VERSION, cases: [], plans: [], results: [], defects: [], audit: [], priorityOverrides: {} });

export function createTmsStore(dataDir) {
  const dir = path.join(String(dataDir), 'tms');
  const stateFile = path.join(dir, 'state.json');
  const auditFile = path.join(dir, 'audit.jsonl');
  fs.mkdirSync(dir, { recursive: true });

  function load() {
    if (!fs.existsSync(stateFile)) return EMPTY();
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8')); }
    catch { throw Object.assign(new Error('TMS state is unreadable'), { code: 'TMS_DIGEST_MISMATCH' }); }
    const state = { ...EMPTY(), ...parsed };
    const check = replayAudit(state.audit);
    if (!check.ok) throw Object.assign(new Error(`TMS audit chain broken: ${check.reason}`), { code: 'TMS_DIGEST_MISMATCH' });
    return state;
  }
  function write(state) {
    const tmp = stateFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, stateFile);
  }
  function mutate(action, actor, target, fn, payload = {}) {
    const state = load();
    const result = fn(state);
    const entry = appendAudit(state.audit, {
      action, actor, target, payload,
      timestamp: payload.timestamp ?? new Date().toISOString(),
    });
    state.audit.push(entry);
    write(state);
    fs.appendFileSync(auditFile, canonicalJson(entry) + '\n', 'utf8');
    return result;
  }

  function snapshot({ requirements = [] } = {}) {
    const state = load();
    const auditCheck = replayAudit(state.audit);
    return {
      ...state,
      auditCheck,
      analytics: {
        matrix: buildTraceabilityMatrix({ requirements, cases: state.cases, results: state.results, defects: state.defects }),
        readiness: computeReleaseReadiness({ requirements, cases: state.cases, results: state.results, defects: state.defects }),
        trend: computeTrend(state.results),
      },
    };
  }

  function setPriorityOverrides(input) {
    const actor = requireHuman(input);
    const state = load();
    const overrides = input?.overrides;
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
      throw Object.assign(new Error('overrides must be an object'), { code: 'TMS_INVALID_INPUT' });
    }
    // Validate the full override map against the pure core before persisting.
    const stability = analyzeStability(state.results);
    const computed = prioritizeCases({
      cases: state.cases, results: state.results, defects: state.defects,
      stability, overrides,
    });
    return mutate('priority.override', actor, 'cases', (s) => {
      s.priorityOverrides = { ...overrides };
      return computed;
    }, {
      overrides: Object.keys(overrides).sort(),
      overriddenCount: computed.summary.overriddenCount,
      timestamp: input?.timestamp,
    });
  }

  function upsertCase(input) {
    const actor = String(input?.actor ?? '');
    const state = load();
    const prev = state.cases.find(c => c.uid === input?.uid) || null;
    const next = createCaseMetadata(input, prev);
    return mutate('case.upsert', actor, next.uid, (s) => {
      const i = s.cases.findIndex(c => c.uid === next.uid);
      if (i >= 0) s.cases[i] = next; else s.cases.push(next);
      return next;
    }, { version: next.version, reviewStatus: next.reviewStatus, timestamp: input?.timestamp });
  }

  function archiveCase(uid, input) {
    const actor = String(input?.actor ?? '');
    const state = load();
    if (!state.cases.some(c => c.uid === uid)) {
      throw Object.assign(new Error(`unknown case ${uid}`), { code: 'TMS_UNKNOWN_CASE' });
    }
    return mutate('case.archive', actor, uid, (s) => {
      const i = s.cases.findIndex(c => c.uid === uid);
      s.cases[i] = createCaseMetadata({ ...s.cases[i], uid, archived: true, actor, timestamp: input?.timestamp }, s.cases[i]);
      return s.cases[i];
    });
  }

  function addPlan(input) {
    const actor = String(input?.actor ?? '');
    const plan = createPlan(input);
    return mutate('plan.create', actor, plan.id, (s) => { s.plans.push(plan); return plan; });
  }
  function closeExistingPlan(id, input) {
    const actor = String(input?.actor ?? '');
    const state = load();
    const prev = state.plans.find(p => p.id === id);
    if (!prev) throw Object.assign(new Error(`unknown plan ${id}`), { code: 'TMS_UNKNOWN_PLAN' });
    const next = closePlan(prev, input);
    return mutate('plan.close', actor, id, (s) => {
      const i = s.plans.findIndex(p => p.id === id);
      s.plans[i] = next;
      return next;
    });
  }
  function addResult(planId, input) {
    const actor = String(input?.actor ?? '');
    const state = load();
    const plan = state.plans.find(p => p.id === planId);
    if (!plan) throw Object.assign(new Error(`unknown plan ${planId}`), { code: 'TMS_UNKNOWN_PLAN' });
    const result = recordResult(plan, input);
    return mutate('result.record', actor, result.uid, (s) => { s.results.push(result); return result; },
      { planId, status: result.status, source: result.source });
  }

  function rerunPlan(planId, input) {
    const actor = String(input?.actor ?? '');
    const state = load();
    let anchor = state.plans.find(p => p.id === planId);
    if (!anchor) throw Object.assign(new Error(`unknown plan ${planId}`), { code: 'TMS_UNKNOWN_PLAN' });
    const group = String(input?.rerunGroup ?? '').trim();
    if (group) {
      // Within a rerun group, the anchor is the latest completed run (a plan
      // that already produced results), not blindly the URL plan.
      const activity = (p) => {
        const times = state.results.filter(r => r.planId === p.id).map(r => String(r.recordedAt ?? ''));
        return Math.max(String(p.createdAt ?? ''), ...times);
      };
      const groupRuns = state.plans
        .map((p, index) => ({ p, index }))
        .filter(({ p }) => p.rerunGroup === group && state.results.some(r => r.planId === p.id))
        .sort((a, b) => activity(b.p).localeCompare(activity(a.p)) || b.index - a.index);
      if (groupRuns.length) anchor = groupRuns[0].p;
    }
    const timestamp = input?.timestamp ?? new Date().toISOString();
    const built = buildRerunPlan(anchor, state.results, {
      cases: state.cases, mode: input?.mode, rerunAll: input?.rerunAll,
      rerunGroup: group, actor, timestamp, name: input?.name,
    });
    if (state.plans.some(p => p.id === built.plan.id)) {
      throw Object.assign(new Error(`duplicate rerun plan ${built.plan.id}`), { code: 'TMS_INVALID_INPUT' });
    }
    return mutate('plan.rerun', actor, built.plan.id, (s) => {
      s.plans.push(built.plan);
      return built;
    }, {
      anchorPlanId: anchor.id, requestedPlanId: planId, rerunGroup: built.rerun.rerunGroup,
      mode: built.rerun.mode, selectedUids: built.rerun.selectedUids,
      excludedCount: built.rerun.excludedCount, timestamp,
    });
  }

  function addDefect(input) {
    const actor = String(input?.actor ?? '');
    const defect = createDefect(input);
    return mutate('defect.create', actor, defect.id, (s) => { s.defects.push(defect); return defect; });
  }
  function editDefect(id, input) {
    const actor = String(input?.actor ?? '');
    const state = load();
    const prev = state.defects.find(d => d.id === id);
    if (!prev) throw Object.assign(new Error(`unknown defect ${id}`), { code: 'TMS_UNKNOWN_DEFECT' });
    const next = updateDefect(prev, input);
    return mutate('defect.update', actor, id, (s) => {
      const i = s.defects.findIndex(d => d.id === id);
      s.defects[i] = next;
      return next;
    });
  }

  function importPayload(input) {
    const format = String(input?.format ?? '');
    if (!IMPORT_FORMAT.includes(format)) {
      throw Object.assign(new Error(`unsupported import format ${format}`), { code: 'TMS_UNSUPPORTED_FORMAT' });
    }
    const content = String(input?.content ?? '');
    const actor = String(input?.actor ?? '');
    if (format === 'junit') {
      const parsed = parseJUnitXml(content);
      return mutate('import.junit', actor, input?.planId || 'junit', (s) => {
        let plan = input?.planId ? s.plans.find(p => p.id === input.planId) : null;
        if (input?.planId && !plan) throw Object.assign(new Error(`unknown plan ${input.planId}`), { code: 'TMS_UNKNOWN_PLAN' });
        const uids = [...new Set(parsed.cases.map(c => c.uid))].sort();
        if (!plan) {
          plan = createPlan({
            name: input?.planName || `JUnit 导入 · ${parsed.totals.cases} 例`,
            environment: input?.environment || 'junit-import',
            caseUids: uids, actor, timestamp: input?.timestamp,
          });
          s.plans.push(plan);
        } else {
          const allowed = new Set(plan.caseUids);
          const missing = uids.filter(u => !allowed.has(u));
          if (missing.length) {
            throw Object.assign(new Error(`cases not in plan: ${missing.slice(0, 5).join(', ')}`), { code: 'TMS_CASE_NOT_IN_PLAN' });
          }
        }
        const created = parsed.cases.map(c => recordResult(plan, {
          uid: c.uid, status: c.status, source: 'junit', error: c.error,
          durationMs: c.durationMs, attempts: c.attempts, flaky: c.flaky,
          comment: c.suite ? `suite: ${c.suite}` : '',
          actor, timestamp: input?.timestamp,
        }));
        s.results.push(...created);
        return { format, parsed: parsed.totals, checks: parsed.checks, plan, results: created };
      }, { digest: parsed.digest, cases: parsed.cases.length });
    }
    const parsed = parseCasesCsv(content, { actor, timestamp: input?.timestamp });
    return mutate('import.cases-csv', actor, 'cases', (s) => {
      for (const c of parsed.cases) {
        const i = s.cases.findIndex(x => x.uid === c.uid);
        if (i >= 0) s.cases[i] = c; else s.cases.push(c);
      }
      return { format, imported: parsed.cases.length, errors: parsed.errors, total: parsed.total };
    }, { digest: parsed.digest, errors: parsed.errors.length });
  }

  function exportPayload(format, { planId, requirements = [] } = {}) {
    if (!EXPORT_FORMAT.includes(format)) {
      throw Object.assign(new Error(`unsupported export format ${format}`), { code: 'TMS_UNSUPPORTED_FORMAT' });
    }
    const state = load();
    if (format === 'cases-csv') return { contentType: 'text/csv; charset=utf-8', filename: 'ats-cases.csv', content: buildCasesCsv(state.cases) };
    if (format === 'json') return { contentType: 'application/json', filename: 'ats-tms.json', content: JSON.stringify({ ...state, requirements, auditCheck: replayAudit(state.audit) }, null, 2) + '\n' };
    if (format === 'markdown') return { contentType: 'text/markdown; charset=utf-8', filename: 'ats-tms-report.md', content: renderMarkdownReport({ store: { ...state, requirements }, generatedAt: new Date().toISOString() }) };
    const results = planId ? state.results.filter(r => r.planId === planId) : state.results;
    return { contentType: 'application/xml; charset=utf-8', filename: 'ats-results.junit.xml', content: buildJUnitXml(results) };
  }

  return {
    dir, load, snapshot, mutate,
    upsertCase, archiveCase, addPlan, closeExistingPlan, addResult, rerunPlan,
    setPriorityOverrides,
    addDefect, editDefect, importPayload, exportPayload,
  };
}
