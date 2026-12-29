/**
 * ATS-304 / ai-engine-evidence/v1 -- PURE core (only node:crypto).
 *
 * Deterministic normalization of Playwright and WDIO Tauri runs, attempts and
 * evidence into one structure with replayable SHA-256 digests. Engine-native
 * fields live under `native` and are never stripped.
 */
import { createHash } from 'node:crypto';
import {
  ENGINE_CONTRACT_VERSION, ENGINES, RUN_STATUS, ATTEMPT_STATUS, EVIDENCE_KIND,
  FORBIDDEN_AUTO_ACTIONS,
} from './contract.mjs';

export {
  ENGINE_CONTRACT_VERSION, ENGINES, RUN_STATUS, ATTEMPT_STATUS, EVIDENCE_KIND,
  FORBIDDEN_AUTO_ACTIONS,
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
function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}
function obj(v, name = 'input') {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('ENGINE_INVALID_INPUT', `${name} must be an object`);
  return v;
}
function str(v, name, { required = true, max = 2000 } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) fail('ENGINE_INVALID_INPUT', `${name} is required`);
    return '';
  }
  if (typeof v !== 'string') fail('ENGINE_INVALID_INPUT', `${name} must be a string`);
  if (v.length > max) fail('ENGINE_INVALID_INPUT', `${name} exceeds ${max} chars`);
  return v;
}
function oneOf(v, allowed, name) {
  if (!allowed.includes(v)) fail('ENGINE_INVALID_INPUT', `${name} must be one of ${allowed.join(', ')}`);
  return v;
}
function intOrNull(v, name, max = 86400000) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) fail('ENGINE_INVALID_INPUT', `${name} out of range`);
  return Math.round(n);
}
export function requireHuman(input) {
  const o = obj(input);
  const actor = str(o.actor, 'actor', { max: 160 });
  if (!actor || /^(agent|bot|ai|auto)[-_]/i.test(actor) || actor.toLowerCase() === 'auto') {
    fail('ENGINE_HUMAN_ONLY_REQUIRED', 'a named human actor is required');
  }
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    if (o[key] === true || o[key] === 'auto' || o[key] === 'forced') {
      fail('ENGINE_HUMAN_ONLY_REQUIRED', `${key} is forbidden`);
    }
  }
  return actor;
}
function nativeOf(o, keys = ['native']) {
  for (const key of keys) {
    if (o && o[key] !== undefined && o[key] !== null) return obj(o[key], key);
  }
  return {};
}

export function normalizeEvidence(input, { actor, timestamp } = {}) {
  const o = obj(input, 'evidence');
  const kind = oneOf(str(o.kind, 'kind'), EVIDENCE_KIND, 'kind');
  const uri = str(o.uri, 'uri', { max: 1000 });
  const body = {
    engine: oneOf(str(o.engine, 'engine'), ENGINES, 'engine'),
    kind, uri,
    sha256: str(o.sha256 ?? '', 'sha256', { required: false, max: 128 }),
    mimeType: str(o.mimeType ?? '', 'mimeType', { required: false, max: 120 }),
    engineNative: nativeOf(o, ['engineNative', 'native']),
    recordedBy: actor,
    recordedAt: str(timestamp ?? o.recordedAt ?? new Date().toISOString(), 'recordedAt', { max: 60 }),
  };
  if (/^[A-Za-z]:[\\/]/.test(uri)) fail('ENGINE_INVALID_INPUT', 'evidence uri must not be an absolute local path');
  return { ...body, digest: digestOf(body) };
}

export function normalizeAttempt(run, input) {
  const o = obj(input, 'attempt');
  const actor = requireHuman(o);
  const status = oneOf(str(o.status, 'status'), ATTEMPT_STATUS, 'status');
  const evidence = (o.evidence === undefined ? [] : o.evidence);
  if (!Array.isArray(evidence) || evidence.length > 200) fail('ENGINE_INVALID_INPUT', 'evidence must be an array <= 200');
  const timestamp = str(o.timestamp ?? new Date().toISOString(), 'timestamp', { max: 60 });
  const body = {
    contract: ENGINE_CONTRACT_VERSION,
    runId: run.id,
    engine: run.engine,
    caseUid: str(o.caseUid, 'caseUid', { max: 300 }),
    title: str(o.title ?? o.caseUid, 'title', { max: 500 }),
    status,
    durationMs: intOrNull(o.durationMs, 'durationMs'),
    retry: intOrNull(o.retry ?? 0, 'retry', 100) ?? 0,
    error: str(o.error ?? '', 'error', { required: false, max: 4000 }),
    evidence: evidence.map(e => normalizeEvidence({ ...obj(e, 'evidence item'), engine: e.engine || run.engine }, { actor, timestamp })),
    engineNative: nativeOf(o, ['engineNative', 'native']),
    recordedBy: actor,
    recordedAt: timestamp,
  };
  const id = digestOf({ runId: body.runId, caseUid: body.caseUid, retry: body.retry, engine: body.engine });
  return { ...body, id, digest: digestOf({ ...body, id }) };
}

