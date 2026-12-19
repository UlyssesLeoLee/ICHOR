/**
 * ATS-315 -- the CONTROLLED STEP WRITE-BACK.
 *
 * WHAT THIS MODULE IS
 * --------------------
 * ATS-314 recognises the controlled subset; this module WRITES IT BACK.
 * A graphical step change arrives as a structured STEP PATCH; the module
 * compiles the patches into character ranges of the source, splices them,
 * verifies the result, and hands out a PENDING PROPOSAL (diff + a
 * single-use review token). Nothing is written to disk until a human
 * confirms -- the review-gate semantics of ATS-210.
 *
 * THE THREE ACCEPTANCE FACTS (docs/59)
 * -------------------------------------
 *   1. ONLY WHITELISTED STEPS MAY BE WRITTEN BACK. A patch that targets a
 *      read-only step is REFUSED with a structured error carrying the
 *      detector's reason -- never silently skipped.
 *   2. COMMENTS AND UNKNOWN CODE ARE NEVER LOST. The rewrite replaces
 *      only the declared ranges of whitelisted steps; every other byte
 *      is copied verbatim (comments, blank lines, unknown statements,
 *      CRLF/LF line endings). A ROUND-TRIP assertion proves it: undoing
 *      the declared edits on the result must reproduce the input
 *      byte-for-byte.
 *   3. A HUMAN MUST REVIEW. `propose` is read-only; `confirm` consumes a
 *      single-use token bound to {project, file, baseHash, afterHash}
 *      and only then writes -- through core.writeSource, whose atomic
 *      rename and commit-point optimistic recheck are ATS-112's.
 *
 * WHAT IT REFUSES TO PRETEND
 * ---------------------------
 * The Bridge has no TypeScript compiler (the same fact ATS-314 states).
 * The compile check therefore runs `node --check` on both versions: a
 * NEW parse failure introduced by the rewrite is a refusal; a source
 * that already carries TS-only syntax is reported as
 * `nodeCheck: 'not-applicable'` and the structural gates carry the
 * weight. The module says so instead of claiming a compile pass it
 * cannot perform.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

// READ-ONLY imports: core.mjs is NOT modified by this ticket. unifiedDiff
// is ATS-210's pure diff; readSource/writeSource are ATS-112's path rules
// and atomic write; sha is the same digest readSource reports.
import { unifiedDiff, readSource, writeSource, sha } from '../core.mjs';
import {
  analyseSource, lex, isStaticRange, TOKEN, WHITELIST, LOCATOR_FACTORIES,
  STEP_EDITABILITY,
} from './ast-subset.mjs';

export const WRITEBACK_VERSION = 1;

/** The patch operations. CLOSED: anything else is UNKNOWN_PATCH_OP. */
export const WRITEBACK_OP = Object.freeze({
  UPDATE: 'update',
  REMOVE: 'remove',
  INSERT: 'insert',
  MOVE: 'move',
});

/**
 * The error vocabulary. CLOSED and structured: every refusal carries a
 * code (and `details` with the anchor/api/reason), so the UI can say WHY
 * instead of 「this cannot be edited」.
 */
export const WRITEBACK_ERROR = Object.freeze({
  INVALID_PATCH_REQUEST: 'INVALID_PATCH_REQUEST',
  UNKNOWN_PATCH_OP: 'UNKNOWN_PATCH_OP',
  UNPARSEABLE_SOURCE: 'UNPARSEABLE_SOURCE',
  STEP_ANCHOR_NOT_FOUND: 'STEP_ANCHOR_NOT_FOUND',
  STEP_ANCHOR_AMBIGUOUS: 'STEP_ANCHOR_AMBIGUOUS',
  STEP_API_MISMATCH: 'STEP_API_MISMATCH',
  STEP_NOT_CONTROLLED: 'STEP_NOT_CONTROLLED',
  STEP_KIND_NOT_REMOVABLE: 'STEP_KIND_NOT_REMOVABLE',
  STEP_KIND_NOT_INSERTABLE: 'STEP_KIND_NOT_INSERTABLE',
  UNKNOWN_STEP_API: 'UNKNOWN_STEP_API',
  ARITY_NOT_SUPPORTED: 'ARITY_NOT_SUPPORTED',
  ARGUMENT_NOT_EDITABLE: 'ARGUMENT_NOT_EDITABLE',
  ARGUMENT_NOT_STATIC: 'ARGUMENT_NOT_STATIC',
  STATEMENT_NOT_ISOLATED: 'STATEMENT_NOT_ISOLATED',
  REMOVE_WOULD_DROP_COMMENT: 'REMOVE_WOULD_DROP_COMMENT',
  UPDATE_WOULD_DROP_COMMENT: 'UPDATE_WOULD_DROP_COMMENT',
  MOVE_NESTING_MISMATCH: 'MOVE_NESTING_MISMATCH',
  PATCH_SPAN_CONFLICT: 'PATCH_SPAN_CONFLICT',
  RENDER_CHECK_FAILED: 'RENDER_CHECK_FAILED',
  FIDELITY_CHECK_FAILED: 'FIDELITY_CHECK_FAILED',
  STRUCTURE_CHECK_FAILED: 'STRUCTURE_CHECK_FAILED',
  ANCHOR_CHECK_FAILED: 'ANCHOR_CHECK_FAILED',
  SYNTAX_CHECK_FAILED: 'SYNTAX_CHECK_FAILED',
  REVIEW_REQUIRED: 'REVIEW_REQUIRED',
  STALE_EDIT_CONFLICT: 'STALE_EDIT_CONFLICT',
});

