/**
 * ATS-110 -- real-Bridge integration tests of the session hardening.
 *
 * IT-110-01..11 (docs/53 §5): token shape, Host/Origin gates, token gate,
 * restart invalidation, dynamic CSP, the startup handshake, the port-conflict
 * SAFE FALLBACK, the default-port policy, and the preserved ATS-105 strict
 * contract (explicit occupied port -> exit 1 + EADDRINUSE).
 *
 * Isolation: freePort() + ATS_DATA_DIR under .ats110-scratch/ + ATS_PORT.
 * Boot window 20s. Host spoofing uses the RAW http client -- fetch()/undici
 * derives Host from the URL and drops the override (the baseline probe's
 * measurement trap, docs/53 §2).
 *
 * Port discipline: no port literal; the default port is READ from the source.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';
import { readHandshake } from '../server/core.mjs';

const root = path.resolve(import.meta.dirname, '..');
const scratch = path.join(root, '.ats110-scratch');
fs.mkdirSync(scratch, { recursive: true });
const data = fs.mkdtempSync(path.join(scratch, 'it-'));

const source = fs.readFileSync(path.join(root, 'server', 'index.mjs'), 'utf8').replace(/\r\n/g, '\n');
const DEFAULT_PORT = Number(source.match(/process\.env\.ATS_PORT\|\|(\d+)/)[1]);
assert.ok(Number.isInteger(DEFAULT_PORT) && DEFAULT_PORT > 0);

const children = [];
function spawnBridge({ port, dataDir, env = {}, noPort = false }) {
  const base = { ...process.env, ATS_DATA_DIR: dataDir, ...env };
  if (noPort) delete base.ATS_PORT;
  else base.ATS_PORT = String(port);
  const cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root, env: base, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let out = '', errText = '';
  cp.stdout.on('data', (d) => { out += d; });
  cp.stderr.on('data', (d) => { errText += d; });
  children.push(cp);
  return { cp, out: () => out, stderr: () => errText };
}
async function ready(port, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) return true;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}
const exited = (cp) => new Promise((resolve) => {
  if (cp.exitCode !== null || cp.signalCode !== null) return resolve();
  cp.once('exit', resolve);
});
async function waitHandshake(dataDir, timeoutMs = 20_000) {
  const file = path.join(dataDir, 'bridge-handshake.json');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const h = readHandshake(file);
    if (h) return h;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}
/** Raw request with a caller-chosen Host header (undici cannot do this). */
const rawGet = (port, hostHeader, urlPath = '/api/health') => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: urlPath, headers: { Host: hostHeader } }, (res) => {
    let b = '';
    res.on('data', (d) => { b += d; });
    res.on('end', () => resolve({ status: res.statusCode, body: b }));
  });
  req.on('error', reject);
  req.end();
});
const api = async (port, endpoint, headers = {}) => {
  const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, { headers, signal: AbortSignal.timeout(5000) });
  return [r.status, await r.json(), r];
};

const portA = await freePort();
const dirA = path.join(data, 'a');
let bridgeA, tokenA, tokenBeforeRestart;

test('IT-110-01: the Bridge boots; the session token is 48 hex; health/session report the port', async () => {
  bridgeA = spawnBridge({ port: portA, dataDir: dirA });
  assert.ok(await ready(portA), 'the Bridge must boot within 20s');
  const [hs, hb] = await api(portA, '/api/health');
  assert.equal(hs, 200);
  assert.equal(hb.port, portA);
  const [ss, sb] = await api(portA, '/api/session');
  assert.equal(ss, 200);
  assert.match(sb.token, /^[0-9a-f]{48}$/);
  assert.equal(sb.port, portA);
  tokenA = sb.token;
  tokenBeforeRestart = sb.token;
});

test('IT-110-02: illegal Host and wrong-port Host are refused (raw client)', async () => {
  const evil = await rawGet(portA, 'evil.example');
  assert.equal(evil.status, 403);
  assert.equal(JSON.parse(evil.body).error, 'INVALID_HOST');
  const wrongPort = await rawGet(portA, `127.0.0.1:${portA + 1}`);
  assert.equal(wrongPort.status, 403);
  assert.equal(JSON.parse(wrongPort.body).error, 'INVALID_HOST');
  const good = await rawGet(portA, `localhost:${portA}`);
  assert.equal(good.status, 200);
});

