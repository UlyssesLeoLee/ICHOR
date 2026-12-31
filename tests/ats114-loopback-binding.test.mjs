/**
 * ATS-114 ST-014 local hardening: prove the Bridge binds to loopback only
 * (host = '127.0.0.1' in listenWithDiagnostics), so cross-host access denial
 * is enforced by the code itself rather than by firewall luck.
 *
 * This is NOT a substitute for the physical second-LAN-host test (ST-014),
 * which is executed with tools/ats114-probes/external-env-probe.mjs --case ST-014.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tcpProbe(host, port, timeout = 1500) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host, port });
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      s.destroy();
      resolve(code);
    };
    s.setTimeout(timeout);
    s.once('connect', () => finish('CONNECTED'));
    s.once('timeout', () => finish('ETIMEDOUT'));
    s.once('error', (e) => finish(e.code || 'ERROR'));
  });
}

test('listenWithDiagnostics defaults to 127.0.0.1 and no server caller overrides host', () => {
  const sidecar = fs.readFileSync(path.join(ROOT, 'server/sidecar.mjs'), 'utf8');
  assert.match(sidecar, /export function listenWithDiagnostics\(server,\s*\{\s*port,\s*host\s*=\s*'127\.0\.0\.1'\s*\}\)/);
  const serverDir = path.join(ROOT, 'server');
  for (const name of fs.readdirSync(serverDir).filter((f) => f.endsWith('.mjs'))) {
    if (name === 'sidecar.mjs') continue;
    const src = fs.readFileSync(path.join(serverDir, name), 'utf8');
    for (const m of src.matchAll(/listenWithDiagnostics\([^)]*\)/g)) {
      assert.ok(!/\bhost\s*:/.test(m[0]), `${name} must not override bind host: ${m[0]}`);
    }
  }
});

test('runtime Bridge accepts loopback and refuses all local non-loopback IPv4 addresses', async () => {
  const port = await freePort();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats114-loopback-'));
  const proc = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: tmp },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', (b) => { stderr += b.toString(); });
  proc.stdout.on('data', () => {});
  try {
    let ready = false;
    for (let i = 0; i < 200; i++) {
      if (proc.exitCode !== null) break;
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800) });
        if (r.ok) { ready = true; break; }
      } catch {}
      await sleep(40);
    }
    assert.ok(ready, `Bridge did not boot: ${stderr.slice(-400)}`);
    assert.equal(await tcpProbe('127.0.0.1', port), 'CONNECTED');

    const localIps = Object.values(os.networkInterfaces()).flat()
      .filter((a) => a && a.family === 'IPv4' && !a.internal)
      .map((a) => a.address);
    assert.ok(localIps.length > 0, 'host must expose at least one non-loopback IPv4 for this check');
    for (const ip of localIps) {
      assert.notEqual(await tcpProbe(ip, port), 'CONNECTED', `Bridge unexpectedly bound to ${ip}:${port}`);
    }
    const stateFiles = fs.readdirSync(tmp).filter((f) => f.endsWith('.json'));
    assert.ok(stateFiles.length > 0, 'Bridge state record missing');
    const state = JSON.parse(fs.readFileSync(path.join(tmp, stateFiles[0]), 'utf8'));
    assert.equal(state.host, '127.0.0.1');
  } finally {
    if (proc.exitCode === null) proc.kill();
    await Promise.race([new Promise((r) => proc.once('exit', r)), sleep(2000)]);
    if (proc.exitCode === null) proc.kill('SIGKILL');
  }
});
