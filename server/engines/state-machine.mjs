/**
 * ATS-305 / ai-execution-state/v1 -- PURE core (only node:crypto).
 *
 * Explicit, independent semantics for Playwright retry, WDIO retry and manual
 * rerun, deterministic failure classification, and a cancel/interrupt/complete
 * run state machine. Never converts a failed attempt into a pass; every
 * human-initiated transition requires a named actor.
 */
import { createHash } from 'node:crypto';
import { ENGINES, RUN_STATUS, ATTEMPT_STATUS, FORBIDDEN_AUTO_ACTIONS } from './contract.mjs';

export const STATE_MACHINE_CONTRACT = 'ai-execution-state/v1';
export const TRIGGERS = Object.freeze(['initial', 'playwright-retry', 'wdio-retry', 'manual-rerun']);
export const FAILURE_CLASSES = Object.freeze(['assertion', 'timeout', 'infrastructure', 'flaky', 'none']);
export const TRANSITIONS = Object.freeze({
  queued: ['running', 'cancelled', 'interrupted'],
  running: ['passed', 'failed', 'cancelled', 'interrupted'],
  passed: ['running'],
  failed: ['running'],
  cancelled: ['running'],
  interrupted: ['running'],
});

export function canonicalJson(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => canonicalJson(v) ?? 'null').join(',') + ']';
  return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort()
    .map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}
export function digestOf(value) {
  return createHash('sha256').update(canonicalJson(value) ?? 'null', 'utf8').digest('hex');
}
function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}
function obj(v, name) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('STATE_INVALID_INPUT', `${name} must be an object`);
  return v;
}
function str(v, name, { max = 2000, required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) fail('STATE_INVALID_INPUT', `${name} is required`);
    return '';
  }
  if (typeof v !== 'string') fail('STATE_INVALID_INPUT', `${name} must be a string`);
  if (v.length > max) fail('STATE_INVALID_INPUT', `${name} exceeds ${max} chars`);
  return v;
}
export function requireHuman(input) {
  const o = obj(input, 'input');
  const actor = str(o.actor, 'actor', { max: 160 });
  if (/^(agent|bot|ai|auto)[-_]/i.test(actor) || actor.toLowerCase() === 'auto') {
    fail('STATE_HUMAN_ONLY_REQUIRED', 'a named human actor is required');
  }
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    if (o[key] === true || o[key] === 'auto' || o[key] === 'forced') {
      fail('STATE_HUMAN_ONLY_REQUIRED', `${key} is forbidden`);
    }
  }
  return actor;
}

export function classifyFailure({ error = '', status = 'failed', engine = 'playwright', retry = 0 } = {}) {
  const text = String(error || '').toLowerCase();
  if (status === 'passed' || status === 'skipped') return 'none';
  if (/timeout|timed out|exceeded \d+ms|test\.timeout/i.test(text)) return 'timeout';
  if (/expect|assert|tohavetext|tobevisible|toEqual|assertionerror/i.test(text)) return 'assertion';
  if (/econnrefused|enotfound|epipe|crash|browser has been closed|driver|launch|worker|socket hang up|network/i.test(text)) {
    return 'infrastructure';
  }
  if (retry > 0 && /flaky|intermittent|detached|target closed/i.test(text)) return 'flaky';
  if (!ENGINES.includes(engine)) fail('STATE_INVALID_INPUT', 'unknown engine');
  return 'unknown';
}

export function initRun(input) {
  const o = obj(input, 'run');
  const actor = requireHuman(o);
  const engine = ENGINES.includes(o.engine) ? o.engine : fail('STATE_INVALID_INPUT', 'unknown engine');
  const body = {
    contract: STATE_MACHINE_CONTRACT,
    engine,
    runKey: str(o.runKey, 'runKey', { max: 300 }),
    projectId: str(o.projectId ?? '', 'projectId', { max: 300, required: false }),
    status: 'queued',
    cycle: 0,
    attempts: [],
    transitions: [],
    recordedBy: actor,
    recordedAt: str(o.timestamp ?? new Date().toISOString(), 'timestamp', { max: 60 }),
  };
  const id = digestOf({ engine: body.engine, runKey: body.runKey, projectId: body.projectId });
  return { ...body, id, digest: digestOf({ ...body, id }) };
}

