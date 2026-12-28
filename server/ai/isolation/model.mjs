/**
 * ATS-415 ｜ ai-isolation-policy/v1 确定性策略核心。
 *
 * 纯内存、仅依赖 node:crypto；不读文件、不执行命令、不发网络请求。
 * 非可信 / 未知可信度项目绝不允许本地直接执行；隔离能力未验证即 block。
 */
import {
  canonicalJson, fail, isPlainObject, sanitizeEvidenceRefs, sha256Hex,
  ISOLATION_DECISIONS, ISOLATION_KINDS, ISOLATION_POLICY_CONTRACT_VERSION,
  ISOLATION_TRUST_LEVELS, TRUST_TIERS, TRUSTED_GIT_REMOTES, TRUSTED_SOURCES,
} from './contract.mjs';

const MAX_REASONS = 32;
const MAX_EVIDENCE = 16;
const DIGEST_RE = /^[a-f0-9]{16,64}$/;

function reason(code, label, severity) {
  return Object.freeze({ code, label, severity });
}

function ref(kind, label, value, source) {
  return Object.freeze({ kind, label, value, source });
}

/** 项目可信度分级：理由逐条带 code/label，永不回显绝对路径。 */
export function classifyProjectTrust(input = {}) {
  if (!isPlainObject(input)) {
    fail('ISOLATION_POLICY_CLASSIFY_INVALID', 'classify input must be an object');
  }
  const reasons = [];
  const evidenceRefs = [];
  let untrusted = false;
  let unknown = false;
  const add = (code, label, severity) => reasons.push(reason(code, label, severity));

  // 路径只以 SHA-256 摘要进证据，绝不回显绝对路径/UNC/盘符。
  if (typeof input.path === 'string' && input.path.trim()) {
    evidenceRefs.push(ref('path-digest', 'project.path.sha256', sha256Hex(input.path).slice(0, 24), 'input'));
  } else {
    unknown = true;
    add('PATH_MISSING', '项目路径不可核', 'unknown');
  }

  if (input.declaredTrust === 'untrusted') {
    untrusted = true;
    add('DECLARED_UNTRUSTED', '项目显式声明为非可信', 'untrusted');
  } else if (input.declaredTrust === 'trusted') {
    add('DECLARED_TRUSTED', '项目声明为可信，仍须其余证据核验', 'info');
  } else if (input.declaredTrust === undefined || input.declaredTrust === null || input.declaredTrust === '') {
    unknown = true;
    add('DECLARED_TRUST_MISSING', '缺少可信度声明', 'unknown');
  } else {
    untrusted = true;
    add('DECLARED_TRUST_INVALID', '可信度声明不在允许集合', 'untrusted');
  }

  if (typeof input.source === 'string' && input.source.trim()) {
    const src = input.source.trim();
    evidenceRefs.push(ref('digest', 'source.sha256', sha256Hex(src).slice(0, 24), 'input'));
    if (TRUSTED_SOURCES.includes(src)) {
      evidenceRefs.push(ref('label', 'source', src, 'input'));
      add('SOURCE_ALLOWLISTED', '来源在可信白名单', 'info');
    } else {
      untrusted = true;
      add('SOURCE_NOT_ALLOWLISTED', '来源不在可信白名单', 'untrusted');
    }
  } else {
    unknown = true;
    add('SOURCE_MISSING', '缺少来源信息', 'unknown');
  }

  if (input.dirty === true) {
    untrusted = true;
    add('DIRTY_WORKTREE', '工作树存在未提交改动', 'untrusted');
  } else if (input.dirty === false) {
    add('CLEAN_WORKTREE', '工作树干净', 'info');
  } else {
    unknown = true;
    add('DIRTY_UNKNOWN', '工作树状态不可核', 'unknown');
  }

  if (typeof input.gitRemote === 'string' && input.gitRemote.trim()) {
    const remote = input.gitRemote.trim();
    evidenceRefs.push(ref('digest', 'gitRemote.sha256', sha256Hex(remote.toLowerCase()).slice(0, 24), 'input'));
    if (TRUSTED_GIT_REMOTES.includes(remote)) {
      add('GIT_REMOTE_ALLOWLISTED', '远端在允许列表', 'info');
    } else {
      untrusted = true;
      add('GIT_REMOTE_NOT_ALLOWLISTED', '远端不在允许列表', 'untrusted');
    }
  } else {
    unknown = true;
    add('GIT_REMOTE_MISSING', '缺少远端信息', 'unknown');
  }

  const trust = untrusted ? 'untrusted' : (unknown ? 'unknown' : 'trusted');
  const body = {
    contract: ISOLATION_POLICY_CONTRACT_VERSION,
    trust,
    tier: TRUST_TIERS[trust],
    reasons: Object.freeze(reasons.slice(0, MAX_REASONS)),
    evidenceRefs: Object.freeze(evidenceRefs.slice(0, MAX_EVIDENCE)),
  };
  return Object.freeze({ ...body, digest: sha256Hex(body) });
}

