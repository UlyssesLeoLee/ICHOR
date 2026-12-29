/**
 * ATS-110 -- mutation negative controls (docs/53 §6).
 *
 * A test that passes proves nothing unless it can fail. Five mutations,
 * each on a COPY of the server tree under .ats110-scratch/ (the repository
 * source is NEVER modified):
 *
 *   M1  Host gate removed            -> illegal Host must NO LONGER be 403;
 *   M2  TOKEN a fixed constant       -> restart must NO LONGER change it;
 *   M3  port-conflict fallback removed-> occupied port must exit, not fall back;
 *   M4  CSP names a wrong port       -> CSP must NO LONGER follow the actual port;
 *   M5  handshake never written      -> the handshake file must be missing.
 *
 * Every mutant MUST go red and every unmutated control MUST stay green in
 * the same run. The summary lines "mutants red: 5 / 5" and
 * "controls green: 5 / 5" are what the WBS updater reads.
 *
 * Anchors are matched after CRLF normalisation (autocrlf checkout vs LF blob).
 * Port discipline: no port literal; ports come from freePort().
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';
import { readHandshake } from '../server/core.mjs';

const root = path.resolve(import.meta.dirname, '..');
// Five full server+UI copies exceed the host's per-turn bulk-delete threshold;
// use uniquely named OS temp dirs and leave housekeeping to the OS.
const scratch = path.join(os.tmpdir(), 'ats110-mutation-scratch');
fs.mkdirSync(scratch, { recursive: true });
const dir = fs.mkdtempSync(path.join(scratch, 'mut-'));
const children = [];

/** Copy server/ (+ the portable UI for the CSP probe) and inject one mutation. */
function mutatedCopy(tag, relFile, anchor, replacement) {
  const tree = path.join(dir, tag);
  fs.cpSync(path.join(root, 'server'), path.join(tree, 'server'), { recursive: true });
  fs.cpSync(path.join(root, 'apps', 'studio', 'public'), path.join(tree, 'apps', 'studio', 'public'), { recursive: true });
  const file = path.join(tree, relFile);
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  assert.ok(text.includes(anchor), `the mutation anchor must exist (${tag})`);
  fs.writeFileSync(file, text.replace(anchor, replacement), 'utf8');
  return tree;
}

function boot(tree, { port, dataDir, env = {} }) {
  const cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: tree,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir, ...env },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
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
async function waitHandshake(dataDir, timeoutMs) {
  const file = path.join(dataDir, 'bridge-handshake.json');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const h = readHandshake(file);
    if (h) return h;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}
const rawGet = (port, hostHeader) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/api/health', headers: { Host: hostHeader } }, (res) => {
    let b = '';
    res.on('data', (d) => { b += d; });
    res.on('end', () => resolve({ status: res.statusCode, body: b }));
  });
  req.on('error', reject);
  req.end();
});
const sessionToken = async (port) => (await (await fetch(`http://127.0.0.1:${port}/api/session`, { signal: AbortSignal.timeout(5000) })).json()).token;

/* ---- the five discriminators. Each returns true when the DEFECT shows. ---- */

