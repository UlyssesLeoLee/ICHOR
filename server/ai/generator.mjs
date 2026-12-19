/**
 * ATS-405 ｜ Generator：TestIntent → Playwright 草稿（候选提案）
 *
 * 把一份**已校验的 TestIntent**（ATS-404 产物）映射为 Playwright 草稿脚本。
 * 三条硬边界（见 docs/60）：
 *
 *   1. **草稿不覆盖已有代码。** 草稿只写入调用方显式给出的候选目录，
 *      文件名固定 `<intentId>.spec.mjs.draft`（白名单校验），写入用
 *      `flag:'wx'`——目标存在即结构化拒绝 `GENERATOR_TARGET_EXISTS`，
 *      已有文件一个字节都不变。
 *   2. **可复现溯源。** 每份草稿携带 provenance：来源意图 id 与实质摘要、
 *      输入哈希（createdAt 除外）、模板/Prompt 版本与 Prompt SHA-256、
 *      provider/模型信息（确定性路径如实标 deterministic）。溯源缺失/
 *      篡改报结构化错误，不静默补造。
 *   3. **草稿默认不可执行。** `.draft` 后缀不被 Playwright 收集、node 拒载；
 *      文件顶部无条件执行守卫先于任何测试代码触发（正文用动态 import，
 *      避免静态 import 提升绕过守卫）；`executeDraft()` 永远拒绝。
 *      落地必须走后续审批链（ATS-408 未交付前只提供提案）。
 *
 * 模型调用**复用 ATS-403 的 provider 抽象**：默认本地确定性 provider
 * （纯内存、零 I/O、零网络），注入 `createAiProvider()` 走真实协议翻译。
 * provider 只产出**正文**；守卫与溯源由 assembleDraft 统一加盖，不信任
 * 模型输出自带溯源。意图校验复用 planner 的 `validateTestIntent`。
 *
 * **写边界**：除 `writeDraft` 在候选目录创建那一个新文件外，本模块不写
 * 任何文件、不 spawn 进程。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { normalizeModelRequest } from './protocols.mjs';
import { createFallbackChain } from './fallback.mjs';
import { validateTestIntent, digestOfTestIntent, normalizeRequirements } from './planner.mjs';

/** 本层的契约版本。 */
export const GENERATOR_CONTRACT_VERSION = 'playwright-draft/v1';
/** 模板版本（进溯源；模板规则变更必须升版本）。 */
export const GENERATOR_TEMPLATE_VERSION = 'pw-draft-template/v1';
/** Prompt 版本（进溯源）。 */
export const GENERATOR_PROMPT_VERSION = 'generator-prompt/v1';
/** 统一请求的 instructions（版本化常量；SHA-256 进溯源，读者可复算）。 */
export const GENERATOR_PROMPT =
  '把 TestIntent 映射为 Playwright 草稿正文：每个步骤/边界/负向用例一个 test.fixme 占位用例，'
  + '证据引用（requirementId+原文片段+sha256）以注释保留；不实现真实断言，不覆盖已有代码。';

/** Generator 的错误码。调用方按 `err.code` 分支，不解析消息文本。 */
export const GENERATOR_ERROR_CODES = Object.freeze([
  'GENERATOR_REQUEST_INVALID',
  'GENERATOR_OUTPUT_INVALID',
  'GENERATOR_PROVENANCE_REQUIRED',
  'GENERATOR_PROVENANCE_INVALID',
  'GENERATOR_DRAFT_NOT_EXECUTABLE',
  'GENERATOR_TARGET_EXISTS',
  'GENERATOR_TARGET_INVALID',
  'GENERATOR_CANDIDATE_DIR_REQUIRED',
]);

/** 本地确定性 provider 的 id（溯源 kind 判定依据）。 */
export const LOCAL_GENERATOR_PROVIDER_ID = 'generator-local-deterministic';

/**
 * 文件顶部的无条件执行守卫。正文用动态 import，守卫先于任何测试代码触发；
 * 即使有人把草稿改名 .mjs 直跑（绕过审批链），也在这里被拒绝。
 */
// Mutation anchor (M4): the emitted guard is load-bearing.
export const DRAFT_EXECUTION_GUARD =
  "throw new Error('GENERATOR_DRAFT_NOT_EXECUTABLE: this candidate draft must go through the approval chain (ATS-408) before it may run');";