export function runIdOf(input) {
  const o = obj(input, 'run');
  return digestOf({
    engine: oneOf(str(o.engine, 'engine'), ENGINES, 'engine'),
    runKey: str(o.runKey, 'runKey', { max: 300 }),
    projectId: str(o.projectId ?? '', 'projectId', { required: false, max: 300 }),
  });
}
export function normalizeRun(input) {
  const o = obj(input, 'run');
  const actor = requireHuman(o);
  const engine = oneOf(str(o.engine, 'engine'), ENGINES, 'engine');
  const status = oneOf(str(o.status ?? 'running', 'status'), RUN_STATUS, 'status');
  const timestamp = str(o.timestamp ?? new Date().toISOString(), 'timestamp', { max: 60 });
  const body = {
    contract: ENGINE_CONTRACT_VERSION,
    engine,
    runKey: str(o.runKey, 'runKey', { max: 300 }),
    projectId: str(o.projectId ?? '', 'projectId', { required: false, max: 300 }),
    status,
    startedAt: str(o.startedAt ?? timestamp, 'startedAt', { max: 60 }),
    finishedAt: str(o.finishedAt ?? '', 'finishedAt', { required: false, max: 60 }),
    engineNative: nativeOf(o),
    recordedBy: actor,
    recordedAt: timestamp,
  };
  const id = digestOf({ engine: body.engine, runKey: body.runKey, projectId: body.projectId });
  return { ...body, id, digest: digestOf({ ...body, id }), attempts: [] };
}

export function verifyRunDigest(run) {
  const o = obj(run, 'run');
  return o.digest === digestOf({ ...o, digest: undefined, attempts: undefined });
}
export function verifyAttemptDigest(attempt) {
  const o = obj(attempt, 'attempt');
  return o.digest === digestOf({ ...o, digest: undefined });
}

/**
 * Unified projection across both engines. Keeps engine-native attachments by
 * returning them verbatim; summaries are derived from raw attempts so the
 * caller never has to trust a cached headline count.
 */
export function unifyQuery({ runs = [], attempts = [], filters = {} } = {}) {
  const rs = Array.isArray(runs) ? runs : fail('ENGINE_INVALID_INPUT', 'runs must be an array');
  const as = Array.isArray(attempts) ? attempts : fail('ENGINE_INVALID_INPUT', 'attempts must be an array');
  const f = obj(filters, 'filters');
  const match = (r, a) => {
    if (f.engine && r.engine !== f.engine) return false;
    if (f.runId && r.id !== f.runId) return false;
    if (f.status && a.status !== f.status) return false;
    if (f.caseUid && a.caseUid !== f.caseUid) return false;
    return true;
  };
  const byId = new Map(rs.map(r => [r.id, r]));
  const rows = [], evidence = [];
  for (const a of as) {
    const r = byId.get(a.runId);
    if (!r || !match(r, a)) continue;
    rows.push({
      runId: r.id, engine: r.engine, runKey: r.runKey, projectId: r.projectId,
      caseUid: a.caseUid, title: a.title, status: a.status,
      durationMs: a.durationMs, retry: a.retry, error: a.error,
      engineNative: { ...r.engineNative, ...a.engineNative },
      attemptDigest: a.digest,
    });
    for (const e of a.evidence || []) {
      evidence.push({ runId: r.id, engine: r.engine, caseUid: a.caseUid, ...e });
    }
  }
  const summary = {
    runs: rs.filter(r => !f.engine || r.engine === f.engine).length,
    attempts: rows.length,
    passed: rows.filter(x => x.status === 'passed').length,
    failed: rows.filter(x => x.status === 'failed').length,
    flaky: rows.filter(x => x.status === 'flaky').length,
    skipped: rows.filter(x => x.status === 'skipped').length,
    blocked: rows.filter(x => x.status === 'blocked').length,
    evidence: evidence.length,
    byEngine: Object.fromEntries(ENGINES.map(eng => [eng, rows.filter(x => x.engine === eng).length])),
  };
  const body = { contract: ENGINE_CONTRACT_VERSION, rows, evidence, summary, filters: f };
  return { ...body, digest: digestOf(body) };
}
