/**
 * ATS-108 M5 -- the WIRING COPY verification (docs/55 §5).
 *
 * server/index.mjs is owned by lane H; this lane delivers the modules and
 * the exact wiring instructions. This probe proves the instructions work:
 * it builds a COPY of the server tree under .ats108-scratch/ (a full
 * recursive copy), applies the docs/55 §5 patch to the index.mjs COPY
 * (CRLF-normalized anchors), and runs the real-Bridge probes against it:
 *
 *   1. probe-b01 --expect-survive  -> the wired copy MUST survive the
 *      taskkill-ENOENT stop (RESULT: FIXED);
 *   2. the UNWIRED copy            -> the defect MUST still reproduce
 *      (the copy environment is faithful);
 *   3. probe-stop-no-orphans       -> the wired copy keeps the no-orphan
 *      behaviour with taskkill available;
 *   4. probe-b03 x3                -> the wired recovery keeps 3/3.
 *
 * The real tree is NEVER modified. Exit 0 when all four hold.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './lib-harness.mjs';

const scratchRoot = path.join(ROOT, '.ats108-scratch');
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, 'wiring-'));

/** Build a server-tree COPY (a full recursive copy -- junctions are
 *  pathologically slow under the delivery sandbox, so none are used). */
function mirrorServer(destName, patch) {
  const dest = path.join(scratch, destName);
  fs.cpSync(path.join(ROOT, 'server'), dest, { recursive: true });
  // server/ai/triage.mjs imports ../../apps/studio/public/quality.mjs --
  // the copy's ROOT must carry that directory too.
  fs.cpSync(path.join(ROOT, 'apps', 'studio', 'public'), path.join(scratch, destName, '..', 'apps', 'studio', 'public'), { recursive: true });
  const entry = path.join(dest, 'index.mjs');
  let text = fs.readFileSync(entry, 'utf8').replace(/\r\n/g, '\n');
  if (patch) text = patch(text);
  fs.writeFileSync(entry, text);
  return entry;
}

/** The docs/55 §5 patch, applied to CRLF-normalized text. */
function applyWiring(text) {
  const importAnchor = "import { EVENT_TYPE, RUN_STATUS, isAllowedTransition, isTerminalRunStatus, nextEventSeq, parseEventLog, replayEvents } from './execution/model.mjs';";
  if (!text.includes(importAnchor)) throw new Error('import anchor not found');
  text = text.replace(importAnchor, importAnchor + "\nimport { createTreeKiller, planStop } from './execution/cancel.mjs';\nimport { recoverRuns } from './execution/recovery.mjs';");

  const recStart = 'for(const run of store.runs){\n // The status the LOG says the run ended in, if the log says so.';
  const recEnd = '// ATS-214: a BATCH that was in flight when the Bridge died is INTERRUPTED.';
  const s = text.indexOf(recStart);
  const e = text.indexOf(recEnd);
  if (s < 0 || e < 0 || e <= s) throw new Error('recovery loop anchors not found');
  const replacement = [
    '// ATS-108: the recovery decision lives in server/execution/recovery.mjs',
    '// (RECOVERY_SET includes cancelling -- B-03; terminal operations idempotent).',
    'const recoveryReport=recoverRuns(store.runs,{writeEvent,now,collectResults:collectRunResults});',
    'for(const problem of recoveryReport.problems)recoveryProblems.push(problem);',
    '',
  ].join('\n');
  text = text.slice(0, s) + replacement + text.slice(e);

  const cancelStart = 'function cancelRun(run){';
  const cancelEnd = 'function checkedRequest(req){';
  const cs = text.indexOf(cancelStart);
  const ce = text.indexOf(cancelEnd);
  if (cs < 0 || ce < 0 || ce <= cs) throw new Error('cancelRun anchors not found');
  const newCancel = `// ATS-108: the kill is a MODULE with an error listener on every spawn it
// makes (B-01: taskkill ENOENT used to crash the whole Bridge), and the
// stop decision is planStop (terminal runs refuse with zero side effects).
const treeKiller=createTreeKiller({log:(m)=>console.error(m)});
function cancelRun(run){
 const job=jobs.get(run.id);
 const plan=planStop(run,{hasJob:Boolean(job)});
 if(plan.action==='refuse')throw new Error(plan.code);
 if(plan.action==='release'){
  writeEvent(run,EVENT_TYPE.INTERRUPTED,{reason:plan.reason});
  run.status=RUN_STATUS.INTERRUPTED;run.finishedAt=now();run.error=run.error||plan.reason;
  saveState(store);return;
 }
 if(plan.action==='noop')return;
 if(plan.action==='cancel'){
  writeEvent(run,EVENT_TYPE.CANCELLING);
  run.status=RUN_STATUS.CANCELLING;saveState(store);
 }
 // reinforce: already cancelling -- no second event, kill again to be sure.
 treeKiller(job.child).then((result)=>{
  if(result.degraded)console.error(\`the engine tree of run \${run.id} was killed degraded (\${result.strategy}: \${result.reason})\`);
 });
}
`;
  text = text.slice(0, cs) + newCancel + text.slice(ce);
  return text;
}

