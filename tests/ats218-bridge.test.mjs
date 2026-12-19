/**
 * ATS-218 -- backup/restore over a REAL Bridge: the integration tests.
 *
 * The Bridge runs as a real process against an isolated data directory
 * (ATS_DATA_DIR), the port comes from freePort() -- nothing is hardcoded.
 * The run is produced by the CLI double of ATS-209's IT suite: real files,
 * real digests, real Bridge, no browser (the property under test is the
 * backup/restore/retention contract, not browser execution).
 *
 * The acceptance criterion: after a restore, the RUN RECORDS, the
 * ATTACHMENT REFERENCES and the AUDIT TRAIL are usable -- asserted here on
 * a SECOND real Bridge started against the restored directory.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { freePort } from './helpers/free-port.mjs';
import { verifyEvidence } from '../server/evidence/manifest.mjs';
import { BACKUP_DIR_PREFIX } from '../server/evidence/backup.mjs';

const root = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats218-bridge-'));
const project = path.join(dir, 'fake-pw');
const data = path.join(dir, 'data');
const restored = path.join(dir, 'restored');
const restoredAgain = path.join(dir, 'restored-again');
const backups = path.join(dir, 'backups');

// The fixture project and the CLI double (the ATS-209 IT pattern).
fs.mkdirSync(path.join(project, 'node_modules', '@playwright', 'test'), { recursive: true });
fs.mkdirSync(path.join(project, 'tests'), { recursive: true });
fs.writeFileSync(path.join(project, 'package.json'), '{}');
fs.writeFileSync(path.join(project, 'playwright.config.ts'), 'export default {}');
fs.writeFileSync(path.join(project, 'tests', 'pass.spec.ts'), "test('simulated success', ()=>{});\n");
fs.writeFileSync(
  path.join(project, 'node_modules', '@playwright', 'test', 'cli.js'),
  `
const fs=require('fs'),path=require('path');
const out=process.env.PLAYWRIGHT_JSON_OUTPUT_FILE;
const folder=path.dirname(out);
const output=process.argv[process.argv.indexOf('--output')+1];
fs.mkdirSync(output,{recursive:true});
fs.writeFileSync(out, JSON.stringify({
  config:{rootDir:process.cwd().split(path.sep).join('/')},
  suites:[{file:'tests/pass.spec.ts',specs:[{title:'simulated success',file:'tests/pass.spec.ts',line:1,tests:[{
    status:'expected',results:[{duration:12}]
  }]}]}]
}));
fs.mkdirSync(path.join(folder,'html'),{recursive:true});
fs.writeFileSync(path.join(folder,'html','index.html'),'<h1>fixture report</h1>');
fs.writeFileSync(path.join(output,'fixture-trace.zip'),'not a real trace');
console.log('test-double: one passing case');
`
);

let bridgeA = null;
let bridgeB = null;
let portA = await freePort();
let portB = await freePort();
let tokenA = null;
let tokenB = null;
let projectId = null;
let runId = null;
let reportDigest = null;
let eventsBytes = null;
let runBefore = null;

function startBridge(port, dataDir) {
  return spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    stdio: 'ignore',
  });
}
async function ready(port) {
  for (let i = 0; i < 400; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the bridge did not boot');
}
async function api(port, token, endpoint) {
  const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, { headers: { 'X-ATS-Token': token } });
  return [r.status, await r.json()];
}
async function waitRun(port, token, id) {
  for (let i = 0; i < 200; i++) {
    const run = (await api(port, token, `/api/runs/${id}`))[1].run;
    if (run.status === 'passed') return run;
    if (['error', 'failed', 'cancelled'].includes(run.status)) throw new Error(`unexpected ${run.status}: ${run.error}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('run timeout');
}
function cli(tool, ...args) {
  const r = spawnSync(process.execPath, [path.join(root, 'tools', tool), ...args], { encoding: 'utf8', cwd: root });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
async function stopBridge(cp) {
  if (!cp) return;
  cp.kill();
  await new Promise((r) => cp.on('close', r));
}

test('IT-BRG-218-01: a real bridge produces a run with evidence in the isolated data directory', async () => {
  bridgeA = startBridge(portA, data);
  await ready(portA);
  tokenA = (await api(portA, null, '/api/session'))[1].token;
  projectId = (await fetch(`http://127.0.0.1:${portA}/api/projects`, {
    method: 'POST', headers: { 'X-ATS-Token': tokenA, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: project }),
  }).then((r) => r.json())).project.id;
  const [code, body] = await fetch(`http://127.0.0.1:${portA}/api/projects/${projectId}/run`, {
    method: 'POST', headers: { 'X-ATS-Token': tokenA, 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: 'tests/pass.spec.ts' }),
  }).then(async (r) => [r.status, await r.json()]);
  assert.equal(code, 202);
  const run = await waitRun(portA, tokenA, body.run.id);
  runId = run.id;
  runBefore = run;
  const reportFile = path.join(data, 'runs', runId, 'report.json');
  reportDigest = crypto.createHash('sha256').update(fs.readFileSync(reportFile)).digest('hex');
  eventsBytes = fs.readFileSync(path.join(data, 'runs', runId, 'events.jsonl'));
  assert.ok(run.artifacts.length > 0, 'the run must carry attachment references');
});

test('IT-BRG-218-02: the backup is refused while the Bridge holds the directory (exit 3)', () => {
  const r = cli('backup_state.mjs', '--data-dir', data, '--out', backups);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /Bridge is running/);
});

test('IT-BRG-218-03: after the Bridge stops, the backup commits with a digest manifest', async () => {
  await stopBridge(bridgeA);
  bridgeA = null;
  const r = cli('backup_state.mjs', '--data-dir', data, '--out', backups);
  assert.equal(r.status, 0, r.stderr);
  const committed = fs.readdirSync(backups).filter((n) => n.startsWith(BACKUP_DIR_PREFIX));
  assert.equal(committed.length, 1);
  const manifest = JSON.parse(fs.readFileSync(path.join(backups, committed[0], 'backup-manifest.json'), 'utf8'));
  assert.equal(manifest.complete, true);
  assert.ok(manifest.files.some((f) => f.path === `runs/${runId}/report.json` && f.sha256 === reportDigest));
});

test('IT-BRG-218-04: the restore to an isolated directory succeeds after a dry-run', () => {
  const dry = cli('restore_state.mjs', '--backup', backups, '--target', restored, '--dry-run');
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(fs.existsSync(restored), false);
  const r = cli('restore_state.mjs', '--backup', backups, '--target', restored);
  assert.equal(r.status, 0, r.stderr);
});

test('IT-BRG-218-05: a second real Bridge serves the restored records, attachments and audit trail', async () => {
  bridgeB = startBridge(portB, restored);
  await ready(portB);
  tokenB = (await api(portB, null, '/api/session'))[1].token;
  // The RUN RECORD is usable: status, summary, attempts, events.
  const [code, body] = await api(portB, tokenB, `/api/runs/${runId}`);
  assert.equal(code, 200);
  assert.equal(body.run.status, 'passed');
  assert.equal(body.run.summary.total, runBefore.summary.total);
  assert.equal(body.run.events.length, runBefore.events.length);
  assert.equal(body.run.attempts.length, runBefore.attempts.length);
  // The ATTACHMENT REFERENCES verify.
  const [vCode, verdict] = await api(portB, tokenB, `/api/runs/${runId}/evidence`);
  assert.equal(vCode, 200);
  assert.equal(verdict.verified, true, JSON.stringify(verdict));
  // The attachment DOWNLOAD returns the archived bytes.
  const artifact = await fetch(`http://127.0.0.1:${portB}/api/runs/${runId}/artifact?file=report.json`, { headers: { 'X-ATS-Token': tokenB } });
  assert.equal(artifact.status, 200);
  const bytes = Buffer.from(await artifact.arrayBuffer());
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), reportDigest);
  // The AUDIT TRAIL is byte-identical.
  assert.deepEqual(fs.readFileSync(path.join(restored, 'runs', runId, 'events.jsonl')), eventsBytes);
});

test('IT-BRG-218-06: restoring over the live restored directory is refused (exit 3)', () => {
  const r = cli('restore_state.mjs', '--backup', backups, '--target', restored, '--replace');
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /running Bridge/);
});

test('IT-BRG-218-07: retention cleaning on the restored directory keeps the metadata and the audit trail', async () => {
  await stopBridge(bridgeB);
  bridgeB = null;
  const statePath = path.join(restored, 'state.json');
  const before = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const r = cli('evidence_retention.mjs', 'clean', '--data-dir', restored, '--days', '0', '--yes');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /run records kept: 1/);
  const after = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.deepEqual(after.runs, before.runs, 'the run records survive the cleaning byte-identical');
  assert.ok(fs.existsSync(path.join(restored, 'runs', runId, 'events.jsonl')), 'the audit trail survives');
  assert.ok(fs.existsSync(path.join(restored, 'runs', runId, 'manifest.json')), 'the manifest survives');
  assert.equal(fs.existsSync(path.join(restored, 'runs', runId, 'report.json')), false, 'the expired evidence is removed');
  const verify = cli('evidence_retention.mjs', 'verify', '--data-dir', restored);
  assert.equal(verify.status, 0, `a cleaned run is not a tamper: ${verify.stdout}`);
  assert.match(verify.stdout, /cleaned by the retention policy/);
});

test('IT-BRG-218-08: the cleaned directory backs up and restores again as usable', () => {
  const out2 = path.join(dir, 'backups-2');
  const backup = cli('backup_state.mjs', '--data-dir', restored, '--out', out2);
  assert.equal(backup.status, 0, backup.stderr);
  const restore = cli('restore_state.mjs', '--backup', out2, '--target', restoredAgain);
  assert.equal(restore.status, 0, restore.stderr);
  const verdict = verifyEvidence(path.join(restoredAgain, 'runs', runId));
  assert.equal(verdict.verified, true);
  assert.ok(verdict.cleaned.length > 0, 'the cleaning record travels with the backup');
  const state = JSON.parse(fs.readFileSync(path.join(restoredAgain, 'state.json'), 'utf8'));
  assert.equal(state.runs.length, 1);
  assert.equal(state.runs[0].status, 'passed');
  assert.ok(fs.existsSync(path.join(restoredAgain, 'runs', runId, 'events.jsonl')));
});

test('IT-BRG-218-CLEANUP: stop the bridges and remove the temporary directory', async () => {
  await stopBridge(bridgeA);
  await stopBridge(bridgeB);
  fs.rmSync(dir, { recursive: true, force: true });
});