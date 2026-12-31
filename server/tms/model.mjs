/**
 * ATS-TMS / ai-test-tms/v1 -- PURE core (only node:crypto).
 *
 * Deterministic, replayable test-management model. No node:fs, no child
 * processes, no network, no wall-clock side effects beyond caller-supplied
 * timestamps. The Bridge injects persistence and the human actor; this module
 * owns the vocabulary, validation, digests, JUnit/CSV interchange and the
 * analytics that benchmark against TestRail / Qase / Zephyr / PractiTest.
 */
import { createHash } from 'node:crypto';
import {
  TMS_CONTRACT_VERSION, RESULT_STATUS, DEFECT_STATUS, DEFECT_SEVERITY,
  PRIORITY, CASE_TYPE, REVIEW_STATUS, VERDICT, PLAN_STATUS, RESULT_SOURCE,
  FORBIDDEN_AUTO_ACTIONS,
} from './contract.mjs';

export {
  RESULT_STATUS, DEFECT_STATUS, DEFECT_SEVERITY, PRIORITY, CASE_TYPE,
  REVIEW_STATUS, VERDICT, PLAN_STATUS, RESULT_SOURCE, FORBIDDEN_AUTO_ACTIONS,
} from './contract.mjs';

export function canonicalJson(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => canonicalJson(v) ?? 'null').join(',') + ']';
  const keys = Object.keys(value).filter(k => value[k] !== undefined).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}
export function digestOf(value) {
  return createHash('sha256').update(canonicalJson(value) ?? 'null', 'utf8').digest('hex');
}
export function shortDigest(s) { return String(s ?? '').slice(0, 12); }

export function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}
export function obj(v, name = 'input') {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('TMS_INVALID_INPUT', `${name} must be an object`);
  return v;
}
export function str(v, name, { required = true, max = 4000 } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) fail('TMS_INVALID_INPUT', `${name} is required`);
    return '';
  }
  if (typeof v !== 'string') fail('TMS_INVALID_INPUT', `${name} must be a string`);
  if (v.length > max) fail('TMS_INVALID_INPUT', `${name} exceeds ${max} chars`);
  return v.trim();
}
function oneOf(v, allowed, name) {
  if (!allowed.includes(v)) fail('TMS_INVALID_INPUT', `${name} must be one of ${allowed.join(', ')}`);
  return v;
}
const MAX_ROWS = 50000;
export function arr(v, name, { max = 500 } = {}) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) fail('TMS_INVALID_INPUT', `${name} must be an array`);
  if (v.length > max) fail('TMS_INVALID_INPUT', `${name} exceeds ${max} items`);
  return v;
}
function scalarFields(v, name, { max = 40 } = {}) {
  const out = {};
  for (const [k, val] of Object.entries(obj(v, name))) {
    if (!/^[A-Za-z0-9_.-]{1,48}$/.test(k)) fail('TMS_INVALID_INPUT', `${name}.${k}: invalid field name`);
    if (val === null || val === undefined || val === '') continue;
    if (typeof val !== 'string' && typeof val !== 'number' && typeof val !== 'boolean') {
      fail('TMS_INVALID_INPUT', `${name}.${k} must be a scalar`);
    }
    if (String(val).length > 400) fail('TMS_INVALID_INPUT', `${name}.${k} too long`);
    out[k] = val;
  }
  if (Object.keys(out).length > max) fail('TMS_INVALID_INPUT', `${name} exceeds ${max} fields`);
  return out;
}
const FORBIDDEN_ACTION_VALUES = new Set([true, 1, 'auto', 'forced', 'yes', 'true', 'always']);
export function hasForbiddenAction(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    if (FORBIDDEN_ACTION_VALUES.has(input[key])) return true;
  }
  return false;
}
const AUTOMATED_ACTOR = /(?:^|[\s:._/-])(?:ai|agent|bot|auto|claude|codebuddy|copilot|system|qa-bot|test-bot)(?:$|[\s:._/-])/i;
export function isAutomatedActor(actor) {
  const name = String(actor ?? '').trim();
  // `local-qa` is the platform's own self-test ingest identity, not a human
  // review sign-off; WBS/factory sign-off uses tools/signoff_common.py instead.
  if (!name || name === 'local-qa') return false;
  return AUTOMATED_ACTOR.test(name);
}
export function requireHuman(input) {
  const o = obj(input);
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    if (FORBIDDEN_ACTION_VALUES.has(o[key])) {
      fail('TMS_HUMAN_ONLY_REQUIRED', `${key} is forbidden: all test-management mutations require a human actor`);
    }
  }
  const actor = str(o.actor, 'actor', { required: false, max: 120 });
  if (!actor || isAutomatedActor(actor)) {
    fail('TMS_HUMAN_ONLY_REQUIRED', 'actor must be a human; AI/agent identities cannot mutate the TMS');
  }
  return actor;
}
function nowOf(input, fallback = '1970-01-01T00:00:00.000Z') {
  const t = input?.timestamp;
  if (t === undefined) return fallback;
  if (typeof t !== 'string' || Number.isNaN(Date.parse(t))) fail('TMS_INVALID_INPUT', 'timestamp must be ISO-8601');
  return t;
}
function idFor(prefix, payload) { return `${prefix}_${digestOf(payload).slice(0, 24)}`; }

