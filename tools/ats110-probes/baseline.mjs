/**
 * ATS-110 baseline probe -- MEASURES the session/port surface as it is
 * BEFORE the hardening, so docs/53's 「现状实测」 section quotes facts and
 * not recollection.
 *
 * Measured:
 *   B1  /api/session token shape (process-random hex) and restart invalidation;
 *   B2  illegal Host -> 403 INVALID_HOST; foreign Origin -> 403 ORIGIN_NOT_ALLOWED;
 *   B3  allowed Origin gets the CORS answer headers;
 *   B4  missing/wrong token -> 401 INVALID_SESSION;
 *   B5  the CSP connect-src of a served static file (hardcoded default port?);
 *   B6  a non-default ATS_PORT boots, but the CSP still names the default port
 *       (ADR §3.1 hard constraint 2);
 *   B7  an occupied port ends the Bridge with exit 1 + the ATS-105 diagnosis
 *       (the behaviour ATS-110 turns into a safe fallback).
 *
 * Port discipline: no port literal here. The default port is READ from the
 * Bridge source (the ATS_PORT fallback), every other port comes from
 * freePort(). Data dirs live under .ats110-scratch/ inside the worktree.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from '../../tests/helpers/free-port.mjs';

/**
 * A request with a CALLER-CHOSEN Host header. fetch() (undici) derives Host
 * from the URL and silently drops the override, so the Host gate can only
 * be measured with the raw client.
 */
const rawGet = (port, hostHeader, urlPath = '/api/health') => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: urlPath, headers: { Host: hostHeader } }, (res) => {
    let b = '';
    res.on('data', (d) => { b += d; });
    res.on('end', () => resolve({ status: res.statusCode, body: b }));
  });
  req.on('error', reject);
  req.end();
});

const root = path.resolve(import.meta.dirname, '..', '..');
const scratch = path.join(root, '.ats110-scratch');
fs.mkdirSync(scratch, { recursive: true });
const data = fs.mkdtempSync(path.join(scratch, 'baseline-'));

const source = fs.readFileSync(path.join(root, 'server', 'index.mjs'), 'utf8').replace(/\r\n/g, '\n');
const DEFAULT_PORT = Number(source.match(/process\.env\.ATS_PORT\|\|(\d+)/)[1]);
assert.ok(Number.isInteger(DEFAULT_PORT) && DEFAULT_PORT > 0, 'the default port must be readable from the source');

const children = [];
function spawnBridge({ port, dataDir, env = {} }) {
  const cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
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
const killAll = () => {
  for (const cp of children) { try { cp.kill(); } catch { /* gone */ } }
};

const lines = [];
const say = (s) => { lines.push(s); console.log(s); };

try {
  // ---- B1..B5 on one Bridge at a non-default port -------------------------
  const port = await freePort();
  const dirA = path.join(data, 'a');
  const a = spawnBridge({ port, dataDir: dirA });
  assert.ok(await ready(port), 'B0: the Bridge must boot on a free non-default port');
  say(`B0 boot: non-default ATS_PORT=${port} -> /api/health 200 (20s window)`);

  const base = `http://127.0.0.1:${port}`;
  const session1 = await (await fetch(`${base}/api/session`)).json();
  say(`B1 token: /^[0-9a-f]{48}$/ -> ${/^[0-9a-f]{48}$/.test(session1.token)} (len=${session1.token.length})`);

  const badHost = await rawGet(port, 'evil.example');
  say(`B2 illegal Host (raw http.request): status=${badHost.status} body=${badHost.body}`);
  const badOrigin = await fetch(`${base}/api/session`, { headers: { Origin: 'https://evil.example' } });
  say(`B2 foreign Origin: status=${badOrigin.status} error=${(await badOrigin.json()).error}`);
  const wrongPortHost = await rawGet(port, `127.0.0.1:${port + 1}`);
  say(`B2 Host with wrong port (raw http.request): status=${wrongPortHost.status} body=${wrongPortHost.body}`);
  say('B2 note: fetch()/undici derives Host from the URL and drops the override -- the first probe run measured 200 through fetch; the raw client is the only honest Host probe');

  const goodOrigin = await fetch(`${base}/api/session`, { headers: { Origin: 'http://localhost:3000' } });
  say(`B3 allowed Origin: status=${goodOrigin.status} ACAO=${goodOrigin.headers.get('access-control-allow-origin')}`);

  const noToken = await fetch(`${base}/api/projects`);
  say(`B4 no token: status=${noToken.status} error=${(await noToken.json()).error}`);
  const wrongToken = await fetch(`${base}/api/projects`, { headers: { 'X-ATS-Token': 'f'.repeat(48) } });
  say(`B4 wrong token: status=${wrongToken.status} error=${(await wrongToken.json()).error}`);

  // B5/B6: the CSP of a served static file. The portable UI is always there.
  const page = await fetch(`${base}/fallback.html`);
  const csp = page.headers.get('content-security-policy') || '';
  const connectSrc = (csp.match(/connect-src[^;]*/) || [''])[0];
  say(`B5 CSP connect-src: ${connectSrc}`);
  say(`B6 non-default port ${port}: CSP names the DEFAULT port ${DEFAULT_PORT} -> ${connectSrc.includes(String(DEFAULT_PORT))}; names the ACTUAL port -> ${connectSrc.includes(String(port))}`);
  say(`B6 same-origin 'self' present -> ${connectSrc.includes("'self'")}`);

  // ---- B1 restart invalidation --------------------------------------------
  a.cp.kill();
  await exited(a.cp);
  const a2 = spawnBridge({ port, dataDir: dirA });
  assert.ok(await ready(port), 'B1: the Bridge must reboot on the same port/data dir');
  const session2 = await (await fetch(`${base}/api/session`)).json();
  say(`B1 restart: token changed -> ${session1.token !== session2.token}`);
  const oldToken = await fetch(`${base}/api/projects`, { headers: { 'X-ATS-Token': session1.token } });
  say(`B1 restart: old token refused -> status=${oldToken.status} error=${(await oldToken.json()).error}`);
  a2.cp.kill();
  await exited(a2.cp);

  // ---- B7 occupied port -> exit 1 + diagnosis (ATS-105 contract) ----------
  const busyPort = await freePort();
  const blocker = await import('node:net').then((m) => m.default.createServer());
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(busyPort, '127.0.0.1', resolve); });
  const b = spawnBridge({ port: busyPort, dataDir: path.join(data, 'b') });
  const timer = setTimeout(() => { try { b.cp.kill(); } catch { /* gone */ } }, 20_000);
  await exited(b.cp);
  clearTimeout(timer);
  say(`B7 occupied port: exitCode=${b.cp.exitCode} stderr has EADDRINUSE -> ${/EADDRINUSE/.test(b.stderr())}`);
  say(`B7 diagnosis line: ${b.stderr().split('\n').find((l) => l.includes('已被占用')) || '(none)'}`);
  blocker.close();

  say('BASELINE RESULT: OK (all facts measured; no assertion on the future behaviour)');
} finally {
  killAll();
  fs.rmSync(data, { recursive: true, force: true });
}