function runProbe(script, args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'ats108-probes', script), ...args], { encoding: 'utf8', timeout: 300000 });
  const out = (r.stdout ?? '') + (r.stderr ?? '');
  return { status: r.status, out };
}

console.log('# M5 wiring-copy verification (docs/55 §5)');
console.log(`# node ${process.version} platform ${process.platform}`);
let failures = 0;
try {
  const wired = mirrorServer('wired', applyWiring);
  const unwired = mirrorServer('unwired', null);
  const syntax = spawnSync(process.execPath, ['--check', wired], { encoding: 'utf8' });
  if (syntax.status !== 0) throw new Error(`the wired copy does not parse: ${syntax.stderr}`);
  console.log('# wired copy parses (node --check ok)');

  const fixed = runProbe('probe-b01-taskkill-enoent.mjs', ['--expect-survive', '--server', wired]);
  console.log(fixed.out.trim());
  if (fixed.status !== 0) { console.log('M5-1 FAILED: the wired copy did not survive the ENOENT stop'); failures++; }
  else console.log('M5-1 OK: wired copy survives taskkill ENOENT (B-01 fixed on the copy)');

  const defect = runProbe('probe-b01-taskkill-enoent.mjs', ['--server', unwired]);
  console.log(defect.out.trim().split('\n').slice(-2).join('\n'));
  if (defect.status !== 0) { console.log('M5-2 FAILED: the unwired copy did not reproduce the defect'); failures++; }
  else console.log('M5-2 OK: unwired copy still crashes (the copy environment is faithful)');

  const stop = runProbe('probe-stop-no-orphans.mjs', ['--server', wired]);
  console.log(stop.out.trim().split('\n').slice(-2).join('\n'));
  if (stop.status !== 0) { console.log('M5-3 FAILED: wired copy left orphans or did not cancel'); failures++; }
  else console.log('M5-3 OK: wired copy keeps the no-orphan stop');

  const c1 = runProbe('probe-b03-cancelling-recovery.mjs', ['--server', wired]);
  console.log(c1.out.trim().split('\n').slice(-4).join('\n'));
  if (c1.status !== 0) { console.log('M5-4 FAILED: wired recovery did not reach 3/3'); failures++; }
  else console.log('M5-4 OK: wired recovery keeps 3/3 (B-03 regression holds)');
} catch (e) {
  console.log(`M5 PROBE ERROR: ${e.message}`);
  failures++;
} finally {
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { console.log(`# scratch cleanup deferred (${e.code || e.message}); final sweep removes .ats108-scratch`); }
}
console.log(failures === 0 ? 'RESULT: M5 OK -- the docs/55 §5 wiring is verified on a copy; the real index.mjs is untouched.' : `RESULT: M5 FAILED (${failures})`);
process.exit(failures === 0 ? 0 : 1);