test('IT-110-03: foreign Origin refused; whitelisted Origin gets the CORS echo', async () => {
  const [bad, bb] = await api(portA, '/api/session', { Origin: 'https://evil.example' });
  assert.equal(bad, 403);
  assert.equal(bb.error, 'ORIGIN_NOT_ALLOWED');
  const [ok, , r] = await api(portA, '/api/session', { Origin: 'http://localhost:3000' });
  assert.equal(ok, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  // The Bridge's OWN origin (the actual port) is whitelisted too.
  const [own] = await api(portA, '/api/session', { Origin: `http://127.0.0.1:${portA}` });
  assert.equal(own, 200);
});

test('IT-110-04: missing or wrong token is 401 INVALID_SESSION', async () => {
  const [no, nb] = await api(portA, '/api/projects');
  assert.equal(no, 401);
  assert.equal(nb.error, 'INVALID_SESSION');
  const [wrong, wb] = await api(portA, '/api/projects', { 'X-ATS-Token': 'f'.repeat(48) });
  assert.equal(wrong, 401);
  assert.equal(wb.error, 'INVALID_SESSION');
  const [ok] = await api(portA, '/api/projects', { 'X-ATS-Token': tokenA });
  assert.equal(ok, 200);
});

test('IT-110-05: a restart invalidates the old token', async () => {
  bridgeA.cp.kill();
  await exited(bridgeA.cp);
  bridgeA = spawnBridge({ port: portA, dataDir: dirA });
  assert.ok(await ready(portA), 'the Bridge must reboot on the same port/data dir');
  const [, sb] = await api(portA, '/api/session');
  assert.match(sb.token, /^[0-9a-f]{48}$/);
  assert.notEqual(sb.token, tokenBeforeRestart, 'the token must be process-random');
  const [old, ob] = await api(portA, '/api/projects', { 'X-ATS-Token': tokenBeforeRestart });
  assert.equal(old, 401);
  assert.equal(ob.error, 'INVALID_SESSION');
  tokenA = sb.token;
});

test('IT-110-06: the CSP names the ACTUAL port, not a hardcoded default', async () => {
  const r = await fetch(`http://127.0.0.1:${portA}/fallback.html`, { signal: AbortSignal.timeout(5000) });
  assert.equal(r.status, 200);
  const csp = r.headers.get('content-security-policy') || '';
  const connectSrc = (csp.match(/connect-src[^;]*/) || [''])[0];
  assert.ok(connectSrc.includes(`http://127.0.0.1:${portA}`), `CSP must name the actual port: ${connectSrc}`);
  assert.ok(connectSrc.includes(`http://localhost:${portA}`), connectSrc);
  assert.ok(connectSrc.includes("'self'"), connectSrc);
  assert.ok(!connectSrc.includes(`:${DEFAULT_PORT} `) || portA === DEFAULT_PORT,
    'a non-default actual port must not leave the default port in connect-src');
});

test('IT-110-07: the handshake file and the ATS_HANDSHAKE line publish the endpoint (no token)', async () => {
  const h = await waitHandshake(dirA);
  assert.ok(h, 'the handshake file must exist');
  assert.equal(h.port, portA);
  assert.equal(h.pid, bridgeA.cp.pid);
  assert.equal(h.requestedPort, portA);
  assert.equal(h.fallback, null);
  assert.ok(!JSON.stringify(h).includes(tokenA), 'the handshake must never carry the token');
  const deadline = Date.now() + 5000;
  while (!bridgeA.out().includes('ATS_HANDSHAKE ') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  const line = bridgeA.out().split('\n').find((l) => l.startsWith('ATS_HANDSHAKE '));
  assert.ok(line, 'stdout must carry the ATS_HANDSHAKE line');
  assert.equal(JSON.parse(line.slice('ATS_HANDSHAKE '.length)).port, portA);
  // The ATS-105 stdout line is preserved.
  assert.ok(bridgeA.out().includes(`AI Test Studio bridge: http://127.0.0.1:${portA}/fallback.html`));
});

test('IT-110-08: port conflict -> SAFE FALLBACK to a random port, gates follow', async () => {
  const dirB = path.join(data, 'b');
  const b = spawnBridge({ port: portA, dataDir: dirB, env: { ATS_PORT_FALLBACK: 'random' } });
  const h = await waitHandshake(dirB);
  assert.ok(h, 'the fallback Bridge must publish a handshake');
  assert.notEqual(h.port, portA, 'the fallback must NOT bind the occupied port');
  assert.ok(h.port > 0 && h.port <= 65535);
  assert.deepEqual(h.fallback, { requestedPort: portA, reason: 'port-conflict' });
  assert.ok(await ready(h.port), 'the fallback port must answer /api/health');
  // The diagnosis stays visible (ATS-105), the fallback is announced.
  const deadline = Date.now() + 5000;
  while (!b.stderr().includes('EADDRINUSE') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  assert.match(b.stderr(), /EADDRINUSE/);
  assert.match(b.stderr(), /falling back/);
  // Gates follow the ACTUAL port: good Host passes, foreign Host refused,
  // token gate intact, CSP names the fallback port.
  const good = await rawGet(h.port, `127.0.0.1:${h.port}`);
  assert.equal(good.status, 200);
  const evil = await rawGet(h.port, 'evil.example');
  assert.equal(evil.status, 403);
  const wrongPort = await rawGet(h.port, `127.0.0.1:${portA}`);
  assert.equal(wrongPort.status, 403, 'the OLD port must not pass the Host gate on the fallback listener');
  const [no] = await api(h.port, '/api/projects');
  assert.equal(no, 401);
  const [ss, sb] = await api(h.port, '/api/session');
  assert.equal(ss, 200);
  assert.equal(sb.port, h.port);
  const [ok] = await api(h.port, '/api/projects', { 'X-ATS-Token': sb.token });
  assert.equal(ok, 200);
  const page = await fetch(`http://127.0.0.1:${h.port}/fallback.html`, { signal: AbortSignal.timeout(5000) });
  const connectSrc = ((page.headers.get('content-security-policy') || '').match(/connect-src[^;]*/) || [''])[0];
  assert.ok(connectSrc.includes(`:${h.port}`), `CSP must follow the fallback port: ${connectSrc}`);
  // The original Bridge is untouched on its own port.
  const [still] = await api(portA, '/api/health');
  assert.equal(still, 200);
  b.cp.kill();
  await exited(b.cp);
});

test('IT-110-09: with no ATS_PORT the default-port policy publishes a consistent handshake', async () => {
  const dirC = path.join(data, 'c');
  const c = spawnBridge({ dataDir: dirC, noPort: true });
  const h = await waitHandshake(dirC);
  assert.ok(h, 'the default-port Bridge must publish a handshake');
  assert.ok(await ready(h.port), 'the handshake port must answer');
  const [, hb] = await api(h.port, '/api/health');
  assert.equal(hb.port, h.port);
  if (h.port === DEFAULT_PORT) {
    assert.equal(h.fallback, null, 'binding the default port is not a fallback');
  } else {
    assert.deepEqual(h.fallback, { requestedPort: DEFAULT_PORT, reason: 'port-conflict' },
      'any other port must be an announced fallback of the default port');
  }
  assert.equal(h.requestedPort, DEFAULT_PORT);
  c.cp.kill();
  await exited(c.cp);
});

test('IT-110-10: an EXPLICIT occupied port without the fallback flag keeps the ATS-105 contract', async () => {
  const dirD = path.join(data, 'd');
  const d = spawnBridge({ port: portA, dataDir: dirD });
  const timer = setTimeout(() => { try { d.cp.kill(); } catch { /* gone */ } }, 20_000);
  await exited(d.cp);
  clearTimeout(timer);
  assert.equal(d.cp.exitCode, 1, 'the strict path must exit 1 (IT-105-01 contract)');
  assert.match(d.stderr(), /EADDRINUSE/);
  assert.equal(readHandshake(path.join(dirD, 'bridge-handshake.json')), null, 'a refused start publishes no handshake');
});

test.after(async () => {
  for (const cp of children) { try { cp.kill(); } catch { /* gone */ } }
  await Promise.all(children.map((cp) => exited(cp)));
  fs.rmSync(data, { recursive: true, force: true });
});