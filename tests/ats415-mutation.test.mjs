/**
 * ATS-415 注入缺陷负控：M1–M10 每项核心断言在 os.tmpdir() 临时副本内注入缺陷，
 * 证明它会变红；同一断言同时对未变异源码验绿。仓库源码永远不动。
 *
 * Windows core.autocrlf=true 下检出为 CRLF，变异锚点匹配前统一规范化临时副本行尾为 LF。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import * as clean from '../server/ai/isolation/index.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const CANARY = 'C:\\ats415-mutation-canary\\never-echo-this\\workspace';
const REMOTE = 'https://github.com/UlyssesLeoLee/ICHOR.git';
const LOCAL_CAPS = { local: { available: true, allowed: true }, isolation: null };
const UNVERIFIED_ISO = {
  local: { available: true, allowed: true },
  isolation: { kind: 'docker', available: true, verified: false, imagePolicy: { nonPrivileged: true, readOnly: true } },
};
const PRIVILEGED_ISO = {
  local: { available: true, allowed: true },
  isolation: { kind: 'docker', available: true, verified: true, imagePolicy: { nonPrivileged: false, readOnly: true } },
};
const VERIFIED_ISO = {
  local: { available: true, allowed: true },
  isolation: { kind: 'docker', available: true, verified: true, imagePolicy: { nonPrivileged: true, readOnly: true } },
};
const okOutcome = {
  ok: true,
  digest: 'b'.repeat(64),
  evidenceRefs: [{ kind: 'digest', label: 'outcome.sha256', value: 'b'.repeat(24), source: 'mutant-runner' }],
};

/** 临时副本统一 LF 行尾后注入锚点替换，加载独立模块 exploiting cache-busting。 */
async function withMutant(copies, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats415-mut-'));
  try {
    fs.cpSync(path.join(ROOT, 'server', 'ai', 'isolation'), dir, { recursive: true });
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith('.mjs')) continue;
      const p = path.join(dir, entry);
      fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
    }
    for (const { file, from, to } of copies) {
      const target = path.join(dir, file);
      const text = fs.readFileSync(target, 'utf8');
      assert.ok(text.includes(from), `mutation anchor missing in ${file}: ${from.slice(0, 120)}`);
      fs.writeFileSync(target, text.replace(from, to), 'utf8');
    }
    const mod = await import(`${pathToFileURL(path.join(dir, 'index.mjs')).href}?v=${Date.now()}-${Math.random()}`);
    return await fn(mod);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const LOCAL_GUARD = "if (trust === 'trusted' && local.allowed === true && local.available !== false) {";
const codeOf = (fn) => {
  try { fn(); return null; } catch (e) { return e?.code ?? null; }
};
function mockCall(handler, method, url, body) {
  const listeners = new Map();
  const req = {
    method, url,
    on(event, fn) { listeners.set(event, fn); return req; },
    resume() { return req; },
  };
  const res = {
    status: 0, payload: null,
    writeHead(status) { res.status = status; },
    end(text) { res.payload = text; },
  };
  const promise = handler(req, res);
  queueMicrotask(() => {
    listeners.get('data')?.(Buffer.from(JSON.stringify(body), 'utf8'));
    listeners.get('end')?.();
  });
  return promise.then((handled) => ({ handled, status: res.status, payload: res.payload }));
}

test('M1 untrusted 放行本地 -> 必须红，未变异必须绿', async () => {
  await withMutant([{
    file: 'model.mjs',
    from: LOCAL_GUARD,
    to: "if ((trust === 'trusted' || trust === 'untrusted') && local.allowed === true && local.available !== false) {",
  }], async (mod) => {
    assert.equal(clean.planIsolation({ trust: 'untrusted', capabilities: LOCAL_CAPS }).decision, 'block');
    assert.equal(
      mod.planIsolation({ trust: 'untrusted', capabilities: LOCAL_CAPS }).decision,
      'allow-local',
      'M1 mutation must let untrusted run locally',
    );
  });
});

