/**
 * ATS-415 ｜ HTTP handler（集成者在 `/api/` 会话闸门后挂载；本泳道不改 server/index.mjs）。
 *
 *   const isolationApi = createIsolationPolicyHandler({ probe, runners });
 *   if (await isolationApi(req, res)) return;
 *
 * 非本族路径返回 false；400/403/404/405/500 一律结构化脱敏，body 上限 1MB。
 * POST /api/isolation/bypass 与 /api/isolation/force-local 恒 403。
 * 核心仅依赖 node:crypto，_probe/runners 由调用方注入。
 */
import {
  describeIsolationPolicyContract, fail, isPlainObject, redactJson,
  ISOLATION_BODY_LIMIT,
} from './contract.mjs';
import {
  classifyProjectTrust, executeWithIsolation, planIsolation,
} from './model.mjs';

const FAMILY = '/api/isolation';
const FORBIDDEN_CODES = new Set(['ISOLATION_POLICY_BYPASS_FORBIDDEN', 'ISOLATION_REQUIRED_UNAVAILABLE']);
const CLIENT_CODES = new Set([
  'ISOLATION_POLICY_REQUEST_INVALID',
  'ISOLATION_POLICY_CLASSIFY_INVALID',
  'ISOLATION_POLICY_PLAN_INVALID',
  'ISOLATION_POLICY_RUNNER_UNAVAILABLE',
  'ISOLATION_POLICY_EVIDENCE_INVALID',
  'ISOLATION_POLICY_BODY_TOO_LARGE',
  'INVALID_REQUEST_BODY',
]);

function respond(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  // Mutation anchor (M9): 响应脱敏是安全不变量。
  res.end(redactJson(JSON.stringify(obj)));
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
      if (size > ISOLATION_BODY_LIMIT) {
        const e = new Error('body too large');
        e.code = 'ISOLATION_POLICY_BODY_TOO_LARGE';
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

async function resolveCapabilities(probe) {
  if (typeof probe === 'function') return await probe();
  if (isPlainObject(probe)) {
    if (typeof probe.getCapabilities === 'function') return await probe.getCapabilities();
    return isPlainObject(probe.capabilities) ? probe.capabilities : probe;
  }
  return {};
}

/**
 * 创建隔离策略 API handler。
 * @param {{probe?: Function|object, runners?: Record<string, Function>}} options
 * @returns {(req:object, res:object) => Promise<boolean>}
 */
export function createIsolationPolicyHandler(options = {}) {
  if (!isPlainObject(options)) {
    fail('ISOLATION_POLICY_REQUEST_INVALID', 'isolation handler options must be an object');
  }
  const { probe = null, runners = {} } = options;
  if (!isPlainObject(runners)) {
    fail('ISOLATION_POLICY_REQUEST_INVALID', 'runners must be an object');
  }
  for (const value of Object.values(runners)) {
    if (typeof value !== 'function') {
      fail('ISOLATION_POLICY_REQUEST_INVALID', 'each runner must be a function');
    }
  }
  // Mutation anchor (M10): 500 脱敏是安全不变量。
  const sendInternalError = (res) => err(res, 500, 'ISOLATION_POLICY_INTERNAL_ERROR');

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== FAMILY && !p.startsWith(`${FAMILY}/`)) return false;
    try {
      if (p === `${FAMILY}/contract`) {
        if (methodGuard(req, res, 'GET')) return true;
        respond(res, 200, describeIsolationPolicyContract());
        return true;
      }
      if (p === `${FAMILY}/classify`) {
        if (methodGuard(req, res, 'POST')) return true;
        const body = await readBody(req);
        if (!isPlainObject(body)) { err(res, 400, 'ISOLATION_POLICY_CLASSIFY_INVALID'); return true; }
        respond(res, 200, classifyProjectTrust(body));
        return true;
      }
      if (p === `${FAMILY}/plan`) {
        if (methodGuard(req, res, 'POST')) return true;
        const body = await readBody(req);
        if (!isPlainObject(body)) { err(res, 400, 'ISOLATION_POLICY_PLAN_INVALID'); return true; }
        const trust = body.trust ?? classifyProjectTrust(body).trust;
        const capabilities = body.capabilities ?? await resolveCapabilities(probe);
        respond(res, 200, planIsolation({ trust, capabilities, request: body.request }));
        return true;
      }
      if (p === `${FAMILY}/execute`) {
        if (methodGuard(req, res, 'POST')) return true;
        const body = await readBody(req);
        if (!isPlainObject(body)) { err(res, 400, 'ISOLATION_POLICY_REQUEST_INVALID'); return true; }
        let plan = body.plan;
        if (plan === undefined) {
          const trust = body.trust ?? classifyProjectTrust(body).trust;
          const capabilities = body.capabilities ?? await resolveCapabilities(probe);
          plan = planIsolation({ trust, capabilities, request: body.request });
        }
        if (!isPlainObject(plan) || plan.decision === 'block' || plan.executionAllowed !== true) {
          err(res, 403, 'ISOLATION_REQUIRED_UNAVAILABLE');
          return true;
        }
        const runner = runners?.[plan.isolationKind] ?? runners?.default;
        if (typeof runner !== 'function') {
          fail('ISOLATION_POLICY_RUNNER_UNAVAILABLE', 'no injected runner for this isolation kind');
        }
        const outcome = await executeWithIsolation(plan, { runner, actor: body.actor });
        respond(res, 200, outcome);
        return true;
      }
      if (p === `${FAMILY}/bypass` || p === `${FAMILY}/force-local`) {
        if (methodGuard(req, res, 'POST')) return true;
        err(res, 403, 'ISOLATION_POLICY_BYPASS_FORBIDDEN');
        return true;
      }
      err(res, 404, 'NOT_FOUND');
      return true;
    } catch (e) {
      const code = e?.code ?? '';
      if (FORBIDDEN_CODES.has(code)) { err(res, 403, code); return true; }
      if (CLIENT_CODES.has(code)) { err(res, 400, code); return true; }
      sendInternalError(res, e);
      return true;
    }
  };
}
