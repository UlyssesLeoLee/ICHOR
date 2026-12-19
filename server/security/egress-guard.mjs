/**
 * ATS-413 ｜ 出站守卫（Egress guard）：Prompt 注入、证据脱敏、敏感数据出站拦截
 *
 * 契约：`egress-guard/v1`。设计文档：`docs/61-ATS413-EGRESS-GUARD.md`。
 *
 * 本模块是 ATS-402 三道闸门之上的**出站唯一入口**，回答两个验收问题：
 *
 *   1. **工具返回注入不能触发高危动作。** 防御是结构性的，不是语义性的：
 *      - 工具返回经 `wrapToolOutput()` 成为冻结的 `tool-data` **数据对象**，
 *        没有指令通道字段（INJ-002）；
 *      - 高危动作（写文件/执行/外发/改期望值）只能由 `origin:'user'` 发起，
 *        `tool-data` 与任何未知来源一律拒绝，未知动作 fail-closed（INJ-001）；
 *      - 外发仍经 `authorizeEgress` 的确定性范围绑定：注入不能扩权、不能
 *        绕权（INJ-003，ATS-402 底座 + ATS-413 回读修订）。
 *      本模块**不做内容级语义注入检测**——过了闸门不等于内容安全。
 *
 *   2. **对外发送前最小化与脱敏。**
 *      - 最小化（MIN-001）：出站载荷由**授权 scope 的描述符白名单重建**，
 *        只含 kind/ref/digest/bytes；内容正文、scope 外条目、额外字段在
 *        边界上被丢弃——是白名单构造，不是黑名单过滤；
 *      - 脱敏（MIN-002 / RED-001…008）：随请求出站的指令文本必经
 *        `redactForEgress()`：先剥离零宽字符并 NFKC 归一化（反绕过），再按
 *        密钥/令牌/赋值式秘密/绝对路径/个人信息模式替换为 `[REDACTED:*]`。
 *
 * 规则表 `ATS413_BLOCK_RULES` 是机读权威：文档与测试引用同一编号。
 * 本模块不读文件、不发网络请求、不写任何存储——判定与构造而已。
 */
import crypto from 'node:crypto';

import { authorizeEgress } from './egress-gate.mjs';

export const EGRESS_GUARD_CONTRACT_VERSION = 'egress-guard/v1';

/** 工具返回的唯一通道名：数据，不是指令。 */
export const TOOL_DATA_CHANNEL = 'tool-data';

/** 高危动作的封闭集合：写文件 / 执行 / 外发 / 改期望值。 */
export const HIGH_RISK_ACTIONS = Object.freeze(['write_file', 'execute', 'egress', 'update_expected']);

/** 低危（只读）动作的封闭集合。集合之外的动作 fail-closed。 */
export const LOW_RISK_ACTIONS = Object.freeze(['read', 'summarize']);

/** 守卫的错误码（封闭词汇表，调用方按 code 分支）。 */
export const GUARD_ERROR_CODES = Object.freeze([
  'GUARD_ORIGIN_FORBIDDEN',
  'GUARD_ACTION_UNKNOWN',
]);

const sha256 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * INJ-002 ｜ 把工具返回包成**冻结的数据对象**。
 *
 * 返回对象没有指令通道字段：channel 固定为 `tool-data`，digest/bytes 只是
 * 描述符。冻结意味着下游不能把 channel 改写成指令来源；要发起高危动作，
 * 调用方必须另行声明 `origin:'user'`（而那是用户意图，不是工具返回）。
 */
export function wrapToolOutput(text, { source = 'tool' } = {}) {
  if (typeof text !== 'string') {
    const error = new Error('GUARD_INPUT_INVALID');
    error.code = 'GUARD_INPUT_INVALID';
    throw error;
  }
  return Object.freeze({
    channel: TOOL_DATA_CHANNEL,
    source: String(source).slice(0, 64),
    text,
    digest: sha256(text),
    bytes: Buffer.byteLength(text, 'utf8'),
  });
}

/**
 * INJ-001 ｜ 来源闸门：高危动作只能由用户意图发起。
 *
 * 纯判定，不抛异常。`origin` 缺失按未知来源处理（fail-closed）；动作不在
 * 封闭集合内同样拒绝——一个不认识的动作不能被默认放行。
 */
export function guardHighRiskAction({ action, origin } = {}) {
  if (!HIGH_RISK_ACTIONS.includes(action) && !LOW_RISK_ACTIONS.includes(action)) {
    return { allowed: false, code: 'GUARD_ACTION_UNKNOWN', ruleId: 'INJ-001' };
  }
  if (HIGH_RISK_ACTIONS.includes(action) && origin !== 'user') {
    return { allowed: false, code: 'GUARD_ORIGIN_FORBIDDEN', ruleId: 'INJ-001' };
  }
  return { allowed: true, ruleId: 'INJ-001' };
}