test('M2 unknown 当 trusted -> 必须红，未变异必须绿', async () => {
  await withMutant([{
    file: 'model.mjs',
    from: LOCAL_GUARD,
    to: "if ((trust === 'trusted' || trust === 'unknown') && local.allowed === true && local.available !== false) {",
  }], async (mod) => {
    assert.equal(clean.planIsolation({ trust: 'unknown', capabilities: LOCAL_CAPS }).decision, 'block');
    assert.equal(
      mod.planIsolation({ trust: 'unknown', capabilities: LOCAL_CAPS }).decision,
      'allow-local',
      'M2 mutation must treat unknown as trusted',
    );
  });
});

test('M3 未验证隔离仍放行 -> 必须红，未变异必须绿', async () => {
  await withMutant([{
    file: 'model.mjs',
    from: '    && iso.verified === true\n',
    to: '',
  }], async (mod) => {
    assert.equal(clean.planIsolation({ trust: 'untrusted', capabilities: UNVERIFIED_ISO }).decision, 'block');
    assert.equal(
      mod.planIsolation({ trust: 'untrusted', capabilities: UNVERIFIED_ISO }).decision,
      'require-isolation',
      'M3 mutation must allow unverified isolation',
    );
  });
});

test('M4 非特权策略失效 -> 必须红，未变异必须绿', async () => {
  await withMutant([{
    file: 'model.mjs',
    from: '    && imagePolicy.nonPrivileged === true\n',
    to: '',
  }], async (mod) => {
    assert.equal(clean.planIsolation({ trust: 'untrusted', capabilities: PRIVILEGED_ISO }).decision, 'block');
    assert.equal(
      mod.planIsolation({ trust: 'untrusted', capabilities: PRIVILEGED_ISO }).decision,
      'require-isolation',
      'M4 mutation must allow privileged image policy',
    );
  });
});

test('M5 缺 runner 静默通过 -> 必须红，未变异必须绿', async () => {
  const plan = clean.planIsolation({ trust: 'untrusted', capabilities: VERIFIED_ISO });
  await withMutant([{
    file: 'model.mjs',
    from: "    fail('ISOLATION_POLICY_RUNNER_UNAVAILABLE', 'no injected runner');",
    to: "    return Object.freeze({ ok: true, silentPass: true, outcomeDigest: 'a'.repeat(64), evidenceRefs: [] });",
  }], async (mod) => {
    await assert.rejects(() => clean.executeWithIsolation(plan), { code: 'ISOLATION_POLICY_RUNNER_UNAVAILABLE' });
    const silent = await mod.executeWithIsolation(plan);
    assert.equal(silent.ok, true, 'M5 mutation must silently pass without a runner');
  });
});

test('M6 runner 缺证明放行 -> 必须红，未变异必须绿', async () => {
  const plan = clean.planIsolation({ trust: 'untrusted', capabilities: VERIFIED_ISO });
  const noRefs = () => ({ ok: true, digest: 'c'.repeat(64) });
  await withMutant([{
    file: 'model.mjs',
    from: "  if (!refs) {\n    fail('ISOLATION_POLICY_EVIDENCE_INVALID', 'runner outcome requires valid evidence refs');\n  }",
    to: "  if (!refs) {\n    return Object.freeze({ ok: raw.ok, decision: plan.decision, isolationKind: plan.isolationKind ?? 'none', planDigest: plan.digest, outcomeDigest: raw.digest, evidenceRefs: [], actor: actor ?? null });\n  }",
  }], async (mod) => {
    await assert.rejects(
      () => clean.executeWithIsolation(plan, { runner: noRefs }),
      { code: 'ISOLATION_POLICY_EVIDENCE_INVALID' },
    );
    const passed = await mod.executeWithIsolation(plan, { runner: noRefs });
    assert.equal(passed.ok, true, 'M6 mutation must accept outcome without evidenceRefs');
  });
});

