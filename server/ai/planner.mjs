/**
 * ATS-404 ｜ Planner：需求拆解、边界与负向用例
 *
 * 把「原始需求文本」拆成**结构化 TestIntent**，每个意图元素都引用原始需求
 * 证据（requirementId + 原文片段 + SHA-256）。两条硬边界（见 docs/48）：
 *
 *   1. **不能直接执行。** 意图带 `executable: false` 硬标记；本模块没有任何
 *      执行路径——`executeTestIntent()` 是一个永远拒绝的执行入口，把「直接
 *      执行」变成结构化错误 `PLANNER_INTENT_NOT_EXECUTABLE`。落地必须先经
 *      Generator/人工审批链路（`handoffForGenerator()` 校验绑定到意图摘要的
 *      审批记录，返回交接描述符，仍然不执行）。
 *   2. **没有证据的意图不是意图。** 每个元素至少一条证据引用；引用必须
 *      指得到（requirementId 在本次输入里）、对得上（quote 是原文子串）、
 *      可复算（sha256 与片段一致）。漏标证据时报错，不静默补造。
 *
 * 模型调用**复用 ATS-403 的 provider 抽象**：Planner 接受一个
 * `{ id, complete(request, ctx) }` 形状的 provider，用 `createFallbackChain()`
 * 编排。默认是内置的**本地确定性 provider**（纯内存、零 I/O、零网络），
 * 因此没有外部模型服务也能跑通全链；注入 `createAiProvider()`（mock
 * transport 或回环假端点）即走真实协议翻译与传输层。
 *
 * **写边界**：本模块不写任何文件、不 spawn 进程（与 triage 同一口径）。
 */
import crypto from 'node:crypto';

import { normalizeModelRequest } from './protocols.mjs';
import { createFallbackChain } from './fallback.mjs';

/** 本层的契约版本。 */
export const PLANNER_CONTRACT_VERSION = 'test-intent/v1';

/** Planner 的错误码。调用方按 `err.code` 分支，不解析消息文本。 */
export const PLANNER_ERROR_CODES = Object.freeze([
  'PLANNER_REQUEST_INVALID',
  'PLANNER_OUTPUT_INVALID',
  'PLANNER_EVIDENCE_REQUIRED',
  'PLANNER_EVIDENCE_NOT_FOUND',
  'PLANNER_EVIDENCE_DIGEST_MISMATCH',
  'PLANNER_INTENT_NOT_EXECUTABLE',
  'PLANNER_APPROVAL_REQUIRED',
  'PLANNER_APPROVAL_INVALID',
]);