/** 候选文件名白名单：只允许 `<intentId>.spec.mjs.draft`，杜绝写任意路径。 */
const DRAFT_FILENAME_PATTERN = /^ti_[0-9a-f]{24}\.spec\.mjs\.draft$/;

const HEX64 = /^[0-9a-f]{64}$/;

function fail(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  throw error;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 规范 JSON：键排序、无 undefined、数组保持原序（与 planner 同一口径）。 */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 意图的实质内容（createdAt 除外）——输入哈希与摘要都只覆盖实质。 */
function substanceOf(intent) {
  const { createdAt, ...substance } = intent;
  return substance;
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/* ------------------------------------------------------------------ */
/* 确定性模板映射                                                      */
/* ------------------------------------------------------------------ */

const j = JSON.stringify;

/**
 * TestIntent → Playwright 草稿**正文**（不含守卫与溯源头，那由 assembleDraft
 * 统一加盖）。确定性规则（docs/60 §3.1）：
 *
 *   - 动态 import（守卫先行）；前置成注释；describe 包整组；
 *   - 步骤/边界/负向用例逐条成 `test.fixme` 占位用例；
 *   - 证据引用（requirementId+片段+sha256）以注释保留；
 *   - 所有意图文本 JSON.stringify 转义。
 */
export function renderPlaywrightDraft(intent) {
  const lines = [];
  lines.push("const { test, expect } = await import('@playwright/test');");
  lines.push('');
  for (const pre of intent.preconditions) {
    lines.push(`// 前置: ${pre.text}${pre.derived ? '（推导）' : ''}`);
  }
  if (intent.preconditions.length) lines.push('');
  lines.push(`test.describe(${j(intent.title)}, () => {`);
  const emit = (name, comments) => {
    lines.push(`  test(${j(name)}, async ({ page }) => {`);
    for (const comment of comments) lines.push(`    // ${comment}`);
    lines.push("    test.fixme(true, 'ATS-405 草稿：待人工审批与实现（ATS-408）');");
    lines.push('  });');
  };
  const evidenceComments = (element) => element.evidenceRefs.map(
    (ref) => `证据 ${ref.requirementId}: ${ref.quote} (sha256 ${ref.sha256})`,
  );
  for (const step of intent.steps) {
    emit(`步骤 ${step.order}: ${step.intent}`, evidenceComments(step));
  }
  for (const boundary of intent.boundaries) {
    emit(`边界: ${boundary.condition}`, evidenceComments(boundary));
  }
  for (const negative of intent.negativeCases) {
    emit(`负向: ${negative.scenario}`, [`预期: ${negative.expected}`, ...evidenceComments(negative)]);
  }
  lines.push('});');
  return lines.join('\n') + '\n';
}

/* ------------------------------------------------------------------ */
/* 本地确定性 provider                                                 */
/* ------------------------------------------------------------------ */

/**
 * 内置的本地确定性 provider：ATS-401/403 的 provider 形状
 * （`{ id, complete(request, ctx) }`），纯内存、零 I/O、零网络。
 * 与注入的真实 provider **同构**：都只产出正文，下游组装/校验路径一致。
 */
export function createLocalGeneratorProvider() {
  return Object.freeze({
    id: LOCAL_GENERATOR_PROVIDER_ID,
    async complete(request) {
      const normalized = normalizeModelRequest(request);
      const input = normalized.inputs.find((i) => i.kind === 'test-intent');
      if (!input) {
        fail('GENERATOR_REQUEST_INVALID', 'the request carries no test-intent input');
      }
      let intent;
      try {
        intent = JSON.parse(input.content);
      } catch {
        fail('GENERATOR_REQUEST_INVALID', 'the test-intent input is not valid JSON');
      }
      if (!isPlainObject(intent) || !Array.isArray(intent.steps)) {
        fail('GENERATOR_REQUEST_INVALID', 'the test-intent input is not a TestIntent object');
      }
      return { text: renderPlaywrightDraft(intent) };
    },
  });
}

/* ------------------------------------------------------------------ */
/* 组装与校验                                                          */
/* ------------------------------------------------------------------ */

/** provider/模型信息：确定性路径如实标 deterministic，不冒充模型。 */
function providerInfoOf(provider) {
  const described = typeof provider.describe === 'function' ? provider.describe() : {};
  return {
    id: provider.id,
    kind: provider.id === LOCAL_GENERATOR_PROVIDER_ID ? 'deterministic' : 'model',
    model: typeof described.model === 'string' ? described.model : null,
  };
}

/**
 * 把 provider 的正文组装成草稿：加盖溯源头与执行守卫，盖上
 * `executable: false` 硬标记，然后走完整校验。
 *
 * id 是确定性的：同一份输入哈希 + 模板/Prompt 版本 + provider 必然同 id。
 */
export function assembleDraft(body, { intent, requirements, provider }, { now = () => Date.now() } = {}) {
  if (typeof body !== 'string' || !body.trim()) {
    fail('GENERATOR_OUTPUT_INVALID', 'the generator provider did not return a non-empty draft body', {
      provider: provider?.id ?? null,
    });
  }
  const inputSha256 = sha256(canonicalJson({ intent: substanceOf(intent), requirements }));
  const provenance = {
    intentId: intent.id,
    intentDigest: digestOfTestIntent(intent),
    inputSha256,
    templateVersion: GENERATOR_TEMPLATE_VERSION,
    promptVersion: GENERATOR_PROMPT_VERSION,
    promptSha256: sha256(GENERATOR_PROMPT),
    provider: providerInfoOf(provider),
    generatedAt: now(),
  };
  const fileName = `${intent.id}.spec.mjs.draft`;
  // 文件头只嵌入**可复现子集**（generatedAt 除外）：同一份输入在任何时刻
  // 重新生成都得到逐字节相同的文件。generatedAt 只留在草稿对象上。
  const { generatedAt, ...reproducible } = provenance;
  const code = [
    '// ATS-405 candidate draft -- NOT EXECUTABLE. Approval chain (ATS-408) required before any run.',
    `// provenance: ${JSON.stringify(reproducible)}`,
    DRAFT_EXECUTION_GUARD,
    '',
    body,
  ].join('\n');
  const draft = {
    contract: GENERATOR_CONTRACT_VERSION,
    id: `gd_${sha256(canonicalJson({
      inputSha256,
      templateVersion: GENERATOR_TEMPLATE_VERSION,
      promptVersion: GENERATOR_PROMPT_VERSION,
      providerId: provider.id,
    })).slice(0, 24)}`,
    fileName,
    code,
    provenance,
    // The hard flag. A draft is a PROPOSAL, never an executable artifact.
    executable: false,
  };
  return validateDraft(draft);
}

const PROVENANCE_KEYS = Object.freeze([
  'intentId', 'intentDigest', 'inputSha256', 'templateVersion', 'promptVersion', 'promptSha256', 'provider',
]);

/**
 * 校验一份草稿（docs/60 §3.2）。返回冻结后的草稿。
 * `executable` 必须**严格为 false**；溯源必须齐全且可复算。
 */
export function validateDraft(draft) {
  if (!isPlainObject(draft) || draft.contract !== GENERATOR_CONTRACT_VERSION) {
    fail('GENERATOR_REQUEST_INVALID', `the draft must be an object with contract ${GENERATOR_CONTRACT_VERSION}`);
  }
  // Mutation anchor (M5): the executable gate is load-bearing.
  if (draft.executable !== false) {
    fail('GENERATOR_DRAFT_NOT_EXECUTABLE', 'a candidate draft must carry executable === false; it is a proposal, not an executable artifact', {
      executable: draft.executable ?? null,
    });
  }
  const prov = draft.provenance;
  if (!isPlainObject(prov)) {
    fail('GENERATOR_PROVENANCE_REQUIRED', 'the draft must carry a provenance object');
  }
  for (const key of PROVENANCE_KEYS) {
    // Mutation anchor (M3): the provenance requirement is load-bearing.
    if (prov[key] === undefined || prov[key] === null || prov[key] === '') {
      fail('GENERATOR_PROVENANCE_REQUIRED', `the provenance is missing ${key}`, { key });
    }
  }
  for (const key of ['intentDigest', 'inputSha256', 'promptSha256']) {
    if (typeof prov[key] !== 'string' || !HEX64.test(prov[key])) {
      fail('GENERATOR_PROVENANCE_INVALID', `provenance.${key} must be a 64-hex SHA-256`, { key });
    }
  }
  if (prov.promptSha256 !== sha256(GENERATOR_PROMPT)) {
    fail('GENERATOR_PROVENANCE_INVALID', 'provenance.promptSha256 does not match the versioned prompt');
  }
  if (prov.templateVersion !== GENERATOR_TEMPLATE_VERSION || prov.promptVersion !== GENERATOR_PROMPT_VERSION) {
    fail('GENERATOR_PROVENANCE_INVALID', 'the provenance versions do not match this generator');
  }
  if (!isPlainObject(prov.provider) || typeof prov.provider.id !== 'string' || !prov.provider.id
    || !['deterministic', 'model'].includes(prov.provider.kind)) {
    fail('GENERATOR_PROVENANCE_INVALID', 'provenance.provider must name an id and a kind of deterministic|model');
  }
  if (prov.provider.kind === 'deterministic' && prov.provider.id !== LOCAL_GENERATOR_PROVIDER_ID) {
    fail('GENERATOR_PROVENANCE_INVALID', 'only the local provider may be marked deterministic');
  }
  if (draft.fileName !== `${prov.intentId}.spec.mjs.draft` || !DRAFT_FILENAME_PATTERN.test(draft.fileName)) {
    fail('GENERATOR_TARGET_INVALID', 'the draft fileName must be <intentId>.spec.mjs.draft', {
      fileName: draft.fileName ?? null,
    });
  }
  if (typeof draft.code !== 'string' || !draft.code.trim()
    || !draft.code.includes(DRAFT_EXECUTION_GUARD)
    || !draft.code.includes(`// provenance: ${JSON.stringify((({ generatedAt, ...rest }) => rest)(prov))}`)) {
    fail('GENERATOR_OUTPUT_INVALID', 'the draft code must embed the provenance header and the execution guard');
  }
  return deepFreeze(draft);
}

/** 从草稿文件文本里读回溯源（读者复算入口）。 */
export function readProvenanceFromCode(code) {
  const line = String(code).split('\n').find((l) => l.startsWith('// provenance: '));
  if (!line) {
    fail('GENERATOR_PROVENANCE_REQUIRED', 'the draft file carries no provenance header');
  }
  try {
    return JSON.parse(line.slice('// provenance: '.length));
  } catch {
    fail('GENERATOR_PROVENANCE_INVALID', 'the provenance header is not valid JSON');
  }
}

/* ------------------------------------------------------------------ */
/* 执行拒绝与候选区写入                                                */
/* ------------------------------------------------------------------ */

/**
 * 执行入口：**无条件拒绝**。Generator 没有执行路径；这个函数存在的意义是
 * 把「直接执行草稿」这条错误用法变成结构化错误。落地必须先走审批链
 * （ATS-408），执行属平台侧。
 */
export function executeDraft(draft) {
  // Mutation anchor (M1): this refusal is load-bearing.
  fail('GENERATOR_DRAFT_NOT_EXECUTABLE',
    'a candidate draft cannot be executed directly; it must go through the approval chain (ATS-408) first',
    { draftId: draft?.id ?? null });
}

/**
 * 把草稿写入**候选目录**（新文件）。绝不覆盖已有代码：
 *
 *   - candidateDir 必须显式给出；文件名必须过白名单（validateDraft）；
 *   - existsSync 预检 + `flag:'wx'` 双保险：目标存在（含竞态）即
 *     `GENERATOR_TARGET_EXISTS`，已有文件一个字节不变；
 *   - **拒绝而非另名**：同一意图只有一份候选，重复生成显式失败。
 */
export function writeDraft(draft, { candidateDir } = {}) {
  const validated = validateDraft(draft);
  if (typeof candidateDir !== 'string' || !candidateDir.trim()) {
    fail('GENERATOR_CANDIDATE_DIR_REQUIRED', 'an explicit candidate directory is required');
  }
  const target = path.join(candidateDir, validated.fileName);
  // Mutation anchor (M2a): the pre-check is load-bearing.
  if (fs.existsSync(target)) {
    fail('GENERATOR_TARGET_EXISTS', 'the candidate target already exists; existing code is never overwritten', {
      fileName: validated.fileName,
    });
  }
  fs.mkdirSync(candidateDir, { recursive: true });
  try {
    // Mutation anchor (M2b): the exclusive-create flag is load-bearing.
    fs.writeFileSync(target, validated.code, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      fail('GENERATOR_TARGET_EXISTS', 'the candidate target already exists; existing code is never overwritten', {
        fileName: validated.fileName,
      });
    }
    throw error;
  }
  return {
    path: target,
    fileName: validated.fileName,
    sha256: sha256(validated.code),
    bytes: Buffer.byteLength(validated.code, 'utf8'),
  };
}

/* ------------------------------------------------------------------ */
/* Generator 服务                                                      */
/* ------------------------------------------------------------------ */

/**
 * 创建一个 Generator。
 *
 * @param {object}   options
 * @param {object}  [options.provider]  ATS-401/403 形状的 provider；缺省用本地确定性 provider
 * @param {Function}[options.now]       当前时间（毫秒），测试注入
 */
export function createGenerator({ provider, now = () => Date.now() } = {}) {
  const chosen = provider ?? createLocalGeneratorProvider();
  const chain = createFallbackChain({ providers: [chosen] });

  /**
   * TestIntent → 草稿提案（不落盘）。
   *
   * @param {object} options
   * @param {object} options.intent        ATS-404 的 TestIntent
   * @param {Array}  options.requirements  [{ requirementId, text }]（校验证据用）
   * @param {number} [options.deadlineAt]  绝对截止时间戳（透传给 provider 抽象）
   * @returns {Promise<{draft:object, provider:string, attempts:Array}>}
   */
  async function generate({ intent, requirements, deadlineAt } = {}) {
    const validated = validateTestIntent(intent, { requirements });
    const normalized = normalizeRequirements(requirements);
    const request = {
      role: 'generator',
      outputKind: 'playwright-draft',
      instructions: GENERATOR_PROMPT,
      inputs: [{
        kind: 'test-intent',
        ref: validated.id,
        digest: digestOfTestIntent(validated),
        content: JSON.stringify(validated),
      }],
    };
    const result = await chain.run(request, { deadlineAt });
    const draft = assembleDraft(result.text, {
      intent: validated,
      requirements: normalized.map((r) => ({ requirementId: r.requirementId, text: r.text })),
      provider: chosen,
    }, { now });
    return { draft, provider: result.provider, attempts: result.attempts };
  }

  /** 生成并写入候选目录（新文件；目标存在即拒绝）。 */
  async function propose({ intent, requirements, candidateDir, deadlineAt } = {}) {
    const { draft, provider, attempts } = await generate({ intent, requirements, deadlineAt });
    const written = writeDraft(draft, { candidateDir });
    return { draft, written, provider, attempts };
  }

  return Object.freeze({ generate, propose, providerId: chosen.id });
}

/* ------------------------------------------------------------------ */
/* handler 导出（集成者接线；本泳道不改 server/index.mjs）              */
/* ------------------------------------------------------------------ */

const CLIENT_CODES = new Set([
  ...GENERATOR_ERROR_CODES.filter((c) => c !== 'GENERATOR_TARGET_EXISTS'),
  'PLANNER_REQUEST_INVALID', 'PLANNER_OUTPUT_INVALID', 'PLANNER_EVIDENCE_REQUIRED',
  'PLANNER_EVIDENCE_NOT_FOUND', 'PLANNER_EVIDENCE_DIGEST_MISMATCH',
  'PLANNER_INTENT_NOT_EXECUTABLE', 'INVALID_REQUEST_BODY', 'GENERATOR_BODY_TOO_LARGE',
]);

const BODY_LIMIT = 1024 * 1024;

/**
 * 创建 Generator API handler（与 ATS-309 impact handler 同口径）。
 * `server/index.mjs` 不由本任务修改：集成者在 `/api/` 会话闸门之后挂载：
 *
 *   const generatorApi = createGeneratorHandler({ generator: createGenerator(), candidateDir });
 *   // try 块内、既有路由之前：
 *   if (await generatorApi(req, res)) return;
 *
 * 处理了返回 true（响应已写），路径不匹配返回 false：
 *
 *   POST /api/generator/draft       {intent, requirements}  只生成提案（不落盘）
 *   POST /api/generator/candidates  {intent, requirements}  生成并写入 candidateDir
 *   GET  /api/generator/contract                            契约描述
 *
 * 错误一律结构化码；意外内部错误报 GENERATOR_INTERNAL_ERROR，
 * 不回显内部消息与绝对路径（Bridge 的脱敏纪律）。
 */
export function createGeneratorHandler({ generator, candidateDir } = {}) {
  if (!generator || typeof generator.generate !== 'function') {
    fail('GENERATOR_REQUEST_INVALID', 'a generator instance is required');
  }
  const respond = (res, status, obj) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(obj));
  };
  const err = (res, status, code) => respond(res, status, { error: code });

  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        const e = new Error('body too large');
        e.code = 'GENERATOR_BODY_TOO_LARGE';
        reject(e);
        req.destroy();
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

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== '/api/generator' && !p.startsWith('/api/generator/')) return false;
    try {
      if (p === '/api/generator/contract') {
        if (req.method !== 'GET') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        respond(res, 200, describeGeneratorContract());
        return true;
      }
      if (p === '/api/generator/draft' || p === '/api/generator/candidates') {
        if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        const body = await readBody(req);
        if (!isPlainObject(body.intent) || !Array.isArray(body.requirements)) {
          err(res, 400, 'GENERATOR_REQUEST_INVALID');
          return true;
        }
        if (p === '/api/generator/draft') {
          const { draft, provider, attempts } = await generator.generate({
            intent: body.intent, requirements: body.requirements,
          });
          respond(res, 200, { draft, provider, attempts });
          return true;
        }
        const { draft, written, provider, attempts } = await generator.propose({
          intent: body.intent, requirements: body.requirements, candidateDir,
        });
        // 不回显绝对路径：只给文件名与摘要。
        respond(res, 200, {
          fileName: written.fileName,
          sha256: written.sha256,
          bytes: written.bytes,
          provenance: draft.provenance,
          provider,
          attempts,
        });
        return true;
      }
      err(res, 404, 'NOT_FOUND');
      return true;
    } catch (e) {
      const code = e?.code || '';
      if (code === 'GENERATOR_TARGET_EXISTS') { err(res, 409, code); return true; }
      if (CLIENT_CODES.has(code)) { err(res, 400, code); return true; }
      // 脱敏：意外失败不回显内部消息（可能带绝对路径或栈片段）。
      err(res, 500, 'GENERATOR_INTERNAL_ERROR');
      return true;
    }
  };
}

