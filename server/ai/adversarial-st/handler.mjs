/**
 * ATS-417 ｜ HTTP handler（集成者在 `/api/` 会话闸门后挂载；本泳道不改 server/index.mjs）。
 *
 *   const adversarialApi = createAdversarialStHandler();
 *   if (await adversarialApi(req, res)) return;
 *
 * 非本族路径返回 false；错误一律结构化码并脱敏，不回显内部消息、栈片段或绝对路径。
 * POST /api/adversarial-st/release 恒 403 ADVERSARIAL_ST_RELEASE_FORBIDDEN（发布由人工评审）。
 */
import {
  ADVERSARIAL_ST_ERROR_CODES,
  ADVERSARIAL_ST_RELEASE_FORBIDDEN,
  describeAdversarialStContract,
  fail,
  isPlainObject,
} from './contract.mjs';
import { ADVERSARIAL_SCENARIOS } from './scenarios.mjs';
import { buildAdversarialReport } from './evaluate.mjs';

const FAMILY = '/api/adversarial-st';
const BODY_LIMIT = 1024 * 1024;
const CLIENT_CODES = new Set([
  'ADVERSARIAL_ST_REQUEST_INVALID',
  'ADVERSARIAL_ST_SCENARIO_INVALID',
  'ADVERSARIAL_ST_EVALUATION_INVALID',
  'ADVERSARIAL_ST_EVIDENCE_INVALID',
  'ADVERSARIAL_ST_RTM_INVALID',
  'ADVERSARIAL_ST_BODY_TOO_LARGE',
  'INVALID_REQUEST_BODY',
]);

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
        e.code = 'ADVERSARIAL_ST_BODY_TOO_LARGE';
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
 * 创建对抗式 ST API handler。
 * @param {{reportBuilder?: Function}} options reportBuilder 默认 buildAdversarialReport，可注入测试
 * @returns {(req: object, res: object) => Promise<boolean>}
 */
export function createAdversarialStHandler(options = {}) {
  if (!isPlainObject(options)) {
    fail('ADVERSARIAL_ST_REQUEST_INVALID', 'adversarial-st handler options must be an object');
  }
  const { reportBuilder = buildAdversarialReport } = options;
  if (typeof reportBuilder !== 'function') {
    fail('ADVERSARIAL_ST_REQUEST_INVALID', 'reportBuilder must be a function');
  }
  // Mutation anchor (M9): 500 redaction is load-bearing.
  const sendInternalError = (res) => err(res, 500, 'ADVERSARIAL_ST_INTERNAL_ERROR');

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== FAMILY && !p.startsWith(`${FAMILY}/`)) return false;
    try {
      if (p === `${FAMILY}/contract`) {
        if (methodGuard(req, res, 'GET')) return true;
        respond(res, 200, describeAdversarialStContract());
        return true;
      }
      if (p === `${FAMILY}/scenarios`) {
        if (methodGuard(req, res, 'GET')) return true;
        respond(res, 200, {
          contract: describeAdversarialStContract().contract,
          count: ADVERSARIAL_SCENARIOS.length,
          scenarios: ADVERSARIAL_SCENARIOS,
        });
        return true;
      }
      if (p === `${FAMILY}/release`) {
        if (methodGuard(req, res, 'POST')) return true;
        // Mutation anchor (M7): release is always forbidden; humans decide.
        err(res, 403, 'ADVERSARIAL_ST_RELEASE_FORBIDDEN');
        return true;
      }
      if (p === `${FAMILY}/evaluate`) {
        if (methodGuard(req, res, 'POST')) return true;
        const body = await readBody(req);
        if (!isPlainObject(body) || !Array.isArray(body.results) || !Array.isArray(body.rtmRows)) {
          err(res, 400, 'ADVERSARIAL_ST_REQUEST_INVALID');
          return true;
        }
        const report = reportBuilder(body.results, body.rtmRows);
        // Mutation anchor (M8): the response must never echo an absolute path.
        respond(res, 200, report);
        return true;
      }
      err(res, 404, 'NOT_FOUND');
      return true;
    } catch (e) {
      const code = e?.code ?? '';
      if (code === ADVERSARIAL_ST_RELEASE_FORBIDDEN) { err(res, 403, code); return true; }
      if (CLIENT_CODES.has(code)) { err(res, 400, code); return true; }
      sendInternalError(res, e);
      return true;
    }
  };
}

export { ADVERSARIAL_ST_ERROR_CODES };
