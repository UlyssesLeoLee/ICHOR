/**
 * ATS-405 integration tests: the Generator over the REAL provider abstraction
 * and a REAL HTTP server for the exported handler.
 *
 * "Integration" here means the full module-level chain, not a Bridge route
 * (this lane does not touch server/index.mjs):
 *
 *   planner -> generator -> createFallbackChain -> createAiProvider
 *           -> createTransport -> protocol translation -> loopback endpoint
 *
 * Ports are reserved with freePort() (no port literal anywhere; the Bridge
 * itself uses the default port (ATS_PORT)). NO request leaves the machine.
 * The deterministic local path is measured to never call fetch at all.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';

import { createPlanner, digestOfTestIntent } from '../server/ai/planner.mjs';
import {
  createGenerator, createGeneratorHandler, renderPlaywrightDraft,
  DRAFT_EXECUTION_GUARD, LOCAL_GENERATOR_PROVIDER_ID,
} from '../server/ai/generator.mjs';
import { createAiProvider } from '../server/ai/provider.mjs';
import { createTransport } from '../server/ai/transport.mjs';

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const REQUIREMENTS = [
  { requirementId: 'REQ-1', text: '用户登录后可以修改昵称。昵称长度最多 20 个字符。' },
];
const { intent: INTENT } = await createPlanner().plan({ requirements: REQUIREMENTS });
const BODY = renderPlaywrightDraft(INTENT);

/* ---- loopback fake model endpoint (openai-chat shape) ------------------- */
const modelPort = await freePort();
let mode = 'ok';
const received = [];
const modelServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    received.push({ url: req.url, body: JSON.parse(body || '{}') });
    if (mode === 'rate-limit') {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'slow down' }));
      return;
    }
    if (mode === 'empty') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: BODY }, finish_reason: 'stop' }] }));
  });
});
await new Promise((resolve) => modelServer.listen(modelPort, '127.0.0.1', resolve));

function loopbackProvider() {
  return createAiProvider({
    id: 'loopback-model',
    protocol: 'openai-chat',
    config: { baseUrl: `http://127.0.0.1:${modelPort}`, model: 'fake-model', maxTokens: 4096 },
  });
}

/* ---- workspace fixture: an existing test tree that must never change ---- */
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-ws-'));
fs.mkdirSync(path.join(workspace, 'tests'));
fs.writeFileSync(path.join(workspace, 'tests', 'a.spec.ts'), "test('a', () => {});\n");
fs.writeFileSync(path.join(workspace, 'requirement.md'), REQUIREMENTS[0].text);
const candidateDir = path.join(workspace, '.aitest', 'candidates');

function treeDigest(dir) {
  const files = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(`${path.relative(dir, full)}:${sha(fs.readFileSync(full))}`);
    }
  };
  walk(dir);
  return sha(files.join('\n'));
}

test('IT-GEN-001: the offline deterministic chain planner->generator->candidate write touches nothing else', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (...args) => { calls += 1; return original(...args); };
  const before = treeDigest(path.join(workspace, 'tests'));
  try {
    const generator = createGenerator();
    const { draft, written, provider, attempts } = await generator.propose({
      intent: INTENT, requirements: REQUIREMENTS, candidateDir,
    });
    assert.equal(provider, LOCAL_GENERATOR_PROVIDER_ID);
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0].ok, true);
    assert.equal(draft.executable, false);
    assert.equal(draft.provenance.provider.kind, 'deterministic');
    assert.equal(draft.provenance.intentDigest, digestOfTestIntent(INTENT));
    assert.equal(fs.readFileSync(written.path, 'utf8'), draft.code);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls, 0, 'the deterministic path must not use the network');
  assert.equal(treeDigest(path.join(workspace, 'tests')), before, 'the existing test tree must not change');
});