/* ------------------------------------------------------------------ *
 * Case metadata (TestRail / Qase style custom fields, suites, review)
 * The SCRIPT remains in Git; only metadata lives in the local TMS store.
 * ------------------------------------------------------------------ */
export function createCaseMetadata(input, existing = null) {
  const o = obj(input);
  const actor = requireHuman(o);
  const uid = str(o.uid ?? existing?.uid, 'uid', { max: 200 });
  const title = str(o.title ?? existing?.title ?? uid, 'title', { max: 400 });
  const file = str(o.file ?? existing?.file ?? '', 'file', { required: false, max: 1000 });
  const suite = str(o.suite ?? existing?.suite ?? '默认套件', 'suite', { max: 200 });
  const priority = oneOf(o.priority ?? existing?.priority ?? 'P2', PRIORITY, 'priority');
  const severity = oneOf(o.severity ?? existing?.severity ?? 'major', DEFECT_SEVERITY, 'severity');
  const type = oneOf(o.type ?? existing?.type ?? 'automated', CASE_TYPE, 'type');
  const reviewStatus = oneOf(o.reviewStatus ?? existing?.reviewStatus ?? 'draft', REVIEW_STATUS, 'reviewStatus');
  const tags = [...new Set(arr(o.tags ?? existing?.tags, 'tags', { max: 100 }).map(t => str(t, 'tag', { max: 80 })))].sort();
  const refs = [...new Set(arr(o.refs ?? existing?.refs, 'refs', { max: 100 }).map(t => str(t, 'ref', { max: 120 })))].sort();
  const preconditions = str(o.preconditions ?? existing?.preconditions ?? '', 'preconditions', { required: false, max: 4000 });
  const steps = arr(o.steps ?? existing?.steps, 'steps', { max: 200 }).map((s, i) => {
    const so = obj(s, `steps[${i}]`);
    return {
      action: str(so.action, `steps[${i}].action`, { max: 2000 }),
      expected: str(so.expected ?? '', `steps[${i}].expected`, { required: false, max: 2000 }),
    };
  });
  const customFields = scalarFields({ ...(existing?.customFields || {}), ...(o.customFields || {}) }, 'customFields');
  const archived = o.archived === undefined ? Boolean(existing?.archived) : Boolean(o.archived);
  let approvedBy = existing?.approvedBy ?? '';
  let reviewer = existing?.reviewer ?? '';
  let approvalNote = existing?.approvalNote ?? '';
  if (reviewStatus === 'approved') {
    reviewer = str(o.reviewer, 'reviewer', { max: 120 });
    approvedBy = str(o.approvedBy ?? actor, 'approvedBy', { max: 120 });
    approvalNote = str(o.approvalNote ?? '', 'approvalNote', { required: false, max: 1000 });
    if (reviewer === approvedBy) {
      fail('TMS_REVIEW_REQUIRES_HUMAN', 'approval requires a distinct human reviewer from the author');
    }
  }
  const body = {
    contract: TMS_CONTRACT_VERSION, uid, title, file, suite, priority, severity, type,
    tags, refs, preconditions, steps, customFields, reviewStatus, archived,
    approvedBy, reviewer, approvalNote,
    version: (Number.isInteger(existing?.version) ? existing.version : 0) + 1,
    updatedBy: actor,
    updatedAt: nowOf(o, existing?.updatedAt ?? '1970-01-01T00:00:00.000Z'),
  };
  return { ...body, digest: digestOf(body) };
}
export function verifyCaseDigest(record) {
  const { digest, ...body } = obj(record, 'case');
  return digestOf(body) === digest;
}