/** The codes the HTTP handler answers as 400 (client mistakes). */
const CLIENT_CODES = new Set(Object.values(WRITEBACK_ERROR).filter(
  (c) => c !== 'STALE_EDIT_CONFLICT',
));

function fail(code, details) {
  const e = new Error(code);
  e.code = code;
  if (details !== undefined) e.details = details;
  return e;
}

/* ------------------------------------------------------------------ */
/* Static values: the renderer and the detector share ONE rule          */
/* ------------------------------------------------------------------ */

/**
 * Whether a JSON-shaped value is STATIC in the detector's sense: a
 * string, a finite number, a boolean, null, or an array/plain object
 * whose every member is itself static. `undefined`, functions, NaN,
 * Infinity, class instances and cycles are NOT values the platform may
 * write into source.
 */
function assertStaticJson(value, depth = 0, seen = new Set()) {
  if (depth > 8) throw fail(WRITEBACK_ERROR.ARGUMENT_NOT_STATIC, { reason: 'value nests too deep' });
  if (value === null) return;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return;
  if (t === 'number') {
    if (!Number.isFinite(value)) throw fail(WRITEBACK_ERROR.ARGUMENT_NOT_STATIC, { reason: 'number must be finite' });
    return;
  }
  if (t === 'object') {
    if (seen.has(value)) throw fail(WRITEBACK_ERROR.ARGUMENT_NOT_STATIC, { reason: 'cyclic value' });
    seen.add(value);
    if (Array.isArray(value)) {
      for (const v of value) assertStaticJson(v, depth + 1, seen);
    } else {
      if (Object.getPrototypeOf(value) !== Object.prototype) {
        throw fail(WRITEBACK_ERROR.ARGUMENT_NOT_STATIC, { reason: 'only plain objects are static' });
      }
      for (const v of Object.values(value)) assertStaticJson(v, depth + 1, seen);
    }
    seen.delete(value);
    return;
  }
  throw fail(WRITEBACK_ERROR.ARGUMENT_NOT_STATIC, { reason: `a ${t} is not a static value` });
}

/**
 * Renders a static JSON value as source text, then READS IT BACK with
 * the detector's own lexer: the rendered text must be a static range.
 * A renderer that could emit something the detector refuses would be a
 * renderer that lies about the subset.
 */
export function renderStaticValue(value) {
  assertStaticJson(value);
  const text = JSON.stringify(value);
  const { tokens, ok } = lex(text);
  if (!ok || !isStaticRange(tokens, 0, tokens.length)) {
    throw fail(WRITEBACK_ERROR.ARGUMENT_NOT_STATIC, { reason: 'the rendered text is not a static range' });
  }
  return text;
}

/* ------------------------------------------------------------------ */
/* The comment scanner                                                  */
/* ------------------------------------------------------------------ */

/**
 * Finds the comments of a source FRAGMENT. String/template aware: a
 * `//` inside a string or an interpolation-free template is text, not a
 * comment. The fragments this scans are controlled-step statements and
 * static argument ranges, where a regex literal cannot occur (a regex
 * is not a static value), so the scanner does not model regex literals.
 *
 * Returns [{start, end}] character ranges. A range that holds a comment
 * may not be deleted or replaced: the comment would be lost.
 */
export function findComments(text) {
  const out = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const quote = c;
      i += 1;
      while (i < n && text[i] !== quote && text[i] !== '\n') {
        i += text[i] === '\\' ? 2 : 1;
      }
      i += 1;
      continue;
    }
    if (c === '`') {
      i += 1;
      let depth = 0;
      while (i < n) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === '$' && text[i + 1] === '{') { depth += 1; i += 2; continue; }
        if (depth > 0) {
          if (text[i] === '{') depth += 1;
          else if (text[i] === '}') depth -= 1;
          i += 1;
          continue;
        }
        if (text[i] === '`') { i += 1; break; }
        i += 1;
      }
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      const start = i;
      while (i < n && text[i] !== '\n') i += 1;
      out.push({ start, end: i });
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      const start = i;
      const close = text.indexOf('*/', i + 2);
      i = close === -1 ? n : close + 2;
      out.push({ start, end: i });
      continue;
    }
    i += 1;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Anchors and line geometry                                            */