async function dHostGate(tree, tag) {
  const port = await freePort();
  const b = boot(tree, { port, dataDir: path.join(dir, `${tag}-data`) });
  assert.ok(await ready(port), `${tag}: boot`);
  const evil = await rawGet(port, 'evil.example');
  b.cp.kill(); await exited(b.cp);
  return evil.status !== 403; // defect: illegal Host accepted
}
async function dRestartToken(tree, tag) {
  const port = await freePort();
  const dataDir = path.join(dir, `${tag}-data`);
  const b1 = boot(tree, { port, dataDir });
  assert.ok(await ready(port), `${tag}: boot1`);
  const t1 = await sessionToken(port);
  b1.cp.kill(); await exited(b1.cp);
  const b2 = boot(tree, { port, dataDir });
  assert.ok(await ready(port), `${tag}: boot2`);
  const t2 = await sessionToken(port);
  b2.cp.kill(); await exited(b2.cp);
  return t1 === t2; // defect: token survived the restart
}
async function dFallback(tree, tag) {
  const busy = await freePort();
  const blocker = net.createServer();
  await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.listen(busy, '127.0.0.1', resolve); });
  const b = boot(tree, { port: busy, dataDir: path.join(dir, `${tag}-data`), env: { ATS_PORT_FALLBACK: 'random' } });
  const h = await waitHandshake(path.join(dir, `${tag}-data`), 8000);
  let exitCode = null;
  if (!h) {
    const timer = setTimeout(() => { try { b.cp.kill(); } catch { /* gone */ } }, 8000);
    await exited(b.cp);
    clearTimeout(timer);
    exitCode = b.cp.exitCode;
  } else {
    b.cp.kill(); await exited(b.cp);
  }
  blocker.close();
  return h === null && exitCode === 1; // defect: conflict exited instead of falling back
}
async function dCsp(tree, tag) {
  const port = await freePort();
  const b = boot(tree, { port, dataDir: path.join(dir, `${tag}-data`) });
  assert.ok(await ready(port), `${tag}: boot`);
  const r = await fetch(`http://127.0.0.1:${port}/fallback.html`, { signal: AbortSignal.timeout(5000) });
  const connectSrc = ((r.headers.get('content-security-policy') || '').match(/connect-src[^;]*/) || [''])[0];
  b.cp.kill(); await exited(b.cp);
  return !connectSrc.includes(`:${port}`); // defect: CSP does not name the actual port
}
async function dHandshake(tree, tag) {
  const port = await freePort();
  const dataDir = path.join(dir, `${tag}-data`);
  const b = boot(tree, { port, dataDir });
  assert.ok(await ready(port), `${tag}: boot`);
  const h = await waitHandshake(dataDir, 3000);
  b.cp.kill(); await exited(b.cp);
  return h === null; // defect: no handshake published
}

/* ---- mutation anchors (CRLF-normalised before matching) ---- */

const INDEX = 'server/index.mjs';
const MUTANTS = [
  {
    tag: 'M1', file: INDEX,
    anchor: "const host=req.headers.host||'';if(!new RegExp(`^(localhost|127\\\\.0\\\\.0\\\\.1):${LISTEN_PORT}$`,'i').test(host))return 'INVALID_HOST';",
    replacement: "const host=req.headers.host||'';if(false)return 'INVALID_HOST';",
    probe: dHostGate,
  },
  {
    tag: 'M2', file: INDEX,
    anchor: "const TOKEN=crypto.randomBytes(24).toString('hex');",
    replacement: "const TOKEN='a'.repeat(48);",
    probe: dRestartToken,
  },
  {
    tag: 'M3', file: INDEX,
    anchor: "if(conflict&&portFallbackPolicy(process.env)==='random'){",
    replacement: 'if(false){',
    probe: dFallback,
  },
  {
    tag: 'M4', file: INDEX,
    anchor: "connect-src 'self' http://127.0.0.1:${LISTEN_PORT} http://localhost:${LISTEN_PORT}",
    replacement: "connect-src 'self' http://127.0.0.1:${PORT+1} http://localhost:${PORT+1}",
    probe: dCsp,
  },
  {
    tag: 'M5', file: INDEX,
    anchor: 'try{writeHandshake(record);}catch(e){',
    replacement: 'try{void record;}catch(e){',
    probe: dHandshake,
  },
];

const red = {};
const green = {};
for (const m of MUTANTS) {
  test(`MUT-110-${m.tag}: the injected defect turns the discriminating assertion RED`, async () => {
    const tree = mutatedCopy(m.tag, m.file, m.anchor, m.replacement);
    const defectShown = await m.probe(tree, m.tag);
    red[m.tag] = defectShown;
    assert.equal(defectShown, true, `${m.tag}: the mutant must show the defect (the assertion must go red)`);
  });
  test(`CTL-110-${m.tag}: the unmutated control stays GREEN`, async () => {
    const defectShown = await m.probe(root, `ctl-${m.tag}`);
    green[m.tag] = !defectShown;
    assert.equal(defectShown, false, `${m.tag}: the real tree must not show the defect`);
  });
}

test.after(async () => {
  for (const cp of children) { try { cp.kill(); } catch { /* gone */ } }
  await Promise.all(children.map((cp) => exited(cp)));
  const redCount = Object.values(red).filter(Boolean).length;
  const greenCount = Object.values(green).filter(Boolean).length;
  console.log(`mutants red: ${redCount} / ${MUTANTS.length}`);
  console.log(`controls green: ${greenCount} / ${MUTANTS.length}`);
});