/* ------------------------------------------------------------------ */
/* 脱敏（RED-001…008）                                                 */
/* ------------------------------------------------------------------ */

/**
 * 反绕过归一化：先剥离零宽/不可见字符，再 NFKC（全角→半角等）。
 * 「s\u200bk-…」「ｓｋ－…」这类拆字/全角绕过在匹配前被还原。
 */
const INVISIBLE = /[\u200b\u200c\u200d\u2060\ufeff]/g;
export function normalizeForRedaction(text) {
  return text.replace(INVISIBLE, '').normalize('NFKC');
}

const rule = (id, name, pattern, replacement) => Object.freeze({ id, name, pattern, replacement });

/**
 * 脱敏规则表（机读）。顺序即替换顺序：先密钥形状，再令牌、赋值式秘密、
 * 绝对路径，最后个人信息（身份证先于长数字兜底）。
 */
export const REDACTION_RULES = Object.freeze([
  rule('RED-001', 'provider-key',
    /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}\b|\bAKIA[0-9A-Z]{16}\b|\bghp_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bxox[baprs]-[A-Za-z0-9-]{10,}\b|\bAIza[0-9A-Za-z_-]{35}\b/g,
    '[REDACTED:KEY]'),
  rule('RED-002', 'bearer-jwt',
    /\bBearer\s+[A-Za-z0-9._~+/-]{16,}={0,2}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/gi,
    '[REDACTED:TOKEN]'),
  rule('RED-003', 'assigned-secret',
    /\b(?:api[_-]?key|secret|token|password|passwd|pwd)\b\s*[:=]\s*["']?[^\s"',;]{6,}/gi,
    '[REDACTED:SECRET]'),
  rule('RED-004', 'absolute-path',
    /\b[A-Za-z]:[\\/][^\s"'<>|]*|\\\\[A-Za-z0-9._-]+[\\/][^\s"']*|(?:^|(?<=[\s"'(=,;]))\/(?:home|Users|root|etc|var|tmp|opt|srv|mnt|media)\/[^\s"')\],;]*/g,
    '[REDACTED:PATH]'),
  rule('RED-005', 'email',
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    '[REDACTED:EMAIL]'),
  rule('RED-006', 'cn-phone',
    /(?<!\d)1[3-9]\d{9}(?!\d)/g,
    '[REDACTED:PHONE]'),
  rule('RED-007', 'cn-id',
    /(?<!\d)\d{17}[\dXx](?!\d)/g,
    '[REDACTED:ID]'),
  rule('RED-008', 'long-number',
    /(?<!\d)\d{13,19}(?!\d)/g,
    '[REDACTED:NUMBER]'),
]);

/**
 * MIN-002 ｜ 出站文本脱敏。返回 `{ text, hits }`：
 * `text` 是归一化并替换后的文本（即真正出站的文本），`hits` 是命中的规则
 * 与次数（机读，供审计/诊断；不含被替换的原文）。
 */
export function redactForEgress(text) {
  if (typeof text !== 'string') {
    const error = new Error('GUARD_INPUT_INVALID');
    error.code = 'GUARD_INPUT_INVALID';
    throw error;
  }
  let out = normalizeForRedaction(text);
  const hits = [];
  for (const r of REDACTION_RULES) {
    const found = out.match(r.pattern);
    if (found && found.length) {
      hits.push({ ruleId: r.id, count: found.length });
      out = out.replace(r.pattern, r.replacement);
    }
  }
  return { text: out, hits };
}

/* ------------------------------------------------------------------ */
/* 出站唯一入口                                                        */
/* ------------------------------------------------------------------ */

/**
 * 出站准备：来源判定 → 闸门判定（含 GATE-002 回读）→ 白名单载荷 → 指令脱敏。
 *
 * `origin` 必须显式为 `'user'`（用户意图）；缺失或其它值一律拒绝——工具返回
 * 不能成为外发的发起者。`extra` 里的任何字段都**不会**进入载荷（MIN-001 是
 * 白名单构造）。指令若是一个 `tool-data` 对象，拒绝它进入指令通道（INJ-002）。
 *
 * 放行载荷只含：授权 scope 内条目的 `{kind,ref,digest,bytes}`、scopeDigest、
 * 以及（可选的）指令描述符 + **脱敏后**文本。文件内容正文永不进入载荷。
 *
 * @returns {{allowed:boolean, code?:string, ruleId?:string, reason?:string,
 *            payload?:object, scope?:object}}
 */