/* ------------------------------------------------------------------ */

/**
 * Resolves a patch anchor {line, column, api?} against the analysis.
 * The anchor is the detector's own coordinate (1-based line, 0-based
 * column of the chain's first token), so a UI that shows the report can
 * point at a step without inventing an id.
 */
function resolveAnchor(analysis, anchor) {
  if (!anchor || !Number.isInteger(anchor.line) || !Number.isInteger(anchor.column)) {
    throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'anchor {line,column} is required' });
  }
  const hits = analysis.steps.filter((s) => s.line === anchor.line && s.column === anchor.column);
  if (hits.length === 0) throw fail(WRITEBACK_ERROR.STEP_ANCHOR_NOT_FOUND, { anchor });
  if (hits.length > 1) throw fail(WRITEBACK_ERROR.STEP_ANCHOR_AMBIGUOUS, { anchor });
  const step = hits[0];
  if (anchor.api !== undefined && anchor.api !== (step.api ?? step.chain)) {
    throw fail(WRITEBACK_ERROR.STEP_API_MISMATCH, { anchor, actual: step.api ?? step.chain });
  }
  return step;
}

/** The WHITELIST gate. A read-only step may not be written back. */
function requireControlled(step, op) {
  if (step.editability !== STEP_EDITABILITY.CONTROLLED) {
    throw fail(WRITEBACK_ERROR.STEP_NOT_CONTROLLED, {
      op,
      anchor: { line: step.line, column: step.column },
      api: step.api ?? step.chain,
      reason: step.reason,
    });
  }
}

/** The bounds of the line holding `offset` (end excludes the newline). */
function lineBounds(source, offset) {
  const start = source.lastIndexOf('\n', Math.max(0, offset - 1)) + 1;
  let end = source.indexOf('\n', offset);
  if (end === -1) end = source.length;
  return { start, end };
}

/** The newline sequence that ends the line at `end`, or null at EOF. */
function lineEol(source, end) {
  if (end >= source.length) return null;
  return (end > 0 && source[end - 1] === '\r') ? '\r\n' : '\n';
}

/**
 * The full-line range of a step's STATEMENT: `await` prefix, the call,
 * an optional `;`, the line's indentation and its newline. The statement
 * must be ISOLATED on its line(s): any other code or comment sharing the
 * line is a structured refusal, because deleting the line would take
 * bytes that do not belong to the step.
 */
function statementLineRange(source, tokens, step) {
  const firstIdx = tokens.findIndex((t) => t.start === step.span.start);
  if (firstIdx === -1) throw fail(WRITEBACK_ERROR.STEP_ANCHOR_NOT_FOUND, { anchor: { line: step.line, column: step.column } });
  let startOffset = step.span.start;
  const prev = tokens[firstIdx - 1];
  const isBoundary = (t) => !t || (t.type === TOKEN.PUNCT && ['{', ';', '}'].includes(t.value));
  if (prev && prev.type === TOKEN.KEYWORD && prev.value === 'await') {
    if (!isBoundary(tokens[firstIdx - 2])) {
      throw fail(WRITEBACK_ERROR.STATEMENT_NOT_ISOLATED, { reason: 'the await is embedded in an expression', near: tokens[firstIdx - 2].value });
    }
    startOffset = prev.start;
  } else if (!isBoundary(prev)) {
    throw fail(WRITEBACK_ERROR.STATEMENT_NOT_ISOLATED, { reason: 'the call is embedded in an expression', near: prev.value });
  }

  // The statement's end: the call's `)` plus an optional `;`.
  const closeIdx = tokens.findIndex((t) => t.value === ')' && t.end === step.span.end);
  if (closeIdx === -1) throw fail(WRITEBACK_ERROR.STEP_ANCHOR_NOT_FOUND, { anchor: { line: step.line, column: step.column } });
  let endOffset = step.span.end;
  let nextIdx = closeIdx + 1;
  if (tokens[nextIdx] && tokens[nextIdx].value === ';') {
    endOffset = tokens[nextIdx].end;
    nextIdx += 1;
  }
  const endLine = lineBounds(source, endOffset - 1).end;
  const next = tokens[nextIdx];
  const startLineStart = lineBounds(source, startOffset).start;
  if (next && next.start < endLine + (lineEol(source, endLine)?.length ?? 0)) {
    throw fail(WRITEBACK_ERROR.STATEMENT_NOT_ISOLATED, { reason: 'another statement shares the line' });
  }
  if (source.slice(startLineStart, startOffset).trim() !== '') {
    throw fail(WRITEBACK_ERROR.STATEMENT_NOT_ISOLATED, { reason: 'the line has content before the statement' });
  }
  if (source.slice(endOffset, endLine).trim() !== '') {
    throw fail(WRITEBACK_ERROR.STATEMENT_NOT_ISOLATED, { reason: 'the line has content after the statement (a comment?)' });
  }
  return { start: startLineStart, end: endLine + (lineEol(source, endLine)?.length ?? 0) };
}