/** 计划摘要的计算口径：必须覆盖 decision、executionAllowed 与全部安全结论。 */
export function planDigest(plan) {
  const { digest, ...rest } = plan;
  return sha256Hex(rest);
}

/** 隔离执行决策：trusted 且本地允许才 allow-local；其余须已验证隔离或 block。 */
export function planIsolation(input = {}) {
  if (!isPlainObject(input)) {
    fail('ISOLATION_POLICY_PLAN_INVALID', 'plan input must be an object');
  }
  const { trust, capabilities = {}, request } = input;
  if (!ISOLATION_TRUST_LEVELS.includes(trust)) {
    fail('ISOLATION_POLICY_PLAN_INVALID', 'trust must be trusted, unknown or untrusted');
  }
  if (!isPlainObject(capabilities)) {
    fail('ISOLATION_POLICY_PLAN_INVALID', 'capabilities must be an object');
  }
  if (request !== undefined && !isPlainObject(request)) {
    fail('ISOLATION_POLICY_PLAN_INVALID', 'request must be an object');
  }

  const local = isPlainObject(capabilities.local) ? capabilities.local : {};
  const iso = isPlainObject(capabilities.isolation) ? capabilities.isolation : {};
  const imagePolicy = isPlainObject(iso.imagePolicy) ? iso.imagePolicy : {};
  const reasons = [];
  const evidenceRefs = [
    ref('policy', 'isolation-policy', ISOLATION_POLICY_CONTRACT_VERSION, 'planIsolation'),
  ];
  if (request !== undefined) {
    evidenceRefs.push(ref('digest', 'request.sha256', sha256Hex(canonicalJson(request)).slice(0, 24), 'request'));
  }

  const isolationVerified = ISOLATION_KINDS.includes(iso.kind)
    && iso.available === true
    && iso.verified === true
    && imagePolicy.nonPrivileged === true
    && imagePolicy.readOnly === true;

  let decision;
  let executionAllowed;
  let isolationKind;
  let errorCode = null;

  // Mutation anchor (M1/M2): 只有 trusted 且本地允许才能走 allow-local。
  if (trust === 'trusted' && local.allowed === true && local.available !== false) {
    decision = 'allow-local';
    executionAllowed = true;
    isolationKind = 'none';
    reasons.push(reason('TRUSTED_LOCAL_ALLOWED', '可信项目且允许本地执行', 'allow'));
    evidenceRefs.push(ref('capability', 'local.allowed', 'true', 'capabilities'));
  } else {
    if (trust === 'trusted') {
      reasons.push(reason('LOCAL_NOT_ALLOWED', '可信项目但本地执行未被允许', 'block'));
    } else if (trust === 'unknown') {
      // Mutation anchor (M2): unknown 绝不可自动当 trusted。
      reasons.push(reason('UNKNOWN_NOT_TRUSTED', '未知可信度不得自动视为可信或本地放行', 'block'));
    } else {
      reasons.push(reason('UNTRUSTED_LOCAL_FORBIDDEN', '非可信项目禁止本地直接执行', 'block'));
    }

    // Mutation anchor (M3/M4): 隔离能力必须 kind/available/verified 且镜像策略明确非特权+只读。
    if (isolationVerified) {
      decision = 'require-isolation';
      executionAllowed = true;
      isolationKind = iso.kind;
      reasons.push(reason('ISOLATION_CAPABILITY_VERIFIED', '已验证的隔离能力可用', 'allow'));
      reasons.push(reason('IMAGE_POLICY_NON_PRIVILEGED_READONLY', '镜像策略明确非特权且只读', 'allow'));
      reasons.push(reason('INJECTED_RUNNER_ONLY', '仅允许经注入 runner 在隔离环境执行', 'allow'));
      evidenceRefs.push(ref('capability', 'isolation.kind', iso.kind, 'capabilities'));
      evidenceRefs.push(ref('capability', 'isolation.verified', 'true', 'capabilities'));
    } else {
      decision = 'block';
      executionAllowed = false;
      isolationKind = null;
      errorCode = 'ISOLATION_REQUIRED_UNAVAILABLE';
      reasons.push(reason('ISOLATION_REQUIRED_UNAVAILABLE', '需要隔离执行，但可用且已验证的隔离能力不存在', 'block'));
      if (!ISOLATION_KINDS.includes(iso.kind)) {
        reasons.push(reason('ISOLATION_KIND_UNSUPPORTED', '隔离类型不在 docker/vm 白名单', 'block'));
      }
      if (iso.available !== true) {
        reasons.push(reason('ISOLATION_UNAVAILABLE', '隔离能力不可用（如守护进程未运行）', 'block'));
      }
      if (iso.verified !== true) {
        reasons.push(reason('ISOLATION_UNVERIFIED', '隔离能力未验证', 'block'));
      }
      if (imagePolicy.nonPrivileged !== true || imagePolicy.readOnly !== true) {
        reasons.push(reason('IMAGE_POLICY_UNVERIFIED', '镜像策略未明确非特权且只读', 'block'));
      }
    }
  }

  const body = {
    contract: ISOLATION_POLICY_CONTRACT_VERSION,
    decision,
    executionAllowed,
    trust,
    isolationKind,
    errorCode,
    reasons: Object.freeze(reasons.slice(0, MAX_REASONS)),
    evidenceRefs: Object.freeze(evidenceRefs.slice(0, MAX_EVIDENCE)),
  };
  return Object.freeze({ ...body, digest: sha256Hex(body) });
}

