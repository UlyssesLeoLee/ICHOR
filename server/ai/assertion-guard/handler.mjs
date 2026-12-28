/**
 * ATS-416 ｜ HTTP handler（集成者在 `/api/` 会话闸门后挂载；本泳道不改 server/index.mjs）。
 *
 *   const guardApi = createAssertionGuardHandler();
 *   if (await guardApi(req, res)) return;
 *
 * 非本族路径返回 false；已写响应返回 true。错误一律结构化脱敏，
 * 不回显内部消息、栈片段或绝对路径；自动提交/自动合并入口恒 403。
 */
import { describeAssertionGuardContract, fail, isPlainObject } from './contract.mjs';
import { analyzeAssertionChanges } from './analyze.mjs';

const BODY_LIMIT = 1024 * 1024;
const CLIENT_CODES = new Set([
  'ASSERTION_GUARD_REVIEW_INVALID',
  'ASSERTION_GUARD_DIFF_INVALID',
  'ASSERTION_GUARD_EVIDENCE_INVALID',
  'ASSERTION_GUARD_BODY_TOO_LARGE',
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
        e.code = 'ASSERTION_GUARD_BODY_TOO_LARGE';
        reject(e);
        req.resume();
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

/**
 * 创建断言守卫 API handler。
 * @param {{analyzer?: Function}} options  analyzer 默认 analyzeAssertionChanges，可注入用于测试
 * @returns {(req:object, res:object) => Promise<boolean>}
 */
export function createAssertionGuardHandler(options = {}) {
  if (!isPlainObject(options)) {
    fail('ASSERTION_GUARD_REVIEW_INVALID', 'assertion-guard handler options must be an object');
  }
  const { analyzer = analyzeAssertionChanges } = options;
  if (typeof analyzer !== 'function') {
    fail('ASSERTION_GUARD_REVIEW_INVALID', 'analyzer must be a function');
  }
  // Mutation anchor (M12): internal error redaction is load-bearing.
  const sendInternalError = (res) => err(res, 500, 'ASSERTION_GUARD_INTERNAL_ERROR');

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== '/api/assertion-guard' && !p.startsWith('/api/assertion-guard/')) return false;
    try {
      if (p === '/api/assertion-guard/contract') {
        if (req.method !== 'GET') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        respond(res, 200, describeAssertionGuardContract());
        return true;
      }
      if (p === '/api/assertion-guard/auto-commit' || p === '/api/assertion-guard/auto-merge') {
        if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        // Mutation anchor (M7b/M8b): both landing routes always return 403.
        err(res, 403, 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN');
        return true;
      }
      if (p === '/api/assertion-guard/analyze') {
        if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        const body = await readBody(req);
        if (!isPlainObject(body) || !isPlainObject(body.review)) {
          err(res, 400, 'ASSERTION_GUARD_REVIEW_INVALID');
          return true;
        }
        const decision = await analyzer(body.review, {
          expectedReviewDigest: body.expectedReviewDigest,
        });
        // Mutation anchor (M11): the response must never carry an absolute path.
        respond(res, 200, decision);
        return true;
      }
      err(res, 404, 'NOT_FOUND');
      return true;
    } catch (e) {
      const code = e?.code ?? '';
      if (code === 'ASSERTION_GUARD_AUTO_MERGE_FORBIDDEN') { err(res, 403, code); return true; }
      if (CLIENT_CODES.has(code)) { err(res, 400, code); return true; }
      sendInternalError(res);
      return true;
    }
  };
}