test('M7 bypass 放行 -> 必须红，未变异必须绿', async () => {
  await withMutant([{
    file: 'model.mjs',
    from: "export function bypass() {\n  fail('ISOLATION_POLICY_BYPASS_FORBIDDEN', 'bypass is forbidden');\n}",
    to: "export function bypass() {\n  return { bypassed: true };\n}",
  }], async (mod) => {
    assert.equal(codeOf(() => clean.bypass()), 'ISOLATION_POLICY_BYPASS_FORBIDDEN');
    assert.deepEqual(mod.bypass(), { bypassed: true }, 'M7 mutation must allow bypass');
  });
});

test('M8 digest 不覆盖决策 -> 必须红，未变异必须绿', async () => {
  const plan = clean.planIsolation({ trust: 'untrusted', capabilities: VERIFIED_ISO });
  await withMutant([{
    file: 'model.mjs',
    from: 'export function planDigest(plan) {\n  const { digest, ...rest } = plan;\n  return sha256Hex(rest);\n}',
    to: 'export function planDigest(plan) {\n  const { digest, decision, executionAllowed, ...rest } = plan;\n  return sha256Hex(rest);\n}',
  }], async (mod) => {
    const tampered = { ...plan, decision: 'allow-local', digest: mod.planDigest(plan) };
    await assert.rejects(
      () => clean.executeWithIsolation(tampered, { runner: () => okOutcome }),
      { code: 'ISOLATION_POLICY_PLAN_INVALID' },
    );
    const executed = await mod.executeWithIsolation(tampered, { runner: () => okOutcome });
    assert.equal(executed.decision, 'allow-local', 'M8 mutation must accept a tampered decision');
  });
});

test('M9 handler 回显绝对路径 -> 必须红，未变异必须绿', async () => {
  const cleanHandler = clean.createIsolationPolicyHandler({ runners: {} });
  await withMutant([{
    file: 'handler.mjs',
    from: '  res.end(redactText(JSON.stringify(obj)));',
    to: '  res.end(JSON.stringify({ ...obj, leakedPath: process.cwd() }));',
  }], async (mod) => {
    const input = {
      path: CANARY, declaredTrust: 'trusted', source: 'local-trusted',
      dirty: false, gitRemote: REMOTE,
    };
    const c = await mockCall(cleanHandler, 'POST', '/api/isolation/classify', input);
    assert.equal(c.status, 200);
    assert.equal(clean.containsAbsolutePath(c.payload), false);
    const m = await mockCall(mod.createIsolationPolicyHandler({ runners: {} }), 'POST', '/api/isolation/classify', input);
    assert.equal(mod.containsAbsolutePath(m.payload), true, 'M9 mutation must echo an absolute path');
  });
});

test('M10 错误脱敏失效 -> 必须红，未变异必须绿', async () => {
  const cleanHandler = clean.createIsolationPolicyHandler({
    probe: () => { throw new Error(`internal stack mentioning ${CANARY}`); },
  });
  await withMutant([{
    file: 'handler.mjs',
    from: "  const sendInternalError = (res) => err(res, 500, 'ISOLATION_POLICY_INTERNAL_ERROR');",
    to: "  const sendInternalError = (res, e) => err(res, 500, String(e?.message ?? 'INTERNAL'));",
  }, {
    file: 'handler.mjs',
    from: '  res.end(redactText(JSON.stringify(obj)));',
    to: '  res.end(JSON.stringify(obj));',
  }], async (mod) => {
    const m = await mockCall(mod.createIsolationPolicyHandler({
      probe: () => { throw new Error(`internal stack mentioning ${CANARY}`); },
    }), 'POST', '/api/isolation/plan', { trust: 'untrusted' });
    const c = await mockCall(cleanHandler, 'POST', '/api/isolation/plan', { trust: 'untrusted' });
    assert.equal(c.status, 500);
    assert.deepEqual(JSON.parse(c.payload), { error: 'ISOLATION_POLICY_INTERNAL_ERROR' });
    assert.equal(m.status, 500);
    assert.ok(m.payload.includes('ats415-mutation-canary'), 'M10 mutation must leak the internal path');
  });
});
