#!/usr/bin/env node
/**
 * ATS-405 探针（W3 波次2 泳道L，先探针后实施）。
 *
 * 判据：实测本机**无外部模型服务**时，TestIntent → Playwright 草稿的
 * 确定性生成路径是否可行：
 *   P1  planner 本地确定性 provider 离线产出 TestIntent（fetch 计数实测为 0）；
 *   P2  TestIntent → 模板化 Playwright 草稿的确定性映射原型（两次渲染逐字节一致，
 *       步骤/边界/负向用例全部覆盖，标题转义安全）；
 *   P3  本地确定性 generator 形状的 provider 能走既有 createFallbackChain
 *       （统一请求 role=generator / outputKind=playwright-draft，零网络）；
 *   P4  注入 createAiProvider + mock transport 的协议翻译路径对 generator
 *       请求同样成立（openai-chat，不发外网）；
 *   P5  候选区写入用 flag 'wx'：目标已存在即拒绝，已有文件逐字节不变；
 *   P6  草稿顶部无条件执行守卫：node 直跑草稿退出码非 0 且报守卫错误；
 *       去掉守卫后同一草稿在桩 @playwright/test 下可跑通（守卫是承重的）；
 *   P7  溯源可复现：intentDigest / inputSha256 / promptSha256 均可由读者复算；
 *   P8  `.spec.mjs.draft` 后缀不匹配 Playwright 默认 testMatch（不会被收集执行）。
 *
 * 纪律：只读被探针源码（server/ai/planner.mjs 等只 import 调用）；
 * **不真发外网**——全部判定在内存与本地临时目录完成；不写仓库树；
 * 不翻转任何 WBS 状态；幂等，可重复运行。
 *
 * 退出码：0 = 探针完整产出；1 = 探针自身执行出错或存在 FAIL。
 * Usage: node tools/ats405-probes/probe-generator.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createPlanner, digestOfTestIntent } from '../../server/ai/planner.mjs';
import { createFallbackChain } from '../../server/ai/fallback.mjs';
import { createAiProvider } from '../../server/ai/provider.mjs';
import { createTransport } from '../../server/ai/transport.mjs';
import { normalizeModelRequest } from '../../server/ai/protocols.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const substanceOf = ({ createdAt, ...rest }) => rest;
const rows = [];
const record = (id, ok, detail) => {
  rows.push({ id, ok });
  console.log(`\n[${ok ? 'PASS' : 'FAIL'}] ${id}\n  ${detail.replace(/\n/g, '\n  ')}`);
};

console.log('=== ATS-405 generator feasibility probe (W3 wave2 lane L) ===');
console.log(`repo root : ${ROOT}`);
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch} (${os.type()} ${os.release()})`);
console.log('network   : NONE -- deterministic in-memory path + injected mock transport only');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-probe-'));
const REQUIREMENTS = [
  { requirementId: 'REQ-1', text: '用户登录后可以修改昵称。昵称长度最多 20 个字符。昵称不得为空。' },
];

/* ---- 网络计数：确定性路径必须零 fetch ---------------------------------- */
const originalFetch = globalThis.fetch;
let fetchCalls = 0;
globalThis.fetch = (...args) => { fetchCalls += 1; return originalFetch(...args); };

/* ---- P1：planner 离线产出 TestIntent ------------------------------------ */
const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
record('P1 planner local deterministic TestIntent (offline)',
  intent.executable === false && intent.steps.length > 0
    && intent.boundaries.length > 0 && intent.negativeCases.length > 0 && fetchCalls === 0,
  `steps=${intent.steps.length} boundaries=${intent.boundaries.length} negative=${intent.negativeCases.length} executable=${intent.executable} fetchCalls=${fetchCalls}`);

/* ---- 模板映射原型（与后续实现同一规则的最小版本） ----------------------- */
const TEMPLATE_VERSION = 'pw-draft-template/v1-probe';
const PROMPT = '把 TestIntent 映射为 Playwright 草稿：每个步骤/边界/负向用例一个 test.fixme 占位用例，证据以注释保留。';
const j = JSON.stringify;
function renderBody(it) {
  const lines = [];
  lines.push("const { test, expect } = await import('@playwright/test');");
  lines.push('');
  for (const pre of it.preconditions) lines.push(`// 前置: ${pre.text}`);
  lines.push(`test.describe(${j(it.title)}, () => {`);
  const emit = (name, comments) => {
    lines.push(`  test(${j(name)}, async ({ page }) => {`);
    for (const c of comments) lines.push(`    // ${c}`);
    lines.push("    test.fixme(true, 'ATS-405 draft: awaiting approval (ATS-408)');");
    lines.push('  });');
  };
  for (const s of it.steps) {
    emit(`步骤 ${s.order}: ${s.intent}`, s.evidenceRefs.map((r) => `证据 ${r.requirementId}: ${r.quote}`));
  }
  for (const b of it.boundaries) emit(`边界: ${b.condition}`, b.evidenceRefs.map((r) => `证据 ${r.requirementId}: ${r.quote}`));
  for (const n of it.negativeCases) emit(`负向: ${n.scenario}`, [`预期: ${n.expected}`]);
  lines.push('});');
  return lines.join('\n') + '\n';
}
const GUARD = "throw new Error('GENERATOR_DRAFT_NOT_EXECUTABLE: candidate draft must go through the approval chain (ATS-408) before it may run');";