test('IT-GEN-002: the loopback endpoint chain yields a draft with honest model provenance', async () => {
  mode = 'ok';
  const generator = createGenerator({ provider: loopbackProvider() });
  const { draft, provider, attempts } = await generator.generate({ intent: INTENT, requirements: REQUIREMENTS });
  assert.equal(provider, 'loopback-model');
  assert.equal(attempts[0].ok, true);
  assert.deepEqual(draft.provenance.provider, { id: 'loopback-model', kind: 'model', model: 'fake-model' });
  // The protocol translation really ran: instructions in system, intent in user.
  const last = received[received.length - 1];
  assert.equal(last.url, '/chat/completions');
  assert.equal(last.body.messages[0].role, 'system');
  assert.ok(last.body.messages[1].content.includes(INTENT.id));
  // The body came from the model, but the guard/provenance were added by US.
  assert.ok(draft.code.includes(DRAFT_EXECUTION_GUARD));
  assert.ok(draft.code.endsWith(BODY));
});

test('IT-GEN-003: the anthropic protocol path works through the same generator', async () => {
  const transport = createTransport({
    fetch: async () => ({
      status: 200,
      text: async () => JSON.stringify({ content: [{ type: 'text', text: BODY }], stop_reason: 'end_turn' }),
    }),
  });
  const generator = createGenerator({
    provider: createAiProvider({
      id: 'mock-anthropic', protocol: 'anthropic-messages',
      config: { model: 'claude-test', maxTokens: 4096 }, transport,
    }),
  });
  const { draft, provider } = await generator.generate({ intent: INTENT, requirements: REQUIREMENTS });
  assert.equal(provider, 'mock-anthropic');
  assert.equal(draft.provenance.provider.model, 'claude-test');
  assert.equal(draft.executable, false);
});

test('IT-GEN-004: the written draft cannot be executed directly (measured with real node processes)', async () => {
  const target = path.join(candidateDir, INTENT.id + '.spec.mjs.draft');
  assert.ok(fs.existsSync(target), 'IT-GEN-001 wrote the candidate');
  // Defence 1: node refuses the unknown extension outright.
  const bare = spawnSync(process.execPath, [target], { encoding: 'utf8', timeout: 30000 });
  assert.notEqual(bare.status, 0);
  assert.ok(bare.stderr.includes('ERR_UNKNOWN_FILE_EXTENSION'));
  // Defence 2: even renamed to .mjs (the real misuse path), the guard fires
  // BEFORE any test code -- proven with a stub @playwright/test that would
  // otherwise let the draft run to completion.
  const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-stub-'));
  fs.mkdirSync(path.join(stubDir, 'node_modules', '@playwright', 'test'), { recursive: true });
  fs.writeFileSync(path.join(stubDir, 'node_modules', '@playwright', 'test', 'package.json'),
    JSON.stringify({ name: '@playwright/test', version: '0.0.0', type: 'module', main: 'index.mjs' }));
  fs.writeFileSync(path.join(stubDir, 'node_modules', '@playwright', 'test', 'index.mjs'),
    "export const test = Object.assign((name, fn) => {}, { describe: (name, fn) => fn(), fixme: () => {} });\nexport const expect = () => ({});\n");
  const renamed = path.join(stubDir, `${INTENT.id}.spec.mjs`);
  fs.copyFileSync(target, renamed);
  const run = spawnSync(process.execPath, [renamed], { encoding: 'utf8', timeout: 30000 });
  assert.notEqual(run.status, 0);
  assert.ok(run.stderr.includes('GENERATOR_DRAFT_NOT_EXECUTABLE'), 'the top-of-file guard must fire first');
  fs.rmSync(stubDir, { recursive: true, force: true });
});

test('IT-GEN-005: proposing over an existing candidate is refused and the bytes never change', async () => {
  const target = path.join(candidateDir, INTENT.id + '.spec.mjs.draft');
  const before = fs.readFileSync(target, 'utf8');
  const beforeTree = treeDigest(path.join(workspace, 'tests'));
  await assert.rejects(() => createGenerator().propose({
    intent: INTENT, requirements: REQUIREMENTS, candidateDir,
  }), (e) => e.code === 'GENERATOR_TARGET_EXISTS');
  assert.equal(fs.readFileSync(target, 'utf8'), before);
  assert.equal(treeDigest(path.join(workspace, 'tests')), beforeTree);
});

test('IT-GEN-006: an empty model answer fails as GENERATOR_OUTPUT_INVALID and writes nothing', async () => {
  mode = 'empty';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-empty-'));
  await assert.rejects(() => createGenerator({ provider: loopbackProvider() }).propose({
    intent: INTENT, requirements: REQUIREMENTS, candidateDir: dir,
  }), (e) => e.code === 'GENERATOR_OUTPUT_INVALID');
  assert.deepEqual(fs.readdirSync(dir), [], 'no half-written candidate');
  fs.rmSync(dir, { recursive: true, force: true });
  mode = 'ok';
});