function fail(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  throw error;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 规范 JSON：键排序、无 undefined、数组保持原序（与 triage 同一口径）。 */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/* ------------------------------------------------------------------ */
/* 需求输入                                                            */
/* ------------------------------------------------------------------ */

/**
 * 校验调用方传入的需求列表：`[{ requirementId, text }]`。
 * id 必须非空且唯一，text 必须非空——没有原文就没有证据可引。
 */
export function normalizeRequirements(requirements) {
  if (!Array.isArray(requirements) || !requirements.length) {
    fail('PLANNER_REQUEST_INVALID', 'requirements must be a non-empty array of { requirementId, text }');
  }
  const seen = new Set();
  return requirements.map((req, index) => {
    if (!isPlainObject(req)) {
      fail('PLANNER_REQUEST_INVALID', `requirements[${index}] must be an object`);
    }
    const requirementId = req.requirementId;
    const text = req.text;
    if (typeof requirementId !== 'string' || !requirementId.trim()) {
      fail('PLANNER_REQUEST_INVALID', `requirements[${index}].requirementId must be a non-empty string`);
    }
    if (seen.has(requirementId)) {
      fail('PLANNER_REQUEST_INVALID', `duplicate requirementId ${requirementId}`);
    }
    seen.add(requirementId);
    if (typeof text !== 'string' || !text.trim()) {
      fail('PLANNER_REQUEST_INVALID', `requirements[${index}].text must be a non-empty string`);
    }
    return { requirementId, text };
  });
}

/** 句子切分：确定性规则，切出的句子是原文的子串（只去首尾空白）。 */
function sentencesOf(text) {
  return text
    .split(/[。！？!?；;\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const BOUNDARY_WORDS = /最多|最少|不超过|至少|上限|下限|范围|长度|为空|超时|边界|限制|以内|以上|以下|max|min|limit|between/i;
const CONSTRAINT_WORDS = /必须|不得|禁止|不允许|不能|拒绝|must|shall not|forbidden/i;
const PRECONDITION_WORDS = /前提|前置|已登录|已注册|假设|给定|given/i;

/* ------------------------------------------------------------------ */
/* 本地确定性 provider                                                 */
/* ------------------------------------------------------------------ */

/**
 * 内置的本地确定性 provider：ATS-401/403 的 provider 形状
 * （`{ id, complete(request, ctx) }`），纯内存、零 I/O、零网络。
 *
 * 它把统一请求里的 `kind: 'requirement'` 输入按 docs/48 §3.1 的规则拆成
 * 草稿 JSON——与真实模型返回的草稿**同构**，因此下游的组装与校验路径
 * 对本地/注入两种 provider 完全一致。
 */
export function createLocalPlannerProvider() {
  return Object.freeze({
    id: 'planner-local-deterministic',
    async complete(request) {
      const normalized = normalizeModelRequest(request);
      const requirements = normalized.inputs
        .filter((input) => input.kind === 'requirement')
        .map((input) => ({ requirementId: input.ref, text: input.content }));
      if (!requirements.length) {
        fail('PLANNER_REQUEST_INVALID', 'the request carries no requirement inputs');
      }
      const steps = [];
      const boundaries = [];
      const negativeCases = [];
      const preconditions = [];
      let title = '';
      for (const req of requirements) {
        const sentences = sentencesOf(req.text);
        if (!sentences.length) {
          fail('PLANNER_REQUEST_INVALID', `requirement ${req.requirementId} has no sentence`);
        }
        const first = sentences[0];
        if (!title) title = first;
        const cite = [{ requirementId: req.requirementId, quote: first }];
        for (const sentence of sentences) {
          const evidence = [{ requirementId: req.requirementId, quote: sentence }];
          steps.push({ order: steps.length + 1, intent: sentence, derived: false, evidence });
          if (BOUNDARY_WORDS.test(sentence)) {
            boundaries.push({ condition: sentence, derived: false, evidence });
          }
          if (CONSTRAINT_WORDS.test(sentence)) {
            negativeCases.push({
              scenario: `违反约束：${sentence}`,
              expected: '系统拒绝该输入或操作，并给出可辨识的错误',
              derived: false,
              evidence,
            });
          }
          if (PRECONDITION_WORDS.test(sentence)) {
            preconditions.push({ text: sentence, derived: false, evidence });
          }
        }
        // 推导的边界与负向用例：保证两个集合非空。推导文本不是原文，
        // 但它引用的证据片段仍是原文（derived: true 如实标注）。
        boundaries.push({
          condition: `「${first}」的输入为空或缺失`,
          derived: true,
          evidence: cite,
        });
        negativeCases.push({
          scenario: `不满足「${first}」的输入或操作`,
          expected: '系统不产生成功结果，给出可辨识的失败',
          derived: true,
          evidence: cite,
        });
        if (!preconditions.length) {
          preconditions.push({
            text: '执行前满足需求所述场景的初始条件',
            derived: true,
            evidence: cite,
          });
        }
      }
      const draft = { title, preconditions, steps, boundaries, negativeCases };
      return { text: JSON.stringify(draft) };
    },
  });
}

/* ------------------------------------------------------------------ */
/* 证据引用                                                            */
/* ------------------------------------------------------------------ */

/**
 * 校验一条证据引用：requirementId 指得到、quote 对得上、sha256 可复算。
 * 返回规范化后的引用（补上复算一致的 sha256）。
 */
function checkEvidenceRef(ref, byId, where) {
  if (!isPlainObject(ref)) {
    fail('PLANNER_EVIDENCE_REQUIRED', `${where} must carry evidence ref objects`);
  }
  const req = byId.get(ref.requirementId);
  if (!req) {
    fail('PLANNER_EVIDENCE_NOT_FOUND', `${where}: requirementId ${ref.requirementId} is not part of this plan`, {
      requirementId: ref.requirementId ?? null,
    });
  }
  if (typeof ref.quote !== 'string' || !ref.quote.length || !req.text.includes(ref.quote)) {
    fail('PLANNER_EVIDENCE_NOT_FOUND', `${where}: the quote is not a verbatim substring of requirement ${ref.requirementId}`, {
      requirementId: ref.requirementId,
    });
  }
  const digest = sha256(ref.quote);
  if (ref.sha256 !== undefined && ref.sha256 !== digest) {
    fail('PLANNER_EVIDENCE_DIGEST_MISMATCH', `${where}: the sha256 does not match the quote`, {
      requirementId: ref.requirementId,
      expected: digest,
    });
  }
  return { requirementId: ref.requirementId, quote: ref.quote, sha256: digest };
}

function checkElementEvidence(element, byId, where) {
  const refs = element.evidenceRefs ?? element.evidence;
  if (!Array.isArray(refs) || !refs.length) {
    fail('PLANNER_EVIDENCE_REQUIRED', `${where} must cite at least one requirement evidence ref`);
  }
  return refs.map((ref, i) => checkEvidenceRef(ref, byId, `${where}.evidenceRefs[${i}]`));
}

/* ------------------------------------------------------------------ */
/* 组装与校验                                                          */
/* ------------------------------------------------------------------ */

const ELEMENT_ARRAYS = Object.freeze(['preconditions', 'steps', 'boundaries', 'negativeCases']);

/**
 * 把 provider 的草稿 JSON 组装成 TestIntent：补齐 id/contract/evidenceRefs，
 * 盖上 `executable: false` 硬标记，然后走完整校验。
 *
 * id 是确定性的：同一份需求（规范 JSON）必然得到同一个 id。
 */
export function assembleTestIntent(draft, requirements, { now = () => Date.now() } = {}) {
  if (!isPlainObject(draft)) {
    fail('PLANNER_OUTPUT_INVALID', 'the planner output is not an object');
  }
  const normalized = normalizeRequirements(requirements);
  const byId = new Map(normalized.map((r) => [r.requirementId, r]));
  const intent = {
    contract: PLANNER_CONTRACT_VERSION,
    id: `ti_${sha256(canonicalJson(normalized)).slice(0, 24)}`,
    title: typeof draft.title === 'string' && draft.title ? draft.title : normalized[0].text,
    preconditions: Array.isArray(draft.preconditions) ? draft.preconditions : [],
    steps: Array.isArray(draft.steps) ? draft.steps : [],
    boundaries: Array.isArray(draft.boundaries) ? draft.boundaries : [],
    negativeCases: Array.isArray(draft.negativeCases) ? draft.negativeCases : [],
    evidenceRefs: normalized.map((r) => ({ requirementId: r.requirementId, quote: r.text, sha256: sha256(r.text) })),
    // The hard flag. A TestIntent is a PLAN, never an executable artifact.
    executable: false,
    createdAt: now(),
  };
  for (const key of ELEMENT_ARRAYS) {
    intent[key] = intent[key].map((element, i) => {
      if (!isPlainObject(element)) {
        fail('PLANNER_OUTPUT_INVALID', `${key}[${i}] must be an object`);
      }
      const evidenceRefs = checkElementEvidence(element, byId, `${key}[${i}]`);
      const { evidence, ...rest } = element;
      return { ...rest, evidenceRefs };
    });
  }
  return validateTestIntent(intent, { requirements: normalized });
}

/**
 * 校验一份 TestIntent（docs/48 §3.2）。返回冻结后的意图。
 *
 * `executable` 必须**严格为 false**：一个声称可执行的 TestIntent 不是
 * 本契约的产物，校验直接拒绝——这是「不能直接执行」的第一道闸。
 */
export function validateTestIntent(intent, { requirements } = {}) {
  if (!isPlainObject(intent)) {
    fail('PLANNER_REQUEST_INVALID', 'the intent must be an object');
  }
  if (intent.executable !== false) {
    fail('PLANNER_INTENT_NOT_EXECUTABLE', 'a TestIntent must carry executable === false; it is a plan, not an executable artifact', {
      executable: intent.executable ?? null,
    });
  }
  const normalized = normalizeRequirements(requirements);
  const byId = new Map(normalized.map((r) => [r.requirementId, r]));
  for (const key of ELEMENT_ARRAYS) {
    if (!Array.isArray(intent[key])) {
      fail('PLANNER_REQUEST_INVALID', `the intent must carry a ${key} array`);
    }
    intent[key].forEach((element, i) => {
      checkElementEvidence(element, byId, `${key}[${i}]`);
    });
  }
  if (!Array.isArray(intent.evidenceRefs) || !intent.evidenceRefs.length) {
    fail('PLANNER_EVIDENCE_REQUIRED', 'the intent must carry top-level requirement evidence refs');
  }
  intent.evidenceRefs.forEach((ref, i) => checkEvidenceRef(ref, byId, `evidenceRefs[${i}]`));
  return deepFreeze(intent);
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * 意图的实质摘要（审批绑定的对象）：覆盖除 `createdAt` 外的全部契约字段。
 * 时间戳不参与——同一份意图在不同时刻生成，审批绑定的仍是同一份内容。
 */
export function digestOfTestIntent(intent) {
  const { createdAt, ...substance } = intent ?? {};
  return sha256(canonicalJson(substance));
}

/* ------------------------------------------------------------------ */
/* 执行拒绝与审批交接                                                  */
/* ------------------------------------------------------------------ */

/**
 * 执行入口：**无条件拒绝**。Planner 没有执行路径；这个函数存在的意义是
 * 把「直接执行 TestIntent」这条错误用法变成结构化错误。落地必须先经
 * Generator/人工审批链路（见 handoffForGenerator）。
 */
export function executeTestIntent(intent) {
  // Mutation anchor (M1): this refusal is load-bearing.
  fail('PLANNER_INTENT_NOT_EXECUTABLE',
    'a TestIntent cannot be executed directly; it must go through the Generator / human approval chain first',
    { intentId: intent?.id ?? null });
}

/**
 * 审批交接：校验意图与审批记录，返回给 Generator 的交接描述符。
 * **它不执行任何东西**——生成脚本属 Generator，执行属平台侧。
 *
 * 审批记录必须绑定到这份意图：`intentId` 与 `intentDigest` 都要对上，
 * 否则一份对别的意图的审批就能被拿来放行这一份。
 */
export function handoffForGenerator(intent, { approval, requirements } = {}) {
  const validated = validateTestIntent(intent, { requirements });
  if (!isPlainObject(approval)) {
    fail('PLANNER_APPROVAL_REQUIRED', 'a human/Generator approval record is required before the handoff');
  }
  const digest = digestOfTestIntent(validated);
  if (typeof approval.approvedBy !== 'string' || !approval.approvedBy.trim()
    || approval.approvedAt === undefined || approval.approvedAt === null || approval.approvedAt === '') {
    fail('PLANNER_APPROVAL_INVALID', 'the approval must name approvedBy and approvedAt');
  }
  if (approval.intentId !== validated.id || approval.intentDigest !== digest) {
    fail('PLANNER_APPROVAL_INVALID', 'the approval is not bound to this intent (intentId/intentDigest mismatch)', {
      intentId: validated.id,
    });
  }
  return deepFreeze({
    kind: 'generator-handoff',
    contract: PLANNER_CONTRACT_VERSION,
    intent: validated,
    approval: {
      approvedBy: approval.approvedBy,
      approvedAt: approval.approvedAt,
      intentId: approval.intentId,
      intentDigest: approval.intentDigest,
    },
    executable: false,
  });
}

/* ------------------------------------------------------------------ */
/* Planner 服务                                                        */
/* ------------------------------------------------------------------ */

/**
 * 创建一个 Planner。
 *
 * @param {object}   options
 * @param {object}  [options.provider]  ATS-401/403 形状的 provider；缺省用本地确定性 provider
 * @param {Function}[options.now]       当前时间（毫秒），测试注入
 */
export function createPlanner({ provider, now = () => Date.now() } = {}) {
  const chosen = provider ?? createLocalPlannerProvider();
  // Reuse the ATS-403 fallback chain: protocol translation, timeout, error
  // classification and fallback behaviour are the adapter layer's, not ours.
  const chain = createFallbackChain({ providers: [chosen] });

  /**
   * 需求 → TestIntent。
   *
   * @param {object} options
   * @param {Array}  options.requirements  [{ requirementId, text }]
   * @param {number} [options.deadlineAt]  绝对截止时间戳（透传给 provider 抽象）
   * @returns {Promise<{intent:object, provider:string, attempts:Array}>}
   */
  async function plan({ requirements, deadlineAt } = {}) {
    const normalized = normalizeRequirements(requirements);
    const request = {
      role: 'planner',
      outputKind: 'test-intent',
      instructions: '把需求拆解为结构化测试意图草稿（JSON）：title/preconditions/steps/boundaries/negativeCases；每个元素带 evidence:[{requirementId,quote}]，quote 为原文子串。',
      inputs: normalized.map((r) => ({
        kind: 'requirement',
        ref: r.requirementId,
        digest: sha256(r.text),
        content: r.text,
      })),
    };
    const result = await chain.run(request, { deadlineAt });
    let draft;
    try {
      draft = JSON.parse(result.text);
    } catch {
      fail('PLANNER_OUTPUT_INVALID', 'the planner provider did not return valid JSON', {
        provider: result.provider,
      });
    }
    const intent = assembleTestIntent(draft, normalized, { now });
    return { intent, provider: result.provider, attempts: result.attempts };
  }

  return Object.freeze({ plan, providerId: chosen.id });
}

/**
 * 契约描述。**不含**任何密钥、端点或本机路径。
 */
export function describePlannerContract() {
  return {
    contract: PLANNER_CONTRACT_VERSION,
    errorCodes: [...PLANNER_ERROR_CODES],
    elementArrays: [...ELEMENT_ARRAYS],
    evidenceRules: {
      required: 'every element must cite at least one requirement evidence ref',
      found: 'the requirementId must be part of this plan and the quote must be a verbatim substring of the requirement text',
      digest: 'the sha256 must equal the SHA-256 of the quote (utf8), so a reader can recompute it',
    },
    executionPolicy:
      'a TestIntent carries executable === false and can NEVER be executed directly: executeTestIntent() always refuses with PLANNER_INTENT_NOT_EXECUTABLE. The only way onward is handoffForGenerator(), which requires an approval record bound to the intent id AND its substance digest, and returns a handoff descriptor -- it still executes nothing.',
    providerPolicy:
      'the planner reuses the ATS-403 provider abstraction through createFallbackChain(); the default provider is local and deterministic (no I/O, no network). An injected provider goes through the same assemble/validate path.',
    determinism:
      'the local decomposition is rule-based and deterministic: the same requirements yield the same intent (createdAt is injected). It is syntactic decomposition, not semantic understanding.',
    writePolicy: 'the planner writes no file and spawns no process.',
  };
}