/**
 * ATS-311 / ai-trace-source-locator/v1 -- PURE core (only node:crypto).
 *
 * Deterministic Playwright trace JSONL step -> original source location mapper.
 * Requires an injected allowed root so absolute host paths from trace stacks
 * are normalized to repository-relative paths; never guesses a location and
 * never auto-approves a navigation without a named human actor.
 */
import { createHash } from 'node:crypto';
import { FORBIDDEN_AUTO_ACTIONS } from './contract.mjs';

export const TRACE_LOCATOR_CONTRACT = 'ai-trace-source-locator/v1';
export const LOCATOR_OUTCOMES = Object.freeze(['located', 'ambiguous-step', 'source-not-found', 'path-outside-root']);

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
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('TRACE_INVALID_INPUT', `${name} must be an object`);
  return v;
}
export function requireHuman(input) {
  const o = obj(input, 'input');
  const actor = o.actor;
  if (typeof actor !== 'string' || !actor || actor.length > 160 ||
      /^(agent|bot|ai|auto)[-_]/i.test(actor) || actor.toLowerCase() === 'auto') {
    fail('TRACE_HUMAN_ONLY_REQUIRED', 'a named human actor is required');
  }
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    if (o[key] === true || o[key] === 'auto' || o[key] === 'forced') {
      fail('TRACE_HUMAN_ONLY_REQUIRED', `${key} is forbidden`);
    }
  }
  return actor;
}

/** Normalize a trace stack frame to a safe repository-relative source path. */
export function normalizeLocation(frame, { allowedRoots = [] } = {}) {
  const f = obj(frame, 'frame');
  if (typeof f.file !== 'string' || !f.file) fail('TRACE_INVALID_INPUT', 'frame.file is required');
  const file = f.file.replace(/\\/g, '/');
  const line = Number(f.line), column = Number(f.column);
  if (!Number.isInteger(line) || line < 1 || line > 1000000 ||
      !Number.isInteger(column) || column < 0 || column > 100000) {
    fail('TRACE_INVALID_INPUT', 'frame line/column out of range');
  }
  let rel = file;
  const matched = allowedRoots.some(root => {
    const r = String(root).replace(/\\/g, '/').replace(/\/+$/, '');
    if (file.startsWith(r + '/')) { rel = file.slice(r.length + 1); return true; }
    return false;
  });
  if (!matched && /^[A-Za-z]:\//.test(file)) fail('TRACE_PATH_OUTSIDE_ROOT', 'absolute file outside injected roots');
  if (rel.split('/').includes('..') || rel.startsWith('/')) fail('TRACE_PATH_OUTSIDE_ROOT', 'path traversal refused');
  const body = { file: rel, line, column };
  return { ...body, digest: digestOf(body) };
}

/**
 * Index Playwright trace JSONL `before` entries by callId, preserving the first
 * source stack frame for each step. Duplicate callIds are ignored (not doubled).
 */
export function indexSteps(jsonlLines, { allowedRoots = [] } = {}) {
  if (!Array.isArray(jsonlLines) || jsonlLines.length > 20000) {
    fail('TRACE_INVALID_INPUT', 'jsonlLines must be an array <= 20000');
  }
  const byCallId = new Map();
  const byTitle = new Map();
  let parsed = 0, skipped = 0, outside = 0;
  for (const raw of jsonlLines) {
    let o;
    try { o = typeof raw === 'string' ? JSON.parse(raw) : obj(raw, 'line'); }
    catch { skipped++; continue; }
    parsed++;
    if (o.type !== 'before' || typeof o.callId !== 'string' || !o.callId) continue;
    const title = String(o.title || '');
    const stack = Array.isArray(o.stack) ? o.stack : [];
    let loc = null;
    if (stack.length > 0) {
      try { loc = normalizeLocation(stack[0], { allowedRoots }); }
      catch (e) { if (e.code === 'TRACE_PATH_OUTSIDE_ROOT') { outside++; continue; } throw e; }
    }
    const step = { callId: o.callId, title, method: String(o.method || ''),
      class: String(o.class || ''), location: loc };
    if (!byCallId.has(step.callId)) byCallId.set(step.callId, step);
    const list = byTitle.get(step.title) || [];
    if (!list.some(x => x.callId === step.callId)) list.push(step);
    byTitle.set(step.title, list);
  }
  const body = {
    contract: TRACE_LOCATOR_CONTRACT,
    steps: [...byCallId.values()].sort((a, b) => a.callId.localeCompare(b.callId)),
    parsed, skipped, outsideRoot: outside,
  };
  return { ...body, digest: digestOf(body) };
}

export function locateStep(index, input) {
  const o = obj(input, 'query');
  const actor = requireHuman(o);
  const callId = o.callId ? String(o.callId) : '';
  const title = o.title ? String(o.title) : '';
  if (!callId && !title) fail('TRACE_INVALID_INPUT', 'callId or title is required');
  const candidates = callId
    ? index.steps.filter(s => s.callId === callId)
    : index.steps.filter(s => s.title === title);
  if (candidates.length === 0) {
    return { contract: TRACE_LOCATOR_CONTRACT, outcome: 'source-not-found', query: { callId, title }, actor,
      hint: 'No matching trace step; do not guess a source location.' };
  }
  if (candidates.length > 1) {
    return { contract: TRACE_LOCATOR_CONTRACT, outcome: 'ambiguous-step', query: { callId, title }, actor,
      candidates: candidates.map(s => s.callId),
      hint: 'Multiple steps share this title; disambiguate with callId.' };
  }
  const step = candidates[0];
  if (!step.location) {
    return { contract: TRACE_LOCATOR_CONTRACT, outcome: 'source-not-found', query: { callId, title }, actor,
      hint: 'Trace step carries no source stack frame; original code location unverified.' };
  }
  const body = { contract: TRACE_LOCATOR_CONTRACT, outcome: 'located', query: { callId, title }, actor,
    location: step.location, stepTitle: step.title, stepCallId: step.callId };
  return { ...body, digest: digestOf(body) };
}

export function describeTraceLocator() {
  return Object.freeze({
    contract: TRACE_LOCATOR_CONTRACT,
    outcomes: LOCATOR_OUTCOMES,
    forbiddenAutoActions: FORBIDDEN_AUTO_ACTIONS,
    guessesSource: false,
  });
}
