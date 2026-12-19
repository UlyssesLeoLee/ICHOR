/**
 * ATS-108 -- mutation negative controls (docs/55 §6 M1-M4).
 *
 * Each core assertion gets an injected defect on a TEMPORARY COPY under
 * .ats108-scratch/ (never the real tree, never /tmp): the copy MUST turn
 * the assertion RED, and the unmutated module MUST keep it GREEN. A
 * negative control that cannot fail proves nothing.
 *
 * M1: RECOVERY_SET loses `cancelling`      -> B-03 recovery assertion red
 * M2: the taskkill 'error' listener removed -> B-01 ENOENT crash returns
 * M3: planStop terminal branch cancels      -> idempotence assertion red
 * M4: the log-terminal adopt guard disabled -> terminal-append assertion red
 *
 * M5 (the index.mjs wiring copy) lives in
 * tools/ats108-probes/wiring-verify.mjs -- it needs the whole server tree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const scratchRoot = path.join(root, '.ats108-scratch');
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, 'mut-'));
const MODEL_URL = pathToFileURL(path.join(root, 'server', 'execution', 'model.mjs')).href;

/** Copy a module, normalize CRLF, apply ONE mutation, re-point its import. */
function mutatedCopy(rel, needle, replacement) {
  const src = fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(src.includes(needle), `the mutation anchor must exist in ${rel}: ${needle.slice(0, 60)}...`);
  let out = src.replace(needle, replacement);
  out = out.replace("from './model.mjs'", `from '${MODEL_URL}'`);
  const file = path.join(scratch, path.basename(rel).replace('.mjs', `-${Math.random().toString(36).slice(2, 8)}.mjs`));
  fs.writeFileSync(file, out);
  return pathToFileURL(file).href;
}
const originalUrl = (rel) => pathToFileURL(path.join(root, rel)).href;

/** Run an assertion script against a module URL; returns the exit status. */
function runAssert(moduleUrl, body) {
  const script = `const M = await import(${JSON.stringify(moduleUrl)});const model = await import(${JSON.stringify(MODEL_URL)});${body}`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000 });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

const RECOVERY = 'server/execution/recovery.mjs';
const CANCEL = 'server/execution/cancel.mjs';

test('M1: removing cancelling from RECOVERY_SET turns the B-03 assertion RED; original GREEN', () => {
  const body = `
    const events=[{seq:1,type:'run.queued',data:{}},{seq:2,type:'run.cancelling',data:{}}];
    const run={id:'run_x',status:'cancelling',events};
    const plan=M.planRunRecovery(run, model.replayEvents(events));
    if(plan.action!=='interrupt') throw new Error('cancelling run was NOT recovered: '+JSON.stringify(plan));
    if(!M.RECOVERY_SET.includes('cancelling')) throw new Error('RECOVERY_SET lost cancelling');
    console.log('GREEN: cancelling recovered to interrupt');`;
  const mutant = mutatedCopy(RECOVERY, "  RUN_STATUS.CANCELLING,\n]);", "]);");
  const red = runAssert(mutant, body);
  assert.notEqual(red.status, 0, `M1 must be RED:\n${red.stdout}\n${red.stderr}`);
  const green = runAssert(originalUrl(RECOVERY), body);
  assert.equal(green.status, 0, `M1 original must be GREEN:\n${green.stdout}\n${green.stderr}`);
  console.log(`M1 RED (exit ${red.status}) / GREEN (exit ${green.status})`);
});

