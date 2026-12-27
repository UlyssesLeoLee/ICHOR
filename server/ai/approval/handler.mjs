/**
 * ATS-408 ｜ HTTP handler（集成者在 `/api/` 会话闸门后挂载；本泳道不改 server/index.mjs）。
 *
 *   const approvalApi = createApprovalLoopHandler({ runners });
 *   if (await approvalApi(req, res)) return;
 *
 * 非本族路径返回 false；错误一律结构化码并脱敏，不回显内部消息、栈片段或绝对路径。
 * POST /api/approval-loop/auto-merge 恒 403。
 */
import { describeApprovalLoopContract, fail, isPlainObject } from './contract.mjs';
import {
  approveSession, createApprovalSession, finishStep, rejectSession,
  revokeSession, startStep,
} from './model.mjs';
import { validateActor } from './events.mjs';

const FAMILY = '/api/approval-loop';
const BODY_LIMIT = 1024 * 1024;
const FORBIDDEN_CODES = new Set([
  'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN',
  'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN',
  'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN',
]);
const CLIENT_CODES = new Set([
  'APPROVAL_LOOP_REQUEST_INVALID',
  'APPROVAL_LOOP_REVIEW_INVALID',
  'APPROVAL_LOOP_APPROVER_INVALID',
  'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH',
  'APPROVAL_LOOP_NOT_APPROVED',
  'APPROVAL_LOOP_STATE_INVALID',
  'APPROVAL_LOOP_EVENT_CHAIN_INVALID',
  'APPROVAL_LOOP_EVIDENCE_INVALID',
  'APPROVAL_LOOP_STEP_UNAVAILABLE',
  'APPROVAL_LOOP_BODY_TOO_LARGE',
  'INVALID_REQUEST_BODY',
]);

const SESSION_RE = /^\/api\/approval-loop\/sessions\/([^/]+)$/;
const SESSION_ACTION_RE = /^\/api\/approval-loop\/sessions\/([^/]+)\/(events|approve|reject|revoke)$/;
const STEP_RE = /^\/api\/approval-loop\/sessions\/([^/]+)\/steps\/([^/]+)$/;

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
        e.code = 'APPROVAL_LOOP_BODY_TOO_LARGE';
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
 * 创建审批闭环 API handler。
 * @param {{runners?: object, store?: object}} options
 * @returns {(req:object, res:object) => Promise<boolean>}
 */
export function createApprovalLoopHandler(options = {}) {
  if (!isPlainObject(options)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'approval-loop handler options must be an object');
  }
  const { runners = {}, store = new Map() } = options;
  if (!isPlainObject(runners)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'runners must be an object');
  }
  for (const value of Object.values(runners)) {
    if (typeof value !== 'function') {
      fail('APPROVAL_LOOP_REQUEST_INVALID', 'each runner must be a function');
    }
  }
  if (typeof store?.get !== 'function' || typeof store?.set !== 'function') {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'store must provide get and set');
  }
  // Mutation anchor (M12): 500 redaction is load-bearing.
  const sendInternalError = (res) => err(res, 500, 'APPROVAL_LOOP_INTERNAL_ERROR');

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== FAMILY && !p.startsWith(`${FAMILY}/`)) return false;
    try {
      if (p === `${FAMILY}/contract`) {
        if (methodGuard(req, res, 'GET')) return true;
        respond(res, 200, describeApprovalLoopContract());
        return true;
      }
      if (p === `${FAMILY}/auto-merge`) {
        if (methodGuard(req, res, 'POST')) return true;
        // Mutation anchor (M9b): POST /api/approval-loop/auto-merge always returns 403.
        err(res, 403, 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN');
        return true;
      }
      if (p === `${FAMILY}/sessions`) {
        if (methodGuard(req, res, 'POST')) return true;
        const body = await readBody(req);
        if (!isPlainObject(body)) {
          fail('APPROVAL_LOOP_REQUEST_INVALID', 'request body must be an object');
        }
        const session = createApprovalSession({
          review: body.review, approvers: body.approvers, producedBy: body.producedBy,
        });
        store.set(session.sessionId, session);
        // Mutation anchor (M11): the response must never echo an absolute path.
        respond(res, 201, session);
        return true;
      }

      const mSession = SESSION_RE.exec(p);
      if (mSession) {
        if (methodGuard(req, res, 'GET')) return true;
        const session = store.get(decodeURIComponent(mSession[1]));
        if (!session) { err(res, 404, 'NOT_FOUND'); return true; }
        respond(res, 200, session);
        return true;
      }

      const mAction = SESSION_ACTION_RE.exec(p);
      if (mAction) {
        const [, rawId, action] = mAction;
        const id = decodeURIComponent(rawId);
        const session = store.get(id);
        if (!session) { err(res, 404, 'NOT_FOUND'); return true; }
        if (action === 'events') {
          if (methodGuard(req, res, 'GET')) return true;
          respond(res, 200, {
            sessionId: session.sessionId,
            events: session.events,
            digest: session.digest,
          });
          return true;
        }
        if (methodGuard(req, res, 'POST')) return true;
        const body = await readBody(req);
        if (!isPlainObject(body)) {
          fail('APPROVAL_LOOP_REQUEST_INVALID', 'request body must be an object');
        }
        let updated;
        if (action === 'approve') {
          updated = approveSession(session, {
            approver: body.approver, reviewDigest: body.reviewDigest, reason: body.reason,
          });
        } else if (action === 'reject') {
          updated = rejectSession(session, { approver: body.approver, reason: body.reason });
        } else {
          updated = revokeSession(session, { approver: body.approver, reason: body.reason });
        }
        store.set(id, updated);
        respond(res, 200, updated);
        return true;
      }

      const mStep = STEP_RE.exec(p);
      if (mStep) {
        if (methodGuard(req, res, 'POST')) return true;
        const [, rawId, step] = mStep;
        const id = decodeURIComponent(rawId);
        const session = store.get(id);
        if (!session) { err(res, 404, 'NOT_FOUND'); return true; }
        const body = await readBody(req);
        if (!isPlainObject(body)) {
          fail('APPROVAL_LOOP_REQUEST_INVALID', 'request body must be an object');
        }
        const actor = validateActor(body.actor);
        // Validate state/approval first via startStep, but only commit the
        // step-started event once a real runner exists: a 400 refusal must
        // never leave the session stuck in a running state.
        const started = startStep(session, { step, actor });
        const runner = runners[step];
        if (typeof runner !== 'function') {
          // 无静默通过：缺执行器时拒绝该步骤，绝不记为通过，也不改变会话状态。
          fail('APPROVAL_LOOP_STEP_UNAVAILABLE', `no runner injected for step ${step}`);
        }
        store.set(id, started);
        const raw = await runner({
          sessionId: started.sessionId,
          step,
          actor,
          reviewDigest: started.reviewDigest,
          state: started.state,
        });
        const outcome = raw?.ok === true ? 'passed' : 'failed';
        const finished = finishStep(started, {
          step,
          actor,
          outcome,
          summary: raw?.summary,
          evidenceRefs: raw?.evidenceRefs,
          checks: raw?.checks,
        });
        store.set(id, finished);
        respond(res, 200, finished);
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