/* ------------------------------------------------------------------ */
/* The four operations                                                  */
/* ------------------------------------------------------------------ */

/** update: replace the declared static argument ranges. */
function updateEdits(source, step, patch) {
  const entry = WHITELIST[step.api];
  const edits = [];
  const spaces = [
    {
      key: 'args',
      spans: step.argumentSpans,
      allowed: (i) => (entry.staticArgs ?? []).includes(i) && !(entry.runtimeArgs ?? []).includes(i),
    },
    { key: 'locatorArgs', spans: step.locatorArgumentSpans, allowed: () => true },
  ];
  for (const { key, spans, allowed } of spaces) {
    const items = patch[key];
    if (items === undefined) continue;
    if (!Array.isArray(items)) throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: `${key} must be an array` });
    for (const item of items) {
      if (!item || !Number.isInteger(item.index)) {
        throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: `${key} entries need an integer index` });
      }
      const span = spans.find((s) => s.index === item.index);
      if (!span) {
        throw fail(WRITEBACK_ERROR.ARGUMENT_NOT_EDITABLE, { space: key, index: item.index, reason: 'the step has no such argument' });
      }
      if (!allowed(item.index)) {
        throw fail(WRITEBACK_ERROR.ARGUMENT_NOT_EDITABLE, { space: key, index: item.index, reason: 'the slot is runtime or not declared static' });
      }
      const original = source.slice(span.start, span.end);
      if (findComments(original).length > 0) {
        throw fail(WRITEBACK_ERROR.UPDATE_WOULD_DROP_COMMENT, { space: key, index: item.index });
      }
      edits.push({ start: span.start, end: span.end, text: renderStaticValue(item.value) });
    }
  }
  if (edits.length === 0) {
    throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'an update carries no args/locatorArgs' });
  }
  return edits;
}

/** remove: delete the step's isolated statement line. */
function removeEdit(source, tokens, step) {
  if (step.kind === 'group') {
    throw fail(WRITEBACK_ERROR.STEP_KIND_NOT_REMOVABLE, { api: step.api, reason: 'a group body needs body-level analysis' });
  }
  const range = statementLineRange(source, tokens, step);
  const removed = source.slice(range.start, range.end);
  if (findComments(removed).length > 0) {
    throw fail(WRITEBACK_ERROR.REMOVE_WOULD_DROP_COMMENT, { anchor: { line: step.line, column: step.column } });
  }
  return { start: range.start, end: range.end, text: '' };
}

/** The whitelist APIs an insert may render (static-only shapes). */
const INSERTABLE_KINDS = new Set(['navigate', 'click', 'input']);
/** The locator factories an insert spec may name (callable, with args). */
const INSERT_LOCATOR_FACTORIES = Object.freeze([
  'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder',
  'getByAltText', 'getByTitle', 'getByTestId', 'locator',
]);

/**
 * Renders one new step line from a static spec, then makes the DETECTOR
 * judge the rendered text: it must be exactly one controlled step of
 * the requested API. The renderer may not smuggle in anything the
 * subset refuses.
 */
export function renderStepLine(spec) {
  if (!spec || typeof spec.api !== 'string') {
    throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'step.api is required' });
  }
  const entry = WHITELIST[spec.api];
  if (!entry) throw fail(WRITEBACK_ERROR.UNKNOWN_STEP_API, { api: spec.api });
  if (!INSERTABLE_KINDS.has(entry.kind)) {
    throw fail(WRITEBACK_ERROR.STEP_KIND_NOT_INSERTABLE, { api: spec.api, kind: entry.kind });
  }
  if (!Array.isArray(spec.args ?? [])) throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'step.args must be an array' });
  const args = (spec.args ?? []).map(renderStaticValue);
  if (!entry.arity.includes(args.length)) {
    throw fail(WRITEBACK_ERROR.ARITY_NOT_SUPPORTED, { api: spec.api, count: args.length });
  }
  let callee;
  if (entry.api.startsWith('locator.')) {
    const loc = spec.locator;
    if (!loc || !INSERT_LOCATOR_FACTORIES.includes(loc.factory) || !LOCATOR_FACTORIES.includes(loc.factory)) {
      throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'a locator action needs locator:{factory,args}' });
    }
    const locArgs = (loc.args ?? []).map(renderStaticValue);
    if (locArgs.length === 0) {
      throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'the locator needs at least one argument' });
    }
    callee = `page.${loc.factory}(${locArgs.join(', ')}).${entry.api.slice('locator.'.length)}`;
  } else {
    callee = entry.api;
  }
  const line = `await ${callee}(${args.join(', ')});`;
  const check = analyseSource(line);
  if (check.error || check.counts.total !== 1 || check.counts.controlled !== 1 || check.steps[0].api !== entry.api) {
    throw fail(WRITEBACK_ERROR.RENDER_CHECK_FAILED, { api: entry.api });
  }
  return line;
}