const bodyA = renderBody(intent);
const bodyB = renderBody(intent);
const coversAll = intent.steps.every((s) => bodyA.includes(s.intent))
  && intent.boundaries.every((b) => bodyA.includes(b.condition))
  && intent.negativeCases.every((n) => bodyA.includes(n.scenario));
record('P2 deterministic TestIntent -> template mapping (prototype)',
  bodyA === bodyB && coversAll && bodyA.includes('test.fixme'),
  `two renders byte-identical=${bodyA === bodyB}; all steps/boundaries/negatives covered=${coversAll}; bytes=${Buffer.byteLength(bodyA)}`);

/* ---- P3：本地确定性 generator provider 走既有回退链 --------------------- */
const localProvider = Object.freeze({
  id: 'generator-local-deterministic',
  async complete(request) {
    const normalized = normalizeModelRequest(request);
    const input = normalized.inputs.find((i) => i.kind === 'test-intent');
    return { text: renderBody(JSON.parse(input.content)) };
  },
});
const request = {
  role: 'generator',
  outputKind: 'playwright-draft',
  instructions: PROMPT,
  inputs: [{ kind: 'test-intent', ref: intent.id, digest: digestOfTestIntent(intent), content: JSON.stringify(intent) }],
};
const before3 = fetchCalls;
const chainResult = await createFallbackChain({ providers: [localProvider] }).run(request, {});
record('P3 local deterministic provider through createFallbackChain (zero network)',
  chainResult.provider === localProvider.id && chainResult.text === bodyA && fetchCalls === before3,
  `provider=${chainResult.provider}; attempts=${chainResult.attempts.length}; ok=${chainResult.attempts[0].ok}; fetchCalls delta=${fetchCalls - before3}`);

/* ---- P4：注入 createAiProvider + mock transport 的协议翻译 -------------- */
let seenUrl = '';
const transport = createTransport({
  fetch: async (url, options) => {
    seenUrl = url;
    const body = JSON.parse(options.body);
    if (!body.messages?.[0]?.content?.includes('TestIntent')) throw new Error('instructions not carried');
    return { status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: bodyA }, finish_reason: 'stop' }] }) };
  },
});
const injected = createAiProvider({
  id: 'probe-mock-openai', protocol: 'openai-chat',
  config: { model: 'probe-model', maxTokens: 2048 }, transport,
});
const injectedResult = await createFallbackChain({ providers: [injected] }).run(request, {});
record('P4 injected createAiProvider path (mock transport, openai-chat)',
  injectedResult.text === bodyA && seenUrl.endsWith('/chat/completions')
    && injected.describe().model === 'probe-model',
  `url=${seenUrl}; provider=${injectedResult.provider}; model=${injected.describe().model}; no real network`);

/* ---- P5：候选区 'wx' 写入拒绝覆盖 --------------------------------------- */
const candidateDir = path.join(tmp, 'candidates');
fs.mkdirSync(candidateDir, { recursive: true });
const fileName = `${intent.id}.spec.mjs.draft`;
const target = path.join(candidateDir, fileName);
const provenance = {
  intentId: intent.id,
  intentDigest: digestOfTestIntent(intent),
  // 输入哈希只覆盖实质内容（createdAt 除外），读者跨时刻可复算。
  inputSha256: sha(JSON.stringify({ intent: substanceOf(intent), requirements: REQUIREMENTS })),
  templateVersion: TEMPLATE_VERSION,
  promptSha256: sha(PROMPT),
  provider: { id: localProvider.id, kind: 'deterministic', model: null },
};
const fullCode = `// ATS-405 candidate draft -- NOT EXECUTABLE.\n// provenance: ${JSON.stringify(provenance)}\n${GUARD}\n\n${bodyA}`;
fs.writeFileSync(target, fullCode, { flag: 'wx' });
// 已有代码（模拟用户测试树里的既有文件）
const existing = path.join(candidateDir, 'existing.spec.mjs');
const existingBytes = "test('existing user code', () => {});\n";
fs.writeFileSync(existing, existingBytes);
let refused = false;
try { fs.writeFileSync(existing, fullCode, { flag: 'wx' }); } catch (e) { refused = e.code === 'EEXIST'; }
record('P5 candidate write refuses to overwrite (flag wx)',
  refused && fs.readFileSync(existing, 'utf8') === existingBytes,
  `EEXIST refused=${refused}; existing file byte-identical=${fs.readFileSync(existing, 'utf8') === existingBytes}`);

