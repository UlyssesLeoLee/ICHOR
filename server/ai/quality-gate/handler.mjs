/**
 * ATS-409 ｜ HTTP handler（集成者在 `/api/` 会话闸门后挂载；本泳道不改 server/index.mjs）。
 *
 *   const qualityGateApi = createQualityGateHandler({ runners });
 *   if (await qualityGateApi(req, res)) return;
 *
 * 非本族路径返回 false；错误一律结构化码并脱敏，不回显内部消息、栈片段或绝对路径。
 * POST /api/quality-gate/gates/:id/force-pass 与 POST /api/quality-gate/merge 恒 403。
 * HTTP 侧只用预注入 runner，绝不执行 body 注入的 runner 代码。
 */
import {
  describeQualityGateContract, fail, isPlainObject,
} from './contract.mjs';
import { createQualityGate, runQualityGate } from './model.mjs';

const FAMILY = '/api/quality-gate';
const BODY_LIMIT = 1024 * 1024;
const FORBIDDEN_CODES = new Set(['QUALITY_GATE_MERGE_FORBIDDEN']);
const CLIENT_CODES = new Set([
  'QUALITY_GATE_REQUEST_INVALID',
  'QUALITY_GATE_SESSION_INVALID',
  'QUALITY_GATE_REVIEW_INVALID',
  'QUALITY_GATE_REVIEW_DIGEST_MISMATCH',
  'QUALITY_GATE_NOT_APPROVED',
  'QUALITY_GATE_STATE_INVALID',
  'QUALITY_GATE_CHAIN_INVALID',
  'QUALITY_GATE_EVIDENCE_INVALID',
  'QUALITY_GATE_ASSERTION_DECISION_REQUIRED',
  'QUALITY_GATE_ASSERTION_WEAKENED',
  'QUALITY_GATE_STEP_UNAVAILABLE',
  'QUALITY_GATE_BODY_TOO_LARGE',
  'INVALID_REQUEST_BODY',
]);

const GATE_RE = /^\/api\/quality-gate\/gates\/([^/]+)$/;
const GATE_ACTION_RE = /^\/api\/quality-gate\/gates\/([^/]+)\/(checks|run|force-pass)$/;

function respond(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(obj));
}

function err(res, status, code) {
  respond(res, status, { error: code });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        const e = new Error('body too large');
        e.code = 'QUALITY_GATE_BODY_TOO_LARGE';
        reject(e);
        req.resume?.();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch {
        const e = new Error('invalid body');
        e.code = 'INVALID_REQUEST_BODY';
        reject(e);
      }
    });
    req.on('error', () => {
      const e = new Error('invalid body');
      e.code = 'INVALID_REQUEST_BODY';
      reject(e);
    });
  });
}

function methodGuard(req, res, expected) {
  if (req.method === expected) return false;
  err(res, 405, 'METHOD_NOT_ALLOWED');
  return true;
}

/**
 * 创建质量门 API handler。
 * @param {{runners?: object, store?: object}} options
 * @returns {(req:object, res:object) => Promise<boolean>}
 */
export function createQualityGateHandler(options = {}) {
  if (!isPlainObject(options)) {
    fail('QUALITY_GATE_REQUEST_INVALID', 'quality-gate handler options must be an object');
  }
  const { runners = {}, store = new Map() } = options;
  if (!isPlainObject(runners)) {
    fail('QUALITY_GATE_REQUEST_INVALID', 'runners must be an object');
  }
  for (const value of Object.values(runners)) {
    if (typeof value !== 'function') {
      fail('QUALITY_GATE_REQUEST_INVALID', 'each runner must be a function');
    }
  }
  if (typeof store?.get !== 'function' || typeof store?.set !== 'function') {
    fail('QUALITY_GATE_REQUEST_INVALID', 'store must provide get and set');
  }
  // Mutation anchor (M12): 500 redaction is load-bearing.
  const sendInternalError = (res) => err(res, 500, 'QUALITY_GATE_INTERNAL_ERROR');

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== FAMILY && !p.startsWith(`${FAMILY}/`)) return false;
    try {
      if (p === `${FAMILY}/contract`) {
        if (methodGuard(req, res, 'GET')) return true;
        respond(res, 200, describeQualityGateContract());
        return true;
      }
      if (p === `${FAMILY}/merge`) {
        if (methodGuard(req, res, 'POST')) return true;
        // Mutation anchor (M9b): POST /api/quality-gate/merge always returns 403.
        err(res, 403, 'QUALITY_GATE_MERGE_FORBIDDEN');
        return true;
      }
      if (p === `${FAMILY}/gates`) {
        if (methodGuard(req, res, 'POST')) return true;
        const body = await readBody(req);
        if (!isPlainObject(body)) {
          fail('QUALITY_GATE_REQUEST_INVALID', 'request body must be an object');
        }
        const gate = createQualityGate({
          session: body.session,
          review: body.review,
          assertionDecision: body.assertionDecision,
        });
        store.set(gate.gateId, gate);
        // Mutation anchor (M11): the response must never echo an absolute path.
        respond(res, 201, gate);
        return true;
      }

      const mGate = GATE_RE.exec(p);
      if (mGate) {
        if (methodGuard(req, res, 'GET')) return true;
        const gate = store.get(decodeURIComponent(mGate[1]));
        if (!gate) { err(res, 404, 'NOT_FOUND'); return true; }
        respond(res, 200, gate);
        return true;
      }

      const mAction = GATE_ACTION_RE.exec(p);
      if (mAction) {
        const [, rawId, action] = mAction;
        const id = decodeURIComponent(rawId);
        // Mutation anchor (M8b): force-pass is always 403, even for unknown gate ids.
        if (action === 'force-pass') {
          if (methodGuard(req, res, 'POST')) return true;
          err(res, 403, 'QUALITY_GATE_MERGE_FORBIDDEN');
          return true;
        }
        const gate = store.get(id);
        if (!gate) { err(res, 404, 'NOT_FOUND'); return true; }
        if (action === 'checks') {
          if (methodGuard(req, res, 'GET')) return true;
          respond(res, 200, { gateId: gate.gateId, checks: gate.checks, digest: gate.digest });
          return true;
        }
        if (methodGuard(req, res, 'POST')) return true;
        const body = await readBody(req);
        if (!isPlainObject(body)) {
          fail('QUALITY_GATE_REQUEST_INVALID', 'request body must be an object');
        }
        // Body-injected runners are never accepted: only the pre-injected runner table is used.
        const updated = runQualityGate(gate, { actor: body.actor, runners });
        store.set(id, updated);
        respond(res, 200, updated);
        return true;
      }

      err(res, 404, 'NOT_FOUND');
      return true;
    } catch (e) {
      const code = e?.code ?? '';
      if (FORBIDDEN_CODES.has(code)) { err(res, 403, code); return true; }
      if (CLIENT_CODES.has(code)) { err(res, 400, code); return true; }
      sendInternalError(res);
      return true;
    }
  };
}