/** insert: a new line AFTER the anchor step's line, indent/eol copied. */
function insertEdit(source, anchorStep, line) {
  const lb = lineBounds(source, anchorStep.span.start);
  const indent = (source.slice(lb.start, lb.end).match(/^[ \t]*/) ?? [''])[0];
  const nl = source.indexOf('\n', anchorStep.span.end - 1);
  if (nl === -1) {
    // The anchor is the last line and the file has no final newline.
    const eol = source.includes('\r\n') ? '\r\n' : '\n';
    return { start: source.length, end: source.length, text: eol + indent + line };
  }
  const eol = (nl > 0 && source[nl - 1] === '\r') ? '\r\n' : '\n';
  return { start: nl + 1, end: nl + 1, text: indent + line + eol };
}

/** move: relocate the step's isolated line VERBATIM after another line. */
function moveEdits(source, tokens, step, target) {
  if (step.kind === 'group') {
    throw fail(WRITEBACK_ERROR.STEP_KIND_NOT_REMOVABLE, { api: step.api, reason: 'a group body needs body-level analysis' });
  }
  if (step.nesting !== target.nesting) {
    throw fail(WRITEBACK_ERROR.MOVE_NESTING_MISMATCH, { from: step.nesting, to: target.nesting });
  }
  if (step === target) {
    throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'a step cannot move after itself' });
  }
  const range = statementLineRange(source, tokens, step);
  const moved = source.slice(range.start, range.end);
  // The line moves VERBATIM: a comment on the moved line moves with it,
  // so nothing is lost -- but the line must still be isolated.
  const insert = insertEdit(source, target, moved.replace(/\r?\n$/, ''));
  return [
    { start: range.start, end: range.end, text: '' },
    insert,
  ];
}

/* ------------------------------------------------------------------ */
/* The splice and the round trip                                        */
/* ------------------------------------------------------------------ */

/**
 * Splices the declared edits into the source. Untouched ranges are
 * copied with slice() -- verbatim, including comments, blank lines and
 * line endings. Overlapping edits are a structured refusal.
 */
function spliceEdits(source, edits) {
  const sorted = edits
    .map((e, order) => ({ ...e, order }))
    .sort((a, b) => a.start - b.start || a.end - b.end || a.order - b.order);
  let out = '';
  let cursor = 0;
  const applied = [];
  for (const e of sorted) {
    if (e.end < e.start) throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'an edit ends before it starts' });
    if (e.start < cursor) throw fail(WRITEBACK_ERROR.PATCH_SPAN_CONFLICT, { at: e.start });
    out += source.slice(cursor, e.start);
    applied.push({
      origStart: e.start,
      origEnd: e.end,
      newStart: out.length,
      text: e.text,
      original: source.slice(e.start, e.end),
    });
    out += e.text;
    cursor = e.end;
  }
  out += source.slice(cursor);
  return { after: out, applied };
}

/**
 * The ROUND-TRIP assertion: undoing the applied edits on `after`, in
 * reverse order, must reproduce `before` byte-for-byte. Any undeclared
 * change -- a lost comment, a normalised newline, a rewritten unknown
 * statement -- fails here.
 */
export function roundTrip(before, after, applied) {
  let text = after;
  for (let i = applied.length - 1; i >= 0; i -= 1) {
    const e = applied[i];
    if (text.slice(e.newStart, e.newStart + e.text.length) !== e.text) return false;
    text = text.slice(0, e.newStart) + e.original + text.slice(e.newStart + e.text.length);
  }
  return text === before;
}

/* ------------------------------------------------------------------ */
/* The compile / structure verification                                 */
/* ------------------------------------------------------------------ */

const nodeCheckCache = new Map();

/**
 * Whether Node can PARSE the text as an ES module (`node --check` on a
 * temp .mjs copy -- parse only, nothing is executed). The result is
 * cached by content digest: a proposal pipeline checks the same before
 * text many times.
 */
