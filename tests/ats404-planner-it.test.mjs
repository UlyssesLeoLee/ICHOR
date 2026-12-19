/**
 * ATS-404 integration tests: the Planner over the REAL provider abstraction.
 *
 * "Integration" here means the full module-level chain, not a Bridge route
 * (this lane does not touch server/index.mjs):
 *
 *   planner -> createFallbackChain -> createAiProvider -> createTransport
 *           -> protocol translation -> loopback fake model endpoint
 *
 * The loopback endpoint is a local http server on a port reserved with
 * freePort() (no port literal anywhere). NO request leaves the machine:
 * the only endpoint is 127.0.0.1, and the deterministic local path is
 * measured to never call fetch at all.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { freePort } from './helpers/free-port.mjs';

import { createPlanner, executeTestIntent, handoffForGenerator, digestOfTestIntent } from '../server/ai/planner.mjs';
import { createAiProvider } from '../server/ai/provider.mjs';
import { createTransport } from '../server/ai/transport.mjs';

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const REQUIREMENTS = [
  { requirementId: 'REQ-1', text: '用户登录后可以修改昵称。昵称长度最多 20 个字符。' },
];

/** A valid draft for REQUIREMENTS, as a model would answer it. */
const DRAFT = {
  title: '修改昵称',
  preconditions: [{ text: '用户已登录', evidence: [{ requirementId: 'REQ-1', quote: '用户登录后可以修改昵称' }] }],
  steps: [{ order: 1, intent: '修改昵称', evidence: [{ requirementId: 'REQ-1', quote: '用户登录后可以修改昵称' }] }],
  boundaries: [{ condition: '昵称长度最多 20 个字符', evidence: [{ requirementId: 'REQ-1', quote: '昵称长度最多 20 个字符' }] }],
  negativeCases: [{ scenario: '昵称超过 20 个字符', expected: '拒绝保存', evidence: [{ requirementId: 'REQ-1', quote: '昵称长度最多 20 个字符' }] }],
};

/* A loopback fake model endpoint (openai-chat shape). */
const port = await freePort();
let mode = 'ok';
const received = [];
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => { body += chunk; });
  req.on('end', () => {
    received.push({ url: req.url, body: JSON.parse(body || '{}') });
    if (mode === 'rate-limit') {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'slow down' }));
      return;
    }
    if (mode === 'truncated') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '{"title":' }, finish_reason: 'length' }] }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(DRAFT) }, finish_reason: 'stop' }] }));
  });
});
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

function loopbackProvider() {
  return createAiProvider({
    id: 'loopback-model',
    protocol: 'openai-chat',
    config: { baseUrl: `http://127.0.0.1:${port}`, model: 'fake-model', maxTokens: 2048 },
  });
}

/* A workspace fixture whose bytes must not change. */
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ats404-ws-'));
fs.writeFileSync(path.join(workspace, 'requirement.md'), REQUIREMENTS[0].text);
fs.mkdirSync(path.join(workspace, 'tests'));
fs.writeFileSync(path.join(workspace, 'tests', 'a.spec.ts'), "test('a', () => {});\n");

function workspaceDigest() {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(`${path.relative(workspace, full)}:${sha(fs.readFileSync(full))}`);
    }
  };
  walk(workspace);
  return sha(files.join('\n'));
}

test('IT-PL-001: the full chain over the loopback endpoint yields a validated TestIntent', async () => {
  mode = 'ok';
  const before = workspaceDigest();
  const planner = createPlanner({ provider: loopbackProvider() });
  const { intent, provider, attempts } = await planner.plan({ requirements: REQUIREMENTS });
  assert.equal(provider, 'loopback-model');
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].ok, true);
  assert.equal(intent.executable, false);
  assert.equal(intent.title, '修改昵称');
  assert.equal(intent.evidenceRefs[0].sha256, sha(REQUIREMENTS[0].text));
  // The protocol translation really ran: instructions in system, inputs in user.
  const last = received[received.length - 1];
  assert.equal(last.url, '/chat/completions');
  assert.equal(last.body.messages[0].role, 'system');
  assert.ok(last.body.messages[1].content.includes(REQUIREMENTS[0].text));
  assert.equal(workspaceDigest(), before, 'the planner must not touch the workspace');
});