/* ---- P6：守卫承重——直跑拒绝；去掉守卫可跑通（桩 playwright） ------------ */
// 防线一：`.draft` 后缀 node 根本拒载（ERR_UNKNOWN_FILE_EXTENSION）。
const run0 = spawnSync(process.execPath, [target], { encoding: 'utf8', timeout: 30000 });
const extensionRefused = run0.status !== 0 && run0.stderr.includes('ERR_UNKNOWN_FILE_EXTENSION');
// 桩 @playwright/test：零依赖，test/test.describe/test.fixme 只登记不执行
const stubDir = path.join(tmp, 'stub-run');
fs.mkdirSync(path.join(stubDir, 'node_modules', '@playwright', 'test'), { recursive: true });
fs.writeFileSync(path.join(stubDir, 'node_modules', '@playwright', 'test', 'package.json'),
  JSON.stringify({ name: '@playwright/test', version: '0.0.0', type: 'module', main: 'index.mjs' }));
fs.writeFileSync(path.join(stubDir, 'node_modules', '@playwright', 'test', 'index.mjs'),
  "export const test = Object.assign((name, fn) => {}, { describe: (name, fn) => fn(), fixme: () => {} });\nexport const expect = () => ({});\n");
// 防线二：即使有人把草稿改名成 .mjs 直跑（绕过审批链的真实误用路径），
// 顶部无条件守卫也必须先于任何测试代码触发。
const renamed = path.join(stubDir, `${intent.id}.spec.mjs`);
fs.writeFileSync(renamed, fullCode);
const run1 = spawnSync(process.execPath, [renamed], { encoding: 'utf8', timeout: 30000 });
const guardFired = run1.status !== 0 && run1.stderr.includes('GENERATOR_DRAFT_NOT_EXECUTABLE');
// 对照：去掉守卫的同一份草稿在桩 runner 下可跑通——守卫是承重的。
const unguarded = path.join(stubDir, 'unguarded.spec.mjs');
fs.writeFileSync(unguarded, fullCode.replace(GUARD + '\n', ''));
const run2 = spawnSync(process.execPath, [unguarded], { encoding: 'utf8', timeout: 30000 });
record('P6 execution guard is load-bearing',
  extensionRefused && guardFired && run2.status === 0,
  `bare .draft run: exit=${run0.status}, ERR_UNKNOWN_FILE_EXTENSION=${extensionRefused}; renamed .mjs run: exit=${run1.status}, guard fired=${guardFired}; guard removed + stub runner: exit=${run2.status} (would run)`);

/* ---- P7：溯源可复现 ------------------------------------------------------ */
const header = fullCode.split('\n')[1];
const readBack = JSON.parse(header.replace('// provenance: ', ''));
const intent2 = (await createPlanner().plan({ requirements: REQUIREMENTS })).intent;
const reproducible = readBack.intentDigest === digestOfTestIntent(intent2)
  && readBack.inputSha256 === sha(JSON.stringify({ intent: substanceOf(intent2), requirements: REQUIREMENTS }))
  && readBack.promptSha256 === sha(PROMPT)
  && readBack.provider.kind === 'deterministic';
record('P7 provenance is reproducible from the inputs',
  reproducible,
  `intentDigest recomputable across runs=${readBack.intentDigest === digestOfTestIntent(intent2)}; inputSha256/promptSha256 recomputable; provider honestly marked deterministic`);

/* ---- P8：.draft 后缀不被 Playwright 默认 testMatch 收集 ------------------ */
const defaultTestMatch = /\.(spec|test)\.(c|m)?[jt]sx?$/;
record('P8 draft suffix escapes the default Playwright testMatch',
  !defaultTestMatch.test(fileName) && defaultTestMatch.test('a.spec.mjs'),
  `fileName=${fileName}; matches default testMatch=${defaultTestMatch.test(fileName)}`);

globalThis.fetch = originalFetch;
fs.rmSync(tmp, { recursive: true, force: true });

const pass = rows.filter((r) => r.ok).length;
console.log(`\nPROBE pass: ${pass} / ${rows.length}`);
console.log(`RESULT: ${pass === rows.length ? 'PASS -- deterministic offline generation path is feasible; proceed to implementation' : 'FAIL -- do NOT implement; deliver probe evidence only'}`);
process.exit(pass === rows.length ? 0 : 1);