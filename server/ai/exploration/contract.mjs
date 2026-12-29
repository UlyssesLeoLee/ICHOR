/**
 * ATS-514 ｜ AI 自主探索试点纯核心（ai-exploration-poc/v1）
 *
 * 范围与时间双预算下的候选用例探索：模型只产出 proposal，不写仓库、不合入
 * 基线；所有候选必须经人工署名与显式确认令牌才能进入「已确认」状态。禁用
 * autoCommit/autoMerge/release/bypass；预算耗尽立即停止并如实记录。
 */
import crypto from 'node:crypto';

const AI_ACTOR = /^(?:ai:|auto:|bot:|system:auto)/i;
const FORBIDDEN = ['autoCommit', 'autoMerge', 'release', 'bypass'];

export const canonicalJson = (v) => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(',')}}`;
};
const sha = (v) => crypto.createHash('sha256').update(canonicalJson(v), 'utf8').digest('hex');
const fail = (code, reason) => {
  const e = new Error(`${code}: ${reason}`);
  e.code = code;
  throw e;
};

/** Contain a candidate target within the declared scope roots. */
export function inScope(target, roots = []) {
  if (typeof target !== 'string' || !target || target.includes('..') || target.includes('\\')) return false;
  return roots.some((r) => target.startsWith(r.endsWith('/') ? r : `${r}/`));
}

export function createExplorationAgent({
  model,
  now = () => Date.now(),
  newProposalId = () => `prop_${crypto.randomBytes(10).toString('hex')}`,
} = {}) {
  if (!model || typeof model.propose !== 'function') throw new TypeError('model.propose is required');
  const proposals = new Map();
  const events = [];

  function record(event) { events.push({ at: now(), ...event }); }

  async function explore({ scope = [], timeBudgetMs = 30_000, maxCandidates = 10, actor } = {}) {
    if (typeof actor !== 'string' || !actor || AI_ACTOR.test(actor)) fail('REMOTE_POLICY_REJECTED', 'human_actor_required');
    if (!Array.isArray(scope) || !scope.length) fail('REMOTE_POLICY_REJECTED', 'scope_required');
    if (!(timeBudgetMs > 0) || !(maxCandidates > 0)) fail('REMOTE_POLICY_REJECTED', 'invalid_budget');
    const deadline = now() + timeBudgetMs;
    const raw = await model.propose({ scope, maxCandidates, deadline });
    if (!Array.isArray(raw)) fail('REMOTE_POLICY_REJECTED', 'model_must_return_candidates');
    const accepted = [];
    const rejected = [];
    for (const candidate of raw.slice(0, maxCandidates)) {
      if (now() > deadline) { record({ action: 'exploration.budget_exhausted', actor }); break; }
      const target = candidate && candidate.target;
      const script = candidate && candidate.script;
      if (!inScope(target, scope)) { rejected.push({ target, reason: 'scope_violation' }); continue; }
      if (typeof script !== 'string' || !script.trim() || FORBIDDEN.some((k) => script.includes(k))) {
        rejected.push({ target, reason: 'forbidden_action_or_empty_script' });
        continue;
      }
      const body = { target, script, rationale: candidate.rationale || '', actor };
      const proposal = {
        proposalId: newProposalId(), target, script, rationale: body.rationale,
        digest: sha(body), status: 'pending_human_confirmation',
        createdAt: now(), createdBy: actor, confirmedBy: null, confirmToken: null,
        baselineUpdated: false,
      };
      proposals.set(proposal.proposalId, proposal);
      accepted.push(proposal);
      record({ action: 'exploration.proposal', actor, proposalId: proposal.proposalId, digest: proposal.digest });
    }
    return {
      ok: true, actor, scope, timeBudgetMs, maxCandidates,
      proposals: accepted, rejected, budgetExhausted: now() > deadline,
    };
  }

  function confirmProposal({ proposalId, actor, confirmToken } = {}) {
    const proposal = proposals.get(proposalId);
    if (!proposal) fail('REMOTE_RESOURCE_NOT_FOUND', 'proposal_not_found');
    if (typeof actor !== 'string' || !actor || AI_ACTOR.test(actor)) fail('REMOTE_POLICY_REJECTED', 'human_actor_required');
    if (confirmToken !== `confirm:${proposalId}:${actor}`) fail('REMOTE_POLICY_REJECTED', 'confirm_token_required');
    const confirmed = { ...proposal, status: 'confirmed', confirmedBy: actor, confirmedAt: now(), baselineUpdated: false };
    proposals.set(proposalId, confirmed);
    record({ action: 'exploration.confirmed', actor, proposalId, digest: proposal.digest });
    // The candidate script is NEVER applied to the Git baseline by this core.
    return { ok: true, proposal: confirmed, requiresManualBaselineCommit: true };
  }

  return {
    explore, confirmProposal,
    get proposals() { return [...proposals.values()]; },
    get events() { return [...events]; },
    get contract() {
      return Object.freeze({ contract: 'ai-exploration-poc/v1', autoCommit: false, autoMerge: false, baselineAutowrite: false });
    },
  };
}