/* ------------------------------------------------------------------ *
 * Plans, runs, step-level results
 * ------------------------------------------------------------------ */
export function createPlan(input) {
  const o = obj(input);
  const actor = requireHuman(o);
  const name = str(o.name, 'name', { max: 200 });
  const milestone = str(o.milestone ?? '', 'milestone', { required: false, max: 200 });
  const environment = str(o.environment ?? 'local', 'environment', { max: 120 });
  const build = str(o.build ?? '', 'build', { required: false, max: 200 });
  const caseUids = [...new Set(arr(o.caseUids, 'caseUids', { max: 5000 }).map(x => str(x, 'caseUid', { max: 200 })))].sort();
  const status = oneOf(o.status ?? 'active', PLAN_STATUS, 'status');
  const rerunGroup = str(o.rerunGroup ?? '', 'rerunGroup', { required: false, max: 120 });
  const identity = { name, milestone, environment, build, rerunGroup, createdBy: actor, createdAt: nowOf(o) };
  const id = str(o.id ?? idFor('plan', identity), 'id', { max: 100 });
  const body = {
    contract: TMS_CONTRACT_VERSION, id, name, milestone, environment, build,
    status, caseUids, createdBy: actor, createdAt: nowOf(o),
    ...(rerunGroup ? { rerunGroup } : {}),
  };
  return { ...body, digest: digestOf(body) };
}
export function closePlan(plan, input) {
  const p = obj(plan, 'plan');
  const actor = requireHuman(input);
  if (p.status === 'closed') fail('TMS_PLAN_CLOSED', 'plan is already closed');
  return createPlan({
    id: p.id, name: p.name, milestone: p.milestone, environment: p.environment, build: p.build,
    caseUids: p.caseUids, status: 'closed', actor, timestamp: p.createdAt,
  });
}
export function recordResult(plan, input) {
  const p = obj(plan, 'plan');
  const o = obj(input);
  const actor = requireHuman(o);
  if (p.status === 'closed') fail('TMS_PLAN_CLOSED', 'cannot record a result on a closed plan');
  if (!p.caseUids.includes(o.uid)) fail('TMS_CASE_NOT_IN_PLAN', `case ${o.uid} is not in plan ${p.id}`);
  const status = oneOf(o.status, RESULT_STATUS, 'status');
  const source = oneOf(o.source ?? 'manual', RESULT_SOURCE, 'source');
  const verdict = o.verdict === undefined || o.verdict === null || o.verdict === ''
    ? '' : oneOf(o.verdict, VERDICT, 'verdict');
  const steps = arr(o.steps, 'steps', { max: 200 }).map((s, i) => {
    const so = obj(s, `steps[${i}]`);
    return {
      action: str(so.action ?? '', `steps[${i}].action`, { required: false, max: 2000 }),
      status: oneOf(so.status, RESULT_STATUS, `steps[${i}].status`),
      note: str(so.note ?? '', `steps[${i}].note`, { required: false, max: 1000 }),
    };
  });
  const durationMs = o.durationMs === undefined ? null : Number(o.durationMs);
  if (durationMs !== null && (!Number.isFinite(durationMs) || durationMs < 0)) {
    fail('TMS_INVALID_INPUT', 'durationMs must be a non-negative number');
  }
  const recordedAt = nowOf(o);
  const uid = str(o.uid, 'uid', { max: 200 });
  const identity = { planId: p.id, uid, status, source, recordedBy: actor, recordedAt };
  const body = {
    contract: TMS_CONTRACT_VERSION, id: idFor('res', identity), planId: p.id, uid,
    status, source, verdict, defectId: str(o.defectId ?? '', 'defectId', { required: false, max: 100 }),
    comment: str(o.comment ?? '', 'comment', { required: false, max: 4000 }),
    error: str(o.error ?? '', 'error', { required: false, max: 4000 }),
    durationMs, attempts: o.attempts === undefined ? 1 : Number(o.attempts),
    flaky: Boolean(o.flaky),
    steps, attachments: arr(o.attachments, 'attachments', { max: 100 }).map(a => str(a, 'attachment', { max: 1000 })),
    recordedBy: actor, recordedAt,
  };
  return { ...body, digest: digestOf(body) };
}

/* ------------------------------------------------------------------ *
 * Defects (local-first; externalRef is a Jira/GitHub ref string, never a
 * hidden network sync)
 * ------------------------------------------------------------------ */