export function recordAttempt(run, input) {
  const o = obj(input, 'attempt');
  const actor = requireHuman(o);
  if (!RUN_STATUS.includes(run.status)) fail('STATE_INVALID_INPUT', 'invalid run status');
  if (run.status === 'cancelled' || run.status === 'interrupted') {
    fail('STATE_TERMINAL', `cannot record attempt on ${run.status} run`);
  }
  const engine = run.engine;
  const trigger = (() => {
    if (o.trigger !== undefined) {
      if (!TRIGGERS.includes(o.trigger)) fail('STATE_INVALID_INPUT', 'unknown trigger');
      if (o.trigger === 'playwright-retry' && engine !== 'playwright') fail('STATE_INVALID_INPUT', 'playwright-retry requires playwright engine');
      if (o.trigger === 'wdio-retry' && engine !== 'wdio') fail('STATE_INVALID_INPUT', 'wdio-retry requires wdio engine');
      if (o.trigger === 'manual-rerun' && !actor) fail('STATE_HUMAN_ONLY_REQUIRED', 'manual rerun requires human actor');
      return o.trigger;
    }
    return Number(o.retry || 0) > 0 ? (engine === 'playwright' ? 'playwright-retry' : 'wdio-retry') : 'initial';
  })();
  const status = ATTEMPT_STATUS.includes(o.status) ? o.status : fail('STATE_INVALID_INPUT', 'unknown attempt status');
  const retry = Number(o.retry ?? 0);
  if (!Number.isInteger(retry) || retry < 0 || retry > 100) fail('STATE_INVALID_INPUT', 'retry out of range');
  const error = str(o.error ?? '', 'error', { max: 4000, required: false });
  const attempt = {
    contract: STATE_MACHINE_CONTRACT,
    id: digestOf({ runId: run.id, caseUid: str(o.caseUid, 'caseUid', { max: 300 }),
      trigger, retry, recordedAt: str(o.timestamp ?? new Date().toISOString(), 'timestamp', { max: 60 }) }),
    runId: run.id,
    caseUid: str(o.caseUid, 'caseUid', { max: 300 }),
    engine,
    trigger,
    retry,
    status,
    error,
    failureClass: classifyFailure({ error, status, engine, retry }),
    durationMs: o.durationMs === undefined ? null : Number(o.durationMs),
    recordedBy: actor,
    recordedAt: str(o.timestamp ?? new Date().toISOString(), 'timestamp', { max: 60 }),
  };
  if (attempt.durationMs !== null && (!Number.isFinite(attempt.durationMs) || attempt.durationMs < 0 || attempt.durationMs > 86400000)) {
    fail('STATE_INVALID_INPUT', 'durationMs out of range');
  }
  const next = { ...run, status: 'running', attempts: [...run.attempts, attempt] };
  return finalize(next, 'attempt', actor, run.status);
}

export function transitionRun(run, input) {
  const o = obj(input, 'transition');
  const actor = requireHuman(o);
  const to = o.to;
  if (!RUN_STATUS.includes(to)) fail('STATE_INVALID_INPUT', 'unknown target status');
  if (!TRANSITIONS[run.status]?.includes(to)) {
    fail('STATE_ILLEGAL_TRANSITION', `illegal transition ${run.status} -> ${to}`);
  }
  if (to === 'running' && run.status !== 'running') {
    return finalize({ ...run, status: 'running', cycle: run.cycle + 1 }, 'rerun', actor, run.status);
  }
  if (to === 'passed') {
    if (run.attempts.length === 0) fail('STATE_UNRESOLVED_FAILURE', 'cannot pass a run with no attempts');
    const failed = run.attempts.filter(a => a.status === 'failed' || a.status === 'blocked');
    if (failed.length > 0) fail('STATE_UNRESOLVED_FAILURE', 'cannot pass a run with unresolved failed/blocked attempts');
  }
  return finalize({ ...run, status: to }, to, actor, run.status);
}

function finalize(run, kind, actor, from) {
  const transition = {
    kind, from, to: run.status, actor,
    at: `${run.recordedAt}#${run.transitions.length}`,
  };
  const body = { ...run, transitions: [...run.transitions, transition],
    digest: undefined };
  const recomputed = digestOf({ ...body, id: run.id });
  return { ...body, digest: recomputed };
}

export function verifyStateDigest(run) {
  const o = obj(run, 'run');
  return o.digest === digestOf({ ...o, digest: undefined });
}

export function projectAttempts(run) {
  const as = Array.isArray(run.attempts) ? run.attempts : fail('STATE_INVALID_INPUT', 'attempts must be an array');
  const byTrigger = Object.fromEntries(TRIGGERS.map(t => [t, 0]));
  const byClass = Object.fromEntries(FAILURE_CLASSES.map(c => [c, 0]));
  const byCase = new Map();
  for (const a of as) {
    byTrigger[a.trigger] = (byTrigger[a.trigger] || 0) + 1;
    byClass[a.failureClass] = (byClass[a.failureClass] || 0) + 1;
    const list = byCase.get(a.caseUid) || [];
    list.push(a);
    byCase.set(a.caseUid, list);
  }
  let flakyCases = 0;
  for (const list of byCase.values()) {
    const ordered = [...list].sort((a, b) => a.retry - b.retry);
    const sawFail = ordered.some(a => a.status === 'failed');
    const lastPassed = ordered.length > 0 && ordered[ordered.length - 1].status === 'passed';
    if (sawFail && lastPassed) flakyCases++;
  }
  const body = {
    contract: STATE_MACHINE_CONTRACT,
    runId: run.id, engine: run.engine, status: run.status, cycle: run.cycle,
    total: as.length, byTrigger, byClass, flakyCases,
    integrity: verifyStateDigest(run),
  };
  return { ...body, digest: digestOf(body) };
}

export function describeStateMachine() {
  return Object.freeze({
    contract: STATE_MACHINE_CONTRACT,
    statuses: RUN_STATUS,
    triggers: TRIGGERS,
    failureClasses: FAILURE_CLASSES,
    transitions: TRANSITIONS,
    forbiddenAutoActions: FORBIDDEN_AUTO_ACTIONS,
  });
}
