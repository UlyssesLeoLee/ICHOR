/**
 * ATS-413 ｜ 闸门修订的单元测试：二进制摘要保真（GATE-001）与撤销回读（GATE-002）。
 *
 * 两个探针观察缺口（docs/evidence/ATS-413/PROBE.md #13/#14）的修复证明：
 *   - 二进制内容按原始字节哈希，不经 utf8 有损转换；
 *   - 闸门回读当前授权记录：撤销即刻失效、重启后仍失效、伪造快照无效、
 *     冷视图 fail-closed。
 *
 * 进程内测试：真实临时目录 + 内存/文件持久化存储，不启动 Bridge，不发网络。
 * Run: node --test tests/ats413-gate.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import {
  authorizeEgress,
  resolveEgressInputs,
  readScopedInput,
} from '../server/security/egress-gate.mjs';
import { createEgressConsentStore, describeEgressScope } from '../server/security/egress-consent.mjs';

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ats413-gate-'));
test.after(() => fs.rmSync(base, { recursive: true, force: true }));

const root = path.join(base, 'proj');
fs.mkdirSync(path.join(root, '.aitest'), { recursive: true });
fs.writeFileSync(path.join(root, 'notes.txt'), '正常业务内容\n');
// 非法 UTF-8 字节序列（0xff/0xfe 不是合法 utf8 首字节）+ PNG 魔数片段。
const BIN = Buffer.from([0xff, 0xfe, 0x00, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x80, 0xc0]);
fs.writeFileSync(path.join(root, 'shot.bin'), BIN);
const project = { id: 'proj_413', root };
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function memStore(now = () => Date.now()) {
  let records = [];
  return createEgressConsentStore({ list: async () => records, persist: async (r) => { records = r; }, now });
}
async function grantFor(store, inputs, ttlSeconds) {
  const preview = store.preview(inputs);
  return store.confirm({ previewId: preview.previewId, inputs, ttlSeconds });
}
const resolve = (inputs) => resolveEgressInputs({ project, inputs });

/* ------------------------- GATE-001 二进制保真 ------------------------- */

test('UT-413-B01: a binary file digest is the digest of the RAW bytes', () => {
  const [item] = resolve([{ kind: 'file', ref: 'shot.bin' }]);
  assert.equal(item.digest, sha(BIN), '摘要必须是原始字节的 SHA-256，不是 utf8 有损转换后的摘要');
  assert.equal(item.bytes, BIN.length, '字节数必须是真实文件大小');
  assert.equal(item.encoding, 'binary', 'utf8 预览有损时必须标记 binary');
  // 负对照：utf8 有损路径的摘要确实不同（缺口曾经存在）。
  const lossy = sha(Buffer.from(BIN.toString('utf8'), 'utf8'));
  assert.notEqual(item.digest, lossy);
});

test('UT-413-B02: a text file keeps the exact pre-fix digest (utf8 round-trip)', () => {
  const [item] = resolve([{ kind: 'file', ref: 'notes.txt' }]);
  const text = fs.readFileSync(path.join(root, 'notes.txt'), 'utf8');
  assert.equal(item.digest, sha(Buffer.from(text, 'utf8')));
  assert.equal(item.encoding, 'utf8');
  assert.equal(item.bytes, Buffer.byteLength(text, 'utf8'));
});

test('UT-413-B03: binary scope binding -- preview/confirm/check share the byte digest; a byte change invalidates', async () => {
  const store = memStore();
  const inputs = [{ kind: 'file', ref: 'shot.bin' }];
  const resolved = resolve(inputs);
  assert.equal(resolved[0].digest, sha(BIN));
  const consent = await grantFor(store, resolved);
  assert.equal(consent.scopeDigest, describeEgressScope(resolved).scopeDigest);
  assert.equal(authorizeEgress({ project, inputs, consent, consentStore: store }).allowed, true);
  // 追加一个字节：摘要变化，授权失效。
  fs.appendFileSync(path.join(root, 'shot.bin'), Buffer.from([0x00]));
  const after = authorizeEgress({ project, inputs, consent, consentStore: store });
  assert.equal(after.allowed, false);
  assert.equal(after.code, 'EGRESS_CONSENT_SCOPE_MISMATCH');
  fs.writeFileSync(path.join(root, 'shot.bin'), BIN); // 还原，供后续用例
});

/* ------------------------- GATE-002 撤销回读 ------------------------- */

test('UT-413-S01: a stale granted snapshot is refused after revocation (the gate reads back)', async () => {
  const store = memStore();
  const inputs = [{ kind: 'file', ref: 'notes.txt' }];
  const consent = await grantFor(store, resolve(inputs));
  const stale = { ...consent }; // 撤销前的 granted 快照
  await store.revoke(consent.id);
  const verdict = authorizeEgress({ project, inputs, consent: stale, consentStore: store });
  assert.equal(verdict.allowed, false, '持旧快照不能过闸门（探针缺口 #14 的修复）');
  assert.equal(verdict.code, 'EGRESS_CONSENT_REVOKED');
});