export function createDefect(input) {
  const o = obj(input);
  const actor = requireHuman(o);
  const title = str(o.title, 'title', { max: 400 });
  const severity = oneOf(o.severity ?? 'major', DEFECT_SEVERITY, 'severity');
  const priority = oneOf(o.priority ?? 'P1', PRIORITY, 'priority');
  const verdict = oneOf(o.verdict ?? 'reproducible', VERDICT, 'verdict');
  const status = oneOf(o.status ?? 'open', DEFECT_STATUS, 'status');
  const createdAt = nowOf(o);
  const identity = { title, createdBy: actor, createdAt };
  const body = {
    contract: TMS_CONTRACT_VERSION,
    id: str(o.id ?? idFor('def', identity), 'id', { max: 100 }),
    title, severity, priority, verdict, status,
    description: str(o.description ?? '', 'description', { required: false, max: 6000 }),
    externalRef: str(o.externalRef ?? '', 'externalRef', { required: false, max: 400 }),
    linkedUids: [...new Set(arr(o.linkedUids, 'linkedUids', { max: 500 }).map(x => str(x, 'linkedUid', { max: 200 })))].sort(),
    createdBy: actor, createdAt,
  };
  return { ...body, digest: digestOf(body) };
}
export function updateDefect(defect, input) {
  const d = obj(defect, 'defect');
  const o = obj(input);
  const actor = requireHuman(o);
  return createDefect({
    id: d.id,
    title: o.title ?? d.title, severity: o.severity ?? d.severity,
    priority: o.priority ?? d.priority, verdict: o.verdict ?? d.verdict,
    status: oneOf(o.status ?? d.status, DEFECT_STATUS, 'status'),
    description: o.description ?? d.description,
    externalRef: o.externalRef ?? d.externalRef,
    linkedUids: o.linkedUids ?? d.linkedUids,
    actor, timestamp: nowOf(o, d.createdAt),
  });
}

/* ------------------------------------------------------------------ *
 * Audit chain: append-only, replayable (same discipline as ATS-409/417)
 * ------------------------------------------------------------------ */
export function appendAudit(entries, { action, actor, target, payload = {}, timestamp }) {
  const chain = arr(entries, 'entries', { max: 100000 });
  requireHuman({ actor });
  const prev = chain.length ? chain[chain.length - 1].auditDigest : '0'.repeat(64);
  const body = {
    seq: chain.length + 1, prevAuditDigest: prev,
    action: str(action, 'action', { max: 80 }),
    actor: str(actor, 'actor', { max: 120 }),
    target: str(target, 'target', { max: 300 }),
    payload, timestamp: nowOf({ timestamp }),
  };
  return { ...body, auditDigest: digestOf(body) };
}
export function replayAudit(entries) {
  const chain = arr(entries, 'entries', { max: 100000 });
  for (let i = 0; i < chain.length; i++) {
    const { auditDigest, ...body } = obj(chain[i], `entries[${i}]`);
    if (body.seq !== i + 1) return { ok: false, brokenAt: i, reason: 'SEQ_MISMATCH' };
    const expectedPrev = i === 0 ? '0'.repeat(64) : chain[i - 1].auditDigest;
    if (body.prevAuditDigest !== expectedPrev) return { ok: false, brokenAt: i, reason: 'PREV_DIGEST_MISMATCH' };
    if (digestOf(body) !== auditDigest) return { ok: false, brokenAt: i, reason: 'AUDIT_DIGEST_MISMATCH' };
  }
  return { ok: true, count: chain.length };
}

/* ------------------------------------------------------------------ *
 * Analytics: traceability matrix, release readiness, trend
 * ------------------------------------------------------------------ */
