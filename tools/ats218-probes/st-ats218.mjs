#!/usr/bin/env node
/**
 * ATS-218 -- the SYSTEM TEST: the full backup/restore/retention lifecycle.
 *
 * Real Bridge processes, real data directories, real CLI invocations. The
 * run is produced by the ATS-209 CLI double (real files and digests, no
 * browser -- the property under test is the data lifecycle, not browser
 * execution; the real-browser coverage lives in ATS-107/213).
 *
 * Steps:
 *   ST-ATS218-001  a real bridge produces a run with evidence
 *   ST-ATS218-002  the backup is refused while the bridge holds the lock
 *   ST-ATS218-003  the committed backup verifies against its manifest
 *   ST-ATS218-004  the dry-run writes nothing
 *   ST-ATS218-005  a second bridge serves the restored records/attachments/audit
 *   ST-ATS218-006  retention cleaning keeps the metadata and the audit trail
 *   ST-ATS218-007  tamper and misdeletion are detected and NAMED
 *   ST-ATS218-008  the cleaned directory backs up and restores again as usable
 *
 * Usage: node tools/ats218-probes/st-ats218.mjs
 * Exit 0 iff every step passes. The summary line `ST pass: N / N` is the
 * figure the WBS updater reads from the committed log.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';
import { verifyBackup, BACKUP_DIR_PREFIX } from '../../server/evidence/backup.mjs';
import { verifyEvidence } from '../../server/evidence/manifest.mjs';
import { storeDirOf, blobPath } from '../../server/evidence/store.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats218-st-'));
const project = path.join(dir, 'fake-pw');
const data = path.join(dir, 'data');
const restored = path.join(dir, 'restored');
const restoredAgain = path.join(dir, 'restored-again');
const backups = path.join(dir, 'backups');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

let failures = 0;
let passed = 0;
const steps = [];
async function step(id, desc, fn) {
  try {
    await fn();
    passed += 1;
    steps.push(`${id}: PASS -- ${desc}`);
    console.log(`${id}: PASS -- ${desc}`);
  } catch (e) {
    failures += 1;
    steps.push(`${id}: FAIL -- ${desc} (${e.message})`);
    console.log(`${id}: FAIL -- ${desc}\n  ${e.stack ?? e.message}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function cli(tool, ...args) {
  const r = spawnSync(process.execPath, [path.join(root, 'tools', tool), ...args], { encoding: 'utf8', cwd: root });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}
function startBridge(port, dataDir) {
  return spawn(process.execPath, ['server/index.mjs'], {
    cwd: root, env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir }, stdio: 'ignore',
  });
}
async function ready(port) {
  for (let i = 0; i < 400; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('bridge did not boot');
}
async function api(port, token, endpoint) {
  const r = await fetch(`http://127.0.0.1:${port}${endpoint}`, { headers: { 'X-ATS-Token': token } });
  return [r.status, await r.json()];
}
async function stop(cp) { if (cp) { cp.kill(); await new Promise((r) => cp.on('close', r)); } }

// The fixture project + CLI double (ATS-209 IT pattern).
fs.mkdirSync(path.join(project, 'node_modules', '@playwright', 'test'), { recursive: true });
fs.mkdirSync(path.join(project, 'tests'), { recursive: true });
fs.writeFileSync(path.join(project, 'package.json'), '{}');
fs.writeFileSync(path.join(project, 'playwright.config.ts'), 'export default {}');
fs.writeFileSync(path.join(project, 'tests', 'pass.spec.ts'), "test('simulated success', ()=>{});\n");
fs.writeFileSync(path.join(project, 'node_modules', '@playwright', 'test', 'cli.js'), `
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
`);

let bridgeA = null;
let bridgeB = null;
let runId = null;
let runBefore = null;
let reportDigest = null;
let eventsBytes = null;
let backupDir = null;

await step('ST-ATS218-001', 'a real bridge produces a run with evidence', async () => {
  const port = await freePort();
  bridgeA = startBridge(port, data);
  await ready(port);
  const token = (await api(port, null, '/api/session'))[1].token;
  const projectId = (await fetch(`http://127.0.0.1:${port}/api/projects`, {
    method: 'POST', headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: project }),
  }).then((r) => r.json())).project.id;
  const [code, body] = await fetch(`http://127.0.0.1:${port}/api/projects/${projectId}/run`, {
    method: 'POST', headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: 'tests/pass.spec.ts' }),
  }).then(async (r) => [r.status, await r.json()]);
  assert(code === 202, `run request: ${code}`);
  for (let i = 0; i < 200; i++) {
    const run = (await api(port, token, `/api/runs/${body.run.id}`))[1].run;
    if (run.status === 'passed') { runBefore = run; break; }
    if (['error', 'failed', 'cancelled'].includes(run.status)) throw new Error(`unexpected ${run.status}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  assert(runBefore, 'the run must pass');
  runId = runBefore.id;
  reportDigest = sha(fs.readFileSync(path.join(data, 'runs', runId, 'report.json')));
  eventsBytes = fs.readFileSync(path.join(data, 'runs', runId, 'events.jsonl'));
  assert(runBefore.artifacts.length > 0, 'attachment references exist');
});

await step('ST-ATS218-002', 'the backup is refused while the bridge holds the lock', async () => {
  const r = cli('backup_state.mjs', '--data-dir', data, '--out', backups);
  assert(r.status === 3, `expected exit 3, got ${r.status}: ${r.stderr}`);
  assert(/Bridge is running/.test(r.stderr), 'the refusal names the running Bridge');
});

await step('ST-ATS218-003', 'the committed backup verifies against its manifest', async () => {
  await stop(bridgeA); bridgeA = null;
  const r = cli('backup_state.mjs', '--data-dir', data, '--out', backups);
  assert(r.status === 0, `backup: ${r.stderr}`);
  const committed = fs.readdirSync(backups).filter((n) => n.startsWith(BACKUP_DIR_PREFIX));
  assert(committed.length === 1, 'exactly one committed backup');
  backupDir = path.join(backups, committed[0]);
  const verdict = verifyBackup(backupDir);
  assert(verdict.ok, JSON.stringify(verdict.problems));
  assert(verdict.manifest.files.some((f) => f.path === `runs/${runId}/report.json` && f.sha256 === reportDigest), 'the report digest is in the manifest');
});

await step('ST-ATS218-004', 'the dry-run writes nothing', async () => {
  const r = cli('restore_state.mjs', '--backup', backupDir, '--target', restored, '--dry-run');
  assert(r.status === 0, `dry-run: ${r.stderr}`);
  assert(!fs.existsSync(restored), 'the target must not exist after a dry-run');
});

await step('ST-ATS218-005', 'a second bridge serves the restored records, attachments and audit trail', async () => {
  const r = cli('restore_state.mjs', '--backup', backupDir, '--target', restored);
  assert(r.status === 0, `restore: ${r.stderr}`);
  const port = await freePort();
  bridgeB = startBridge(port, restored);
  await ready(port);
  const token = (await api(port, null, '/api/session'))[1].token;
  const [code, body] = await api(port, token, `/api/runs/${runId}`);
  assert(code === 200 && body.run.status === 'passed', 'the run record is usable');
  assert(body.run.summary.total === runBefore.summary.total, 'the summary survives');
  assert(body.run.events.length === runBefore.events.length, 'the events survive');
  const [, verdict] = await api(port, token, `/api/runs/${runId}/evidence`);
  assert(verdict.verified === true, `evidence verified: ${JSON.stringify(verdict)}`);
  const artifact = await fetch(`http://127.0.0.1:${port}/api/runs/${runId}/artifact?file=report.json`, { headers: { 'X-ATS-Token': token } });
  assert(artifact.status === 200, 'the attachment downloads');
  assert(sha(Buffer.from(await artifact.arrayBuffer())) === reportDigest, 'the attachment bytes match the archived digest');
  assert(fs.readFileSync(path.join(restored, 'runs', runId, 'events.jsonl')).equals(eventsBytes), 'the audit trail is byte-identical');
});

await step('ST-ATS218-006', 'retention cleaning keeps the metadata and the audit trail', async () => {
  await stop(bridgeB); bridgeB = null;
  const statePath = path.join(restored, 'state.json');
  const before = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const r = cli('evidence_retention.mjs', 'clean', '--data-dir', restored, '--days', '0', '--yes');
  assert(r.status === 0, `clean: ${r.stderr}`);
  const after = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert(JSON.stringify(after.runs) === JSON.stringify(before.runs), 'run records byte-identical');
  assert(fs.existsSync(path.join(restored, 'runs', runId, 'events.jsonl')), 'audit trail survives');
  assert(fs.existsSync(path.join(restored, 'runs', runId, 'manifest.json')), 'manifest survives');
  assert(!fs.existsSync(path.join(restored, 'runs', runId, 'report.json')), 'expired evidence removed');
  const verify = cli('evidence_retention.mjs', 'verify', '--data-dir', restored);
  assert(verify.status === 0, `cleaned is not tampered: ${verify.stdout}`);
  assert(/cleaned by the retention policy/.test(verify.stdout), 'the cleaning is reported as such');
});

await step('ST-ATS218-007', 'tamper and misdeletion are detected and NAMED', async () => {
  // Restore a fresh copy to tamper with (the cleaned one stays intact).
  const victim = path.join(dir, 'victim');
  const r = cli('restore_state.mjs', '--backup', backupDir, '--target', victim);
  assert(r.status === 0, `restore victim: ${r.stderr}`);
  // Tamper the archived report: the per-run check names the file.
  fs.writeFileSync(path.join(victim, 'runs', runId, 'report.json'), '{"tampered":true}');
  let v = cli('evidence_retention.mjs', 'verify', '--data-dir', victim);
  assert(v.status === 1, 'the tamper fails the verification');
  assert(/changed: report\.json/.test(v.stdout), `the changed file is named: ${v.stdout}`);
  // Tamper a store blob: the store check names the blob and both digests.
  const blob = blobPath(storeDirOf(victim), reportDigest);
  assert(fs.existsSync(blob), 'the store blob exists in the restored copy');
  fs.writeFileSync(blob, 'TAMPERED STORE');
  v = cli('evidence_retention.mjs', 'verify', '--data-dir', victim);
  assert(v.status === 1, 'the store tamper fails the verification');
  assert(v.stdout.includes(blob), `the blob path is named: ${v.stdout}`);
  assert(/store tampered: /.test(v.stdout), 'the store tamper is reported');
  // Misdeletion: the blob AND the run copy gone without a cleaning record.
  fs.rmSync(blob);
  fs.rmSync(path.join(victim, 'runs', runId, 'report.json'));
  v = cli('evidence_retention.mjs', 'verify', '--data-dir', victim);
  assert(v.status === 1, 'the misdeletion fails the verification');
  assert(/store missing: /.test(v.stdout), `the missing blob is named: ${v.stdout}`);
  assert(v.stdout.includes(`${runId}:report.json`), 'the referencer is named');
});

await step('ST-ATS218-008', 'the cleaned directory backs up and restores again as usable', async () => {
  const out2 = path.join(dir, 'backups-2');
  const backup = cli('backup_state.mjs', '--data-dir', restored, '--out', out2);
  assert(backup.status === 0, `backup cleaned: ${backup.stderr}`);
  const restore = cli('restore_state.mjs', '--backup', out2, '--target', restoredAgain);
  assert(restore.status === 0, `restore cleaned: ${restore.stderr}`);
  const verdict = verifyEvidence(path.join(restoredAgain, 'runs', runId));
  assert(verdict.verified === true, 'the cleaned run restores as usable');
  assert(verdict.cleaned.length > 0, 'the cleaning record travels');
  const state = JSON.parse(fs.readFileSync(path.join(restoredAgain, 'state.json'), 'utf8'));
  assert(state.runs.length === 1 && state.runs[0].status === 'passed', 'the run record survives');
  assert(fs.existsSync(path.join(restoredAgain, 'runs', runId, 'events.jsonl')), 'the audit trail survives');
});

await stop(bridgeA);
await stop(bridgeB);
fs.rmSync(dir, { recursive: true, force: true });

console.log('');
console.log(`ST pass: ${passed} / ${passed + failures}`);
if (failures) {
  console.log('RESULT: FAIL');
  process.exit(1);
}
console.log('RESULT: OK');
process.exit(0);