function nodeParses(text) {
  const key = sha(text);
  if (nodeCheckCache.has(key)) return nodeCheckCache.get(key);
  const tmp = path.join(os.tmpdir(), `ats315-check-${process.pid}-${crypto.randomUUID()}.mjs`);
  let result;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8', timeout: 15_000 });
    result = { ok: r.status === 0, error: r.status === 0 ? null : String(r.stderr ?? '').slice(0, 400) };
  } catch (e) {
    result = { ok: false, error: String(e.message ?? e) };
  } finally {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
  }
  nodeCheckCache.set(key, result);
  return result;
}

/** The multiset key of the read-only steps: chain + reason, sorted. */
function readOnlyKey(steps) {
  return steps
    .filter((s) => s.editability === STEP_EDITABILITY.READ_ONLY)
    .map((s) => `${s.chain}|${s.reason ?? ''}`)
    .sort()
    .join('\n');
}

/**
 * The four verification gates (docs/59 §5). A failure REFUSES the
 * proposal; nothing downstream may skip a gate.
 *
 * @param {{before:string, after:string, applied:Array, plan:object}} input
 * @returns {{checks:object, analysisAfter:object}}
 */
export function verifyWriteback({ before, after, applied, plan }) {
  // 1. fidelity: the declared edits must explain EVERY changed byte.
  if (!roundTrip(before, after, applied)) {
    throw fail(WRITEBACK_ERROR.FIDELITY_CHECK_FAILED);
  }

  // 2. structure: lexable, brackets balanced.
  const { tokens, ok, error } = lex(after);
  if (!ok) throw fail(WRITEBACK_ERROR.STRUCTURE_CHECK_FAILED, { error });
  const depth = { '(': 0, '[': 0, '{': 0 };
  const pairs = { ')': '(', ']': '[', '}': '{' };
  for (const t of tokens) {
    if (t.type !== TOKEN.PUNCT) continue;
    if (t.value in depth) depth[t.value] += 1;
    else if (t.value in pairs) {
      depth[pairs[t.value]] -= 1;
      if (depth[pairs[t.value]] < 0) throw fail(WRITEBACK_ERROR.STRUCTURE_CHECK_FAILED, { reason: `unbalanced ${t.value}` });
    }
  }
  if (Object.values(depth).some((d) => d !== 0)) {
    throw fail(WRITEBACK_ERROR.STRUCTURE_CHECK_FAILED, { reason: 'brackets do not balance' });
  }
  const analysisAfter = analyseSource(after);
  if (analysisAfter.error) throw fail(WRITEBACK_ERROR.STRUCTURE_CHECK_FAILED, { error: analysisAfter.error });

  // 3. anchor integrity: containers unchanged, EVERY read-only step
  //    still present (unknown code is not negotiable), controlled count
  //    exactly as the plan declares.
  const containersBefore = JSON.stringify(plan.containers);
  const containersAfter = JSON.stringify(analysisAfter.containers.map((c) => ({ kind: c.kind, title: c.title })));
  if (containersBefore !== containersAfter) {
    throw fail(WRITEBACK_ERROR.ANCHOR_CHECK_FAILED, { reason: 'the case containers changed' });
  }
  if (readOnlyKey(analysisAfter.steps) !== readOnlyKey(plan.readOnly.map((s) => ({ ...s, editability: STEP_EDITABILITY.READ_ONLY })))) {
    throw fail(WRITEBACK_ERROR.ANCHOR_CHECK_FAILED, { reason: 'a read-only step was lost or changed' });
  }
  const expected = plan.controlledBefore - plan.removes + plan.inserts;
  if (analysisAfter.counts.controlled !== expected) {
    throw fail(WRITEBACK_ERROR.ANCHOR_CHECK_FAILED, { reason: 'the controlled step count does not match the plan', expected, actual: analysisAfter.counts.controlled });
  }

  // 4. Node parseability: a NEW parse failure is a refusal. A source
  //    that already carries TS-only syntax cannot be checked by Node
  //    (the Bridge has no TS compiler) -- reported honestly.
  const beforeOk = nodeParses(before);
  const afterOk = nodeParses(after);
  let nodeCheck;
  if (afterOk.ok) nodeCheck = 'pass';
  else if (!beforeOk.ok) nodeCheck = 'not-applicable';
  else if (!afterOk.ok && beforeOk.ok) {
    throw fail(WRITEBACK_ERROR.SYNTAX_CHECK_FAILED, { error: afterOk.error });
  }
  return {
    checks: { fidelity: 'pass', structure: 'pass', anchors: 'pass', nodeCheck },
    analysisAfter,
  };
}

/* ------------------------------------------------------------------ */
/* The patch pipeline                                                   */
/* ------------------------------------------------------------------ */