export function buildTraceabilityMatrix({ requirements = [], cases = [], results = [], defects = [] }) {
  const reqs = arr(requirements, 'requirements', { max: MAX_ROWS }).map(r => obj(r, 'requirement'));
  const cs = arr(cases, 'cases', { max: MAX_ROWS }).map(c => obj(c, 'case'));
  const rs = arr(results, 'results', { max: MAX_ROWS }).map(r => obj(r, 'result'));
  const ds = arr(defects, 'defects', { max: MAX_ROWS }).map(d => obj(d, 'defect'));
  const rows = reqs.map(req => {
    const rid = String(req.uid ?? req.id ?? '');
    const linked = cs.filter(c => (c.refs || []).includes(rid) || (Array.isArray(req.testUids) && req.testUids.includes(c.uid)));
    const uids = new Set(linked.map(c => c.uid));
    const runResults = rs.filter(r => uids.has(r.uid));
    const defectIds = new Set(ds.filter(d => (d.linkedUids || []).some(u => uids.has(u))).map(d => d.id));
    const covered = linked.length > 0;
    const executed = runResults.length > 0;
    const passed = runResults.length > 0 && runResults.every(r => r.status === 'passed');
    return {
      requirement: rid, title: String(req.title ?? ''),
      caseUids: [...uids].sort(), resultCount: runResults.length,
      defectIds: [...defectIds].sort(),
      coverage: covered ? 'covered' : 'gap',
      execution: executed ? (passed ? 'passed' : 'issues') : 'not-executed',
    };
  });
  const coveredCount = rows.filter(r => r.coverage === 'covered').length;
  return {
    contract: TMS_CONTRACT_VERSION, rows,
    summary: {
      requirements: rows.length, covered: coveredCount,
      gaps: rows.length - coveredCount,
      coverageRate: rows.length ? Number((coveredCount / rows.length).toFixed(4)) : 0,
    },
    digest: digestOf({ rows }),
  };
}

/**
 * Release Readiness Index (PractiTest-style transparent score):
 *   coverage 40% + execution progress 35% + defect risk 25%
 * Every input is derived from raw rows; the components are returned so the
 * reader can check the arithmetic without trusting the headline number.
 */
export function computeReleaseReadiness({ requirements = [], cases = [], results = [], defects = [] }) {
  const matrix = buildTraceabilityMatrix({ requirements, cases, results, defects });
  const cs = arr(cases, 'cases', { max: MAX_ROWS }).filter(c => !c.archived);
  const rs = arr(results, 'results', { max: MAX_ROWS });
  const ds = arr(defects, 'defects', { max: MAX_ROWS }).filter(d => d.status !== 'closed' && d.status !== 'wontfix');
  const caseUids = new Set(cs.map(c => c.uid));
  const executedUids = new Set(rs.filter(r => caseUids.has(r.uid)).map(r => r.uid));
  const failedUids = new Set(rs.filter(r => caseUids.has(r.uid) && r.status === 'failed').map(r => r.uid));
  const coverage = matrix.summary.coverageRate;
  const executionProgress = caseUids.size ? Number((executedUids.size / caseUids.size).toFixed(4)) : 0;
  const critical = ds.filter(d => d.severity === 'critical').length;
  const major = ds.filter(d => d.severity === 'major').length;
  const measurable = matrix.summary.requirements > 0 || caseUids.size > 0 || rs.length > 0;
  const defectRisk = measurable
    ? Math.max(0, 1 - Math.min(1, (critical * 0.35 + major * 0.15 + Math.max(0, ds.length - critical - major) * 0.05)))
    : 0;
  const score = measurable ? Number((coverage * 0.4 + executionProgress * 0.35 + defectRisk * 0.25).toFixed(4)) : 0;
  const band = score >= 0.85 && failedUids.size === 0 && critical === 0
    ? 'ready' : (score >= 0.6 ? 'at-risk' : 'not-ready');
  const body = {
    contract: TMS_CONTRACT_VERSION,
    score, band,
    weights: { coverage: 0.4, executionProgress: 0.35, defectRisk: 0.25 },
    components: {
      coverage, executionProgress, defectRisk,
      cases: caseUids.size, executed: executedUids.size,
      failedCases: [...failedUids].sort(), openDefects: ds.length,
      criticalDefects: critical, majorDefects: major,
    },
    checks: {
      measurable,
      scoreInRange: score >= 0 && score <= 1,
      scoreMatchesComponents: Math.abs(score - Number((coverage * 0.4 + executionProgress * 0.35 + defectRisk * 0.25).toFixed(4))) < 1e-9,
      requirementsCounted: matrix.summary.requirements,
    },
  };
  return { ...body, digest: digestOf(body) };
}
export function computeTrend(results, { bucket = 'run' } = {}) {
  const rs = arr(results, 'results', { max: MAX_ROWS });
  const groups = new Map();
  for (const r of rs) {
    const key = bucket === 'day' ? String(r.recordedAt ?? '').slice(0, 10) : String(r.planId ?? '');
    if (!groups.has(key)) groups.set(key, { key, total: 0, passed: 0, failed: 0, skipped: 0, blocked: 0, flaky: 0 });
    const g = groups.get(key);
    g.total++;
    if (RESULT_STATUS.includes(r.status)) g[r.status]++;
    if (r.flaky) g.flaky++;
  }
  const points = [...groups.values()].sort((a, b) => a.key.localeCompare(b.key)).map(g => ({
    ...g, passRate: g.total ? Number((g.passed / g.total).toFixed(4)) : 0,
  }));
  return { contract: TMS_CONTRACT_VERSION, bucket, points, digest: digestOf(points) };
}

