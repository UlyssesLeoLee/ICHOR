/**
 * ATS-505 ｜ GitHub Actions 调用与状态回填（ai-ci-adapter/v1）
 *
 * 纯核心（仅 node:crypto）：提交 SHA 双向追踪（jobId ↔ commit ↔ runId）、
 * 幂等派发与重复 webhook 安全去重、GitHub `X-Hub-Signature-256` 验签与时间
 * 窗口、外来 URL 默认拒绝（只放行注入的允许主机）；HTTP 由 transport 注入，
 * 不持有真实仓库 token、不读取本地路径、不硬编码端口。
 */
import crypto from 'node:crypto';

const SHA40 = /^[0-9a-f]{40}$/;
const IDENT = /^[A-Za-z0-9._-]{1,100}$/;
const DEFAULT_HOSTS = Object.freeze(['api.github.com']);
const TOLERANCE_MS = 300_000;
const AI_ACTOR = /^(?:ai:|auto:|bot:|system:auto)/i;

export function canonicalJson(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

const hmac = (secret, raw) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('hex');
const equal = (a, b) => {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function fail(code, reason) {
  const e = new Error(`${code}: ${reason}`);
  e.code = code;
  throw e;
}

export function createCiAdapter({
  transport,
  secret,
  allowedHosts = DEFAULT_HOSTS,
  now = () => Date.now(),
  deliveries = new Map(),
  dispatches = new Map(),
  jobsBySha = new Map(),
  runsById = new Map(),
} = {}) {
  if (typeof transport !== 'function') throw new TypeError('transport is required');
  if (typeof secret !== 'string' || secret.length < 16) throw new TypeError('webhook secret must be >= 16 chars');
  const hosts = new Set(allowedHosts);

  function assertUrl(url) {
    let parsed;
    try { parsed = new URL(url); } catch { fail('REMOTE_POLICY_REJECTED', 'invalid_target_url'); }
    if (parsed.protocol !== 'https:' || !hosts.has(parsed.hostname)) {
      fail('REMOTE_POLICY_REJECTED', 'host_not_allowlisted');
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      fail('REMOTE_POLICY_REJECTED', 'unexpected_url_component');
    }
    return parsed.toString();
  }

  async function dispatch({
    owner, repo, workflowId, sha, jobId, actor, idempotencyKey,
  } = {}) {
    if (!IDENT.test(owner || '') || !IDENT.test(repo || '') || !IDENT.test(workflowId || '')) {
      fail('REMOTE_POLICY_REJECTED', 'invalid_repository_identifiers');
    }
    if (!SHA40.test(sha || '')) fail('REMOTE_GIT_SHA_INVALID', 'exact_commit_sha_required');
    if (typeof jobId !== 'string' || !/^job_[0-9a-f-]{36}$/.test(jobId)) fail('REMOTE_POLICY_REJECTED', 'invalid_job_id');
    if (typeof actor !== 'string' || !actor || AI_ACTOR.test(actor)) fail('REMOTE_POLICY_REJECTED', 'human_actor_required');
    const key = `${owner}/${repo}:${workflowId}:${sha}:${jobId}:${idempotencyKey || ''}`;
    const cached = dispatches.get(key);
    if (cached) return { ok: true, replayed: true, dispatch: cached };
    const url = assertUrl(`https://${[...hosts][0]}/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(workflowId)}/dispatches`);
    const body = { ref: sha, inputs: { job_id: jobId, idempotency_key: idempotencyKey || key } };
    const res = await transport({ method: 'POST', url, body, jobId, sha });
    if (!res || res.status !== 204 && res.status !== 200 && res.status !== 202) {
      fail('REMOTE_RUNNER_UNREACHABLE', 'dispatch_rejected');
    }
    const record = {
      key, owner, repo, workflowId, sha, jobId, actor, dispatchedAt: now(),
      status: 'queued', runId: null, conclusion: null, idempotencyKey: body.inputs.idempotency_key,
    };
    dispatches.set(key, record);
    jobsBySha.set(`${jobId}:${sha}`, record);
    return { ok: true, replayed: false, dispatch: record };
  }

  function statusFromEvent(event) {
    const status = String(event.status || '');
    const conclusion = event.conclusion || null;
    if (status === 'completed') return conclusion === 'success' ? 'succeeded' : 'failed';
    if (status === 'in_progress' || status === 'in_progress_failed') return 'running';
    if (status === 'queued' || status === 'requested' || status === 'waiting') return 'queued';
    return null;
  }

  /** Verify and apply one GitHub workflow_run webhook with safe idempotence. */
  function handleWebhook({ headers = {}, rawBody } = {}) {
    if (typeof rawBody !== 'string' || rawBody.length > 1_000_000) fail('REMOTE_PAYLOAD_TOO_LARGE', 'body_limit');
    const ts = Number(headers['x-github-event-timestamp'] || headers['x-ats-timestamp'] || now());
    if (!Number.isFinite(ts) || Math.abs(now() - ts) > TOLERANCE_MS) fail('REMOTE_POLICY_REJECTED', 'stale_timestamp');
    const signature = headers['x-hub-signature-256'];
    const expected = hmac(secret, `${ts}.${rawBody}`);
    if (!equal(signature, expected)) fail('REMOTE_POLICY_REJECTED', 'invalid_signature');
    const delivery = headers['x-github-delivery'];
    if (typeof delivery !== 'string' || !/^[A-Za-z0-9_-]{16,80}$/.test(delivery)) fail('REMOTE_POLICY_REJECTED', 'invalid_delivery_id');
    if (deliveries.has(delivery)) return { ok: true, replayed: true, ignored: true, delivery };
    let payload;
    try { payload = JSON.parse(rawBody); } catch { fail('REMOTE_POLICY_REJECTED', 'invalid_json'); }
    if (headers['x-github-event'] && headers['x-github-event'] !== 'workflow_run') {
      fail('REMOTE_POLICY_REJECTED', 'unexpected_event_type');
    }
    const run = payload.workflow_run;
    if (!run || typeof run !== 'object' || !SHA40.test(run.head_sha || '')) {
      fail('REMOTE_GIT_SHA_INVALID', 'missing_head_sha');
    }
    const runId = run.id === undefined || run.id === null ? null : String(run.id);
    const state = statusFromEvent(run);
    if (!state) fail('REMOTE_POLICY_REJECTED', 'unsupported_run_status');
    // Correlate by exact commit SHA and optional runId; a runId is bound only
    // once so a later webhook cannot silently rebind it to another job.
    const candidates = [...jobsBySha.values()].filter((d) => d.sha === run.head_sha
      && (d.runId === null || d.runId === runId));
    deliveries.set(delivery, { at: now(), runId, sha: run.head_sha, state });
    if (candidates.length === 0) return { ok: true, replayed: false, ignored: true, delivery, state };
    const updated = candidates.map((d) => {
      d.status = state;
      d.conclusion = run.conclusion || null;
      if (runId) {
        d.runId = runId;
        runsById.set(runId, d);
      }
      return { jobId: d.jobId, sha: d.sha, runId: d.runId, status: d.status, conclusion: d.conclusion };
    });
    return { ok: true, replayed: false, ignored: false, delivery, state, jobs: updated };
  }

  return {
    dispatch, handleWebhook, assertUrl,
    statusOf: (jobId, sha) => sha ? jobsBySha.get(`${jobId}:${sha}`) || null
      : [...jobsBySha.values()].find((d) => d.jobId === jobId) || null,
    runOf: (runId) => runsById.get(String(runId)) || null,
    deliveries, dispatches, jobsBySha, runsById,
  };
}