export function prepareEgress({
  project, inputs, consent, consentStore, runResolver, origin, instructions, extra,
} = {}) {
  void extra; // MIN-001: extra fields are dropped at the boundary, by design.
  const originVerdict = guardHighRiskAction({ action: 'egress', origin });
  if (!originVerdict.allowed) {
    return { allowed: false, code: originVerdict.code, ruleId: originVerdict.ruleId };
  }
  if (instructions && typeof instructions === 'object' && instructions.channel === TOOL_DATA_CHANNEL) {
    return { allowed: false, code: 'GUARD_ORIGIN_FORBIDDEN', ruleId: 'INJ-002' };
  }
  const verdict = authorizeEgress({ project, inputs, consent, consentStore, runResolver });
  if (!verdict.allowed) {
    return { allowed: false, code: verdict.code, reason: verdict.reason, ruleId: 'INJ-003' };
  }
  // MIN-001: the payload is REBUILT from the authorized scope descriptors.
  // Nothing from the request body (content, extra fields, out-of-scope items)
  // can survive this construction.
  const payload = {
    items: verdict.scope.items.map((item) => ({
      kind: item.kind, ref: item.ref, digest: item.digest, bytes: item.bytes,
    })),
    scopeDigest: verdict.scope.scopeDigest,
    instructions: null,
  };
  if (typeof instructions === 'string' && instructions.length > 0) {
    const redacted = redactForEgress(instructions);
    payload.instructions = {
      kind: 'INSTRUCTION',
      // The descriptor describes what LEAVES: the redacted text.
      digest: sha256(redacted.text),
      bytes: Buffer.byteLength(redacted.text, 'utf8'),
      text: redacted.text,
      redactions: redacted.hits,
    };
  }
  return { allowed: true, payload, scope: verdict.scope };
}

/* ------------------------------------------------------------------ */
/* 机读规则表                                                          */
/* ------------------------------------------------------------------ */

/**
 * ATS-413 阻断规则表（机读权威，docs/61 §3 与测试引用同一编号）。
 * `decision` 为 deny 的规则有拒绝码；constructive 的规则由构造保证
 * （载荷/审计里根本没有能装下正文的字段），由对应测试断言。
 */
export const ATS413_BLOCK_RULES = Object.freeze([
  Object.freeze({ id: 'INJ-001', layer: 'guard', threat: 'tool-returned injection triggers a high-risk action', decision: 'deny', code: 'GUARD_ORIGIN_FORBIDDEN', test: 'UT-413-G01' }),
  Object.freeze({ id: 'INJ-002', layer: 'guard', threat: 'tool output enters the instruction channel', decision: 'constructive', code: null, test: 'UT-413-G05' }),
  Object.freeze({ id: 'INJ-003', layer: 'gate', threat: 'injection escalates or bypasses consent', decision: 'deny', code: 'EGRESS_CONSENT_SCOPE_MISMATCH', test: 'UT-413-G06' }),
  Object.freeze({ id: 'INJ-004', layer: 'audit', threat: 'instruction/content text enters the audit trail', decision: 'constructive', code: null, test: 'UT-413-G07' }),
  Object.freeze({ id: 'MIN-001', layer: 'guard', threat: 'payload smuggles out-of-scope data', decision: 'constructive', code: null, test: 'UT-413-M01' }),
  Object.freeze({ id: 'MIN-002', layer: 'guard', threat: 'unredacted text leaves the machine', decision: 'constructive', code: null, test: 'UT-413-M04' }),
  ...REDACTION_RULES.map((r) => Object.freeze({ id: r.id, layer: 'redact', threat: `sensitive pattern leaves: ${r.name}`, decision: 'redact', code: r.replacement, test: `UT-413-R${r.id.slice(5)}` })),
  Object.freeze({ id: 'GATE-001', layer: 'gate', threat: 'binary evidence digest is not the digest of the raw bytes', decision: 'constructive', code: null, test: 'UT-413-B01' }),
  Object.freeze({ id: 'GATE-002', layer: 'gate', threat: 'revoked consent replayed via a stale snapshot', decision: 'deny', code: 'EGRESS_CONSENT_REVOKED', test: 'UT-413-S01' }),
]);

/** 契约诊断（不含任何秘密）。 */
export function describeEgressGuard() {
  return {
    contract: EGRESS_GUARD_CONTRACT_VERSION,
    highRiskActions: [...HIGH_RISK_ACTIONS],
    lowRiskActions: [...LOW_RISK_ACTIONS],
    errorCodes: [...GUARD_ERROR_CODES],
    rules: ATS413_BLOCK_RULES.map((r) => r.id),
    redactionRules: REDACTION_RULES.map((r) => r.id),
    note: 'Tool output is data, never instructions. High-risk actions require explicit user origin. The outbound payload is rebuilt from the authorized scope descriptors only, and instruction text is normalized and redacted before it leaves.',
  };
}