/* ------------------------------------------------------------------ *
 * JUnit XML <-> results  (Playwright --reporter=junit, pytest, JUnit 5)
 * Pure string parse: no XML library, no external process.
 * ------------------------------------------------------------------ */
export function decodeXml(s) {
  return String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}
export function escapeXml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"|([A-Za-z_:][\w:.-]*)\s*=\s*'([^']*)'/g)) {
    out[m[1] || m[3]] = decodeXml(m[2] ?? m[4]);
  }
  return out;
}
function uidForTestCase(a) {
  const raw = a.file || (a.classname && a.classname.includes('.') ? a.classname.replace(/\./g, '/') + '.spec.ts' : a.classname || a.name || 'case');
  const line = a.line ? `:${a.line}` : '';
  return `tc_${digestOf({ file: raw, line, name: a.name }).slice(0, 16)}`;
}
export function parseJUnitXml(xml) {
  const text = String(xml ?? '').replace(/<\?xml[\s\S]*?\?>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  if (!/<testsuite[\s>][\s\S]*<\/testsuite>/.test(text)) fail('TMS_INVALID_XML', 'no complete <testsuite> element found');
  const opens = (text.match(/<testsuite[\s>]/g) || []).length;
  const closes = (text.match(/<\/testsuite>/g) || []).length;
  if (opens !== closes) fail('TMS_INVALID_XML', 'unbalanced <testsuite> elements');
  const tokens = text.match(/<\/?[A-Za-z_:][\w:.-]*(?:\s[^>]*)?\/?>|[^<]+/g) || [];
  const voidish = new Set(['testsuites', 'testsuite', 'testcase', 'failure', 'error', 'skipped',
    'flakyFailure', 'rerunFailure', 'system-out', 'system-err', 'properties', 'property']);
  const suites = [], cases = [], stack = [];
  let currentSuite = null, currentCase = null, body = '';
  const flushCase = () => {
    if (!currentCase) return;
    const a = currentCase.attrs;
    const status = currentCase.failure ? 'failed' : (currentCase.skipped ? 'skipped' : 'passed');
    const durationMs = a.time !== undefined ? Math.round(Number(a.time) * 1000) : null;
    cases.push({
      uid: a.uid || uidForTestCase(a),
      title: a.name || '(unnamed)',
      file: a.file || a.classname || '',
      line: a.line ? Number(a.line) : null,
      classname: a.classname || '',
      status, source: 'junit',
      flaky: Boolean(currentCase.flakyFailure),
      error: currentCase.failure || '',
      durationMs: Number.isFinite(durationMs) ? durationMs : null,
      attempts: currentCase.flakyFailure ? 2 : 1,
      suite: currentSuite?.name || '',
    });
    currentCase = null;
  };
  for (const tok of tokens) {
    if (tok.startsWith('</')) {
      const name = tok.slice(2, tok.indexOf('>')).trim();
      if (name === 'failure' || name === 'error') {
        if (currentCase && body.trim()) currentCase.failure = (currentCase.failure ? currentCase.failure + ' ' : '') + body.trim().slice(0, 4000);
      }
      if (name === 'testcase') flushCase();
      else if (name === 'testsuite') currentSuite = null;
      if (stack[stack.length - 1] === name) stack.pop();
      body = '';
      continue;
    }
    if (tok.startsWith('<')) {
      const name = tok.slice(1).match(/^([A-Za-z_:][\w:.-]*)/)?.[1] || '';
      const a = attrs(tok);
      const selfClosing = tok.endsWith('/>');
      if (name === 'testsuite' && !selfClosing) {
        currentSuite = { name: a.name || '', tests: Number(a.tests || 0), failures: Number(a.failures || 0), skipped: Number(a.skipped || 0) };
        suites.push(currentSuite);
      }
      if (name === 'testcase') { flushCase(); currentCase = { attrs: a, failure: a.message || '', skipped: false, flakyFailure: false }; }
      if (currentCase && (name === 'failure' || name === 'error')) currentCase.failure = a.message || 'error';
      if (currentCase && name === 'skipped') currentCase.skipped = true;
      if (currentCase && (name === 'flakyFailure' || name === 'rerunFailure')) currentCase.flakyFailure = true;
      if (!selfClosing && !voidish.has(name)) stack.push(name);
      body = '';
      continue;
    }
    body += decodeXml(tok);
  }
  flushCase();
  const totals = {
    suites: suites.length, cases: cases.length,
    passed: cases.filter(c => c.status === 'passed').length,
    failed: cases.filter(c => c.status === 'failed').length,
    skipped: cases.filter(c => c.status === 'skipped').length,
    flaky: cases.filter(c => c.flaky).length,
  };
  const declared = suites.reduce((n, s) => n + s.tests, 0);
  const checks = {
    parsedCasesMatchDeclared: declared === 0 || declared === cases.length,
    declared: declared || cases.length,
    parsed: cases.length,
  };
  return { contract: TMS_CONTRACT_VERSION, format: 'junit', suites, cases, totals, checks, digest: digestOf(cases) };
}
export function buildJUnitXml(results, { suiteName = 'AI Test Studio TMS' } = {}) {
  const rs = arr(results, 'results', { max: MAX_ROWS });
  const failed = rs.filter(r => r.status === 'failed').length;
  const skipped = rs.filter(r => r.status === 'skipped').length;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites tests="${rs.length}" failures="${failed}" skipped="${skipped}">`,
    `  <testsuite name="${escapeXml(suiteName)}" tests="${rs.length}" failures="${failed}" skipped="${skipped}">`,
  ];
  for (const r of rs) {
    const attrs = `name="${escapeXml(r.title || r.uid)}" classname="${escapeXml(r.file || suiteName)}" time="${((Number(r.durationMs) || 0) / 1000).toFixed(3)}"`;
    if (r.status === 'skipped') lines.push(`    <testcase ${attrs}><skipped/></testcase>`);
    else if (r.status === 'failed') lines.push(`    <testcase ${attrs}><failure message="${escapeXml(r.error || 'failed')}">${escapeXml(r.error || '')}</failure></testcase>`);
    else lines.push(`    <testcase ${attrs}/>`);
  }
  lines.push('  </testsuite>', '</testsuites>');
  return lines.join('\n') + '\n';
}

/* ------------------------------------------------------------------ *
 * CSV case inventory <-> cases (TestRail-compatible column names)
 * ------------------------------------------------------------------ */
export function parseCsv(text) {
  const s = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}
export function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
export function buildCasesCsv(cases) {
  const header = ['ID', 'Title', 'Section', 'Priority', 'Severity', 'Type', 'Tags', 'Refs', 'Preconditions', 'Steps', 'Expected Result', 'Custom Fields', 'Review Status'];
  const rows = [header];
  for (const c of arr(cases, 'cases', { max: MAX_ROWS })) {
    rows.push([
      c.uid, c.title, c.suite, c.priority, c.severity, c.type,
      (c.tags || []).join(';'), (c.refs || []).join(';'), c.preconditions || '',
      (c.steps || []).map(s => s.action).join('\n'),
      (c.steps || []).map(s => s.expected).join('\n'),
      JSON.stringify(c.customFields || {}), c.reviewStatus || 'draft',
    ]);
  }
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
export function parseCasesCsv(text, { actor = 'local-human', timestamp } = {}) {
  const rows = parseCsv(text);
  if (rows.length < 2) fail('TMS_INVALID_CSV', 'CSV must contain a header and at least one case row');
  const header = rows[0].map(h => h.trim());
  if (!header.includes('Title')) fail('TMS_INVALID_CSV', 'CSV header must contain "Title"');
  const at = (name) => header.indexOf(name);
  const iTitle = at('Title'), iId = at('ID'), iSection = at('Section'), iPriority = at('Priority');
  const iSeverity = at('Severity'), iType = at('Type'), iTags = at('Tags'), iRefs = at('Refs');
  const iPre = at('Preconditions'), iSteps = at('Steps'), iExpected = at('Expected Result');
  const iCustom = at('Custom Fields'), iReview = at('Review Status');
  const split = (v, sep = ';') => String(v ?? '').split(sep).map(x => x.trim()).filter(Boolean);
  const cases = [], errors = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const title = r[iTitle] || '';
    if (!title) { errors.push({ row: i + 1, reason: 'empty Title' }); continue; }
    try {
      const steps = iSteps >= 0 && r[iSteps]
        ? String(r[iSteps]).split('\n').map((action, k) => ({
            action: action.trim(),
            expected: iExpected >= 0 ? (String(r[iExpected] || '').split('\n')[k] || '') : '',
          })).filter(s => s.action)
        : [];
      let customFields = {};
      if (iCustom >= 0 && r[iCustom]) {
        try { customFields = JSON.parse(r[iCustom]); } catch { errors.push({ row: i + 1, reason: 'invalid Custom Fields JSON' }); continue; }
      }
      cases.push(createCaseMetadata({
        uid: iId >= 0 && r[iId] ? r[iId] : `csv_${digestOf({ title, row: i }).slice(0, 16)}`,
        title, suite: iSection >= 0 && r[iSection] ? r[iSection] : '导入套件',
        priority: iPriority >= 0 && r[iPriority] ? r[iPriority] : 'P2',
        severity: iSeverity >= 0 && r[iSeverity] ? r[iSeverity] : 'major',
        type: iType >= 0 && r[iType] ? r[iType] : 'automated',
        tags: iTags >= 0 ? split(r[iTags]) : [],
        refs: iRefs >= 0 ? split(r[iRefs]) : [],
        preconditions: iPre >= 0 ? r[iPre] : '',
        steps, customFields,
        reviewStatus: iReview >= 0 && r[iReview] ? r[iReview] : 'draft',
        actor, timestamp,
      }));
    } catch (e) { errors.push({ row: i + 1, reason: e.code || e.message }); }
  }
  return { contract: TMS_CONTRACT_VERSION, format: 'cases-csv', cases, errors, total: rows.length - 1, digest: digestOf(cases) };
}

/* ------------------------------------------------------------------ *
 * Report export (Markdown; human-auditable, no PDF dependency)
 * ------------------------------------------------------------------ */
export function renderMarkdownReport({ store, generatedAt = '1970-01-01T00:00:00.000Z' }) {
  const o = obj(store, 'store');
  const cases = arr(o.cases, 'cases', { max: MAX_ROWS }), plans = arr(o.plans, 'plans', { max: MAX_ROWS });
  const results = arr(o.results, 'results', { max: MAX_ROWS }), defects = arr(o.defects, 'defects', { max: MAX_ROWS });
  const readiness = computeReleaseReadiness({ requirements: o.requirements || [], cases, results, defects });
  const trend = computeTrend(results);
  const matrix = buildTraceabilityMatrix({ requirements: o.requirements || [], cases, results, defects });
  const lines = [
    `# AI Test Studio · 测试管理报告`,
    '',
    `- Contract: ${TMS_CONTRACT_VERSION}`,
    `- Generated: ${generatedAt}`,
    `- Case metadata: ${cases.length} · Plans: ${plans.length} · Results: ${results.length} · Defects: ${defects.length}`,
    '',
    `## 发布就绪度`,
    '',
    `- Score: **${readiness.score}** (${readiness.band})`,
    `- Coverage: ${readiness.components.coverage} · Execution: ${readiness.components.executionProgress} · Defect risk: ${readiness.components.defectRisk}`,
    `- Failed cases: ${readiness.components.failedCases.length} · Open defects: ${readiness.components.openDefects}`,
    '',
    `## 需求追溯`,
    '',
    `| 需求 | 用例数 | 结果数 | 缺陷数 | 覆盖 | 执行 |`,
    `| --- | ---: | ---: | ---: | --- | --- |`,
    ...matrix.rows.map(r => `| ${r.requirement} | ${r.caseUids.length} | ${r.resultCount} | ${r.defectIds.length} | ${r.coverage} | ${r.execution} |`),
    '',
    `## 历史趋势（按运行）`,
    '',
    `| 计划 | 总数 | 通过 | 失败 | 跳过 | 通过率 |`,
    `| --- | ---: | ---: | ---: | ---: | ---: |`,
    ...trend.points.map(p => `| ${p.key} | ${p.total} | ${p.passed} | ${p.failed} | ${p.skipped} | ${p.passRate} |`),
    '',
    `## 未关闭缺陷`,
    '',
    ...(defects.filter(d => d.status !== 'closed' && d.status !== 'wontfix')
      .map(d => `- ${d.id} [${d.severity}/${d.priority}] ${d.title} · ${d.verdict}${d.externalRef ? ` · ${d.externalRef}` : ''}`)
      .length ? defects.filter(d => d.status !== 'closed' && d.status !== 'wontfix')
        .map(d => `- ${d.id} [${d.severity}/${d.priority}] ${d.title} · ${d.verdict}${d.externalRef ? ` · ${d.externalRef}` : ''}`) : ['- 无']),
    '',
  ];
  return lines.join('\n');
}