test('M2: removing the taskkill error listener brings the B-01 ENOENT crash BACK; original GREEN', () => {
  const body = `
    const { spawn } = await import('node:child_process');
    const killTree = M.createTreeKiller({ platform:'win32', spawnFn:(c,a,o)=>spawn('ats108-m2-no-such-binary',a,o), timeoutMs:3000 });
    const result = await killTree({ pid: 999999, kill(){} });
    if(!result.degraded || !/ENOENT/.test(result.reason)) throw new Error('expected degraded ENOENT fallback, got '+JSON.stringify(result));
    console.log('GREEN: ENOENT listened for, degraded fallback reported');`;
  const mutant = mutatedCopy(CANCEL, "      tk.on('error', (e) => degrade(`taskkill-unavailable:${e?.code || e?.message || e}`));\n", '');
  const red = runAssert(mutant, body);
  assert.notEqual(red.status, 0, 'M2 must be RED (the unhandled error event crashes the process)');
  assert.match(red.stderr, /ENOENT/, 'the red must be the ENOENT crash itself');
  const green = runAssert(originalUrl(CANCEL), body);
  assert.equal(green.status, 0, `M2 original must be GREEN:\n${green.stdout}\n${green.stderr}`);
  console.log(`M2 RED (exit ${red.status}, ENOENT crash) / GREEN (exit ${green.status})`);
});

test('M3: a terminal stop that cancels instead of refusing breaks idempotence; original GREEN', () => {
  const body = `
    for (const s of ['passed','failed','cancelled','error','interrupted']) {
      const plan = M.planStop({ status:s }, { hasJob:true });
      if(plan.action!=='refuse' || plan.code!=='RUN_NOT_ACTIVE') throw new Error('terminal '+s+' not refused: '+JSON.stringify(plan));
    }
    console.log('GREEN: every terminal status refuses with zero side effects');`;
  const mutant = mutatedCopy(CANCEL,
    "if (isTerminalRunStatus(status)) return { action: 'refuse', code: 'RUN_NOT_ACTIVE' };",
    "if (isTerminalRunStatus(status)) return { action: 'cancel' };");
  const red = runAssert(mutant, body);
  assert.notEqual(red.status, 0, `M3 must be RED:\n${red.stdout}\n${red.stderr}`);
  const green = runAssert(originalUrl(CANCEL), body);
  assert.equal(green.status, 0, `M3 original must be GREEN:\n${green.stderr}`);
  console.log(`M3 RED (exit ${red.status}) / GREEN (exit ${green.status})`);
});

test('M4: disabling the log-terminal guard appends after a terminal event; original GREEN', () => {
  const body = `
    const events=[{seq:1,type:'run.queued',data:{}},{seq:2,type:'run.started',data:{}},{seq:3,type:'run.finished',data:{status:'passed'}}];
    const run={id:'run_x',status:'running',events:[...events],eventSeq:3};
    let writes=0;
    const writeEvent=(r,type,data)=>{writes++;const seq=(r.eventSeq||0)+1;const ev={seq,at:'t',type,data};r.eventSeq=seq;r.events.push(ev);return ev;};
    const report=M.recoverRuns([run],{writeEvent,now:()=>'t'});
    if(report.recovered[0]?.action!=='adopt') throw new Error('terminal log not adopted: '+JSON.stringify(report.recovered));
    if(writes!==0) throw new Error('an event was appended after a terminal event');
    const replay=model.replayEvents(run.events);
    if(!replay.valid) throw new Error('the stream became invalid: '+JSON.stringify(replay.violations));
    console.log('GREEN: terminal log adopted, nothing appended, stream valid');`;
  const mutant = mutatedCopy(RECOVERY,
    'if (replayed.status !== null && isTerminalRunStatus(replayed.status)) {',
    'if (false) {');
  const red = runAssert(mutant, body);
  assert.notEqual(red.status, 0, `M4 must be RED:\n${red.stdout}\n${red.stderr}`);
  const green = runAssert(originalUrl(RECOVERY), body);
  assert.equal(green.status, 0, `M4 original must be GREEN:\n${green.stderr}`);
  console.log(`M4 RED (exit ${red.status}) / GREEN (exit ${green.status})`);
});

test('M99: cleanup the mutation scratch (best effort; the sandbox may defer deletion)', () => {
  // The sandbox's safe-delete shim can block bulk deletion (genie-trash
  // ETIMEDOUT). Cleanup is hygiene, not an assertion: a blocked deletion
  // is reported and the scratch is removed by the delivery's final sweep.
  try {
    fs.rmSync(scratch, { recursive: true, force: true });
  } catch (e) {
    console.log(`scratch cleanup deferred (${e.code || e.message}); final sweep removes .ats108-scratch`);
  }
});