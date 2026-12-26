/**
 * ATS-407 ｜ HTTP handler（集成者在 `/api/` 会话闸门后挂载；本泳道不改 server/index.mjs）。
 *
 *   const reviewApi = createDiffReviewHandler();
 *   if (await reviewApi(req, res)) return;
 *
 * 非本族路径返回 false；已写响应返回 true。错误一律结构化码并脱敏，
 * 不回显内部消息、栈片段或绝对路径。POST /api/diff-review/adopt 恒 403。
 */
import { describeDiffReviewContract, fail, isPlainObject } from './contract.mjs';
import { buildDiffReview } from './model.mjs';

const BODY_LIMIT = 1024 * 1024;
const CLIENT_CODES = new Set([
  'DIFF_REVIEW_REQUEST_INVALID',
  'DIFF_REVIEW_DIFF_INVALID',
  'DIFF_REVIEW_EVIDENCE_INVALID',
  'DIFF_REVIEW_BODY_TOO_LARGE',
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
        e.code = 'DIFF_REVIEW_BODY_TOO_LARGE';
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
 * 创建 diff-review API handler。
 * @param {{builder?: Function}} options  builder 默认 buildDiffReview，可注入用于测试
 * @returns {(req:object, res:object) => Promise<boolean>}
 */
export function createDiffReviewHandler(options = {}) {
  if (!isPlainObject(options)) {
    fail('DIFF_REVIEW_REQUEST_INVALID', 'diff-review handler options must be an object');
  }
  const { builder = buildDiffReview } = options;
  if (typeof builder !== 'function') {
    fail('DIFF_REVIEW_REQUEST_INVALID', 'builder must be a function');
  }
  // Mutation anchor (M10): error redaction is load-bearing.
  const sendInternalError = (res) => err(res, 500, 'DIFF_REVIEW_INTERNAL_ERROR');

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== '/api/diff-review' && !p.startsWith('/api/diff-review/')) return false;
    try {
      if (p === '/api/diff-review/contract') {
        if (req.method !== 'GET') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        respond(res, 200, describeDiffReviewContract());
        return true;
      }
      if (p === '/api/diff-review/adopt') {
        if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        // Mutation anchor (M8b): POST /api/diff-review/adopt always returns 403.
        err(res, 403, 'DIFF_REVIEW_ADOPTION_FORBIDDEN');
        return true;
      }
      if (p === '/api/diff-review/review') {
        if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        const body = await readBody(req);
        if (!isPlainObject(body) || !isPlainObject(body.worktreeResult)) {
          err(res, 400, 'DIFF_REVIEW_REQUEST_INVALID');
          return true;
        }
        const review = await builder({ worktreeResult: body.worktreeResult, tests: body.tests });
        // Mutation anchor (M9): the response must never carry an absolute path.
        respond(res, 200, review);
        return true;
      }
      err(res, 404, 'NOT_FOUND');
      return true;
    } catch (e) {
      const code = e?.code ?? '';
      if (code === 'DIFF_REVIEW_ADOPTION_FORBIDDEN') { err(res, 403, code); return true; }
      if (CLIENT_CODES.has(code)) { err(res, 400, code); return true; }
      sendInternalError(res);
      return true;
    }
  };
}