test('IT-GEN-007: a rate-limited endpoint keeps its AI error code through the generator', async () => {
  mode = 'rate-limit';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-rl-'));
  await assert.rejects(() => createGenerator({ provider: loopbackProvider() }).propose({
    intent: INTENT, requirements: REQUIREMENTS, candidateDir: dir,
  }), (e) => e.code === 'AI_PROVIDER_RATE_LIMITED');
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.rmSync(dir, { recursive: true, force: true });
  mode = 'ok';
});

/* ---- the exported handler over a REAL HTTP server ----------------------- */
const handlerDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats405-handler-'));
const handler = createGeneratorHandler({ generator: createGenerator(), candidateDir: handlerDir });
const apiPort = await freePort();
const apiServer = http.createServer(async (req, res) => {
  if (await handler(req, res)) return;
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ error: 'NOT_FOUND' }));
});
await new Promise((resolve) => apiServer.listen(apiPort, '127.0.0.1', resolve));
const api = (p, options) => fetch(`http://127.0.0.1:${apiPort}${p}`, options);
const post = (p, obj) => api(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(obj) });

test('IT-GEN-008: the handler serves contract/draft/candidates over real HTTP', async () => {
  const contract = await api('/api/generator/contract');
  assert.equal(contract.status, 200);
  assert.equal((await contract.json()).contract, 'playwright-draft/v1');

  const draftRes = await post('/api/generator/draft', { intent: INTENT, requirements: REQUIREMENTS });
  assert.equal(draftRes.status, 200);
  const { draft } = await draftRes.json();
  assert.equal(draft.executable, false);
  assert.deepEqual(fs.readdirSync(handlerDir), [], 'the draft route must not write anything');

  const writeRes = await post('/api/generator/candidates', { intent: INTENT, requirements: REQUIREMENTS });
  assert.equal(writeRes.status, 200);
  const written = await writeRes.json();
  assert.equal(written.fileName, `${INTENT.id}.spec.mjs.draft`);
  assert.ok(!written.path, 'no absolute path is echoed');
  assert.equal(written.sha256, sha(fs.readFileSync(path.join(handlerDir, written.fileName), 'utf8')));
  assert.equal(written.provenance.intentId, INTENT.id);

  // Second write: 409, bytes unchanged.
  const again = await post('/api/generator/candidates', { intent: INTENT, requirements: REQUIREMENTS });
  assert.equal(again.status, 409);
  assert.equal((await again.json()).error, 'GENERATOR_TARGET_EXISTS');
});

test('IT-GEN-009: the handler reports coded client errors and refuses wrong methods', async () => {
  const bad = await post('/api/generator/draft', { intent: { ...INTENT, executable: true }, requirements: REQUIREMENTS });
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'PLANNER_INTENT_NOT_EXECUTABLE');

  const missing = await post('/api/generator/draft', { requirements: REQUIREMENTS });
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error, 'GENERATOR_REQUEST_INVALID');

  const wrongMethod = await api('/api/generator/draft');
  assert.equal(wrongMethod.status, 405);

  const unrelated = await api('/api/sessions');
  assert.equal(unrelated.status, 404); // handler returned false; host answered
});

test('IT-GEN-010: an unexpected internal failure is redacted (no message, no absolute path)', async () => {
  const leaky = createGeneratorHandler({
    generator: { async generate() { throw new Error(`boom at ${workspace}`); } },
    candidateDir: handlerDir,
  });
  const port = await freePort();
  const server = http.createServer(async (req, res) => { await leaky(req, res); });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/generator/draft`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ intent: INTENT, requirements: REQUIREMENTS }),
    });
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.equal(text, JSON.stringify({ error: 'GENERATOR_INTERNAL_ERROR' }));
    assert.ok(!text.includes(workspace));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('IT-GEN-011: teardown', async () => {
  await new Promise((resolve) => modelServer.close(resolve));
  await new Promise((resolve) => apiServer.close(resolve));
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.rmSync(handlerDir, { recursive: true, force: true });
});