/**
 * Compiles the patches into edits and splices them. PURE: no disk, no
 * state. Every patch must apply -- a patch that cannot is a structured
 * refusal of the WHOLE proposal, never a silent skip.
 *
 * @param {string} source the file's exact text
 * @param {Array} patches the structured step patches
 * @returns {{after:string, applied:Array, plan:object, patches:Array, analysisBefore:object}}
 */
export function applyStepPatches(source, patches) {
  if (typeof source !== 'string') throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'source must be a string' });
  if (!Array.isArray(patches) || patches.length === 0 || patches.length > 64) {
    throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'patches must be a non-empty array (at most 64)' });
  }
  const analysisBefore = analyseSource(source);
  if (analysisBefore.error) throw fail(WRITEBACK_ERROR.UNPARSEABLE_SOURCE, { error: analysisBefore.error });
  const { tokens } = lex(source);

  const edits = [];
  const summary = [];
  let removes = 0;
  let inserts = 0;
  for (const patch of patches) {
    if (!patch || typeof patch.op !== 'string') {
      throw fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'each patch needs an op' });
    }
    if (!Object.values(WRITEBACK_OP).includes(patch.op)) {
      throw fail(WRITEBACK_ERROR.UNKNOWN_PATCH_OP, { op: patch.op });
    }
    const step = resolveAnchor(analysisBefore, patch.anchor);
    if (patch.op === WRITEBACK_OP.UPDATE) {
      requireControlled(step, 'update');
      edits.push(...updateEdits(source, step, patch));
      summary.push({ op: 'update', api: step.api, anchor: { line: step.line, column: step.column } });
    } else if (patch.op === WRITEBACK_OP.REMOVE) {
      requireControlled(step, 'remove');
      edits.push(removeEdit(source, tokens, step));
      removes += 1;
      summary.push({ op: 'remove', api: step.api, anchor: { line: step.line, column: step.column } });
    } else if (patch.op === WRITEBACK_OP.INSERT) {
      // The anchor is POSITIONAL: inserting a new line after an unknown
      // statement touches none of its bytes. The inserted step itself
      // must be whitelisted -- renderStepLine enforces that.
      const line = renderStepLine(patch.step);
      edits.push(insertEdit(source, step, line));
      inserts += 1;
      summary.push({ op: 'insert', api: patch.step.api, after: { line: step.line, column: step.column } });
    } else {
      // move
      requireControlled(step, 'move');
      const target = resolveAnchor(analysisBefore, patch.after);
      edits.push(...moveEdits(source, tokens, step, target));
      summary.push({ op: 'move', api: step.api, anchor: { line: step.line, column: step.column }, after: { line: target.line, column: target.column } });
    }
  }

  const { after, applied } = spliceEdits(source, edits);
  const plan = {
    controlledBefore: analysisBefore.counts.controlled,
    removes,
    inserts,
    readOnly: analysisBefore.steps
      .filter((s) => s.editability === STEP_EDITABILITY.READ_ONLY)
      .map((s) => ({ chain: s.chain, reason: s.reason })),
    containers: analysisBefore.containers.map((c) => ({ kind: c.kind, title: c.title })),
  };
  return { after, applied, plan, patches: summary, analysisBefore };
}

/**
 * The PURE proposal: patches -> splice -> four verification gates ->
 * unified diff. No disk, no token, no state -- the handler adds those.
 *
 * @param {{file?:string, source:string, patches:Array}} input
 */
export function proposeWriteback({ file = null, source, patches }) {
  const { after, applied, plan, patches: summary } = applyStepPatches(source, patches);
  const { checks } = verifyWriteback({ before: source, after, applied, plan });
  const d = unifiedDiff(source, after);
  return {
    version: WRITEBACK_VERSION,
    file,
    baseHash: sha(source),
    after,
    afterHash: sha(after),
    diff: d.diff,
    hunks: d.hunks,
    changed: d.changed,
    checks,
    applied: summary,
  };
}

/* ------------------------------------------------------------------ */
/* The HTTP handler (the integrator mounts it; index.mjs is untouched)  */
/* ------------------------------------------------------------------ */

const BODY_LIMIT = 1_000_000;

/**
 * Creates the write-back handler in the Bridge's route style. The
 * integrator mounts it AFTER the /api/ session-token gate:
 *
 *   const writeback = createWritebackHandler({
 *     getProject: (id) => store.projects.find((p) => p.id === id),
 *   });
 *   if (await writeback(req, res)) return;
 *
 * Routes (both POST):
 *   /api/projects/:id/writeback/propose  {file, baseHash, patches}
 *       READ-ONLY: diff + a single-use token bound to the exact bytes.
 *   /api/projects/:id/writeback/confirm  {file, token}
 *       consumes the token BEFORE the write, rechecks baseHash at the
 *       commit point, writes through core.writeSource (atomic rename).
 *
 * @param {{getProject:(id:string)=>object, reviewTtlMs?:number}} options
 * @returns {(req:object, res:object)=>Promise<boolean>}
 */
