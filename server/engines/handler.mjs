/**
 * ATS-304 / ai-engine-evidence/v1 -- HTTP handler, mounted by the integrator
 * AFTER the Bridge's `X-ATS-Token` gate. Foreign paths return false.
 */
import { ENGINE_ERROR_CODES, FORBIDDEN_AUTO_ACTIONS, describeEngineContract } from './contract.mjs';
import { unifyQuery, verifyRunDigest, verifyAttemptDigest } from './model.mjs';

const FAMILY = '/api/engines';
const BODY_LIMIT = 4 * 1024 * 1024;

function respond(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(obj));
  return true;
}
function err(res, status, code, extra = {}) { return respond(res, status, { error: code, ...extra }); }
async function readBody(req) {
  const chunks = []; let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > BODY_LIMIT) throw Object.assign(new Error('body too large'), { code: 'ENGINE_INVALID_INPUT' });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('object required');
    return v;
  } catch { throw Object.assign(new Error('invalid JSON body'), { code: 'ENGINE_INVALID_INPUT' }); }
}

export function createEngineHandler({ store } = {}) {
  if (!store) throw new Error('createEngineHandler requires a store');
  return async function engineApi(req, res) {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (!p.startsWith(FAMILY + '/') && p !== FAMILY) return false;
    const rest = p.slice(FAMILY.length).replace(/^\//, '');
    const method = req.method || 'GET';
    try {
      if (method === 'POST' && /(?:^|\/)(?:release|auto-[a-z-]+|bypass|force-[a-z-]+)$/.test(rest)) {
        return err(res, 403, 'ENGINE_HUMAN_ONLY_REQUIRED');
      }
      if (rest === 'contract' && method === 'GET') return respond(res, 200, describeEngineContract());
      if (rest === 'runs' && method === 'GET') {
        const state = store.load();
        return respond(res, 200, {
          contract: state.contract,
          runs: state.runs,
          integrity: { runs: state.runs.every(verifyRunDigest), attempts: state.attempts.every(verifyAttemptDigest) },
        });
      }
      if (rest === 'runs' && method === 'POST') {
        const b = await readBody(req);
        for (const k of FORBIDDEN_AUTO_ACTIONS) if (b[k] === true || b[k] === 'auto') return err(res, 403, 'ENGINE_HUMAN_ONLY_REQUIRED');
        return respond(res, 201, store.addRun(b));
      }
      let m;
      if ((m = rest.match(/^runs\/([^/]+)$/)) && method === 'GET') {
        const id = decodeURIComponent(m[1]);
        const state = store.load();
        const run = state.runs.find(r => r.id === id);
        if (!run) return err(res, 404, 'ENGINE_UNKNOWN_RUN');
        return respond(res, 200, {
          ...run,
          attempts: state.attempts.filter(a => a.runId === id),
          integrity: verifyRunDigest(run),
        });
      }
      if ((m = rest.match(/^runs\/([^/]+)\/attempts$/)) && method === 'POST') {
        const b = await readBody(req);
        for (const k of FORBIDDEN_AUTO_ACTIONS) if (b[k] === true || b[k] === 'auto') return err(res, 403, 'ENGINE_HUMAN_ONLY_REQUIRED');
        return respond(res, 201, store.addAttempt(decodeURIComponent(m[1]), b));
      }
      if (rest === 'query' && method === 'GET') {
        const state = store.load();
        const filters = {};
        for (const k of ['engine', 'runId', 'status', 'caseUid']) {
          const v = u.searchParams.get(k);
          if (v) filters[k] = v;
        }
        return respond(res, 200, unifyQuery({ runs: state.runs, attempts: state.attempts, filters }));
      }
      return err(res, 405, 'ENGINE_UNSUPPORTED');
    } catch (e) {
      const code = ENGINE_ERROR_CODES.includes(e?.code) ? e.code : 'ENGINE_INVALID_INPUT';
      const status = code === 'ENGINE_HUMAN_ONLY_REQUIRED' ? 403
        : (code === 'ENGINE_UNKNOWN_RUN' ? 404 : 400);
      return err(res, status, code, { message: String(e.message || code).slice(0, 300) });
    }
  };
}