test('IT-PL-002: the deterministic local path never calls fetch (measured, not assumed)', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (...args) => { calls += 1; return original(...args); };
  try {
    const planner = createPlanner();
    const { intent } = await planner.plan({ requirements: REQUIREMENTS });
    assert.equal(intent.executable, false);
    assert.ok(intent.boundaries.length > 0);
    assert.ok(intent.negativeCases.length > 0);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls, 0, 'the local deterministic path must not use the network');
});

test('IT-PL-003: an injected mock transport carries the unified request through the openai protocol', async () => {
  const seen = [];
  const transport = createTransport({
    fetch: async (url, options) => {
      seen.push({ url, options });
      return { status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(DRAFT) }, finish_reason: 'stop' }] }) };
    },
  });
  const planner = createPlanner({
    provider: createAiProvider({
      id: 'mock-openai', protocol: 'openai-chat',
      config: { model: 'm', maxTokens: 1024 }, transport,
    }),
  });
  const { intent } = await planner.plan({ requirements: REQUIREMENTS });
  assert.equal(intent.executable, false);
  assert.equal(seen.length, 1);
  assert.ok(seen[0].url.endsWith('/chat/completions'));
  const body = JSON.parse(seen[0].options.body);
  assert.equal(body.model, 'm');
  assert.equal(body.messages[0].role, 'system');
  assert.ok(body.messages[1].content.includes('REQ-1'));
});

test('IT-PL-004: the anthropic protocol path works through the same planner', async () => {
  const transport = createTransport({
    fetch: async () => ({
      status: 200,
      text: async () => JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(DRAFT) }], stop_reason: 'end_turn' }),
    }),
  });
  const planner = createPlanner({
    provider: createAiProvider({
      id: 'mock-anthropic', protocol: 'anthropic-messages',
      config: { model: 'm', maxTokens: 1024 }, transport,
    }),
  });
  const { intent, provider } = await planner.plan({ requirements: REQUIREMENTS });
  assert.equal(provider, 'mock-anthropic');
  assert.equal(intent.executable, false);
});

test('IT-PL-005: a truncated model answer fails as AI_PROVIDER_OUTPUT_INVALID and leaves the workspace untouched', async () => {
  mode = 'truncated';
  const before = workspaceDigest();
  const planner = createPlanner({ provider: loopbackProvider() });
  await assert.rejects(() => planner.plan({ requirements: REQUIREMENTS }),
    (e) => e.code === 'AI_PROVIDER_OUTPUT_INVALID');
  assert.equal(workspaceDigest(), before);
});

test('IT-PL-006: a rate-limited endpoint keeps its AI error code through the planner', async () => {
  mode = 'rate-limit';
  const before = workspaceDigest();
  const planner = createPlanner({ provider: loopbackProvider() });
  await assert.rejects(() => planner.plan({ requirements: REQUIREMENTS }),
    (e) => e.code === 'AI_PROVIDER_RATE_LIMITED');
  assert.equal(workspaceDigest(), before);
  mode = 'ok';
});

test('IT-PL-007: the approval handoff flow works end to end and still refuses direct execution', async () => {
  const planner = createPlanner({ provider: loopbackProvider() });
  const { intent } = await planner.plan({ requirements: REQUIREMENTS });
  const approval = {
    approvedBy: 'human-reviewer',
    approvedAt: new Date().toISOString(),
    intentId: intent.id,
    intentDigest: digestOfTestIntent(intent),
  };
  const handoff = handoffForGenerator(intent, { approval, requirements: REQUIREMENTS });
  assert.equal(handoff.kind, 'generator-handoff');
  assert.equal(handoff.executable, false);
  assert.throws(() => executeTestIntent(intent), (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
});

test('IT-PL-008: teardown', async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(workspace, { recursive: true, force: true });
});