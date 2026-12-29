/**
 * ATS-503 ｜ 远程 Runner Agent 客户端（ai-remote-node/v1）
 *
 * 注入签名 transport（真实 HTTP 或测试夹具），完成：挑战→注册→心跳→
 * 拉取授权作业→执行（注入 executor）→签名回填结果；断线时重新挑战注册、
 * 让调度器回收租约并继续消费队列。不接受未签名或不属于本节点的作业。
 */
import { sign, signingInput, bodyHashOf, signRequest } from './enrollment.mjs';

export function createRunnerAgent({
  identity,
  tenantId,
  transport,
  actor = 'operator@corp',
  executor,
  capabilities = identity.capabilities,
  now = () => Date.now(),
  nonce = () => crypto.randomUUID().replace(/-/g, ''),
} = {}) {
  if (!identity || !transport || typeof executor !== 'function') {
    throw new TypeError('identity, transport and executor are required');
  }
  let enrolled = false;
  let disconnected = false;
  let processed = [];
  let lastError = null;

  async function signedRequest(method, path, body) {
    const headers = signRequest(identity, {
      method, path, body, timestamp: now(), nonce: nonce(),
    });
    return transport({ method, path, body, headers });
  }

  async function enroll() {
    const ch = await signedRequest('POST', '/api/remote/challenge', {
      nodeId: identity.nodeId, publicKeyJwk: identity.publicKeyJwk,
    });
    if (!ch.ok || typeof ch.json?.nonce !== 'string') {
      lastError = 'challenge_failed';
      return false;
    }
    const challengeNonce = ch.json.nonce;
    const message = `enroll\n${identity.nodeId}\n${tenantId}\n${challengeNonce}`;
    const res = await signedRequest('POST', '/api/remote/enroll', {
      nodeId: identity.nodeId,
      tenantId,
      platform: identity.platform,
      capabilities,
      publicKeyJwk: identity.publicKeyJwk,
      challengeNonce,
      signature: sign(identity.privateKey, message),
      actor,
    });
    enrolled = Boolean(res.ok && res.json?.node);
    if (!enrolled) lastError = res.json?.error || 'enroll_failed';
    return enrolled;
  }

  async function heartbeat() {
    return signedRequest('POST', `/api/remote/nodes/${identity.nodeId}/heartbeat`, {
      nodeId: identity.nodeId, status: disconnected ? 'offline' : 'online',
    });
  }

  /** One poll/execute/ack cycle. Returns the number of jobs processed. */
  async function tick() {
    if (!enrolled && !(await enroll())) return 0;
    const hb = await heartbeat();
    if (!hb.ok) {
      enrolled = false;
      lastError = 'heartbeat_failed';
      return 0;
    }
    const list = await signedRequest('GET', `/api/remote/jobs?nodeId=${encodeURIComponent(identity.nodeId)}`, undefined);
    if (!list.ok || !Array.isArray(list.json?.jobs)) {
      enrolled = false;
      lastError = 'poll_failed';
      return 0;
    }
    const authorized = list.json.jobs.filter((j) => j.tenantId === tenantId && j.nodeId === identity.nodeId);
    for (const job of authorized) {
      const lease = await signedRequest('POST', `/api/remote/jobs/${job.jobId}/lease`, {
        nodeId: identity.nodeId, jobId: job.jobId, claimedTenantId: tenantId,
      });
      if (!lease.ok || !lease.json?.job?.lease) continue;
      const leaseId = lease.json.job.lease.leaseId;
      let outcome;
      try {
        const payload = await executor(job);
        outcome = { status: 'succeeded', payload };
      } catch (e) {
        outcome = { status: 'failed', payload: { error: String(e?.message || e) } };
      }
      const res = await signedRequest('POST', `/api/remote/jobs/${job.jobId}/result`, {
        nodeId: identity.nodeId, jobId: job.jobId, leaseId,
        idempotencyKey: `${job.jobId}:${leaseId}`,
        claimedTenantId: tenantId,
        status: outcome.status,
        payload: outcome.payload,
      });
      processed.push({ jobId: job.jobId, status: outcome.status, accepted: Boolean(res.ok) });
    }
    return authorized.length;
  }

  async function reconnect() {
    disconnected = false;
    enrolled = false;
    return enroll();
  }

  return {
    enroll, heartbeat, tick, reconnect,
    get state() {
      return { nodeId: identity.nodeId, tenantId, enrolled, disconnected, processed: [...processed], lastError };
    },
    setDisconnected(value) { disconnected = Boolean(value); },
    // Expose signed input helpers for tests asserting tamper detection.
    signingInput, bodyHashOf,
  };
}