test('UT-413-S02: revocation survives a restart (file-backed store, fresh instance)', async () => {
  const file = path.join(base, 'consents.json');
  const load = async () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);
  const save = async (r) => fs.writeFileSync(file, JSON.stringify(r));
  const store1 = createEgressConsentStore({ list: load, persist: save });
  const inputs = [{ kind: 'file', ref: 'notes.txt' }];
  const consent = await grantFor(store1, resolve(inputs));
  const stale = { ...consent };
  await store1.revoke(consent.id);
  // 「重启」：新实例读同一份持久化记录。Bridge 接线每次请求先 find()。
  const store2 = createEgressConsentStore({ list: load, persist: save });
  await store2.find(consent.id);
  const viaFind = authorizeEgress({ project, inputs, consent: stale, consentStore: store2 });
  assert.equal(viaFind.allowed, false);
  assert.equal(viaFind.code, 'EGRESS_CONSENT_REVOKED');
  // 即使不先 find()：急切预热后（一个微任务）视图就绪，仍拒绝。
  const store3 = createEgressConsentStore({ list: load, persist: save });
  await new Promise((r) => setImmediate(r));
  const warm = authorizeEgress({ project, inputs, consent: stale, consentStore: store3 });
  assert.equal(warm.allowed, false);
  assert.equal(warm.code, 'EGRESS_CONSENT_REVOKED');
});

test('UT-413-S03: a cold current-view fails CLOSED (EGRESS_CONSENT_UNVERIFIED)', async () => {
  const file = path.join(base, 'consents-cold.json');
  const load = async () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);
  const save = async (r) => fs.writeFileSync(file, JSON.stringify(r));
  const store1 = createEgressConsentStore({ list: load, persist: save });
  const inputs = [{ kind: 'file', ref: 'notes.txt' }];
  const consent = await grantFor(store1, resolve(inputs));
  // 新实例创建后**同步**立刻判定：视图未就绪，不能信任快照。
  const store2 = createEgressConsentStore({ list: load, persist: save });
  const cold = authorizeEgress({ project, inputs, consent: { ...consent }, consentStore: store2 });
  assert.equal(cold.allowed, false);
  assert.equal(cold.code, 'EGRESS_CONSENT_UNVERIFIED');
});

test('UT-413-S04: a forged snapshot (tampered state/scopeDigest/kinds) has no effect', async () => {
  const store = memStore();
  const inputs = [{ kind: 'file', ref: 'notes.txt' }];
  const consent = await grantFor(store, resolve(inputs));
  await store.revoke(consent.id);
  // 攻击者把快照改回 granted、并伪造 scopeDigest 试图覆盖别的文件。
  const forged = { ...consent, state: 'granted', revokedAt: null, scopeDigest: 'f'.repeat(64), kinds: ['file', 'requirement', 'run', 'evidence'] };
  const verdict = authorizeEgress({ project, inputs: [{ kind: 'file', ref: 'notes.txt' }], consent: forged, consentStore: store });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.code, 'EGRESS_CONSENT_REVOKED', '判定用的是存储里的记录，不是快照字段');
});

test('UT-413-S05: a record deleted from the store is refused; current() semantics', async () => {
  let records = [];
  const store = createEgressConsentStore({ list: async () => records, persist: async (r) => { records = r; } });
  const inputs = [{ kind: 'file', ref: 'notes.txt' }];
  const consent = await grantFor(store, resolve(inputs));
  assert.equal(store.current(consent.id).state, 'granted');
  assert.equal(store.current('egr_000000000000000000000000'), null, '不存在的记录返回 null');
  records = []; // 记录被外部删除
  await store.all(); // 刷新视图
  const verdict = authorizeEgress({ project, inputs, consent: { ...consent }, consentStore: store });
  assert.equal(verdict.allowed, false);
  assert.equal(verdict.code, 'EGRESS_CONSENT_REQUIRED');
});

test('UT-413-S06: a minimal store without current() keeps the pre-413 behaviour (compat)', async () => {
  const store = memStore();
  const inputs = [{ kind: 'file', ref: 'notes.txt' }];
  const consent = await grantFor(store, resolve(inputs));
  const minimal = { check: store.check };
  assert.equal(authorizeEgress({ project, inputs, consent, consentStore: minimal }).allowed, true);
});

test('UT-413-S07: readScopedInput still refuses escapes (regression of the fix surface)', () => {
  const codeOf = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };
  assert.equal(codeOf(() => readScopedInput(root, { kind: 'file', ref: '../outside.txt' })), 'EGRESS_GATE_SCOPE_INVALID');
  assert.equal(codeOf(() => readScopedInput(root, { kind: 'file', ref: path.join(base, 'x') })), 'EGRESS_GATE_SCOPE_INVALID');
});