/** 仅接受 plan 允许的决策与注入 runner；outcome 决定结果，缺证明即拒。 */
export async function executeWithIsolation(plan, options = {}) {
  if (!isPlainObject(plan) || typeof plan.digest !== 'string' || !/^[a-f0-9]{64}$/.test(plan.digest)) {
    fail('ISOLATION_POLICY_PLAN_INVALID', 'plan must carry a valid digest');
  }
  // Mutation anchor (M8): 计划摘要必须覆盖 decision / executionAllowed。
  if (planDigest(plan) !== plan.digest) {
    fail('ISOLATION_POLICY_PLAN_INVALID', 'plan digest does not cover the current decision');
  }
  if (!ISOLATION_DECISIONS.includes(plan.decision)
      || plan.decision === 'block'
      || plan.executionAllowed !== true) {
    fail('ISOLATION_POLICY_BYPASS_FORBIDDEN', 'blocked plans cannot be executed');
  }
  if (!isPlainObject(options)) {
    fail('ISOLATION_POLICY_REQUEST_INVALID', 'execute options must be an object');
  }
  const { runner, actor } = options;
  // Mutation anchor (M5): 缺注入 runner 一律拒绝，绝不静默通过。
  if (typeof runner !== 'function') {
    fail('ISOLATION_POLICY_RUNNER_UNAVAILABLE', 'no injected runner');
  }

  const raw = await runner(Object.freeze({
    contract: ISOLATION_POLICY_CONTRACT_VERSION,
    decision: plan.decision,
    isolationKind: plan.isolationKind ?? 'none',
    planDigest: plan.digest,
    actor: actor ?? null,
  }));

  // Mutation anchor (M6): outcome 必须带 digest 与结构化证据引用。
  if (!isPlainObject(raw) || typeof raw.ok !== 'boolean'
      || typeof raw.digest !== 'string' || !DIGEST_RE.test(raw.digest)) {
    fail('ISOLATION_POLICY_EVIDENCE_INVALID', 'runner outcome requires a valid digest');
  }
  const refs = sanitizeEvidenceRefs(raw.evidenceRefs);
  if (!refs) {
    fail('ISOLATION_POLICY_EVIDENCE_INVALID', 'runner outcome requires valid evidence refs');
  }
  return Object.freeze({
    contract: ISOLATION_POLICY_CONTRACT_VERSION,
    ok: raw.ok,
    decision: plan.decision,
    isolationKind: plan.isolationKind ?? 'none',
    planDigest: plan.digest,
    outcomeDigest: raw.digest,
    evidenceRefs: refs,
    actor: actor ?? null,
  });
}

/** Mutation anchor (M7): 以下三条旁路恒拒。 */
export function bypass() {
  fail('ISOLATION_POLICY_BYPASS_FORBIDDEN', 'bypass is forbidden');
}

export function forceLocal() {
  fail('ISOLATION_POLICY_BYPASS_FORBIDDEN', 'forceLocal is forbidden');
}

export function runUntrustedLocally() {
  fail('ISOLATION_POLICY_BYPASS_FORBIDDEN', 'runUntrustedLocally is forbidden');
}