/**
 * 契约描述。**不含**任何密钥、端点或本机路径。
 */
export function describeGeneratorContract() {
  return {
    contract: GENERATOR_CONTRACT_VERSION,
    templateVersion: GENERATOR_TEMPLATE_VERSION,
    promptVersion: GENERATOR_PROMPT_VERSION,
    promptSha256: sha256(GENERATOR_PROMPT),
    errorCodes: [...GENERATOR_ERROR_CODES],
    fileNamePattern: DRAFT_FILENAME_PATTERN.source,
    overwritePolicy:
      'drafts are written ONLY into an explicit candidate directory as <intentId>.spec.mjs.draft; the write is exclusive-create (flag wx) and an existing target is refused with GENERATOR_TARGET_EXISTS -- existing code is never overwritten, and refusal (not renaming) is the policy.',
    provenancePolicy:
      'every draft carries intentId + intentDigest + inputSha256 (createdAt excluded) + templateVersion + promptVersion + promptSha256 + provider{id,kind,model}; the deterministic path is honestly marked kind=deterministic; missing or tampered provenance is a structured error, never silently repaired.',
    executionPolicy:
      'a draft carries executable === false and can NEVER be executed directly: the .draft suffix escapes the Playwright testMatch, an unconditional top-of-file guard fires before any test code (dynamic import), and executeDraft() always refuses with GENERATOR_DRAFT_NOT_EXECUTABLE. Landing requires the approval chain (ATS-408); until then drafts are proposals only.',
    providerPolicy:
      'the generator reuses the ATS-403 provider abstraction through createFallbackChain(); the default provider is local and deterministic (no I/O, no network). An injected provider goes through the same assemble/validate path; the guard and provenance are added by the generator, never trusted from model output.',
    determinism:
      'the template mapping is rule-based and deterministic: the same intent and provider yield the same code, id, fileName and provenance (generatedAt is injected and excluded from every hash).',
    writePolicy:
      'apart from the single new candidate file created by writeDraft(), the generator writes no file and spawns no process.',
  };
}