export function createWritebackHandler({ getProject, reviewTtlMs = 120_000 } = {}) {
  if (typeof getProject !== 'function') throw new TypeError('getProject is required');
  // The pending proposals: token -> binding + the exact reviewed bytes.
  // In memory only -- never on disk, never in a URL, never in a log.
  const proposals = new Map();

  const respond = (res, status, obj) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(obj));
  };
  const err = (res, status, code) => respond(res, status, { error: code });

  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'body too large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'body is not JSON' })); }
    });
    req.on('error', () => reject(fail(WRITEBACK_ERROR.INVALID_PATCH_REQUEST, { reason: 'body read failed' })));
  });

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const m = u.pathname.match(/^\/api\/projects\/([^/]+)\/writeback\/(propose|confirm)$/);
    if (!m) return false;
    try {
      if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
      const project = getProject(decodeURIComponent(m[1]));
      if (!project) { err(res, 404, 'PROJECT_NOT_FOUND'); return true; }
      const body = await readBody(req);

      if (m[2] === 'propose') {
        const { file, baseHash, patches } = body;
        if (typeof file !== 'string' || typeof baseHash !== 'string' || !Array.isArray(patches)) {
          err(res, 400, WRITEBACK_ERROR.INVALID_PATCH_REQUEST);
          return true;
        }
        let current;
        try { current = readSource(project, file); }
        catch (e) { err(res, 400, e.code || 'INVALID_SOURCE_FILE'); return true; }
        if (current.hash !== baseHash) {
          // ATS-211 recovery semantics: the client re-reads and re-proposes.
          respond(res, 409, { error: WRITEBACK_ERROR.STALE_EDIT_CONFLICT, file, serverHash: current.hash });
          return true;
        }
        const proposal = proposeWriteback({ file, source: current.content, patches });
        const token = crypto.randomBytes(24).toString('hex');
        proposals.set(token, {
          projectId: project.id,
          file,
          baseHash,
          afterHash: proposal.afterHash,
          after: proposal.after,
          expires: Date.now() + reviewTtlMs,
        });
        // Opportunistic sweep of expired proposals on each issue.
        for (const [k, v] of proposals) if (v.expires <= Date.now()) proposals.delete(k);
        respond(res, 200, {
          file,
          diff: proposal.diff,
          hunks: proposal.hunks,
          changed: proposal.changed,
          token,
          expiresAt: new Date(Date.now() + reviewTtlMs).toISOString(),
          baseHash: proposal.baseHash,
          afterHash: proposal.afterHash,
          checks: proposal.checks,
          applied: proposal.applied,
        });
        return true;
      }

      // confirm
      const { file, token } = body;
      const rec = proposals.get(token);
      if (!rec || rec.expires <= Date.now() || rec.projectId !== project.id || rec.file !== file) {
        if (rec && rec.expires <= Date.now()) proposals.delete(token);
        err(res, 400, WRITEBACK_ERROR.REVIEW_REQUIRED);
        return true;
      }
      // Consume BEFORE the write: a failed write must not leave a
      // reusable token behind (ATS-210 semantics).
      proposals.delete(token);
      let current;
      try { current = readSource(project, file); }
      catch (e) { err(res, 400, e.code || 'INVALID_SOURCE_FILE'); return true; }
      if (current.hash !== rec.baseHash) {
        respond(res, 409, { error: WRITEBACK_ERROR.STALE_EDIT_CONFLICT, file, serverHash: current.hash });
        return true;
      }
      try {
        const w = writeSource(project, file, rec.after, rec.baseHash);
        if (w.hash !== rec.afterHash) throw new Error('WRITEBACK_INTERNAL_ERROR');
        respond(res, 200, { file: w.file, hash: w.hash, changed: w.changed, afterHash: rec.afterHash });
        return true;
      } catch (e) {
        if ((e.code || e.message) === 'STALE_EDIT_CONFLICT') {
          let serverHash = null;
          try { serverHash = readSource(project, file).hash; } catch { /* unreadable now */ }
          respond(res, 409, { error: WRITEBACK_ERROR.STALE_EDIT_CONFLICT, file, serverHash });
          return true;
        }
        throw e;
      }
    } catch (e) {
      const code = e?.code || e?.message || '';
      if (CLIENT_CODES.has(code)) {
        respond(res, 400, e.details !== undefined ? { error: code, details: e.details } : { error: code });
        return true;
      }
      // Redaction: an unexpected failure never echoes the internal
      // message (it may carry an absolute path or a stack fragment).
      err(res, 500, 'WRITEBACK_INTERNAL_ERROR');
      return true;
    }
  };
}