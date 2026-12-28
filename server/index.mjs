import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadState,saveState,validateProjectPath,gitInfo,discoverStatic,discoverTests,discoverTestsAsync,readSource,writeSource,unifiedDiff,staleEditConflict,safeRunArgs,runDir,filesInRun,artifactPath,parseReport,now,safeId,compactLog,attemptsForRun,acquireBridgeLock,releaseBridgeLock,lockPath,verifyBridgeLock,lockWaitFromEnv,lockVerifyIntervalFromEnv,removeStateTempFiles,recoverMetadataMirror,dataDir,portFallbackPolicy,handshakePath,writeHandshake,readHandshake,removeHandshake } from './core.mjs';
import { projectUidFor, projectUidOf, runUidFor, attemptUidFor, nextRunSeq, UID_SCHEME_VERSION } from './uid.mjs';
// ATS-208: the unified execution model. The event vocabulary, the state
// machine and the replay live in `server/execution/model.mjs`; the bridge
// only WRITES the events and READS them back.
import { EVENT_TYPE, RUN_STATUS, isAllowedTransition, isTerminalRunStatus, nextEventSeq, parseEventLog, replayEvents } from './execution/model.mjs';
import { createTreeKiller, planStop } from './execution/cancel.mjs';
import { recoverRuns } from './execution/recovery.mjs';
import { trustOf, withTrust, EXECUTION_RISKS, TrustConfirmationError, executionConfirmationOf, withExecutionConfirmation, withoutExecutionConfirmation, assertRunAllowed } from './discovery/trust.mjs';
import { AGENT_CONTRACT_VERSION,describeAgentContract,validateAgentRequest } from './agent.mjs';
import { PLUGIN_CONTRACT_VERSION,describePluginContract,validatePluginManifest,resolvePluginPermissions } from './plugins/contract.mjs';
import { capabilityMatrix,getAdapter,listRunners,selectAdapter,selectAdapterOrThrow , negotiationFailure} from './adapters/registry.mjs';
import { AdapterError } from './adapters/contract.mjs';
// ATS-402: the AI data security surface. The credential store keeps only
// REFERENCES on disk -- the secret itself lives in the OS credential store.
// The egress consent store keeps the informed-consent records; no egress
// happens without a granted consent whose scope still matches the content
// about to be sent.
import { createCredentialStore,credentialIndexPath,describeCredentialStore } from './security/credentials.mjs';
import { createEgressConsentStore,describeEgressConsent,describeEgressScope } from './security/egress-consent.mjs';
import { authorizeEgress,buildEgressScope,describeRequestedRefs } from './security/egress-gate.mjs';
import { createEgressAuditStore,describeEgressAudit } from './security/egress-audit.mjs';
// ATS-403: the model API adapter layer. The protocols, the transport, the
// providers and the fallback chain live in `server/ai/`; this import only
// wires them into the Bridge's API surface.
import {
 AI_ADAPTER_CONTRACT_VERSION, AI_ERROR_CODES, AI_PROTOCOLS, AI_STATUS_FOR_CODE,
 aiError, createModelService, describeAiAdapter, explainAiError, validateProtocolConfig,
} from './ai/index.mjs';
// ATS-410: the TRIAGE core (失败归因内核). The core is DETERMINISTIC: it
// classifies a failure into script / product / environment / undetermined and
// cites a checkable source for every inference. The model enhancement is
// OPTIONAL and additive -- it never decides the category. See
// `docs/34-TRIAGE-DIAGNOSIS.md`.
import {
 TRIAGE_CONTRACT_VERSION, createTriageEngine, describeTriageContract,
} from './ai/triage.mjs';
// W3 integration: ATS-309 impact analysis, ATS-411 diagnosis workbench,
// ATS-414 budget ledger. The lanes delivered wireable factories; the
// integrator mounts them here (docs/47 §6, docs/50 §6, docs/49).
import { createImpactHandler } from './traceability/impact.mjs';
import { createDiagnosisWorkbench, createDiagnosisRouter } from './ai/diagnosis.mjs';
import { createBudgetLedger, createBudgetHandlers } from './ai/budget.mjs';
// W3 wave 2 integration: ATS-315 controlled writeback, ATS-405 generator.
import { createWritebackHandler } from './edit/writeback.mjs';
import { createGenerator, createGeneratorHandler } from './ai/generator.mjs';
import { createCoverageHandler } from './traceability/coverage.mjs';
// W4 integration: ATS-406 worktree candidates and ATS-412 fixed eval set.
// Both lanes delivered framework-agnostic handlers; the Bridge mounts them
// here (docs/64 §2, docs/65 §6). Neither adds an auto-commit path.
import { createWorktreeService, createWorktreeHandler } from './ai/worktree/candidate.mjs';
// W5 integration: ATS-407 read-only AI Diff review (no adopt/apply/commit path).
import { createDiffReviewHandler } from './ai/diff-review/index.mjs';
// W6 integration: ATS-408 human-only approval loop (no auto-merge path).
// No command runners are injected on the Bridge: step requests must honestly
// fail with APPROVAL_LOOP_STEP_UNAVAILABLE rather than claim a silent pass.
import { createApprovalLoopHandler } from './ai/approval/index.mjs';
import { createQualityGateHandler } from './ai/quality-gate/index.mjs';
import { createAssertionGuardHandler } from './ai/assertion-guard/index.mjs';
import { createIsolationPolicyHandler } from './ai/isolation/index.mjs';
import { probeHostCapabilities } from '../tools/ats415-probes/host-capabilities.mjs';
import { createEvalSet, createEvalSetHandlers } from './ai/evalset.mjs';
// ATS-105 (W3 integration): structured spawn/port/lock diagnostics and the
// parent-death watch (force-kill reaping path the Tauri Exit event misses).
import { listenWithDiagnostics, acquireLockWithDiagnostics, installParentDeathWatch } from './sidecar.mjs';
// ATS-106: the run preflight and the test filter check (docs/26-RUNNER-PREFLIGHT.md).
import { preflightPlaywright } from './adapters/playwright-preflight.mjs';
import { assertSafeTestFilter } from './adapters/playwright-cli.mjs';
// ATS-212: the environment profiles. A profile is a named, project-scoped
// set of environment variables; the run carries the profile it ran under
// and the runner receives the SEALED environment (the profile's variables
// plus the platform base keys -- never the host's own environment).
import { ENVIRONMENTS, buildRunnerEnv, envVarNames, filterProfileVariables } from './env/profiles.mjs';
// ATS-213: the credential references of an environment profile are resolved
// against the system credential store when the run starts. The resolved
// secret goes into the sealed runner environment and into nothing else.
import { resolveCredentialRefs } from './env/credential-refs.mjs';
// ATS-213: the redaction of the injected secrets. The platform knows the
// resolved secret at run start, so it can take it out of everything it
// writes -- the log, the text artefacts, the HTML report's embedded archive,
// the evidence archive and the metadata mirror.
import {
  createRedactor, redactRunFolder, redactRunArchives, redactEmbeddedArchives,
} from './env/secret-redaction.mjs';
import {
  envStoreOf, profilesOfProject, findProfile, whitelistForProject,
  upsertProfile, removeProfile, setWhitelist, publicProfile, projectKeyOf,
} from './env/store.mjs';
// ATS-209: the evidence manifest, the content-addressed store and the
// retention cleaner. The manifest is written when a run ends, the
// verification answers whether the archived evidence still matches it, and
// the retention policy decides which evidence may be cleaned -- and the
// cleaner never touches the run records.
import {
  DEFAULT_RETENTION_DAYS, buildManifest, verifyEvidence,
} from './evidence/manifest.mjs';
import {
  planRetention,
} from './evidence/retention.mjs';
import {
  deduplicationReport, evidenceIndexOf, indexRunEvidence,
} from './evidence/dedup.mjs';
import {
  linkToBlob, storeBlob, storeBytes, storeDirOf,
} from './evidence/store.mjs';
// ATS-307: the traceability graph. The model (the node kinds, the edge
// types, the stable uids and the gap vocabulary), the builder (it reads
// the catalogue, the scripts, the runs and the evidence out of the tree)
// and the queries (the forward and the backward walk, the coverage report
// and the consistency checks).
import { buildGraph } from './traceability/builder.mjs';
import {
  consistencyChecks, coverageReport, indexGraph, traceEvidence, traceRequirement,
} from './traceability/query.mjs';
// ATS-308: the import of the design material (the Markdown design
// documents) and of the tracking assets (the `.aitest` requirement and
// traceability lists). Both importers are READ-ONLY: the acceptance
// criterion is 「导入 md/json 关系不改正文」, so nothing is ever rewritten.
import { buildReport as buildAstSubsetReport } from './edit/ast-subset.mjs';
import { importDesignMaterials } from './import/design-index.mjs';
import { importTrackingAssets } from './import/tracking-assets.mjs';

const HERE=path.dirname(fileURLToPath(import.meta.url));
const ROOT=path.resolve(HERE,'..');
const PORT=Number(process.env.ATS_PORT||4577);
// ATS-110: the port the server ACTUALLY bound. It equals PORT unless the
// port-conflict fallback engaged (docs/53 §3): the Host gate, the Origin
// allowlist and the CSP all follow THIS value, so a fallback never opens a
// hole and never breaks the served UI.
let LISTEN_PORT=PORT;
const TOKEN=crypto.randomBytes(24).toString('hex');
const jobs=new Map();
// ATS-210: single-use, short-lived review tokens. A token is issued only by
// the READ-ONLY diff endpoint and consumed by the write endpoint. It lives in
// memory only -- never persisted, never in a URL, never in a log.
const reviewTokens=new Map();
const REVIEW_TTL_MS=120_000;
const contentDigest=(s)=>crypto.createHash('sha256').update(String(s),'utf8').digest('hex');
function issueReviewToken(binding){
 const token=crypto.randomBytes(24).toString('hex');
 reviewTokens.set(token,{...binding,expires:Date.now()+REVIEW_TTL_MS});
 // Opportunistic sweep of expired tokens on each issue.
 for(const [k,v] of reviewTokens)if(v.expires<=Date.now())reviewTokens.delete(k);
 return token;
}
// ATS-106: the only fields a run request may carry.
const RUN_REQUEST_FIELDS=new Set(['file','capabilities','runner','env','selection']);
// The data directory is locked for the whole lifetime of the Bridge. The
// migration script (tools/migrate_uids.mjs) rewrites the state file AND
// renames the run folders; a Bridge that is running at that moment would
// overwrite the migrated state with its own in-memory copy on the next
// save, and the state would point at run folders that no longer exist.
// ATS-207: the acquisition is ATOMIC -- of two Bridges that start at the
// same instant exactly one gets the lock -- and a starting Bridge may WAIT
// for a busy lock (ATS_LOCK_WAIT_MS, default 0: refuse at once).
const lockWaitMs=lockWaitFromEnv(process.env.ATS_LOCK_WAIT_MS);
try{acquireLockWithDiagnostics(lockPath(),{waitMs:lockWaitMs});}
catch(e){
  if(e.code!=='BRIDGE_ALREADY_RUNNING'){
    console.error(`the data directory lock (${lockPath()}) could not be taken: ${e.message}`);
    process.exit(1);
  }
  // The lock is held by a process that is still running. The holder may be a
  // Bridge that is working, or a leftover file whose pid was reused -- the
  // lock file alone cannot tell the two apart, so the answer states both the
  // check and the recovery step instead of guessing.
  const holderPid=e.holder?.pid ?? '<pid>';
  console.error(
    `another process holds the data directory lock (${lockPath()}): ${e.message}
` +
    `holder: pid ${holderPid}, started ${e.holder?.processStartedAt ?? e.holder?.startedAt ?? 'unknown'}` +
    (lockWaitMs>0 ? ` (waited ${e.waitedMs} ms)` : '') + `
` +
    `Only one Bridge can use a data directory at a time. To recover:
` +
    `  1. check whether that process is a Bridge: tasklist /FI "PID eq ${holderPid}"
` +
    `  2. if no Bridge is running, delete the lock file and start the Bridge again:
` +
    `     del "${lockPath()}"
` +
    `Deleting the lock file is safe only after step 1 confirms that no Bridge is running.`
  );
  process.exit(1);
}
process.on('exit',()=>releaseBridgeLock());
// ATS-207: a state file that exists but cannot be read is NEVER replaced by
// the empty state -- that would discard every project and the whole run
// history on the first save. The Bridge refuses to start, and leaves the
// state file, the temp files and the mirror exactly as they are.
let store;
try{store=loadState();}
catch(e){
  if(e.code!=='STATE_CORRUPT'&&e.code!=='UNSUPPORTED_DATABASE')throw e;
  console.error(
    `the state file cannot be read (${e.code}): ${e.file}: ${e.detail}
` +
    `The Bridge does not start: starting would replace the project and run history with an empty state.
` +
    `To recover:
` +
    `  1. keep a copy of the damaged file: copy "${e.file}" "${e.file}.damaged"
` +
    `  2. restore the last good copy -- the migration backup "${e.file}.bak" when it exists (docs/24-STATE-MIGRATION.md) --
` +
    `     or move the damaged file away to start with an empty state.`
  );
  process.exit(1);
}
// ATS-207: the temp files of a save that did not complete (the rename is the
// commit point) are removed; this process holds the lock, so they cannot
// belong to a live writer.
const strayTemps=removeStateTempFiles();
if(strayTemps.length)console.error(`removed the temp files of an interrupted save: ${strayTemps.join(', ')}`);
// ATS-207: opening the mirror replays its WAL (SQLite's own crash recovery);
// a mirror that is DAMAGED is moved aside and the first save below rebuilds
// it from the state file.
{
  const mirror=recoverMetadataMirror();
  if(mirror.status==='quarantined')console.error(`the SQLite metadata mirror was damaged and has been quarantined (${mirror.reason}); moved: ${mirror.moved.join(', ')}; it is rebuilt from state.json`);
  else if(mirror.status==='quarantine-failed'||mirror.status==='unchecked')console.error(`the SQLite metadata mirror could not be checked (${mirror.status}): ${mirror.reason}`);
}
// ATS-208: the events of a run travel with the run record, and the durable
// `events.jsonl` of its own folder is the RECORD of what happened.
//
// The two are reconciled on EVERY start, not only for the runs that were
// written before ATS-208. The reason is a crash window: an event is written
// to `events.jsonl` first and the state is saved afterwards, so a bridge
// that dies in between leaves the log one event AHEAD of the state file.
// The counter of the run would then hand out a sequence number that the log
// already holds -- two events with the same number, and the metadata layer's
// primary key (run_uid, seq) would refuse the duplicate.
//
// So the log is the authority: the events of the run are read back from it,
// and the state's own copy is reconciled against it. An event that the log
// does not have (the bridge died between the state write and the log
// write -- impossible in that order, but possible if the log was truncated)
// is dropped rather than kept, because the log is what a reader replays.
//
// A DAMAGED LOG MUST NOT TAKE THE BRIDGE DOWN. The log of a run can be
// missing (the folder was deleted), unreadable (permissions) or TORN (a
// crash in the middle of an append left a fragment of JSON at the end).
// Every one of those used to throw, and the bridge refused to start: one
// damaged run blocked the whole installation. The recovery path now
// degrades: the problem is recorded on the run, the run is still recovered
// into a terminal state, and the bridge starts.
const recoveryProblems=[];
/**
 * True when the status is one a run never leaves.
 *
 * The set lives in the model (`TERMINAL_RUN_STATUS`), and the bridge asks
 * the model -- the vocabulary is defined in ONE place.
 *
 * It is declared HERE, before the recovery block, because the recovery runs
 * at module load time -- a `const` declared further down would not be
 * initialised yet.
 */
const isTerminalStatus=(status)=>isTerminalRunStatus(status);
for(const run of store.runs){
 const file=path.join(runDir(run.id),'events.jsonl');
 let logged=[];
 let unreadable=[];
 try{
  if(!fs.existsSync(file)){
   // The run folder is gone. The events of that run cannot be read, but
   // the run itself can still be recovered: it is the RUN that is
   // interrupted, not the bridge.
   if(['queued','running','cancelling'].includes(run.status))
    recoveryProblems.push(`run ${run.id}: the run folder is missing (${file})`);
   continue;
  }
  const parsed=parseEventLog(fs.readFileSync(file,'utf8'));
  logged=parsed.events;unreadable=parsed.unreadable;
 }catch(e){
  recoveryProblems.push(`run ${run.id}: the event log could not be read (${e.message})`);
  continue;
 }
 if(unreadable.length)
  recoveryProblems.push(`run ${run.id}: ${unreadable.length} line(s) of the event log could not be parsed: ${unreadable.join(', ')}`);
 if(!logged.length)continue;
 // The events of the state that the log does not have are dropped: the log
 // is the record, and a reader replays the log.
 run.events=logged;
 // The counter of the run must agree with the events that were read back,
 // otherwise the next event would reuse a number that is already taken.
 const highest=run.events.reduce((max,e)=>Math.max(max,Number(e.seq)||0),0);
 if(highest>run.eventSeq)run.eventSeq=highest;
}
// ATS-208: the recovery of a run whose bridge died. The run is marked
// `interrupted` AND the event that says so is written -- without the event
// the events of an interrupted run determined no status at all, so they
// could not be replayed. The event is written BEFORE the status changes,
// because the state machine allows `run.interrupted` from the status the
// run was in, not from the status it is given.
//
// THE RECOVERY IS DRIVEN BY THE LOG, NOT BY THE STATE FILE.
//
// The state file and the log can disagree: an event is appended to the log
// first and the state is saved afterwards, so a bridge that dies in
// between leaves the log AHEAD of the state. In that window the log
// already says the run FINISHED, while the state still says `running`.
//
// Two rules follow, and both are required:
//
//   1. NO EVENT IS APPENDED AFTER A TERMINAL EVENT. A stream that says
//      `run.finished` and then `run.interrupted` describes a run that
//      never existed -- and the replay would have to report a violation.
//      When the log already holds a terminal event, the recovery adopts
//      that terminal status instead of appending anything.
//   2. THE STATUS COMES FROM THE REPLAY OF THE LOG. The log is the record;
//      the state file is a cache of it.
//
// `cancelling` is part of the recovery set: a run whose bridge died while
// the engine was being terminated is exactly as interrupted as one whose
// engine was still running, and leaving it in `cancelling` would keep the
// project locked for ever (the run never reaches a terminal state, and
// `POST /stop` cannot release it because there is no job any more).
// ATS-108: the recovery decision lives in server/execution/recovery.mjs
// (RECOVERY_SET includes cancelling -- B-03; terminal operations idempotent).
const recoveryReport=recoverRuns(store.runs,{writeEvent,now,collectResults:collectRunResults});
for(const problem of recoveryReport.problems)recoveryProblems.push(problem);
// ATS-214: a BATCH that was in flight when the Bridge died is INTERRUPTED.
//
// The recovery above marks the RUN interrupted. The batch that the run
// belonged to would otherwise stay `running` for ever -- the chain that
// would have advanced it died with the Bridge, so nothing will ever
// advance it. A batch that claims to be running while every one of its
// runs is interrupted is a claim the reader cannot verify, so the batch
// is marked `interrupted` with the same reason.
//
// A batch whose runs are ALL terminal is not touched here: it reached
// its own terminal status before the crash, and rewriting it would
// destroy the record of how it ended.
// ATS-214: the batch records of an OLDER build carried the environment
// VARIABLES' VALUES in their context. A value that is already in the state
// must not be served after the upgrade either -- the leak is not only a
// question of what is written from now on, it is a question of what the API
// hands out. The values are dropped on load, and the batch keeps the
// profile's REFERENCE, which is what the current code resolves against the
// project's own profiles and the current whitelist.
for(const batch of (Array.isArray(store.batches)?store.batches:[])){
 if(batch.context&&typeof batch.context==='object'&&batch.context.envVariables){
  delete batch.context.envVariables;
 }
}
for(const batch of (Array.isArray(store.batches)?store.batches:[])){
 if(batch.status!=='running')continue;
 const runs=(batch.runs??[]).map(r=>store.runs.find(x=>x.id===r.runId)).filter(Boolean);
 const allTerminal=runs.length>0&&runs.every(r=>isTerminalStatus(r.status));
 if(allTerminal){
  // The chain finished before the crash: the batch keeps the status its
  // own runs imply.
  batch.status=runs.every(r=>r.status===RUN_STATUS.PASSED)?'passed':'failed';
  batch.finishedAt=batch.finishedAt||now();
  continue;
 }
 batch.status='interrupted';
 batch.finishedAt=now();
 batch.error='Server restarted while the batch was in flight';
 for(const entry of (batch.runs??[])){
  const r=store.runs.find(x=>x.id===entry.runId);
  if(r&&!isTerminalStatus(r.status))entry.status=r.status;
 }
}
for(const problem of recoveryProblems)console.error(`the recovery of a run was degraded: ${problem}`);
saveState(store);
// ATS-207: the holder check. The Bridge holds the lock for its whole
// lifetime, and it CHECKS that it still does: a lock that was deleted is
// taken again; a lock that now belongs to another process means two Bridges
// would share the data directory, so this one stops.
let lockUnreadable=false;
setInterval(()=>{
  const state=verifyBridgeLock();
  if(state.held){lockUnreadable=false;return;}
  if(state.reason==='unreadable'){
    // A transient read failure is checked again on the next tick; a garbage
    // file that stays is taken over by the next starter, and then reported as
    // taken-over.
    if(!lockUnreadable)console.error(`the data directory lock (${lockPath()}) could not be read; checking again`);
    lockUnreadable=true;return;
  }
  if(state.reason==='absent'){
    try{acquireBridgeLock(lockPath(),{createDir:false});console.error(`the data directory lock (${lockPath()}) was deleted while the Bridge was running; re-acquired`);return;}
    catch(e){console.error(`lost the data directory lock (${lockPath()}): it was deleted and could not be taken again (${e.message}); the Bridge stops`);process.exit(1);}
  }
  console.error(`lost the data directory lock (${lockPath()}): it now belongs to pid ${state.holder?.pid ?? 'unknown'}; the Bridge stops so that two Bridges never share one data directory`);
  process.exit(1);
},lockVerifyIntervalFromEnv(process.env.ATS_LOCK_VERIFY_MS)).unref();

// --- ATS-402: the credential store and the egress consent store -----------
// The credential store holds ONLY references in `credentials.json`; the
// secrets themselves live in the OS credential store. The consent records
// live in state.json, so they share the same atomic write as the rest of
// the platform state.
const credentialStore=createCredentialStore({indexFile:credentialIndexPath(dataDir())});
const egressConsentStore=createEgressConsentStore({
  list:async()=>store.egressConsents??[],
  persist:async(records)=>{store.egressConsents=records;saveState(store);},
});
// ATS-402: the egress audit trail. Every egress decision -- allowed OR denied
// -- leaves a record, so "the platform refused it" is a fact somebody can
// check rather than a claim. The records hold refs and digests, never content.
const egressAuditStore=createEgressAuditStore({
 list:async()=>store.egressAudit??[],
 persist:async(records)=>{store.egressAudit=records;saveState(store);},
});

// --- ATS-403: the model API adapter layer ---------------------------------
// The provider CONFIGURATIONS live in the platform state; they carry a
// credential REFERENCE, never a secret. The secret is resolved from the
// credential store at the moment a request is sent.
if(!Array.isArray(store.aiProviders))store.aiProviders=[];
// The model service wires the egress gate (ATS-402), the credential store
// (ATS-402) and the fallback chain (ATS-403) together.
const modelService=createModelService({
 credentialStore,
 consentStore:egressConsentStore,
 auditStore:egressAuditStore,
 getProject:(id)=>getProject(id),
 runResolver:egressRunResolver,
});

/**
 * The provider configurations, in the order the fallback chain tries them.
 *
 * The list is the **fallback order**: the first provider is tried first, and
 * the next one is used when the previous one fails with a retryable error.
 */
function aiProviders(){
 return (store.aiProviders??[]).map((entry)=>({id:entry.id,protocol:entry.protocol,config:entry.config??{}}));
}

/* --- ATS-410: the triage engine ------------------------------------------ */

/**
 * 读一次 Git 历史事实。**只读**：只跑 `git log` / `git diff`，不写任何东西。
 *
 * 这里用 `spawnSync` 而不是 `execSync`：前者**不经 shell**，参数直接进 argv，
 * 因此文件名里的空格与引号不会被 shell 解释——这是仓库里既有的做法
 * （`server/core.mjs` 的 `gitInfo()` 同样如此）。
 *
 * @param {string} root 项目根
 * @param {string[]} args git 参数
 * @returns {string} stdout（trim 后），失败时为 ''
 */
function gitRead(root,args){
 if(!root||typeof root!=='string'||!path.isAbsolute(root))return '';
 try{
  const r=spawnSync('git',['-C',root,...args],{encoding:'utf8',timeout:4000});
  return r.status===0?(r.stdout??'').trim():'';
 }catch{return '';}
}

/**
 * 判断某个文件在两个 commit 之间是否改过。
 *
 * `git diff --name-only from..to -- <file>` 的输出为空即「没改过」。用
 * `--` 结束选项解析，因此以 `-` 开头的文件名也不会被当成选项。
 */
function gitFileChanged(root,from,to,file){
 if(!root||!from||!to||from===to||!file)return false;
 const out=gitRead(root,['diff','--name-only',`${from}..${to}`,'--',file]);
 return out.length>0;
}

/**
 * 两个 commit 之间某个文件的改动摘要（文件名与增删行数）。
 *
 * 只取**摘要**（`--numstat`），不取补丁正文：归因报告需要「哪些文件改了」，
 * 不需要把补丁正文塞进报告里。
 */
function gitFileDiff(root,from,to,file){
 if(!root||!from||!to||from===to||!file)return [];
 const out=gitRead(root,['diff','--numstat',`${from}..${to}`,'--',file]);
 const rows=[];
 for(const line of out.split('\n')){
  const m=/^(\d+|-)\s+(\d+|-)\s+(.*)$/.exec(line.trim());
  if(!m)continue;
  rows.push({file:m[3],added:m[1]==='-'?null:Number(m[1]),removed:m[2]==='-'?null:Number(m[2])});
 }
 return rows;
}

/**
 * 归因引擎。
 *
 * 三件事由**平台侧**提供，核心自己不碰文件系统：
 *   * `readRun` —— 从状态里读运行记录；
 *   * `gitChanged` / `gitDiff` —— 读 Git 历史（**只读**）；
 *   * `verifyEvidence` —— ATS-209 的证据校验结果。
 *
 * 模型增强**没有接线**：本机没有配置任何模型提供商，因此
 * `modelEnhanced: true` 会报 `TRIAGE_MODEL_UNAVAILABLE` 而不是静默退化成
 * 确定性结果。
 */
const triageEngine=createTriageEngine({
 readRun:(id)=>store.runs.find(r=>r.id===id||r.uid===id)??null,
 gitChanged:(from,to,file)=>{
  // The repository root comes from the run that CARRIES the baseline commit.
  // `from` is the baseline commit, so the project is looked up by that run --
  // and when the baseline run is not in the state, no comparison is made.
  const project=projectOfRunByCommit(from);
  return gitFileChanged(project?.root??null,from,to,file);
 },
 gitDiff:(from,to,file)=>{
  const project=projectOfRunByCommit(from);
  return gitFileDiff(project?.root??null,from,to,file);
 },
 verifyEvidence:(run)=>{
  try{return verifyEvidence(runDir(run.id));}catch{return {verified:false,reason:'the run folder is unreadable'};}
 },
});

/* --- W3 integration: ATS-309 / ATS-411 / ATS-414 ------------------------- */
// The impact handler reads the LIVE store: `store` is reassigned on trust
// updates, so a getter keeps the graph current instead of capturing a stale
// snapshot at construction time.
const impactHandler=createImpactHandler({store:{get runs(){return store?.runs??[];}},root:ROOT});
const diagnosisAuditFile=path.join(dataDir(),'diagnosis-audit.jsonl');
const diagnosisWorkbench=createDiagnosisWorkbench({
 triageEngine,
 appendAudit:(e)=>fs.appendFileSync(diagnosisAuditFile,JSON.stringify(e)+'\n'),
 readAudit:()=>fs.existsSync(diagnosisAuditFile)?fs.readFileSync(diagnosisAuditFile,'utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l)):[],
});
const diagnosisRoute=createDiagnosisRouter({workbench:diagnosisWorkbench});
const budgetLedger=createBudgetLedger({auditFile:path.join(dataDir(),'ai-budget-audit.jsonl')});
const budgetHandlers=createBudgetHandlers({ledger:budgetLedger});
// ATS-315: the proposal/confirm gate reads the LIVE project list.
const writebackHandler=createWritebackHandler({getProject:(id)=>store.projects.find(p=>p.id===id)});
// ATS-405: deterministic local provider by default; candidates never touch
// the project's own source tree.
const generatorHandler=createGeneratorHandler({generator:createGenerator(),candidateDir:path.join(dataDir(),'generator-candidates')});
// ATS-312: coverage matrix reads the LIVE store (same getter pattern).
const coverageHandler=createCoverageHandler({store:{get runs(){return store?.runs??[];}},root:ROOT});
// ATS-406: candidates and worktrees live under the DATA dir, never inside
// the platform's own repository; both roots must exist before the service
// accepts a request (its own path-escape guard re-checks them at runtime).
const worktreeCandidateRoot=path.join(dataDir(),'worktree-candidates');
const worktreeRoot=path.join(dataDir(),'worktrees');
fs.mkdirSync(worktreeCandidateRoot,{recursive:true});
fs.mkdirSync(worktreeRoot,{recursive:true});
const worktreeHandler=createWorktreeHandler({
 service:createWorktreeService({repoRoot:ROOT,candidateRoot:worktreeCandidateRoot,worktreeRoot}),
});
// ATS-412: deterministic local subjects by default; the handler never
// echoes canary inputs and is read-only except for the reconcile endpoint.
const evalSetHandlers=createEvalSetHandlers({evalSet:createEvalSet()});
// ATS-407: self-dispatching read-only review handler; mounted after the
// `/api/` session token gate. It never adopts, applies, merges or commits.
const diffReviewHandler=createDiffReviewHandler();
// ATS-408: self-dispatching human-only approval loop; mounted after the
// `/api/` session token gate. No runners => no silent pass, no auto-merge.
const approvalLoopHandler=createApprovalLoopHandler({runners:{}});
const qualityGateHandler=createQualityGateHandler({runners:{}});
const assertionGuardHandler=createAssertionGuardHandler();
const isolationPolicyHandler=createIsolationPolicyHandler({probe:probeHostCapabilities,runners:{}});

/**
 * 一次运行归属的项目（按运行记录里的 projectId / projectUid 找）。
 *
 * 找不到时返回 null——归因因此**不**比较历史（无法确定仓库根），而不是猜一个。
 */
function projectOfRun(runId){
 const run=store.runs.find(r=>r.id===runId||r.uid===runId);
 if(!run)return null;
 return store.projects.find(p=>p.id===run.projectId||p.uid===run.projectId||p.uid===run.projectUid)??null;
}

/**
 * 带着某个 commit 的那次运行归属的项目。
 *
 * 归因比较的是两个 commit，而 commit 本身不带项目信息——项目要**从那次运行**
 * 推导出来。这条推导有歧义（多个项目可能跑在同一个 commit 上），因此取
 * **第一个**匹配的项目，并在这里说清楚：这个选择决定了「可疑变更」读的是
 * 哪个仓库。找不到就**不比较**（`null`），而不是随便挑一个仓库。
 *
 * @param {string} commit
 * @returns {object|null}
 */
function projectOfRunByCommit(commit){
 if(typeof commit!=='string'||!commit)return null;
 const run=store.runs.find(r=>r.gitCommit===commit);
 if(!run)return null;
 return store.projects.find(p=>p.id===run.projectId||p.uid===run.projectId||p.uid===run.projectUid)??null;
}

/**
 * 解析一次外传的范围：**由平台侧读真实文件并复算摘要**。
 *
 * 这是 ATS-401 契约层留下的缺口的落点（`docs/17-AGENT-CONTRACT.md` §6）：
 * 契约层的 `digest` 由请求方提供，只能证明「二者自洽」；这里的摘要由
 * 本机文件系统给出，于是「`ref` 确实对应那份源内容」才成立。
 *
 * 范围解析**只有一份实现**（`server/security/egress-gate.mjs` 的
 * `resolveEgressInputs`）：preview（用户看到的范围）、confirm（用户同意的
 * 范围）与 check（闸门放行的范围）三处都经由它，所以三者不可能漂移：
 *
 *   - `file` / `evidence`：`<项目根>/<ref>`；
 *   - `requirement`      ：`<项目根>/.aitest/<ref>`（缺省 `requirements.json`）；
 *   - `run`              ：由下面的 `egressRunResolver` 给出；
 *
 * 落在文件系统上的输入一律先 realpath 再做根内判定（junction/符号链接越界
 * 即拒绝）。run 的内容是平台自己的运行记录摘要，不来自请求方。
 *
 * 解析失败不在这里吞掉：闸门（`/api/security/egress/check`）把它当作一次
 * **拒绝**写进外传审计，记录请求方给出的 kind/ref（不读文件、没有摘要）；
 * preview/confirm 则把同一个错误码作为 400 返回给调用方。
 *
 */
function egressRunResolver(ref){
  const run=getRun(ref);
  const content=JSON.stringify({runId:run.id,status:run.status,summary:run.summary??null});
  return {kind:'run',ref,digest:crypto.createHash('sha256').update(content,'utf8').digest('hex'),content};
}
function buildScope(project,inputs){
  return buildEgressScope({project,inputs,runResolver:egressRunResolver});
}

// ATS-110: the allowlist is built from the ACTUAL port. The same-origin
// entries follow the fallback; the dev-server and Tauri entries are fixed
// clients and do not move.
const buildOrigins=(port)=>new Set([`http://localhost:${port}`,`http://127.0.0.1:${port}`,'http://localhost:3000','http://127.0.0.1:3000','tauri://localhost','http://tauri.localhost','https://tauri.localhost']);
let ORIGINS=buildOrigins(PORT);
// ATS-216: the `.mjs` type is here because the portable UI imports the shared quality module (`apps/studio/public/quality.mjs`) as an ES module; a browser refuses to execute a module served with a non-JavaScript MIME type.
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.zip':'application/zip','.txt':'text/plain; charset=utf-8','.map':'application/json'};
const respond=(res,status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));};
const err=(res,status,msg,extra)=>respond(res,status,extra?{error:msg,...extra}:{error:msg});
// ATS-112: the last line of defence for errors that are NOT one of the four
// coded client errors below. It keeps the error-code prefix intact (callers
// branch on it) and replaces only absolute host paths with `<path>`.
const ABS_PATH=/[A-Za-z]:[\\/][^\s'"]+|(?<![\w/])(\/[^'"\s]+)/g;
const redactLocalPaths=(message)=>String(message??'').replace(ABS_PATH,'<path>');
/**
 * The events of a run, read from its durable log.
 *
 * The log may be MISSING (the run folder was deleted) or TORN (a crash in
 * the middle of an append left a fragment of JSON at the end). Neither is
 * a reason to answer with a 500: the reader gets the events that ARE
 * readable, plus a report of what was not.
 *
 * @returns {{events:object[],unreadable:number[],missing:boolean,truncated:boolean}}
 */
function readRunEvents(id){
 const file=path.join(runDir(id),'events.jsonl');
 if(!fs.existsSync(file))return {events:[],unreadable:[],missing:true,truncated:false};
 try{
  const parsed=parseEventLog(fs.readFileSync(file,'utf8'));
  return {...parsed,missing:false};
 }catch(e){
  // The file exists but cannot be read (permissions, a directory in the
  // way). The run is still readable through its state record.
  console.error(`the event log of run ${id} could not be read (${e.message})`);
  return {events:[],unreadable:[],missing:false,truncated:false};
 }
}
/**
 * ATS-213 ｜ 读请求体。
 *
 * 请求体里可能带着**密钥**（`POST /api/security/credentials` 的 `secret`
 * 字段），因此解析失败时**不能**把解析器的消息原样回显——V8 的
 * `JSON.parse` 错误消息会带上一小段**原始输入**，那正是密钥的片段。
 * 实测：`{"name":"k","secret":sk-live-LEAKCANARY}` 的解析错误是
 * `Unexpected token 's', ...","secret":sk-live-LE"... is not valid JSON`
 * ——密钥的前 10 个字符就出现在 HTTP 响应体里。
 *
 * 因此解析失败统一报 `INVALID_REQUEST_BODY`：一个**不含输入内容**的码。
 * 调用方知道「请求体不是合法 JSON」，但拿不到任何请求体的片段。
 *
 * 上限超限仍是 `PAYLOAD_TOO_LARGE`，它本来就不含内容。
 */
async function body(req){
 let buf='';
 for await(const chunk of req){buf+=chunk;if(buf.length>1_200_000)throw new Error('PAYLOAD_TOO_LARGE');}
 if(!buf)return {};
 try{return JSON.parse(buf);}
 catch{const error=new Error('INVALID_REQUEST_BODY');error.code='INVALID_REQUEST_BODY';throw error;}
}
function getProject(id){const p=store.projects.find(p=>p.id===id||p.uid===id);if(!p)throw new Error('PROJECT_NOT_FOUND');return p;}
function getRun(id){const r=store.runs.find(r=>r.id===id||r.uid===id);if(!r)throw new Error('RUN_NOT_FOUND');return r;}
function cleanProject(p){let git={branch:'-',commit:'-',dirty:false};try{git=gitInfo(p.root);}catch{} return {...p,uid:p.uid||projectUidOf(p),git};}
/**
 * Writes one event of a run.
 *
 * ATS-208: the event stream is the AUDIT TRAIL of the run, and it has to
 * satisfy three properties:
 *
 *   1. it is APPEND-ONLY -- an event is never rewritten;
 *   2. its SEQUENCE is gap-free and strictly increasing -- the numbers of a
 *      run's events are 1..N with no hole, so a reader can tell "the run
 *      reached event 7" from "event 7 was lost";
 *   3. it REPLAYS -- folding the events in their sequence order yields the
 *      state the run is in.
 *
 * The event is written to BOTH places it has to be in:
 *
 *   * `events.jsonl` -- the durable, append-only log of the run folder;
 *   * `run.events`    -- the state file, so that the events travel with the
 *     run record and the SQLite mirror can index them.
 *
 * The two are written from the SAME event object, so they cannot disagree.
 *
 * An event that the state machine does not allow from the current status is
 * REFUSED: it is reported on stderr and NOT written. A stream that
 * contradicts the state machine would make the replay meaningless, and a
 * silent contradiction is worse than a loud one.
 *
 * THE WRITER REPAIRS A TORN LOG. A crash in the middle of an append leaves
 * the last line of `events.jsonl` without its newline and half written. The
 * next append would then be glued onto that fragment, and the result would
 * be unreadable for ever. So the writer checks whether the file ends with a
 * newline and adds one before appending.
 */
function writeEvent(run,type,data={}){
 if(!isAllowedTransition(run.status,type)){
  console.error(`the event ${type} is not allowed from the status ${run.status} of run ${run.id} -- it was refused`);
  return null;
 }
 const ev={seq:nextEventSeq(run),at:now(),type,data};
 // The counter of the run is advanced FIRST, so the next event takes the
 // next number even when the write below fails.
 run.eventSeq=ev.seq;
 run.events=run.events??[];
 run.events.push(ev);
 const file=path.join(runDir(run.id),'events.jsonl');
 try{
  // The folder of the run may be gone (deleted by the user, or by a
  // cleaner). The event still goes into the state, so the run keeps a
  // coherent history; the LOG is repaired below when it comes back.
  fs.mkdirSync(path.dirname(file),{recursive:true});
  // Repair a torn tail: a file that does not end with a newline would glue
  // the next event onto the fragment of the previous one.
  let prefix='';
  try{
   const stat=fs.statSync(file);
   if(stat.size>0){
    const tail=fs.readFileSync(file,'utf8').slice(-1);
    if(tail!=='\n')prefix='\n';
   }
  }catch{/* the file does not exist yet: nothing to repair */}
  fs.appendFileSync(file,prefix+JSON.stringify(ev)+'\n');
 }catch(e){
  console.error(`the event ${type} of run ${run.id} could not be written to the durable log (${e.message})`);
 }
 return ev;
}
/**
 * Collects the results of a finished run.
 *
 * The RAW Playwright report is parsed separately from the adapter's
 * summary: the adapter maps the engine's vocabulary onto the common result
 * model, but the Attempt records need the per-retry details (line, retry
 * index and the RESULT level status) that only the raw report carries.
 *
 * It is used in TWO places:
 *
 *   * when the engine exits (`finishRun`);
 *   * when the RECOVERY adopts a terminal status that the durable log
 *     already names -- a run that died between the event write and the
 *     state write has no summary, and the run would claim to have passed
 *     without saying a single word about its cases. The results are
 *     collected again from the run folder, and when even that is not
 *     possible the run says so explicitly instead of pretending it has no
 *     cases.
 */
/**
 * ATS-215: make the attachment paths of the cases RELATIVE to the run
 * folder.
 *
 * The engine writes the absolute path of every file it produced, on the
 * machine that ran the test. That path is meaningless to a reader of the
 * archive -- the run folder moves with the data directory, and the
 * download endpoint takes a RELATIVE path.
 *
 * A path outside the run folder is DROPPED and the drop is recorded on
 * the case (`attachmentsOutsideRun`). It is not evidence of this run: the
 * download endpoint refuses such a path (`PATH_OUTSIDE_RUN`), so keeping
 * it would put a link in the interface that cannot be opened. The count is
 * reported so the reader knows the case has attachments that are not
 * part of the archive -- an empty list that silently means "dropped" would
 * be a lie.
 *
 * @param {object[]} cases the cases of the run
 * @param {string} folder the run folder
 */
function relativizeAttachments(cases,folder){
 const root=path.resolve(folder);
 for(const c of cases??[]){
  const list=Array.isArray(c.attachments)?c.attachments:[];
  const kept=[];let outside=0;
  for(const a of list){
   if(!a||typeof a.path!=='string'||!a.path)continue;
   const full=path.resolve(root,a.path);
   const relative=path.relative(root,full).replace(/\\/g,'/');
   // A path that escapes the run folder (`..`) is not kept.
   if(relative.startsWith('..')||path.isAbsolute(relative)){outside++;continue;}
   kept.push({...a,file:relative});
  }
  c.attachments=kept;
  if(outside)c.attachmentsOutsideRun=outside;
 }
}
/**
 * ATS-215: the MATERIAL of the evidence workbench of a run.
 *
 * It is a READ, and it returns the FACTS, not the view: the run, its
 * artifacts (with their ARCHIVED digest and their modification time), its
 * cases (with the attachments the engine named) and the ATS-209
 * verification result.
 *
 * The VIEW is computed by the shared module
 * (`apps/studio/public/evidence-workbench.mjs`), which both user
 * interfaces import. The server does NOT compute a second view: two
 * implementations of "where is this case's trace" would be two answers,
 * and they would drift. This endpoint therefore hands over the raw facts
 * and lets the one module do the locating -- the same arrangement
 * ATS-216's quality overview uses.
 *
 * @param {object} run the run record
 * @param {object} [options]
 * @param {object} [options.verification] the ATS-209 verification result
 * @returns {object} the material
 */
function evidenceWorkbenchMaterial(run,options={}){
 const folder=runDir(run.id);
 // The artifacts with their TIMES. The manifest carries the digest and
 // the size; the time comes from the file itself, because the manifest
 // does not record one (and inventing a timestamp in the manifest would
 // be a claim about when the file was archived, which is not what the
 // reader is asking for).
 const artifacts=(run.artifacts??[]).map(a=>{
  let modifiedAt=null;
  try{modifiedAt=fs.statSync(path.join(folder,a.file)).mtime.toISOString();}catch{/* the file is gone*/}
  return {...a,modifiedAt};
 });
 return {
  run:{
   id:run.id,uid:run.uid??null,status:run.status??null,gitCommit:run.gitCommit??null,
   runner:run.runner??null,startedAt:run.startedAt??null,finishedAt:run.finishedAt??null,
   createdAt:run.createdAt??null,engineVersion:run.engineVersion??null,
  },
  artifacts,
  cases:Array.isArray(run.summary?.cases)?run.summary.cases:[],
  verification:options.verification??null,
 };
}
function collectRunResults(run){
 const folder=runDir(run.id);
 const adapter=run.runner?getAdapter(run.runner):null;
 let rawSummary=null;
 const reportFile=path.join(folder,'report.json');
 if(fs.existsSync(reportFile)){try{rawSummary=parseReport(JSON.parse(fs.readFileSync(reportFile,'utf8')));}catch(e){run.reportWarning=String(e.message);}}
 if(adapter){try{const collected=adapter.collect({outputDir:folder});if(collected&&collected.summary)run.summary=collected.summary;}catch(e){run.reportWarning=String(e.message);}}
 if(!run.summary)run.summary=rawSummary;
 if(!run.summary){
  // The results could not be collected at all. The run says so: a summary
  // of zeros would be indistinguishable from a run that really had no
  // cases, and the reader would draw the wrong conclusion.
  run.summary={passed:0,failed:0,skipped:0,flaky:0,total:0,executions:0,cases:[]};
  run.summaryCollected=false;
  run.reportWarning=run.reportWarning||'the results of the run were not collected: the run ended before the report was read';
 }else{
  run.summaryCollected=true;
 }
 // ATS-215: the attachment paths of the engine are ABSOLUTE and name the
 // machine that ran the test. The evidence workbench needs them RELATIVE
 // to the run folder: the run folder is what survives (it moves with the
 // data directory), and a relative path is what the artifact download
 // endpoint accepts.
 //
 // A path that cannot be made relative -- one that points OUTSIDE the run
 // folder -- is DROPPED, and the drop is reported on the case. Such a
 // path is not evidence of this run: the download endpoint would refuse
 // it anyway (`PATH_OUTSIDE_RUN`), so keeping it would be a link that
 // cannot be opened.
 relativizeAttachments(run.summary.cases,folder);
 // The report names the test files relative to the Playwright rootDir, the
 // registry stores them relative to the project root. The project root is
 // needed to reconcile the two spellings.
 const proj=store.projects.find(p=>p.id===run.projectId||p.uid===run.projectId||p.uid===run.projectUid);
 run.attempts=attemptsForRun({...run,projectRoot:proj?.root??null},rawSummary??run.summary,store.uidRegistry);
 // ATS-209: the artifacts are the EVIDENCE of the run. The event log and
  // the raw output are the run's RECORD, and the manifest is the record OF
  // the evidence -- so neither of them is an artifact. Keeping the three
  // apart is what lets the cleaner remove the evidence while the record
  // and the manifest survive.
  //
  // The collector is the SAME one the manifest uses, so the run record and
  // the manifest describe the same set of files (ATS-209 review round 1,
  // E6). It already leaves out the run's record, the manifest itself and
  // the cleaner's own record.
  run.artifacts=filesInRun(run.id);
 }
function finishRun(run,code,signal){
 if(run.status!=='running'&&run.status!=='cancelling')return;
 const cancelled=run.status==='cancelling';
 // ATS-208: the `run.finished` event is written BEFORE the status changes,
 // so the event names the status the run ended in. That is what lets the
 // replay of the event stream yield the same status the run record carries.
 const terminalStatus=cancelled?'cancelled':code===0?'passed':'failed';
 writeEvent(run,EVENT_TYPE.FINISHED,{status:terminalStatus,code,signal});
 run.status=terminalStatus;run.exitCode=code;run.finishedAt=now();
 const folder=runDir(run.id);
 // ATS-213: the REDACTION of the injected secrets.
 //
 // The platform resolved the credential references at run start, so it KNOWS
 // the secrets. A test's ordinary assertion failure prints the injected
 // value ("Received: \"<the secret>\""), and the engine writes that into
 // `report.json`, the HTML report, `error-context.md` and the trace. The
 // platform writes it into `stdout.log`, the run log, the events, the
 // manifest, the evidence archive and the metadata mirror.
 //
 // All of those are files the EXPORT ships, so the acceptance criterion
 // 「导出/日志无敏感串」 is about exactly them. The redaction therefore
 // happens HERE -- after the child has exited and before the manifest is
 // built -- so the manifest's digests describe the REDACTED bytes.
 //
 // The binary artefacts (the trace, the screenshots, the video) cannot be
 // rewritten: they are the engine's own files and rewriting them would
 // corrupt them. They are a DOCUMENTED boundary, and the run record says
 // that it carried credential references (`envCredentialRefs`) so a reader
 // of the archive knows to look.
 const redaction=redactRunSecrets(run,folder);
 if(redaction.active){
  run.redaction={redactedFiles:redaction.files,boundaries:redaction.boundaries,secrets:redaction.secrets};
 }
 // The plaintexts are not needed any more: the redaction has happened, and
 // nothing else may hold them. The map is deleted here so a secret does
 // not outlive its run in the Bridge's memory.
 runSecrets.delete(run.id);
 collectRunResults(run);
 // ATS-209: the MANIFEST is the archive's own record of what it holds.
 //
 // It is built from the run record and the folder's CONTENTS, so the same
 // run and the same files always produce the same manifest -- which is
 // what makes it verifiable. The v0.1 manifest was a literal with
 // `version:1` and no evidence section: it listed the artifacts, but it
 // did not say WHICH RUN the digests belonged to, and it carried no
 // digest of the evidence set as a whole.
 const manifest=buildManifest(run,folder,{artifacts:run.artifacts});
 // ATS-212: the manifest names the environment profile the run ran under
 // and the NAMES of the variables it carried -- never their values. The
 // manifest is archived with the evidence, so a value does not travel with
 // it; the names say WHICH configuration was in effect.
 if(run.envUid)manifest.env={uid:run.envUid,name:run.envName||null,tier:run.envTier||null,variables:run.envVariables||[]};
 fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify(manifest,null,2));
 // ATS-209: the DEDUPLICATION index. The evidence of this run is recorded
 // in the index, so the second run that produces the same bytes is
 // recognised as a duplicate of the first.
 const index=evidenceIndexOf(store);
 indexRunEvidence(index,run,run.artifacts);
 // ATS-209: the CONTENT-ADDRESSED STORE. The bytes of every evidence file
 // are stored once, under their own digest, and the run's file becomes a
 // hard link to the stored copy. The file is replaced ATOMICALLY (the link
 // is created under a temporary name and renamed over the target), so a
 // reader never sees a half-installed file.
 //
 // A file that cannot be stored or linked (a different volume, a file
 // system without links, a file above the size limit) is left alone: the
 // evidence is still archived and still verifiable, it is simply not
 // deduplicated. The reason is recorded on the run rather than swallowed.
 const storeDir=storeDirOf(dataDir());
 const dedup={stored:0,linked:0,refused:[]};
 for(const artifact of run.artifacts??[]){
  const full=path.join(folder,artifact.file);
  const stored=storeBlob(storeDir,full,artifact.sha256);
  if(!stored.stored){if(stored.reason)dedup.refused.push({file:artifact.file,reason:stored.reason});continue;}
  dedup.stored+=1;
  const linked=linkToBlob(full,stored.path);
  if(linked.linked)dedup.linked+=1;
  else dedup.refused.push({file:artifact.file,reason:linked.reason});
 }
 if(dedup.refused.length)run.dedupRefused=dedup.refused;
 run.evidence=manifest.evidence;
 jobs.delete(run.id);saveState(store);
 // ATS-214: the BATCH chain. A selection that spans several files is
 // executed as one run per file, and the next file's run starts when this
 // one reaches a terminal status.
 //
 // The chain is advanced HERE -- at the end of the run -- rather than by a
 // timer or a poller: the next run must not start while the previous one
 // still holds the project (the Bridge refuses a second run of a project
 // that is already running), and this is the one moment at which the
 // previous run has provably released it.
 //
 // A chain that is CANCELLED stops here: the user asked for the run to
 // stop, and continuing with the next file would run cases the user did
 // not ask to run any more.
 //
// The chain is advanced ASYNCHRONOUSLY (the next run resolves the
// environment profile, which is asynchronous), so the promise is caught
// here: an unhandled rejection would take the Bridge down with it, and a
// Bridge that dies mid-batch is the very thing the batch's terminal
// states exist to prevent. `advanceBatch` reports its own failures on
// the batch record; this catch is the last line of defence.
advanceBatch(run).catch(e=>{
 console.error(`the batch of run ${run.id} could not be advanced: ${e&&e.message?e.message:e}`);
 try{
  const batches=Array.isArray(store.batches)?store.batches:[];
  const batch=batches.find(b=>b.uid===run.batchUid);
  if(batch&&batch.status==='running')finishBatch(batch,'failed',String(e&&e.message?e.message:e));
 }catch{/* the state could not be written; the recovery will mark it */}
});
}
 /**
 * ATS-213 ｜ 一次运行的**环境准备**——唯一的收口点
 *
 * 每一条运行路径（单次运行、批次里的第 2..N 次运行）都必须经过这里。函数
 * 做四件事，顺序是承重的：
 *
 *   1. 按**当前**白名单过滤档案的变量（ATS-212 的规则）；
 *   2. 把**凭据引用**逐条解析成密钥（`resolveCredentialRefs()`）；
 *   3. 检查每一个值都是**字符串**——未解析的引用是对象，绝不能进环境块；
 *   4. 返回解析后的值、变量名与引用名。
 *
 * 为什么必须在**这里**收口，而不是在某个路由里：
 *
 *   * 单次运行的路由自己解析引用，那么**批次**的第 2..N 次运行就没有解析
 *     ——它们会把档案里的**引用对象**原样交给 `buildRunnerEnv()`，于是被
 *     `String()` 成 `"[object Object]"` 注入环境。运行**静默地**拿到了一个
 *     假的 token，结果毫无意义，而且没有任何报错。
 *   * `startRun()` 原来的回退分支 `envVariables ?? envProfile?.variables`
 *     同样是一条 fail-open 的路：任何绕过准备的调用方都能把**未解析的档案**
 *     送进环境块。
 *
 * 因此：**引用只在这里解析**，而 `startRun()` 只接受**已经解析好的字符串**。
 * 解析不了就抛错，调用方把这次运行**拒绝**掉（而不是让它带着半个凭据跑）。
 *
 * @param {object} options
 * @param {object} options.project the project the run belongs to
 * @param {object} [options.envProfile] the profile (null → no variables)
 * @param {object} [options.credentialStore] the credential store
 * @returns {Promise<{values:object,names:string[],referenced:string[],refused:Array}>}
 * @throws {Error} with `.code` in `CREDENTIAL_REF_*` or `ENV_VALUE_NOT_RESOLVED`
 */
async function prepareRunnerEnvironment({ project, envProfile, credentialStore }) {
  if (!envProfile) {
    return { values: {}, names: [], referenced: [], refused: [] };
  }
  const envStore_ = envStoreOf(store);
  const envWhitelist = whitelistForProject(envStore_, project);
  const envFiltered = filterProfileVariables(envProfile, envWhitelist.names);
  const resolved = await resolveCredentialRefs(envFiltered.variables, {
    credentialStore, purpose: 'other',
  });
  // Every value that reaches the environment block must be a STRING. A
  // reference that did not resolve is an OBJECT, and `String()` of it is
  // `"[object Object]"` -- a silent downgrade that hands the system under
  // test a bogus token. The refusal happens here, at the choke point.
  for (const [name, value] of Object.entries(resolved.values)) {
    if (typeof value === 'string') continue;
    const error = new Error('ENV_VALUE_NOT_RESOLVED');
    error.code = 'ENV_VALUE_NOT_RESOLVED';
    error.variable = name;
    throw error;
  }
  return {
    values: resolved.values,
    names: resolved.names,
    referenced: resolved.referenced,
    refused: envFiltered.refused,
  };
}
/**
 * ATS-213: the secrets of the runs that are IN FLIGHT.
 *
 * The platform resolved the credential references of these runs, so it
 * holds their plaintexts -- in MEMORY ONLY. The map is the reason the
 * platform can redact the secret from everything it writes, and it is
 * deliberately NOT part of the run record: the record is written to
 * `state.json`, mirrored into SQLite and served over the API, so a secret
 * in the record would be a leak on three surfaces at once.
 *
 * The entry is deleted when the run ends -- the redaction has happened by
 * then, and nothing needs the plaintext any more.
 *
 * @type {Map<string, {values:string[], stream:object}>}
 */
const runSecrets=new Map();
/**
 * ATS-213: the REDACTION of one finished run.
 *
 * The secrets are the ones the platform resolved for THIS run. They come
 * from the in-memory map, never from the run record.
 *
 * Three surfaces are handled, in this order:
 *
 *   1. the run's own LOG and the events -- the platform captured them, so
 *      it can redact them in place;
 *   2. the files of the run folder -- the text ones are rewritten, the ZIP
 *      ones have their text members rewritten, and the HTML report's
 *      EMBEDDED archive is rebuilt;
 *   3. the run RECORD's own fields -- the summary and the attempts carry
 *      the engine's error text, which may quote the injected value.
 *
 * @param {object} run the run record
 * @param {string} folder the run folder
 * @returns {{active:boolean,files:string[],boundaries:string[],secrets:number}}
 */
function redactRunSecrets(run,folder){
 const held=runSecrets.get(run.id);
 const secrets=held?.values??[];
 if(!secrets.length)return {active:false,files:[],boundaries:[],secrets:0};
 const redactor=createRedactor(secrets);
 if(!redactor.active)return {active:false,files:[],boundaries:[],secrets:0};
 const files=[];
 const boundaries=[];
 // 1. the run's own LOG and the events.
 if(typeof run.log==='string'){
  const redacted=redactor.redactText(run.log);
  if(redacted!==run.log){run.log=redacted;files.push('run.log');}
 }
 if(Array.isArray(run.events)){
  const text=JSON.stringify(run.events);
  const redacted=redactor.redactText(text);
  if(redacted!==text){
   run.events=JSON.parse(redacted);
   files.push('events');
  }
 }
 // 2. the files of the run folder.
 const texts=redactRunFolder(folder,redactor);
 files.push(...texts.files.map((f)=>`file:${f}`));
 boundaries.push(...texts.binaries.map((f)=>`file:${f}`));
 const archives=redactRunArchives(folder,redactor);
 files.push(...archives.files.map((f)=>`zip:${f}`));
 boundaries.push(...archives.boundaries.map((f)=>`zip:${f}`));
 // The HTML report embeds its data as a base64 ZIP: a byte scan of the
 // HTML file cannot see inside it, so it is decoded, redacted and encoded
 // again.
 const htmlFile=path.join(folder,'html','index.html');
 if(fs.existsSync(htmlFile)){
  try{
   const original=fs.readFileSync(htmlFile);
   const {html,redacted}=redactEmbeddedArchives(original,redactor);
   if(redacted){fs.writeFileSync(htmlFile,html);files.push('file:html/index.html');}
  }catch{
   // A report that cannot be rewritten is a boundary, not a crash.
   boundaries.push('file:html/index.html');
  }
 }
 // 3. the run record's own fields: the summary and the attempts carry
 // the engine's error text, which quotes the injected value.
 const record=JSON.stringify({summary:run.summary??null,attempts:run.attempts??[]});
 const redactedRecord=redactor.redactText(record);
 if(redactedRecord!==record){
  const parsed=JSON.parse(redactedRecord);
  if(parsed.summary!==undefined)run.summary=parsed.summary;
  if(parsed.attempts!==undefined)run.attempts=parsed.attempts;
  files.push('record');
 }
 return {active:true,files,boundaries,secrets:redactor.count};
}
function startRun(project,run,adapter,envProfile,envVariables){
   const folder=runDir(run.id);fs.mkdirSync(folder,{recursive:true});
   // ATS-208: the events are written BEFORE the status changes, so each
   // event records the status the run is leaving and the stream replays.
   writeEvent(run,EVENT_TYPE.QUEUED,{file:run.file,runner:run.runner});
   let handle;
   // ATS-212: the SEALED environment of the child process.
   //
   // It is the profile's own variables plus the platform base keys -- NOT
   // the host's environment. Nothing the operator had in their shell (their
   // cloud credentials, their CI tokens) reaches the code under test and
   // can be printed into a report that is archived as evidence.
   //
   // With no profile the environment is still SEALED: the base keys and
   // nothing else. The host's variables do not reach the runner either way.
   //
   // The variables are the ones the CURRENT WHITELIST permits and the
   // CURRENT reserved list allows (the caller filtered them); the profile
   // itself may still carry more.
   //
   // ATS-213: the variables arrive ALREADY RESOLVED. There is no fallback
   // to the profile's own variables: a profile carries credential REFERENCES,
   // and a reference that reached this point un-resolved would be injected
   // as `"[object Object]"` -- a silent downgrade that hands the system
   // under test a bogus token. A caller that has no resolved values passes
   // none, and the run carries none.
   // ATS-213: a variable that was REFUSED (a credential reference that
   // reached this point un-resolved) must not go into the block, and the
   // run must not start with a half-built environment. The refusal ends
   // the run with a deterministic code.
   const refusedVariables=[];
   const sealedEnv=buildRunnerEnv({variables:envVariables??{}},{
    onRefused:(names)=>refusedVariables.push(...names),
   });
   if(refusedVariables.length){
    const first=refusedVariables[0];
    writeEvent(run,EVENT_TYPE.ERROR,{error:'ENV_VALUE_NOT_RESOLVED',variable:first});
    run.status=RUN_STATUS.ERROR;run.error='ENV_VALUE_NOT_RESOLVED';run.errorHint=`the variable ${first} carries a credential reference that was not resolved`;
    run.finishedAt=now();saveState(store);return;
   }
   // ATS-213: the secrets of THIS run are held in memory, so the platform
   // can take them out of everything it writes. The values are the ones
   // that were RESOLVED from the profile's references; a variable that
   // carries a plain value is not a secret and is not held.
   const injectedSecrets=Object.values(envVariables??{})
    .filter((v)=>typeof v==='string'&&v.length>=4);
   const held={values:injectedSecrets,stream:null};
   if(injectedSecrets.length){
    const redactor=createRedactor(injectedSecrets);
    held.stream=redactor.createStreamRedactor();
    runSecrets.set(run.id,held);
   }
   // ATS-106: the preflight of a Playwright run (docs/26-RUNNER-PREFLIGHT.md).
   // It reads the project's installation from the file system -- with the
   // SEALED environment, so the browser registry it checks is the one the
   // child will use -- and a blocking problem ends the run in `error` with a
   // deterministic code and a fix hint. The engine is never spawned then.
   if(run.runner==='playwright'){
    const preflight=preflightPlaywright(project.root,{env:sealedEnv});
    run.preflight=preflight;
    if(!preflight.ok){
     const first=preflight.errors[0];
     writeEvent(run,EVENT_TYPE.ERROR,{error:first.code,hint:first.hint,preflight});
     run.status=RUN_STATUS.ERROR;run.error=first.code;run.errorHint=first.hint;run.finishedAt=now();saveState(store);
     // ATS-214: the batch this run belongs to must not stay `running`.
     // The run never reached the engine, so there is nothing to wait for,
     // and a batch that claims to be running for ever is a claim nobody
     // can verify.
     if(run.batchUid)finishBatchOf(run,'failed',first.code);
     return;
    }
   }
   try{handle=adapter.start({project,run,file:run.file,outputDir:folder,env:sealedEnv});}
   catch(e){
    writeEvent(run,EVENT_TYPE.ERROR,{error:e.message});
    run.status=RUN_STATUS.ERROR;run.error=e.message;run.finishedAt=now();saveState(store);
    // ATS-214: same as the preflight failure -- the batch ends with the
    // reason on the record.
    if(run.batchUid)finishBatchOf(run,'failed',e.message);
    return;
   }
  const cp=handle.child;
  writeEvent(run,EVENT_TYPE.STARTED,{pid:cp.pid,runner:run.runner});
  run.status=RUN_STATUS.RUNNING;run.pid=cp.pid;run.startedAt=now();run.command=[handle.command,...handle.args];
  // ATS-215: the engine's version travels with the run. The Trace Viewer
  // is a separate program whose version must match the one that wrote the
  // trace, so a reader who opens a trace must be able to tell which
  // viewer it needs. The version is the one the adapter PROBED.
  if(handle.engineVersion)run.engineVersion=handle.engineVersion;
  jobs.set(run.id,{child:cp,handle});saveState(store);
  for(const stream of [cp.stdout,cp.stderr])stream.on('data',buf=>{
  // ATS-213: the child's output is REDACTED on the way in. A test's
  // ordinary assertion failure prints the injected value ("Received:
  // \"<the secret>\""), and this stream is the platform's own copy of it.
  //
  // The redaction is STREAMING: a secret may be split across two `data`
  // chunks, so the redactor holds back the text that could still become
  // a secret (see `safePrefixLength()`).
  const str=held.stream?held.stream.push(buf.toString('utf8')):buf.toString('utf8');
  run.log=compactLog((run.log||'')+str);
  fs.appendFileSync(path.join(folder,'stdout.log'),str);
  });
  cp.on('error',e=>{run.error=e.message;finishRun(run,127,'spawn-error');});
  cp.on('close',(code,signal)=>{
   // ATS-213: the held-back tail of the redactor is released when the
   // stream ends. Without this the last few characters of the child's
   // output would never be written -- and a secret that ended the stream
   // would be neither written nor redacted.
   if(held.stream){
    const rest=held.stream.flush();
    if(rest){
     run.log=compactLog((run.log||'')+rest);
     fs.appendFileSync(path.join(folder,'stdout.log'),rest);
    }
   }
   finishRun(run,code,signal);
  });
 }
 /**
 * ATS-214: the BATCH chain.
 *
 * A selection that spans several files is executed as one run per file,
 * because the engine takes at most ONE test-file filter (ATS-106's
 * argument baseline refuses a second positional filter). The runs are
 * chained: the next file's run starts when the previous one reaches a
 * terminal status.
 *
 * WHY THE CHAIN IS ADVANCED HERE
 * -------------------------------
 * The next run must not start while the previous one still holds the
 * project -- the Bridge refuses a second run of a project that is
 * already running -- and the end of a run is the one moment at which the
 * previous run has provably released it. A timer or a poller would have
 * to guess when the project became free.
 *
 * A CANCELLED run stops the chain: the user asked for the run to stop,
 * and continuing with the next file would run cases the user did not
 * ask to run any more.
 *
 * THE BATCH ALWAYS REACHES A TERMINAL STATUS
 * ------------------------------------------
 * A batch that stays `running` for ever is worse than a failed batch: it
 * is a claim that work is in flight when nothing is, and a reader of
 * `/api/batches` cannot tell it apart from a batch that really is. So
 * EVERY path that ends a run without advancing the chain ends the batch
 * too:
 *
 *   * a run that ended in `error` (the preflight failed, the adapter
 *     threw) -- `finishBatch`;
 *   * a chain that cannot start its next run -- the batch fails with the
 *     reason on the record;
 *   * a bridge that died with a batch in flight -- the batch is marked
 *     `interrupted` during the recovery.
 *
 * The chain's own record is updated as it goes, so a reader can see which
 * file is running, which files have run and what each of them did.
 */
async function advanceBatch(run){
 if(!run.batchUid)return;
 const batches=Array.isArray(store.batches)?store.batches:[];
 const batch=batches.find(b=>b.uid===run.batchUid);
 if(!batch)return;
 // The entry of the run that just finished.
 const entry=batch.runs.find(r=>r.runId===run.id);
 if(entry)entry.status=run.status;
 // A cancelled or interrupted run ends the chain.
 if(run.status===RUN_STATUS.CANCELLED||run.status===RUN_STATUS.INTERRUPTED){
  batch.status='cancelled';batch.finishedAt=now();saveState(store);return;
 }
 // ATS-214: a run that ENDED IN ERROR does not advance the chain -- the
 // next file would run under the same broken conditions (the engine is
 // missing, the preflight failed). The batch ends, and the reason is on
 // the record, so a reader sees WHY the batch stopped.
 if(run.status===RUN_STATUS.ERROR){
  finishBatch(batch,'failed',run.error||'the run failed before it could start');
  return;
 }
 const nextIndex=batch.runs.length;
 const next=batch.groups[nextIndex];
 if(!next){
  // The batch is done. Its status follows the runs: a batch whose runs
  // all passed PASSED, and a batch with a failed run FAILED. The reader
  // sees one status for the whole batch, and the per-run statuses below
  // it for the detail.
  batch.status=batch.runs.every(r=>r.status===RUN_STATUS.PASSED)?'passed':'failed';
  batch.finishedAt=now();saveState(store);return;
 }
 const project=getProject(run.projectId);
 if(!project){finishBatch(batch,'failed','the project of the batch is gone');return;}
 // The next run of the batch: the same shape as the first one, with the
 // next FILE and the group's uids.
 //
 // The chain is advanced ASYNCHRONOUSLY, because starting a run now
 // resolves the environment profile against the CURRENT whitelist (and the
 // credential store) -- both of which are asynchronous. The caller does not
 // wait for it: the chain continues on its own, exactly as it did when the
 // resolution was synchronous.
 try{
  const started=await startBatchRun(project,batch,next,nextIndex,run);
  batch.runs.push({runId:started.id,file:next.file,groupIndex:nextIndex,status:started.status});
 }catch(e){
   // A batch that cannot start its next run is REPORTED, not swallowed:
   // the batch's status says it failed, and the reason is on the record.
   //
   // This is where a credential reference that cannot be resolved stops a
   // batch: the chain does NOT continue with the next file, because the
   // runs of a batch share one environment and continuing would run the
   // remaining files without the credential they were supposed to have.
   //
   // It is also where a profile that was DELETED after the first run
   // lands: the batch ends with that reason instead of running the second
   // file without the profile it was started with.
   finishBatch(batch,'failed',String(e.message||e));
  }
 saveState(store);
}

/**
 * ATS-214: end a batch with a status and a reason.
 *
 * The one place that writes a batch's terminal status. Every path that
 * ends a batch goes through it, so a batch always has a `finishedAt`
 * and a reason -- a batch that stopped without saying why is a dead end
 * for the reader.
 */
function finishBatch(batch,status,error){
 if(!batch)return;
 batch.status=status;
 batch.finishedAt=now();
 if(error)batch.error=String(error);
 saveState(store);
}

/**
 * ATS-214: end the batch a run belongs to.
 *
 * The batch is found by the run's `batchUid`; a run that is not part of
 * a batch (a single run) simply has no batch to end.
 *
 * @param {object} run the run that ended
 * @param {string} status the terminal status of the batch
 * @param {string} error why the batch stopped
 */
function finishBatchOf(run,status,error){
 const batches=Array.isArray(store.batches)?store.batches:[];
 const batch=batches.find(b=>b.uid===run.batchUid);
 if(!batch)return;
 // The entry of the run is updated too: the batch's own list of runs
 // must agree with the run records, or a reader sees a run that is still
 // `queued` inside a batch that has already failed.
 const entry=batch.runs.find(r=>r.runId===run.id);
 if(entry)entry.status=run.status;
 finishBatch(batch,status,error);
}

/**
 * ATS-214: the environment a batch run starts under.
 *
 * THE PROFILE IS RESOLVED AGAIN AT EVERY RUN
 * ------------------------------------------
 * A batch carries the REFERENCE to the environment profile (`envUid`), never
 * the profile's values. Every run of the batch resolves that reference
 * again, at the moment the run starts:
 *
 *   * the profile is looked up in the project's OWN profiles, so a profile
 *     that was DELETED in the meantime is a fact the batch has to face: the
 *     batch ends with that reason instead of silently running without the
 *     profile (ATS-212 forbids the silent fallback to "no profile");
 *   * the variables are filtered by the whitelist that is in force NOW -- the
 *     same function and the same whitelist source the single-run path uses
 *     -- so a whitelist that was TIGHTENED after the first run really
 *     constrains the second one. The whitelist constrains the RUN, not only
 *     the write;
 *   * the credential references are resolved against the credential store at
 *     the moment the run starts, so a secret never travels with the batch
 *     record either.
 *
 * NO VALUE IS EVER WRITTEN INTO THE BATCH RECORD. The record carries the
 * profile's identifier, its name and its tier -- never the variables' values
 * -- so `GET /api/batches` cannot serve one.
 *
 * @returns {Promise<{profile:object|null, variables:object, names:string[], refused:Array, referenced:Array}>}
 * @throws {Error} when the profile the batch refers to no longer exists, or
 *   when a credential reference of the profile cannot be resolved.
 */
async function batchRunEnv(project,batch){
 const ctx=batch.context??{};
 const envUid=ctx.envUid??null;
 if(!envUid)return {profile:null,variables:{},names:[],refused:[],referenced:[]};
 const envStore_=envStoreOf(store);
 const profile=findProfile(envStore_,projectKeyOf(project),envUid);
 if(!profile){
  const e=new Error(`the environment profile of the batch (${envUid}) no longer exists`);
  e.code='ENV_PROFILE_NOT_FOUND';
  throw e;
 }
 // ATS-213: the batch's environment goes through the SAME choke point as
 // the single-run path -- the filtering, the resolution of the credential
 // references and the check that every value is a STRING all happen in
 // `prepareRunnerEnvironment()`. A second implementation here would be a
 // second place where the rules could drift, and the batch is exactly the
 // path where an unresolved reference used to reach the environment block
 // as `"[object Object]"`.
 const resolved=await prepareRunnerEnvironment({project,envProfile:profile,credentialStore});
 return {profile,variables:resolved.values,names:resolved.names,refused:resolved.refused,referenced:resolved.referenced};
}

/**
 * ATS-214: start ONE run of a batch.
 *
 * It is the same run the single-run path creates -- the same runner
 * negotiation, the same uid scheme, the same event stream -- with the
 * file and the group's uids taken from the batch.
 *
* THE REQUEST CONTEXT IS INHERITED
 * -------------------------------
 * The second file of a batch must run under the SAME conditions as the
 * first one. The batch therefore carries the request context -- the
 * environment profile, the pinned runner and the requested capabilities --
 * and every run of the batch starts with it.
 *
 * This is not a convenience: ATS-212 forbids a silent fallback to "no
 * profile". A batch whose first run went to staging and whose second run
 * went to the default base URL is exactly that silent fallback, spread
 * over two runs, and the reader of the run records would have no way to
 * tell it apart from two deliberate runs.
 *
 * THE PROFILE IS NOT INHERITED -- IT IS RESOLVED AGAIN. The batch carries
 * the profile's REFERENCE, and every run resolves it against the project's
 * own profiles and the CURRENT whitelist (see `batchRunEnv`). A whitelist
 * that was tightened after the first run therefore constrains the second
 * one as well, and a profile that was deleted in the meantime ends the
 * batch with that reason instead of quietly running without it.
 *
 * ATS-213: the batch's runs go through the SAME environment preparation
 * as the single-run path (`prepareRunnerEnvironment()`) -- the one choke
 * point where a credential reference is resolved. The profile is looked
 * up again for every run of the batch, so a reference is resolved for
 * each of them, and a reference that cannot be resolved REFUSES that run
 * instead of injecting `"[object Object]"`.
 *
 * The batch's runs are ASYNC now: the preparation reads the credential
 * store. `advanceBatch()` therefore awaits it.
 *
 * @returns {Promise<object>} the run record
 */
async function startBatchRun(project,batch,group,index,previous){
 const gitCommit=gitInfo(project.root).commit;
 const projectUid=projectUidOf(project);
 const history=store.runs.filter(x=>x.projectId===project.id);
 const seq=nextRunSeq(history,store.runCounters?.[project.id]??0);
 store.runCounters=store.runCounters??{};
 store.runCounters[project.id]=seq;
 const uid=runUidFor({projectUid,gitCommit,file:group.file,seq});
 // The runner is chosen the way the FIRST run of the batch chose it: a
 // PINNED runner must not fall back to another engine (the caller asked
 // for that engine), and an EXPLICIT capability request that nobody can
 // satisfy is a refusal, not a silent default.
 const ctx=batch.context??{};
 const requested=Array.isArray(ctx.capabilities)&&ctx.capabilities.length?ctx.capabilities:['discover','start','stop','collect'];
 const pinned=typeof ctx.runner==='string'&&ctx.runner?ctx.runner:null;
 let chosen;
 try{
  chosen=pinned
   ? selectAdapterOrThrow(project,requested,{preferred:pinned})
   : selectAdapter(project,requested);
 }catch(e){
  if(!(e instanceof AdapterError))throw e;
  chosen={adapter:getAdapter('playwright'),negotiation:{requested}};
 }
 // The selection of THIS run: the uids of the group's cases. The batch
 // carries the whole selection; each run carries its own part, so "what
 // ran in this run" and "what was selected in the batch" are both on the
 // record.
 const selection={uids:group.uids,cases:batch.cases.filter(c=>group.uids.includes(c.uid)),count:group.count,files:[group.file],groups:[{file:group.file,uids:group.uids,count:group.count}]};
// ATS-213: the environment of THIS run goes through the SAME choke point
// as the single-run path (`prepareRunnerEnvironment()`). The batch carries
// the profile's REFERENCE, the profile is found again for each run, and
// the credential references are resolved there -- so a reference that
// cannot be resolved REFUSES the run instead of injecting
// `"[object Object]"`.
const envResolved=await batchRunEnv(project,batch);
const run={id:uid,uid,seq,projectId:project.id,projectUid,projectName:project.name,file:group.file,gitCommit,status:RUN_STATUS.QUEUED,createdAt:now(),startedAt:null,finishedAt:null,eventSeq:0,events:[],log:'',summary:null,artifacts:[],runner:chosen.adapter.kind,capabilities:chosen.negotiation.requested,batchUid:batch.uid,batchIndex:index,selection,selectionUids:group.uids,
// ATS-214: the INHERITED context. The run records the environment it
// ran under exactly like a single run does, so a reader of run #2 can
// see that it ran under the same profile as run #1 -- and the NAMES of
// the variables, never their values (ATS-212).
envUid:envResolved.profile?(envResolved.profile.uid||envResolved.profile.id):null,envName:envResolved.profile?envResolved.profile.name:null,envTier:envResolved.profile?envResolved.profile.environment:null,envVariables:envResolved.names,
...(envResolved.referenced.length?{envCredentialRefs:envResolved.referenced}:{}),
...(envResolved.refused.length?{envRefused:envResolved.refused}:{})};
store.runs.unshift(run);store.runs=store.runs.slice(0,500);saveState(store);
startRun(project,run,chosen.adapter,envResolved.profile,envResolved.variables);
 return run;
}

// ATS-108: the kill is a MODULE with an error listener on every spawn it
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
  if(result.degraded)console.error(`the engine tree of run ${run.id} was killed degraded (${result.strategy}: ${result.reason})`);
 });
}
function checkedRequest(req){
 // ATS-110: the Host gate follows the ACTUAL bound port (LISTEN_PORT), so a
 // port-conflict fallback keeps rejecting foreign hosts AND keeps accepting
 // the real one. The regex shape is unchanged (ADR §3.1 constraint 3).
 const host=req.headers.host||'';if(!new RegExp(`^(localhost|127\\.0\\.0\\.1):${LISTEN_PORT}$`,'i').test(host))return 'INVALID_HOST';
 const origin=req.headers.origin;
 if(origin&&!ORIGINS.has(origin))return 'ORIGIN_NOT_ALLOWED';
 return null;
}
function staticFile(req,res,pathname){
 const roots=[path.join(ROOT,'apps/studio/out'),path.join(ROOT,'apps/studio/public')];
 let found=null;
 for(const r of roots){const candidate=path.resolve(r,'.'+(pathname==='/'?'/index.html':pathname));if(!candidate.startsWith(r+path.sep))continue;
 if(fs.existsSync(candidate)&&fs.statSync(candidate).isFile()){found=candidate;break;}}
 if(!found){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('UI not built. Run npm --prefix apps/studio install && npm run build:web. A standalone fallback is available at /fallback.html');return;}
 // ATS-110: the CSP names the ACTUAL port, not a hardcoded default. This is
 // the CSP half of ADR §3.1 constraint 2 ("ATS_PORT non-default -> UI
 // unusable"): with 'self' plus the real port, the Bridge-served UI works on
 // ANY port, including the random fallback port.
 res.writeHead(200,{'Content-Type':mime[path.extname(found)]||'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Security-Policy':`default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:${LISTEN_PORT} http://localhost:${LISTEN_PORT}`});fs.createReadStream(found).pipe(res);
}
const server=http.createServer(async(req,res)=>{
 const bad=checkedRequest(req);if(bad)return err(res,403,bad);
 const origin=req.headers.origin;if(origin&&ORIGINS.has(origin)){
 // ATS-212: `DELETE` is one of the methods the environment routes use
 // (`DELETE /api/projects/<id>/env`), so it has to be in the allowed
 // methods -- a cross-origin client (the Tauri shell, the Next dev server)
 // could not delete a profile without it.
 //
 // `Access-Control-Allow-Origin` names the requesting origin back to the
 // browser. Without it the browser blocks EVERY cross-origin response, so a
 // whitelisted client (the Next dev server on 3000, the Tauri shell) could
 // not read any API answer even though the origin passed the whitelist.
 res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, DELETE, OPTIONS');res.setHeader('Access-Control-Allow-Headers','Content-Type, X-ATS-Token');res.setHeader('Vary','Origin');}
 if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
 const u=new URL(req.url,`http://127.0.0.1:${LISTEN_PORT}`),p=u.pathname;
 if(p==='/api/health')return respond(res,200,{ok:true,version:'0.1.0',mode:'local',node:process.version,port:LISTEN_PORT});
 if(p==='/api/session'&&req.method==='GET')return respond(res,200,{token:TOKEN,mode:'local',port:LISTEN_PORT});
 if(p.startsWith('/api/')&&req.headers['x-ats-token']!==TOKEN)return err(res,401,'INVALID_SESSION');
 try{
 // W3 integration: the impact handler self-dispatches (false on foreign
 // paths); diagnosis and budget only consume the body on their own paths.
 if(await impactHandler(req,res))return;
 if(await coverageHandler(req,res))return;
 if(await writebackHandler(req,res))return;
 if(await generatorHandler(req,res))return;
 // ATS-406 self-dispatches on `/api/worktree/*` and reads its own body;
 // ATS-412 consumes the body only on its own POST route.
 if(await worktreeHandler(req,res))return;
 // ATS-407 self-dispatches on `/api/diff-review/*` and reads its own body.
 if(await diffReviewHandler(req,res))return;
 // ATS-408 self-dispatches on `/api/approval-loop/*` and reads its own body.
 if(await approvalLoopHandler(req,res))return;
 // ATS-409 / ATS-416 self-dispatch on `/api/quality-gate/*` and `/api/assertion-guard/*`.
 if(await qualityGateHandler(req,res))return;
 if(await assertionGuardHandler(req,res))return;
 // ATS-415 self-dispatches on `/api/isolation/*` with read-only host capability probing.
 if(await isolationPolicyHandler(req,res))return;
 if(p.startsWith('/api/ai/evalset')){
  const r=await evalSetHandlers.handle({method:req.method,pathname:p,body:req.method==='POST'?await body(req):null});
  if(r)return respond(res,r.status,r.body);
 }
 if(p.startsWith('/api/ai/diagnosis')){
  const d=await diagnosisRoute({method:req.method,path:p,query:Object.fromEntries(u.searchParams),body:req.method==='POST'?await body(req):null});
  if(d)return respond(res,d.status,d.payload);
 }
 if(p.startsWith('/api/ai/budget')){
  const r=await budgetHandlers.handle({method:req.method,pathname:p});
  return respond(res,r.status,r.body);
 }
 // ATS-307: the TRACEABILITY GRAPH of the platform's own repository.
 //
 // The graph describes the PLATFORM's repository -- its catalogue, its
 // scripts, its runs and its evidence -- so it is NOT scoped to a
 // registered project: it is a top-level endpoint. (The per-project
 // `/lineage` below is the PROJECT's own requirement list, which is a
 // different thing.)
 //
 // `?requirement=FR-015` walks ONE chain down; `?evidence=<uid>` walks
 // one chain up. Without either, the endpoint returns the graph's shape
 // and its coverage report -- the summary a reader wants first.
 if(p==='/api/traceability'&&req.method==='GET'){
  const graph=buildGraph({root:ROOT,runs:store.runs});
  const view=indexGraph(graph);
  const requirement=u.searchParams.get('requirement');
  const evidence=u.searchParams.get('evidence');
  if(requirement)return respond(res,200,traceRequirement(view,requirement));
  if(evidence)return respond(res,200,traceEvidence(view,{uid:evidence}));
  const report=coverageReport(view);
  return respond(res,200,{
   version:graph.version,
   nodes:graph.nodes.length,
   edges:graph.edges.length,
   chains:graph.chains.length,
   coverage:report.byCoverage,
   gaps:report.gapsByKind,
   nodesByKind:report.nodesByKind,
   edgesByType:report.edgesByType,
   edgesByProvenance:report.edgesByProvenance,
   checks:report.checks,
   consistency:consistencyChecks(view),
  });
 }
 // ATS-308: the import of the platform's OWN design baseline.
 //
 // It is a top-level endpoint (like `/api/traceability` above) because the
 // design baseline is the PLATFORM's, not a registered project's. The
 // per-project import lives at `/api/projects/:id/import`.
 //
 // It is a READ. The import never rewrites a document -- the acceptance
 // criterion is 「导入 md/json 关系不改正文」.
 if(p==='/api/design/import'&&req.method==='GET'){
  const design=importDesignMaterials({root:ROOT});
  const detailed=u.searchParams.get('detailed')==='true';
  return respond(res,200,{
   version:design.version,
   materials:design.materials,
   report:design.report,
   ...(detailed?{references:design.references}:{}),
  });
 }
 if(p==='/api/projects'&&req.method==='GET')return respond(res,200,{projects:store.projects.map(cleanProject)});
 if(p==='/api/projects'&&req.method==='POST'){
  const b=await body(req);const actual=validateProjectPath(b.path);
  // The project identifier is the stable UID: it is derived from the
  // canonical project root, so re-registering the same repository yields the
  // same identifier and the project can be referenced from outside the
  // local state file.
  const uid=projectUidFor(actual);
  // The duplicate check uses the SAME normalisation as the UID: `realpath`
  // keeps the case of the path it was given, so on a case insensitive
  // filesystem `D:\Proj` and `D:\proj` are the same directory but two
  // different strings. Comparing the raw `root` strings would register the
  // same repository twice under ONE id -- two records, one identifier.
  // The UID is the normalised comparison, so it is the right key here.
  const existing=store.projects.find(x=>x.id===uid||x.uid===uid||projectUidOf(x)===uid);
  if(existing)throw new Error('PROJECT_ALREADY_REGISTERED');
  const project={id:uid,uid,name:path.basename(actual),root:actual,addedAt:now()};
  store.projects.push(project);saveState(store);return respond(res,201,{project:cleanProject(project)});
 }
 const pm=p.match(/^\/api\/projects\/(proj_(?:[0-9a-f-]{36}|1_[0-9a-f]{24}))(?:\/(.*))?$/);
 if(pm){const project=getProject(pm[1]),action=pm[2]||'';
  if(action==='tests'&&req.method==='GET'){
   // The discovery mode is decided by the TRUST of the project: an
   // untrusted project is never asked to run `playwright test --list`,
   // because that command executes the project config and the test files.
   // `?authoritative=true` asks for the authoritative index explicitly; the
   // trust still decides whether it is allowed.
   //
   // The listing is AWAITED, not run synchronously: it executes the
   // project's own config, which may take seconds. Awaiting it keeps the
   // event loop free, so the Bridge keeps answering (health check, the
   // catalogue of another project, the stop button of a running test) while
   // this project is listed.
   const forced=u.searchParams.get('authoritative');
   const catalog=await discoverTestsAsync(project,store,store.uidRegistry,forced===null?{}:{authoritative:forced==='true'});
   // The registry is written back CELL BY CELL, not as a whole.
   //
   // The listing is AWAITED, so between the moment the registry was read
   // and the moment the answer is built, OTHER requests may have written
   // their own cells into `store.uidRegistry`. Writing the whole snapshot
   // back would therefore ERASE them: a slow listing of project A that
   // finished after project B had been discovered would drop B's entries.
   //
   // So only the cell of THIS project is merged into the CURRENT registry,
   // and the cells of the other projects are kept as they are now.
   //
   // THE CELL IS LOOKED UP BY THE CATALOG'S OWN KEY. The catalogue is built
   // with `projectUidOf(project)` as its project key, so that is the key its
   // cell is filed under. Looking the cell up by `project.uid` / `project.id`
   // instead finds NOTHING for a LEGACY project record -- one that has no
   // `uid` field and whose `id` is still the old `proj_<uuid>` -- because
   // the catalogue filed its cell under the recomputed `proj_1_<hash>`.
   // The cell was then silently dropped and the registry of an unmigrated
   // installation was never saved (measured by the round-3 reviewer: the
   // registry slots went from `["proj_1_..."]` to `[]`).
   //
   // So the key is the one the catalogue REPORTED (`catalog.projectUid`),
   // with the recomputed UID as the fallback. The registry is then filed
   // under that same key, so the cell and its slot always agree.
   const projectKey=catalog.projectUid??projectUidOf(project)??project.uid??project.id;
   const cell=catalog.registry?.projects?.[projectKey];
   store.uidRegistry={
    ...store.uidRegistry,
    version:catalog.registry?.version??store.uidRegistry?.version??1,
    projects:{
     ...(store.uidRegistry?.projects??{}),
     ...(cell?{[projectKey]:cell}:{})
    }
   };
   saveState(store);
   return respond(res,200,{...catalog,project:cleanProject(project)});
  }
  if(action==='trust'&&req.method==='GET'){
   // ATS-113: additive fields -- the persisted execution confirmation and
   // the server-owned risk vocabulary the UI must render. The ATS-202
   // fields (trust/project) are unchanged.
   return respond(res,200,{trust:trustOf(store,project),confirmation:executionConfirmationOf(store,project),risks:EXECUTION_RISKS,project:cleanProject(project)});
  }
  if(action==='trust'&&req.method==='POST'){
   const b=await body(req);
   if(b.trust!=='trusted'&&b.trust!=='untrusted')return err(res,400,'INVALID_TRUST_VALUE');
   // ATS-113: the whole decision is computed BEFORE the store is touched,
   // so an invalid acknowledgement refuses the ENTIRE request atomically --
   // the trust value does not change either.
   let next=withTrust(store,project,{trust:b.trust,reason:b.reason||''});
   if(b.trust==='untrusted'){
    // Revocation takes the execution consent with it: consent must not
    // survive the trust it was given under.
    next=withoutExecutionConfirmation(next,project);
   }else if(b.acknowledge!==undefined){
    try{next=withExecutionConfirmation(next,project,{acknowledged:b.acknowledge});}
    catch(e){if(e instanceof TrustConfirmationError)return err(res,400,e.code,e.details);throw e;}
   }
   store=next;saveState(store);
   return respond(res,200,{trust:trustOf(store,project),confirmation:executionConfirmationOf(store,project),project:cleanProject(project)});
  }
  if(action==='runners'&&req.method==='GET'){
   return respond(res,200,{runners:listRunners(),capabilities:capabilityMatrix(project),project:cleanProject(project)});
  }
  // --- ATS-212: the environment profiles -----------------------------------
  //
  // The routes are under the project, because a profile belongs to a
  // project: its whitelist, its identifier and its variables are all
  // scoped by the project they configure.
  //
  // The API answers with the PUBLIC view of a profile -- the identifier, the
  // tier and the NAMES of the variables. The VALUES never cross the wire:
  // a profile may hold a base URL that the caller already knows, but the
  // rule is uniform, and a value that turns out to be sensitive later
  // cannot leak through an API that already shipped.
  if(action==='env'&&req.method==='GET'){
   const store_=envStoreOf(store);
   const profiles=profilesOfProject(store_,projectKeyOf(project)).map(publicProfile);
   const whitelist=whitelistForProject(store_,project);
   return respond(res,200,{
    profiles,
    environments:[...ENVIRONMENTS],
    whitelist:{names:whitelist.names,source:whitelist.source},
   });
  }
  if(action==='env'&&req.method==='POST'){
   const b=await body(req);
   const store_=envStoreOf(store);
   let built;
   try{
    built=upsertProfile(store_,project,{name:b.name,environment:b.environment,variables:b.variables},{now:now()});
   }catch(e){
    // A refused variable is a REFUSAL, not a silent drop. The caller is
    // told WHICH name was refused and WHY, so the request can be fixed.
    if(e.code==='INVALID_ENV_PROFILE')return err(res,400,'INVALID_ENV_PROFILE',{problems:e.problems});
    throw e;
   }
   if(built.rejected.length){
    // The whole request is refused: a caller that asked for a variable
    // that is not allowed should not be handed a partial profile that
    // behaves differently from what they asked for.
    return err(res,400,'ENV_VARIABLE_NOT_ALLOWED',{rejected:built.rejected});
   }
   saveState(store);
   return respond(res,200,{profile:publicProfile(built.profile)});
  }
  if(action==='env'&&req.method==='DELETE'){
   const store_=envStoreOf(store);
   const ref=u.searchParams.get('ref');
   if(!ref)return err(res,400,'ENV_PROFILE_REF_REQUIRED');
   if(!removeProfile(store_,project,ref))return err(res,404,'ENV_PROFILE_NOT_FOUND');
   saveState(store);
   return respond(res,200,{removed:ref});
  }
  if(action==='env-whitelist'&&req.method==='GET'){
   const store_=envStoreOf(store);
   const whitelist=whitelistForProject(store_,project);
   return respond(res,200,{whitelist:{names:whitelist.names,source:whitelist.source}});
  }
  if(action==='env-whitelist'&&req.method==='PUT'){
   const b=await body(req);
   const store_=envStoreOf(store);
   try{setWhitelist(store_,project,b.names);}
   catch(e){
    if(e.code==='INVALID_ENV_WHITELIST')return err(res,400,'INVALID_ENV_WHITELIST',{problems:e.problems});
    throw e;
   }
   saveState(store);
   const whitelist=whitelistForProject(store_,project);
   return respond(res,200,{whitelist:{names:whitelist.names,source:whitelist.source}});
  }
  if(action==='runners'&&req.method==='POST'){
   const b=await body(req);if(b.capabilities!==undefined&&!Array.isArray(b.capabilities))return err(res,400,'CAPABILITIES_NOT_AN_ARRAY');
   const requested=Array.isArray(b.capabilities)?b.capabilities:[];
   try{
    // A caller that pinned a runner gets an error when that runner cannot
    // satisfy the request -- falling back to a different engine would run
    // something the caller did not ask for.
    if(b.runner){
     const chosen=selectAdapterOrThrow(project,requested,{preferred:b.runner});
     return respond(res,200,{selected:chosen.adapter.kind,negotiation:chosen.negotiation,rejected:chosen.rejected||[]});
    }
    const chosen=selectAdapter(project,requested);
    return respond(res,200,{selected:chosen.adapter.kind,negotiation:chosen.negotiation,rejected:chosen.rejected});
   }catch(e){
    if(e instanceof AdapterError)return err(res,e.code==='UNKNOWN_RUNNER'?404:409,e.code,negotiationFailure(e));
    throw e;
   }
  }
  if(action==='source'&&req.method==='GET')return respond(res,200,readSource(project,u.searchParams.get('file')));
  // ATS-210: READ-ONLY review. Produces a unified diff between the saved
  // content (bound to baseHash) and the proposed content, and issues a
  // single-use token bound to that exact pair. Never writes, never runs git.
  if(action==='source/review'&&req.method==='POST'){
   const b=await body(req);
   const file=b.file,content=b.content,baseHash=b.baseHash;
   if(typeof file!=='string'||typeof content!=='string'||typeof baseHash!=='string')throw new Error('INVALID_REVIEW_REQUEST');
   const current=readSource(project,file);
   // ATS-211: the stale review carries the recovery info (relative file +
   // current server hash), so the client can fetch, compare and re-review.
   if(current.hash!==baseHash)throw staleEditConflict(project,file);
   const d=unifiedDiff(current.content,content);
   const token=issueReviewToken({projectId:project.id,file,contentHash:contentDigest(content),baseHash});
   return respond(res,200,{file,diff:d.diff,hunks:d.hunks,changed:d.changed,token,expiresAt:new Date(Date.now()+REVIEW_TTL_MS).toISOString()});
  }
  if(action==='source'&&req.method==='PUT'){
   const b=await body(req);
   if(typeof b.content!=='string'||typeof b.file!=='string'||typeof b.baseHash!=='string')throw new Error('INVALID_SOURCE_UPDATE');
   // ATS-210: the write endpoint refuses any save that has not passed the
   // review gate. Token binding covers project, file, exact content and the
   // optimistic-lock base hash, so the reviewed bytes are the written bytes.
   const rec=reviewTokens.get(b.confirmToken);
   if(!rec||rec.expires<=Date.now()||rec.projectId!==project.id||rec.file!==b.file||rec.contentHash!==contentDigest(b.content||'')){
    if(rec&&rec.expires<=Date.now())reviewTokens.delete(b.confirmToken);
    throw new Error('REVIEW_REQUIRED');
   }
   // Consume BEFORE the write: a failed write (e.g. stale) must not leave a
   // reusable token behind.
   reviewTokens.delete(b.confirmToken);
   // ATS-211: a conflict at the commit point is converted into the
   // recoverable error (current server hash + relative file). The token is
   // already consumed above: recovery must go through a FRESH review.
   try{return respond(res,200,writeSource(project,b.file,b.content,b.baseHash));}
   catch(e){if((e.code||e.message)==='STALE_EDIT_CONFLICT')throw staleEditConflict(project,b.file);throw e;}
  }
  // ATS-314: the CONTROLLED STEP SUBSET of a script.
  //
  // It is a READ: the detector recognises the steps the platform may
  // write back and refuses the rest, and it never modifies the file.
  // The write-back itself (diff, syntax check, approve, atomic write)
  // is ATS-315's job.
  //
  // The file is resolved through `readSource`, so the endpoint accepts
  // exactly the files the source endpoint accepts -- the path rules
  // (a test file, inside the project, not too large) are the SAME
  // rules, and a caller cannot use this endpoint to reach a file the
  // source endpoint would refuse.
  if(action==='ast-subset'&&req.method==='GET'){
   const file=u.searchParams.get('file');
   let source;
   try{source=readSource(project,file);}
   catch(e){return err(res,400,e&&e.code?e.code:'INVALID_SOURCE_FILE',{file});}
   const report=buildAstSubsetReport(file,source.content);
   return respond(res,200,report);
  }
  if(action==='run'&&req.method==='POST'){
   if(store.runs.some(x=>x.projectId===project.id&&['running','queued','cancelling'].includes(x.status)))throw new Error('PROJECT_ALREADY_RUNNING');
   const b=await body(req);
   // ATS-106: the run request carries only these fields. Anything else --
   // `config`, `project`, `grep`, `args` -- is REFUSED, not ignored: a caller
   // that sent `config` must not believe it took effect.
   const rejected=Object.keys(b&&typeof b==='object'&&!Array.isArray(b)?b:{}).filter(k=>!RUN_REQUEST_FIELDS.has(k));
   if(rejected.length)return err(res,400,'RUN_PARAMETER_NOT_ALLOWED',{rejected});
   if(b.capabilities!==undefined&&!Array.isArray(b.capabilities))return err(res,400,'CAPABILITIES_NOT_AN_ARRAY');
   // ATS-113: the EXECUTION CONFIRMATION gate, before any discovery or
   // execution. An explicitly untrusted (revoked) project is refused in
   // every mode; in strict mode (ATS_TRUST_CONFIRM=strict) a project
   // without a complete persisted confirmation is refused too. The refusal
   // is a structured 403 carrying the risk vocabulary and the trust verdict
   // -- contract-level facts only, never a local path. The legacy contract
   // for never-vouched projects (ADR-005) is preserved in the default mode
   // (docs/54 §2.3); the workbench UI always enforces the confirmation.
   try{assertRunAllowed(store,project,{strict:process.env.ATS_TRUST_CONFIRM==='strict'});}
   catch(e){if(e instanceof TrustConfirmationError)return err(res,403,e.code,e.details);throw e;}
   // ATS-214: the SELECTION -- the set of cases the user picked.
   //
   // The selection is validated against the CATALOGUE before anything is
   // started, and a selection that names a case the catalogue does not
   // know is REFUSED. Skipping it would start a run that covers fewer
   // cases than the user asked for, and the run record would then say it
   // covered all of them -- the selection would be a claim, not a record.
   //
   // The catalogue is read with the SAME discovery the catalogue endpoint
   // uses, so the selection is validated against the cases the user was
   // actually looking at.
   let selection=null;
   if(b.selection!==undefined&&b.selection!==null){
    if(!Array.isArray(b.selection))return err(res,400,'SELECTION_NOT_AN_ARRAY');
    const wanted=[...new Set(b.selection.map(u=>String(u??'')).filter(Boolean))];
    if(!wanted.length)return err(res,400,'SELECTION_EMPTY');
    const catalog=await discoverTestsAsync(project,store,store.uidRegistry,{});
    const known=new Map(catalog.tests.map(t=>[t.uid,t]));
    const unknown=wanted.filter(u=>!known.has(u));
    if(unknown.length)return err(res,400,'SELECTION_UNKNOWN_CASE',{unknown});
    // The snapshot is SELF-CONTAINED: it carries the file, the title and
    // the line of every selected case, so the run record can be read on
    // its own -- after the catalogue has changed.
    const cases=wanted.map(u=>{const t=known.get(u);return {uid:u,file:t.file??'',title:t.title??'',line:Number.isInteger(t.line)?t.line:null};});
    // The GROUPING BY FILE is part of the selection's meaning: the engine
    // takes at most ONE test-file filter (ATS-106's argument baseline), so
    // a selection that spans several files is executed as one run per
    // file. The groups are recorded so that the run and the selection
    // agree on how the batch was split.
    const groups=new Map();
    for(const c of cases){if(!groups.has(c.file))groups.set(c.file,[]);groups.get(c.file).push(c);}
    selection={uids:wanted,cases,count:cases.length,files:[...groups.keys()],groups:[...groups.entries()].map(([f,cs])=>({file:f,uids:cs.map(c=>c.uid),count:cs.length}))};
   }
   // The FILE of the run. With a selection, the file is NOT the caller's
   // to choose: the selection decides which file(s) run, and the first
   // group is the first file of the batch. A caller that sent both a
   // `file` and a `selection` would otherwise have two sources of truth
   // for the same thing, and the two could disagree.
   const file=selection?selection.groups[0].file:(b.file||null);
   if(file){readSource(project,file);assertSafeTestFilter(file);}
   // ATS-214: EVERY GROUP OF A BATCH IS VALIDATED BEFORE ANYTHING RUNS.
   //
   // The single-file path validates the file it is about to run. A batch
   // must validate EVERY file it is about to run: otherwise the first
   // group runs, the second group is refused by the ATS-106 filter check
   // and the batch dies half-way through -- which is a DIFFERENT answer
   // for the SAME file depending on whether it was selected alone or
   // together with another one.
   //
   // The refusal is the same code the single-file path uses
   // (`INVALID_TEST_FILTER`), so the two paths cannot disagree about
   // what a file name is allowed to be.
   if(selection&&selection.groups.length>1){
    for(const group of selection.groups){
     try{readSource(project,group.file);assertSafeTestFilter(group.file);}
     catch(e){return err(res,400,e&&e.code?e.code:'INVALID_TEST_FILTER',{file:group.file,reason:e&&e.reason?e.reason:String(e&&e.message||e)});}
    }
   }
   // Pick the runner by capability negotiation, not by a hardcoded name. A
   // caller may pin one with `runner`; otherwise the first runner that
   // supports the required operations wins.
   const explicit=Array.isArray(b.capabilities)&&b.capabilities.length>0;
   const pinned=typeof b.runner==='string'&&b.runner?b.runner:null;
   const requested=explicit?b.capabilities:['discover','start','stop','collect'];
   let chosen;
   try{
    // A PINNED runner must not silently fall back to a different engine: the
    // caller asked for that engine, so failing is the honest answer.
    chosen=pinned
     ? selectAdapterOrThrow(project,requested,{preferred:pinned})
     : selectAdapter(project,requested);
   }
   catch(e){
    if(!(e instanceof AdapterError))throw e;
    // An EXPLICIT negotiation request that no runner can satisfy is a
    // client-side condition: the caller asked for a capability nobody has.
    // Answer it with the code and the adapter's own reason (409), not a 500.
    if(explicit||pinned)return err(res,e.code==='UNKNOWN_RUNNER'?404:409,e.code,negotiationFailure(e));
    // The DEFAULT request ("just run the tests") keeps the v0.1 contract of
    // docs/04-DETAILED-DESIGN.md §7: the run is accepted (202) and then fails
    // EXPLICITLY with status=error and the reason the engine is missing.
    // Falling back to the first adapter makes start() raise that reason.
    chosen={adapter:getAdapter('playwright'),negotiation:{requested}};
   }
   const gitCommit=gitInfo(project.root).commit;
   const projectUid=projectUidOf(project);
   // The execution sequence is recorded on the run itself and backed by a
   // durable per project counter, so a sequence number is never reused even
   // after the run history is trimmed.
   const history=store.runs.filter(x=>x.projectId===project.id);
   const seq=nextRunSeq(history,store.runCounters?.[project.id]??0);
   store.runCounters=store.runCounters??{};
   store.runCounters[project.id]=seq;
   const uid=runUidFor({projectUid,gitCommit,file,seq});
   // ATS-212: the environment profile the run runs under.
   //
   // The run request may name a profile (`env`). The profile is looked up in
   // the project's own profiles -- a run of project A cannot use the profile
   // of project B -- and a name that does not exist is a REFUSAL, not a
   // silent fallback to "no profile": a run that was supposed to run
   // against the staging base URL must not quietly run against the default.
   const envStore_=envStoreOf(store);
   let envProfile=null;
   // ATS-212: the profile is looked up under the SAME key the write, the
   // list and the delete path use (`projectKeyOf`), so a profile the API
   // lists can always be used by a run.
   const envProjectKey=projectKeyOf(project);
   if(b.env!==undefined&&b.env!==null&&b.env!==''){
    envProfile=findProfile(envStore_,envProjectKey,b.env);
    if(!envProfile)return err(res,404,'ENV_PROFILE_NOT_FOUND',{ref:String(b.env)});
   }
   // ATS-212: THE WHITELIST CONSTRAINS THE RUN, NOT ONLY THE WRITE.
   //
   // A profile is written against the whitelist that was in force at that
   // moment; the whitelist can be tightened afterwards. A run that happens
   // later must then NOT carry the variables that were removed -- otherwise
   // the whitelist is only a write-time check and the variable still
   // reaches the code under test, which is exactly the boundary the
   // whitelist exists to draw.
   //
   // The variables the CURRENT whitelist no longer permits are FILTERED OUT
   // of the runner environment and REPORTED on the run record, so a reader
   // can see that the profile carried them and that they did not reach the
   // runner. A filter (rather than a refusal) is what keeps a tightened
   // whitelist from turning every existing profile into a dead profile: the
   // run still happens, with exactly the variables that are still allowed.
   //
   // ATS-213: the CREDENTIAL REFERENCES of the profile are resolved at the
   // ONE choke point that every run path passes through
   // (`prepareRunnerEnvironment()`), which does the filtering, the
   // resolution and the validation in one place.
   //
   // A profile may carry a reference to the system credential store instead
   // of a secret. The reference is resolved against the store, and the
   // resolved value goes into the SEALED runner environment -- and into
   // nothing else. The profile keeps the reference, the run record keeps
   // the NAMES, and the archive keeps neither.
   //
   // A reference that cannot be resolved REFUSES the run: an unresolved
   // credential means the system under test would be called with a missing
   // or empty token, which is a worse outcome than not running at all.
   let envResolved;
   try{
    envResolved=await prepareRunnerEnvironment({project,envProfile,credentialStore});
   }catch(e){
    // The refusal names the VARIABLE and the REFERENCE, never the secret.
    return err(res,404,e.code||'CREDENTIAL_REF_RESOLVE_FAILED',{variable:e.variable||null,credentialRef:e.credentialRef||null});
   }
   // The names of the variables the run carried -- NEVER their values. The
   // run record is archived, mirrored into SQLite and shipped as evidence;
   // a value may be sensitive, a name is what a reader of the run needs.
   // The names are the ones that ACTUALLY reached the runner, so the record
   // does not claim a variable the whitelist took away.
   const envVarNameList=envResolved.names?envResolved.names:[];
   // ATS-214: the SELECTION goes on the run record.
   //
   // The record is what makes the selection REPRODUCIBLE: it says which
   // cases were picked, with their file, title and line, and it says how
   // the batch was split into per-file runs. A reader can then compare the
   // selection with the attempts the run produced -- the two are two
   // independent facts, and `reconcileSelection` is what compares them.
   //
   // The run also carries the selection's own uids as `selectionUids`, so
   // the reconciliation does not have to dig into the nested record.
// ATS-214: when a selection spans SEVERAL files, it becomes a BATCH --
   // one run per file. The FIRST run of that batch carries only ITS OWN
   // GROUP, exactly like every run that follows it.
   //
   // It used to carry the WHOLE selection, and that made its card lie:
   // 「选中但未执行」 listed the cases of the OTHER files, which had not
   // started yet -- a run cannot be blamed for the cases of a file that
   // comes after it. The whole selection lives on the BATCH record
   // (`batch.uids` / `batch.cases` / `batch.groups`), and the batch's own
   // reconciliation is where 「选了什么、跑了什么」 is compared across all
   // of its runs.
   const runSelection=selection&&selection.groups.length>1
    ?{uids:selection.groups[0].uids,cases:selection.cases.filter(c=>selection.groups[0].uids.includes(c.uid)),count:selection.groups[0].count,files:[selection.groups[0].file],groups:[selection.groups[0]]}
    :selection;
   const run={id:uid,uid,seq,projectId:project.id,projectUid,projectName:project.name,file,gitCommit,status:RUN_STATUS.QUEUED,createdAt:now(),startedAt:null,finishedAt:null,eventSeq:0,events:[],log:'',summary:null,artifacts:[],runner:chosen.adapter.kind,capabilities:chosen.negotiation.requested,envUid:envProfile?(envProfile.uid||envProfile.id):null,envVariables:envVarNameList,envName:envProfile?envProfile.name:null,envTier:envProfile?envProfile.environment:null,...(envResolved.referenced.length?{envCredentialRefs:envResolved.referenced}:{}),...(envResolved.refused.length?{envRefused:envResolved.refused}:{}),...(runSelection?{selection:runSelection,selectionUids:runSelection.uids}:{})};
   store.runs.unshift(run);store.runs=store.runs.slice(0,500);saveState(store);
   // ATS-214: a selection that spans SEVERAL files is a BATCH. The first
   // run of the batch is the one that starts here; the rest are chained to
   // it (see `advanceBatch`).
   //
   // THE BATCH IS CREATED BEFORE THE FIRST RUN STARTS.
   //
   // The order matters: the first run can fail BEFORE it reaches the
   // engine (the preflight fails, the adapter throws), and a failure at
   // that point must end the batch. A batch that is created after the run
   // has already failed has no batch to end, and the batch stays
   // `running` for ever -- which is exactly the defect the first
   // delivery had.
   let batch=null;
   if(selection&&selection.groups.length>1){
batch={uid:`batch_${crypto.randomUUID()}`,projectId:project.id,projectUid,selectionUid:`sel_${crypto.randomUUID()}`,uids:selection.uids,cases:selection.cases,files:selection.files,groups:selection.groups,status:'running',createdAt:now(),runs:[],finishedAt:null,
    // ATS-214: the REQUEST CONTEXT of the batch. Every run of the batch
    // starts under it, so the second file runs under the same
    // environment profile, the same pinned runner and the same
    // requested capabilities as the first one.
    //
    // THE CONTEXT CARRIES THE PROFILE'S REFERENCE, NEVER ITS VALUES.
    //
    // The batch record is archived, mirrored into SQLite and shipped as
    // evidence. A variable's VALUE must not travel with it: the record
    // names the profile (`envUid`), its name and its tier, and every run
    // of the batch resolves that reference again -- against the project's
    // own profiles and the CURRENT whitelist (see `batchRunEnv`).
    //
    // That is what makes the whitelist constrain the RUN rather than only
    // the write: a whitelist that is tightened while the batch is in
    // flight really removes the variable from the runs that start after
    // it. And a value that IS in the record would be a value the API
    // serves on `GET /api/batches` -- which is the leak this task's
    // acceptance criterion forbids.
    //
    // ATS-213: the profile's REFERENCE is also what lets every run of the
    // batch resolve its credential references again, at the one choke
    // point (`prepareRunnerEnvironment()`), instead of inheriting the
    // first run's values.
    context:{
     envUid:envProfile?(envProfile.uid||envProfile.id):null,
     envName:envProfile?envProfile.name:null,
     envTier:envProfile?envProfile.environment:null,
     runner:pinned,
     capabilities:explicit?b.capabilities:null,
    }};
    // The batch record is STORED, so the selection survives the bridge:
    // a reader can ask "which batch was this run part of" and get the
    // whole selection back, not only the part that has run so far.
    store.batches=Array.isArray(store.batches)?store.batches:[];
    store.batches.unshift(batch);store.batches=store.batches.slice(0,200);
    // The batch is linked to the run that carries the selection, and the
    // run carries the batch's uid -- the two point at each other, so a
    // reader who has either one can find the other.
    batch.runs.push({runId:run.id,file:run.file,groupIndex:0,status:run.status});
    run.batchUid=batch.uid;
    run.batchIndex=0;
    saveState(store);
   }
   startRun(project,run,chosen.adapter,envProfile,envResolved.values);
   return respond(res,202,{run});
  }
  if(action==='lineage'&&req.method==='GET'){
   const dir=path.join(project.root,'.aitest');let requirements=[],links=[];
   try{requirements=JSON.parse(fs.readFileSync(path.join(dir,'requirements.json'),'utf8'));}catch{}
   try{links=JSON.parse(fs.readFileSync(path.join(dir,'traceability.json'),'utf8'));}catch{}
   return respond(res,200,{requirements,links});
  }
  // ATS-308: the IMPORT of the design material and the tracking assets.
  //
  // It is a READ: the import indexes what the project already holds and
  // reports what does not resolve. It NEVER rewrites the body -- the
  // acceptance criterion is 「导入 md/json 关系不改正文」, so there is no
  // POST here on purpose: an importer that could repair the documents
  // would be a tool whose report could no longer be trusted.
  //
  // TWO KINDS OF MATERIAL, TWO SECTIONS OF THE ANSWER:
  //   * `assets` -- the project's `.aitest` tracking assets (the
  //     requirement list and the traceability list) with the issues the
  //     import found in them;
  //   * `design` -- the design documents of the project's OWN tree, with
  //     the references that do not resolve.
  if(action==='import'&&req.method==='GET'){
   const assets=importTrackingAssets({root:project.root,projectKey:projectUidOf(project)});
   const design=importDesignMaterials({root:project.root});
   return respond(res,200,{
    project:cleanProject(project),
    assets:{requirements:assets.requirements,links:assets.links,issues:assets.issues,report:assets.report},
    design:{materials:design.materials,report:design.report},
   });
  }
 }
 if(p==='/api/runs'&&req.method==='GET')return respond(res,200,{runs:store.runs.map(({log,...r})=>({...r,logLength:log?.length||0}))});
 // ATS-214: the BATCHES of the bridge. A batch is the record of a selection
 // that spanned several files: it says which cases were selected, how the
 // batch was split, and what each of its runs did.
 //
 // The endpoint is a READ: a batch is a record, not something that can be
 // changed after the fact.
 //
 // THE RECONCILIATION
 // ------------------
 // Each batch carries the answer to 「选了什么、跑了什么」: the selected
 // uids against the uids the attempts of its runs actually ran. Without
 // it the per-run card can only report ONE group's cases -- and a card
 // that says "the selected cases did not all run" for a batch whose
 // second file has not started yet is a FALSE report.
 //
 // The reconciliation is computed from the RUN RECORDS (the facts), not
 // from the batch's own bookkeeping, so a reader can check it.
 if(p==='/api/batches'&&req.method==='GET'){
  const batches=Array.isArray(store.batches)?store.batches:[];
  const projectId=u.searchParams.get('projectId');
  const list=projectId?batches.filter(b=>b.projectId===projectId):batches;
  const withReconciliation=list.map(b=>{
   const runs=(b.runs??[]).map(entry=>{
    const run=store.runs.find(x=>x.id===entry.runId);
    return run?{...entry,runId:run.id,file:run.file,status:run.status,envName:run.envName??null,envUid:run.envUid??null,runner:run.runner??null,selectionUids:run.selectionUids??[]}:entry;
   });
   const executed=new Set();
   for(const entry of runs){
    const run=store.runs.find(x=>x.id===entry.runId);
    for(const attempt of (run?.attempts??[]))if(attempt.testUid)executed.add(attempt.testUid);
   }
   const selected=new Set(b.uids??[]);
   const missing=[...selected].filter(x=>!executed.has(x));
   const extra=[...executed].filter(x=>!selected.has(x));
   return {...b,runs,reconciliation:{selected:selected.size,executed:executed.size,missing,extra,matches:missing.length===0,exact:missing.length===0&&extra.length===0}};
  });
  return respond(res,200,{batches:withReconciliation});
 }
 const rm=p.match(/^\/api\/runs\/(run_(?:[0-9a-f-]{36}|1_[0-9a-f]{24}))(?:\/(.*))?$/);
 if(rm){const r=getRun(rm[1]),action=rm[2]||'';
  if(action===''&&req.method==='GET')return respond(res,200,{run:r});
  if(action==='stop'&&req.method==='POST'){cancelRun(r);return respond(res,200,{status:r.status});}
  if(action==='events'&&req.method==='GET'){
     const read=readRunEvents(r.id);
     return respond(res,200,{
      events:read.events,
      // The damage of the log is REPORTED, not hidden: a reader has to know
      // that a line was skipped, and that the log itself is missing.
      unreadable:read.unreadable,
      missing:read.missing,
      truncated:read.truncated,
     });
    }
    // ATS-208: the replay. The events of the run, folded in their sequence
    // order, yield the status the run is in. The answer says whether the
    // replay AGREES with the run record, and it reports the gaps in the
    // sequence -- a hole means an event was lost, and the reader has to know.
    //
    // The answer ALSO reports whether the event stream is a VALID description
    // of a run: a stream that violates the state machine does not describe
    // a run, and it must not be reported as agreeing with one.
    if(action==='replay'&&req.method==='GET'){
     const read=readRunEvents(r.id);
     const replay=replayEvents(read.events);
     return respond(res,200,{
      runId:r.id,
      status:r.status,
      replayedStatus:replay.status,
      // The replay agrees with the record when both name the same status.
      // A run whose events determine NO status is a disagreement too: the
      // stream does not describe the run. A stream that VIOLATES the state
      // machine is a disagreement as well: it describes a run that never
      // existed, so it cannot agree with anything.
      agrees:replay.status===r.status&&replay.valid,
      valid:replay.valid,
      violations:replay.violations,
      terminal:replay.terminal,
      sequence:replay.sequence,
      // The holes in the sequence: the numbers that are MISSING from the
      // stream. The sequence starts at 1, so a log that lost its first
      // events is not an intact log either.
      gaps:replay.gaps,
      // The numbers that are used MORE THAN ONCE: two events claiming the
      // same place in the stream. The metadata layer's primary key
      // (run_uid, seq) refuses such a pair.
      duplicates:replay.duplicates,
      // The events that carry no usable sequence number.
      unsequenced:replay.unsequenced,
      events:replay.events,
      // The damage of the log is reported here too, so that a reader of the
      // replay knows that the stream it folds is not the whole story.
      unreadable:read.unreadable,
      missing:read.missing,
      truncated:read.truncated,
     });
    }
  if(action==='artifact'&&req.method==='GET'){
   const file=u.searchParams.get('file'),actual=artifactPath(r.id,file);const type=mime[path.extname(actual)]||'application/octet-stream';
   res.writeHead(200,{'Content-Type':type,'Content-Disposition':`attachment; filename="${path.basename(actual).replace(/[^a-zA-Z0-9._-]/g,'_')}"`,'X-Content-Type-Options':'nosniff'});return fs.createReadStream(actual).pipe(res);
  }
  // ATS-209: the VERIFICATION of the archived evidence.
  //
  // The answer recomputes the digest of every file the manifest lists and
  // reports what does not match. It is a READ: nothing is written, nothing
  // is repaired, and the answer is the honest one -- a file that was
  // changed after the run was archived is reported as changed, with the
  // digest it should have and the digest it has.
  if(action==='evidence'&&req.method==='GET'){
     const result=verifyEvidence(runDir(r.id));
     return respond(res,200,{
      runId:r.id,
      verified:result.verified,
      ok:result.ok,
      checked:result.checked,
      missing:result.missing,
      changed:result.changed,
      extra:result.extra,
      // ATS-209 review round 1 (E3, E7): the entries the manifest names
      // outside the run folder are REFUSED, not followed; and the files the
      // retention policy removed are reported as `cleaned`, so they are not
      // mistaken for a tamper.
      rejected:result.rejected,
      cleaned:result.cleaned,
      truncated:result.truncated,
      reason:result.reason,
      evidence:r.evidence??null,
      manifestVersion:result.manifest?.version??null,
     });
    }
  // ATS-209: the MANIFEST of a run, as it was written.
  if(action==='manifest'&&req.method==='GET'){
   const result=verifyEvidence(runDir(r.id));
   if(!result.manifest)return err(res,404,'MANIFEST_NOT_FOUND',{reason:result.reason});
   return respond(res,200,{runId:r.id,manifest:result.manifest});
  }
  // ATS-215: the MATERIAL of the EVIDENCE WORKBENCH of a run.
  //
  // It is a READ: the run, its artifacts (with their ARCHIVED digest and
  // their modification time), its cases (with the attachments the engine
  // named) and the ATS-209 verification result. The VIEW is computed by
  // the shared module both interfaces import, so there is only ever ONE
  // implementation of "where is this case's trace".
  if(action==='workbench'&&req.method==='GET'){
   const verification=verifyEvidence(runDir(r.id));
   const material=evidenceWorkbenchMaterial(r,{verification:{
    verified:verification.verified,ok:verification.ok,checked:verification.checked,
    missing:verification.missing,changed:verification.changed,reason:verification.reason??null,
   }});
   return respond(res,200,material);
  }
 }
 // ATS-209: the RETENTION policy of the whole data directory.
 //
 // The plan is a READ: it says which runs are expired, how much space
 // their evidence takes, and how much of it is stored twice. Nothing is
 // removed by it.
 if(p==='/api/evidence/retention'&&req.method==='GET'){
  const days=u.searchParams.get('days');
  const period=days===null?DEFAULT_RETENTION_DAYS:Number(days);
  if(!Number.isFinite(period)||period<0)return err(res,400,'INVALID_RETENTION_PERIOD');
  const plan=planRetention(store.runs,(run)=>runDir(run.id),{days:period});
  return respond(res,200,{
   days:period,
   expired:plan.expired,
   expiredCount:plan.expiredCount,
   expiredBytes:plan.expiredBytes,
   keptBytes:plan.keptBytes,
   sharedBytes:plan.sharedBytes,
   storeBytes:storeBytes(storeDirOf(dataDir())),
  });
 }
 // ATS-209: the DEDUPLICATION report. It says which evidence content is
 // stored more than once and how many bytes that wastes.
 if(p==='/api/evidence/dedup'&&req.method==='GET'){
  const report=deduplicationReport(evidenceIndexOf(store));
  return respond(res,200,{...report,storeBytes:storeBytes(storeDirOf(dataDir()))});
 }
 if(p==='/api/diagnostics'&&req.method==='GET')return respond(res,200,{runtime:process.version,server:'Node.js bridge',platform:process.platform,pid:process.pid,environment:'local',limitations:['Local trusted repositories only','No process/container sandbox','No account/RBAC','AI provider not connected by default (configure one under /api/ai/providers)','WDIO adapter planned'],agentContract:{version:AGENT_CONTRACT_VERSION,status:'CONTRACT_ONLY',note:'The agent contract is defined and enforced; the model adapter layer (ATS-403) can reach a configured provider, but no provider is wired by default, so no agent request reaches a model until one is configured.',writePolicy:'Agents produce diffs only; applying a diff, updating expected results and committing are platform-side operations performed after review.'},aiAdapter:{contract:AI_ADAPTER_CONTRACT_VERSION,protocols:[...AI_PROTOCOLS],providers:aiProviders().map(e=>e.id),fallbackOrder:aiProviders().map(e=>e.id),note:'The model API adapter layer is implemented: two compatible protocols, a configurable provider list and an error fallback chain. A provider configuration carries a credential reference only; the secret is read from the credential store when the request is sent. Without a granted egress consent no request leaves the machine.',secretPolicy:'A provider configuration may not carry a plaintext key.'},pluginContract:{version:PLUGIN_CONTRACT_VERSION,status:'CONTRACT_ONLY',note:'The plugin contract, the permission list and the SDK operation surface are defined and enforced; no plugin host, loader or sandbox exists, so no plugin can be loaded or run.',grantPolicy:'A manifest declares permissions; the host grants them. The effective set is the declared set intersected with the host policy tier.',auditPolicy:'Every SDK call that performs an operation produces an audit event in the host sink, including the denied ones and the ones whose host read failed. The plugin cannot suppress it.',evidencePolicy:'The SHA-256 of an evidence reference is computed by the host resolver, never supplied by the plugin.',proposalPolicy:'The host holds the authoritative proposal record. A proposal the host does not hold, or one whose fields or evidence digests differ from the host record, cannot be reviewed.'},credentialStore:{contract:describeCredentialStore(credentialStore).contract,provider:credentialStore.provider(),note:'Secrets live in the OS credential store; the index file holds references only. No endpoint returns a secret.',available:credentialStore.provider()!==null},egressConsent:{contract:describeEgressConsent().contract,note:'Egress requires a granted consent whose scope still matches the content about to be sent; the platform reads the real files and recomputes the digests.'},egressAudit:{contract:describeEgressAudit().contract,note:'Every egress decision -- allowed or denied -- is recorded. A record names the refs and their digests; it never carries the content and never carries a secret.'}});
 if(p==='/api/agent/contract'&&req.method==='GET')return respond(res,200,describeAgentContract());
if(p==='/api/plugins/contract'&&req.method==='GET')return respond(res,200,describePluginContract());
if(p==='/api/plugins/validate'&&req.method==='POST'){
  // Validation only: it proves a manifest satisfies the plugin contract and
  // reports which permissions the host would actually grant under the given
  // policy tier. It does not load, run or install a plugin.
  const b=await body(req);
  const tier=b.tier===undefined?undefined:String(b.tier);
  const validated=validatePluginManifest(b.manifest===undefined?b: b.manifest);
  const resolution=resolvePluginPermissions(validated.permissions,tier);
  return respond(res,200,{valid:true,contract:PLUGIN_CONTRACT_VERSION,manifest:validated,tier:resolution.tier,grantedPermissions:resolution.granted,deniedPermissions:resolution.denied});
}
 if(p==='/api/agent/validate'&&req.method==='POST'){
  // Validation only: it proves a request satisfies the contract. It does not
  // call a model, and it never writes to the project.
  const b=await body(req);
  const validated=validateAgentRequest(b);
  return respond(res,200,{valid:true,contract:validated.contract,requestId:validated.id,role:validated.role,scope:validated.scope,budget:validated.budget,inputRefs:validated.inputs.map(i=>({kind:i.kind,ref:i.ref,digest:i.digest,retrievedAt:i.retrievedAt})),requestedCapabilities:validated.requestedCapabilities,egress:validated.egress});
 }
 // --- ATS-402: the AI data security surface --------------------------------
 if(p==='/api/security/contract'&&req.method==='GET'){
  // The contract description. It names the providers and the flow; it never
  // contains a secret and never lists a stored credential's secret.
  return respond(res,200,{...describeCredentialStore(credentialStore),egressConsent:describeEgressConsent(),egressAudit:describeEgressAudit()});
 }
 if(p==='/api/security/credentials'&&req.method==='GET'){
  // The credential REFERENCES. There is no endpoint that returns a secret.
  //
  // `available` is the MEASURED health of the store, not the backend's
  // prediction about its own files: the helper may be present on disk and
  // still not answer.
  const health=await credentialStore.health();
  return respond(res,200,{credentials:await credentialStore.list(),provider:credentialStore.provider(),available:health.state==='ok',storeHealth:health});
 }
 if(p==='/api/security/credentials'&&req.method==='POST'){
  // Store a secret in the OS credential store. The secret arrives in the
  // request body, goes straight into the credential store, and is never
  // written to state.json, to the credential index, or to the response.
  const b=await body(req);
  const reference=await credentialStore.put({name:b.name,secret:b.secret,purpose:b.purpose??'ai-provider'});
  return respond(res,201,{credential:reference});
 }
 const credRm=p.match(/^\/api\/security\/credentials\/(cred_[0-9a-f]{24})$/);
 if(credRm&&req.method==='GET')return respond(res,200,{credential:await credentialStore.describe(credRm[1])});
 if(credRm&&req.method==='DELETE')return respond(res,200,{credential:await credentialStore.remove(credRm[1])});
 // --- ATS-213: the credential STATUS surface --------------------------------
 // The status says whether a stored secret can be fetched RIGHT NOW. It is
 // measured against the OS credential store, not inferred from the index --
 // the index and the store drift apart (the user deletes the entry in the
 // system credential manager, the index keeps the reference), and an
 // inferred status would report a credential as usable when it is not.
 //
 // The response carries the status, the reason code, the fingerprint and the
 // provider. It NEVER carries a secret, and never a fragment of one.
 if(p==='/api/security/credentials/status'&&req.method==='GET'){
  // The `available` flag is the MEASURED health of the store, not the
  // backend's prediction about its own files. A UI that says 「已就绪」
  // while every reference reads 「取不到」 is stating something nobody
  // measured.
  const health=await credentialStore.health();
  return respond(res,200,{statuses:await credentialStore.statusAll(),provider:credentialStore.provider(),available:health.state==='ok',storeHealth:health});
 }
 const credStatusRm=p.match(/^\/api\/security\/credentials\/(cred_[0-9a-f]{24})\/status$/);
 if(credStatusRm&&req.method==='GET')return respond(res,200,{status:await credentialStore.status(credStatusRm[1])});
 if(p==='/api/security/egress/preview'&&req.method==='POST'){
  // Step 1 of the informed consent: show the user EXACTLY what would leave.
  // The platform reads the real files and recomputes the digests, so the
  // scope shown is the scope that will be sent.
  const b=await body(req);
  const project=getProject(b.projectId);
  const inputs=Array.isArray(b.inputs)?b.inputs:[];
  const scope=buildScope(project,inputs);
  const preview=egressConsentStore.preview(scope.items);
  // The preview carries the scope AND its byte total: the byte count is
  // part of what the user is shown, so it must be the real one.
  return respond(res,200,{preview:{...preview,scope:{...scope,items:scope.items}}});
 }
 if(p==='/api/security/egress/confirm'&&req.method==='POST'){
  // Step 2: the user confirms the scope they were shown. The preview token
  // is consumed here, so the same preview cannot be confirmed twice.
  const b=await body(req);
  const project=getProject(b.projectId);
  const inputs=Array.isArray(b.inputs)?b.inputs:[];
  const scope=buildScope(project,inputs);
  const consent=await egressConsentStore.confirm({previewId:b.previewId,inputs:scope.items,ttlSeconds:b.ttlSeconds});
  // The consent itself is audited: the trail says WHICH scope was authorised,
  // so a later egress can be checked against what the user actually agreed to.
  await egressAuditStore.record({
   event:'consent.granted',outcome:'allowed',consentId:consent.id,projectId:project.id,
   kinds:consent.kinds,items:scope.items,scopeDigest:consent.scopeDigest,
  });
  return respond(res,201,{consent});
 }
 if(p==='/api/security/egress/consents'&&req.method==='GET'){
  return respond(res,200,{consents:await egressConsentStore.all()});
 }
 const consentRm=p.match(/^\/api\/security\/egress\/consents\/(egr_[0-9a-f]{24})$/);
 if(consentRm&&req.method==='DELETE'){
  const revoked=await egressConsentStore.revoke(consentRm[1]);
  await egressAuditStore.record({
   event:'consent.revoked',outcome:'denied',code:'EGRESS_CONSENT_REVOKED',reason:'the user revoked the egress consent',
   consentId:revoked.id,projectId:null,kinds:revoked.kinds,items:[],scopeDigest:revoked.scopeDigest,
  });
  return respond(res,200,{consent:revoked});
 }
 if(p==='/api/security/egress/audit'&&req.method==='GET'){
  // The audit trail. Every record names refs and digests; none carries the
  // content and none carries a secret.
  return respond(res,200,{audit:await egressAuditStore.all()});
 }
 if(p==='/api/security/egress/check'&&req.method==='POST'){
  // The gate itself ("may these inputs leave the machine?"): the same code path the platform uses before a real egress.
  // EVERY refusal is audited, including a scope the gate could not resolve; no file is read for a refusal record.
  // An unregistered project is a refusal too (400 EGRESS_GATE_PROJECT_UNKNOWN), unlike preview/confirm (404).
  const b=await body(req);
  const inputs=Array.isArray(b.inputs)?b.inputs:[];
  const consent=typeof b.consentId==='string'?await egressConsentStore.find(b.consentId):null;const deny=async(code,reason,project)=>{
   await egressAuditStore.record({
    event:'egress.denied',outcome:'denied',code,reason,
    consentId:consent?.id??null,projectId:project?.id??null,
    kinds:[...new Set(inputs.map(i=>i?.kind).filter(k=>typeof k==='string'))],items:describeRequestedRefs(inputs),
   });
   return respond(res,/INVALID|UNKNOWN/.test(code)&&code.startsWith('EGRESS_GATE_')?400:403,{error:code,reason});
  };
  let project;
  try{project=getProject(b.projectId);}catch{return deny('EGRESS_GATE_PROJECT_UNKNOWN','the project is not registered',null);}
  const verdict=authorizeEgress({project,inputs,consent,consentStore:egressConsentStore,runResolver:egressRunResolver});
  if(!verdict.allowed)return deny(verdict.code,verdict.reason,project);
  await egressAuditStore.record({
   event:'egress.granted',outcome:'allowed',consentId:consent?.id??null,projectId:project.id,
   kinds:verdict.scope.kinds,items:verdict.scope.items,scopeDigest:verdict.scope.scopeDigest,
  });
  return respond(res,200,{allowed:true,scope:verdict.scope});
 }
 // --- ATS-403: the model API adapter layer --------------------------------
 if(p==='/api/ai/contract'&&req.method==='GET'){
  // The contract description of the adapter layer. It never contains a
  // secret, an endpoint credential or a local path.
  return respond(res,200,{version:AI_ADAPTER_CONTRACT_VERSION,...describeAiAdapter()});
 }
 // ATS-410: the TRIAGE contract. Same shape as the other contract
 // endpoints: the categories, the ORDER of the rules, the evidence rules and
 // the write policy. No secret, no endpoint, no local path.
 if(p==='/api/ai/triage/contract'&&req.method==='GET'){
  return respond(res,200,describeTriageContract());
 }
 // ATS-410: the triage itself. It is a READ: it writes no file, changes no
 // assertion, updates no expected result and creates no commit.
 if(p==='/api/ai/triage'&&req.method==='POST'){
  const b=await body(req);
  const report=await triageEngine.triage({
   runId:b.runId,
   baselineRunId:b.baselineRunId,
   modelEnhanced:b.modelEnhanced===true,
  });
  return respond(res,200,report);
 }
 if(p==='/api/ai/providers'&&req.method==='GET'){
  // The CONFIGURED providers, in fallback order. A provider configuration
  // carries a credential REFERENCE, never a secret.
  return respond(res,200,{providers:aiProviders().map((entry)=>({id:entry.id,protocol:entry.protocol,config:entry.config})),fallbackOrder:aiProviders().map((entry)=>entry.id)});
 }
 if(p==='/api/ai/providers'&&req.method==='POST'){
  // Configure a provider. The configuration may only carry a credential
  // REFERENCE: a plaintext key in the configuration would end up in
  // state.json, which is a file on disk.
  //
  // The configuration is FULLY VALIDATED BEFORE it is stored: the same
  // `validateProtocolConfig` the adapter uses at call time runs here, so an
  // illegal endpoint, an illegal token budget, a malformed credential
  // reference or a header that is not on the allow-list is refused with
  // 400 and NEVER reaches the state file. Validating only at call time
  // would leave an unusable (or a secret-bearing) configuration sitting in
  // state.json, and `GET /api/ai/providers` would hand it back.
  const b=await body(req);
  const id=typeof b.id==='string'?b.id.trim():'';
  if(!id)throw new Error('AI_PROVIDER_CONFIG_INVALID');
  const protocol=typeof b.protocol==='string'?b.protocol:'';
  if(!AI_PROTOCOLS.includes(protocol))throw new Error('AI_PROVIDER_CONFIG_INVALID');
  const config=b.config===undefined||b.config===null?{}:b.config;
  if(typeof config!=='object'||Array.isArray(config))throw new Error('AI_PROVIDER_CONFIG_INVALID');
  // A secret in the configuration is refused BEFORE it is written anywhere.
  if(config.apiKey!==undefined||config.secret!==undefined)throw new Error('AI_PROVIDER_CONFIG_INVALID');
  // The validation result is what gets STORED, not the raw request: the
  // stored configuration is the normalised one (default model, default
  // endpoint, sanitised headers), so what is read back is exactly what will
  // be sent.
  let validated;
  try{validated=validateProtocolConfig(protocol,config);}catch{throw new Error('AI_PROVIDER_CONFIG_INVALID');}
  const entry={id,protocol,config:validated};
  const existing=store.aiProviders.findIndex((e)=>e.id===id);
  if(existing>=0)store.aiProviders[existing]=entry;else store.aiProviders.push(entry);
  saveState(store);
  return respond(res,201,{provider:entry});
 }
 const aiProviderRm=p.match(/^\/api\/ai\/providers\/([A-Za-z0-9._-]{1,64})$/);
 if(aiProviderRm&&req.method==='DELETE'){
  const before=store.aiProviders.length;
  store.aiProviders=store.aiProviders.filter((e)=>e.id!==aiProviderRm[1]);
  if(store.aiProviders.length===before)throw new Error('AI_PROVIDER_CONFIG_INVALID');
  saveState(store);
  return respond(res,200,{removed:aiProviderRm[1]});
 }
 if(p==='/api/ai/complete'&&req.method==='POST'){
  // ONE model call. The egress gate runs first: without a granted consent
  // whose scope still matches the content, no file is read, no secret is
  // resolved and NO request leaves the machine. A timeout or a rate limit
  // leaves the working tree byte-identical.
  //
  // The provider list comes from the CONFIGURED providers only. A request
  // body may NOT carry `providers` (or a `baseUrl`): an ad-hoc provider
  // named in the request body would let any caller send the consented
  // content to an endpoint of its choosing, which the consent never
  // covered. The configured providers are the ones the operator put there.
  const b=await body(req);
  if(b.providers!==undefined)throw new Error('AI_PROVIDER_CONFIG_INVALID');
  const inputs=Array.isArray(b.inputs)?b.inputs:[];
  const providers=aiProviders();
  const request=b.request===undefined||b.request===null?{}:b.request;
  const result=await modelService.complete({
   projectId:b.projectId,inputs,consentId:b.consentId,providers,request,
   deadlineAt:typeof b.deadlineAt==='number'?b.deadlineAt:undefined,
  });
  return respond(res,200,{provider:result.provider,text:result.text,attempts:result.attempts});
 }
 if(p==='/api/ai/egress/check'&&req.method==='POST'){
  // The gate on its own: "may these inputs leave the machine?". Same code
  // path the service uses before a real egress, and every decision -- allowed
  // OR denied -- is audited.
  const b=await body(req);
  const inputs=Array.isArray(b.inputs)?b.inputs:[];
  const verdict=await modelService.authorize({projectId:b.projectId,inputs,consentId:b.consentId});
  if(!verdict.allowed){
   const status=AI_STATUS_FOR_CODE.AI_EGRESS_DENIED??403;
   return respond(res,status,{allowed:false,error:'AI_EGRESS_DENIED',cause:verdict.code,reason:verdict.reason});
  }
  return respond(res,200,{allowed:true,scope:verdict.scope});
 }
 if(p.startsWith('/api/'))return err(res,404,'NOT_FOUND');
 return staticFile(req,res,p);
 }catch(e){const message=e instanceof Error?e.message:String(e);const code=e&&e.code?e.code:'';
 // Agent contract violations are client errors: the request does not satisfy
 // the contract. The code is returned as-is so a caller can branch on it.
 //
 // SCOPE: this mapping applies to AGENT_* errors ONLY. Every other error keeps
 // the pre-ATS-401 behaviour byte for byte (status by message pattern, the
 // message echoed as-is), so ATS-401 does not silently change the API surface
 // for unrelated errors. The path-leak in that echo is a pre-existing defect
 // owned by ATS-112 (docs/16-BASELINE-ADR.md §3.2), not by this task.
 const isAgentError=/^AGENT_/.test(code);
 if(isAgentError){
   const status=400;
   // The details are contract-level values only (the offending field, the
   // limit, the target path). They never contain a local filesystem path.
   const details=e&&e.details&&typeof e.details==='object'?{details:e.details}:{};
   return respond(res,status,{error:code||message,...details});
  }
  // Plugin contract violations are client errors in the same way: the manifest
  // does not satisfy the contract. The scope of this mapping is PLUGIN_* only,
  // so every other error keeps its pre-ATS-512 behaviour byte for byte.
  const isPluginError=/^PLUGIN_/.test(code);
  if(isPluginError){
   const status=400;
   const details=e&&e.details&&typeof e.details==='object'?{details:e.details}:{};
   return respond(res,status,{error:code||message,...details});
  }
  // ATS-402: the credential store and the egress consent are client errors
  // too. The scope of this mapping is CREDENTIAL_* / EGRESS_* only; every
  // other error keeps its pre-ATS-402 behaviour byte for byte.
  //
  // The messages of these codes name the CODE, never the secret and never a
  // local path: `CREDENTIAL_*` messages come from the credential store, and
  // `EGRESS_*` messages describe a scope, not a filesystem location.
  const isSecurityError=/^(CREDENTIAL_|EGRESS_)/.test(code);
  if(isSecurityError){
   const status=/NOT_FOUND/.test(code)?404:/UNAVAILABLE|FAILED/.test(code)?503:400;
   return respond(res,status,{error:code||message});
  }
 // ATS-403: the model adapter layer. `AI_*` codes are client- or provider-
 // errors depending on the code, so the status comes from the code table
 // rather than from a message pattern. The scope of this mapping is AI_* ONLY:
 // every other error keeps its pre-ATS-403 behaviour byte for byte.
 const isAiError=/^AI_/.test(code);
 if(isAiError){
  const status=AI_STATUS_FOR_CODE[code]??502;
  const details=e&&e.details&&typeof e.details==='object'?{details:e.details}:{};
  return respond(res,status,{error:code||message,explanation:explainAiError(code),...details});
 }
 // ATS-410: the triage core. `TRIAGE_*` codes are client errors, except the
 // two that name a MISSING thing (404) and the model one (503 -- no provider
 // is configured). The scope of this mapping is TRIAGE_* ONLY: every other
 // error keeps its pre-ATS-410 behaviour byte for byte.
 const isTriageError=/^TRIAGE_/.test(code);
 if(isTriageError){
  const status=/NOT_FOUND/.test(code)?404:/MODEL_UNAVAILABLE/.test(code)?503:400;
  const details=e&&e.details&&typeof e.details==='object'?{details:e.details}:{};
  return respond(res,status,{error:code||message,...details});
 }
 // ATS-112: four client errors are classified by CODE, never by guessing
 // from the message text. The scope is exactly these four codes so the
 // frozen AGENT_/PLUGIN_/AI_/TRIAGE_/CREDENTIAL_ mappings above stay intact.
 const ATS112_STATUS={PROJECT_PATH_NOT_FOUND:400,NOT_A_DIRECTORY:400,RUN_NOT_ACTIVE:400,ARTIFACT_NOT_FOUND:404};
 // Some legacy throw sites use only the message (`new Error('NOT_A_DIRECTORY')`),
 // so the key is the code when present and the exact message otherwise.
 const ats112Key=code||message;
 if(Object.hasOwn(ATS112_STATUS,ats112Key))return err(res,ATS112_STATUS[ats112Key],ats112Key);
 // ATS-210: the review gate's refusal is a coded client error, scoped to
 // exactly this one code so every other `...REQUIRED` message keeps its
 // previous legacy mapping below.
 if(ats112Key==='REVIEW_REQUIRED')return err(res,400,'REVIEW_REQUIRED');
 // ATS-211: the recoverable conflict. Scoped to exactly this code; the
 // details are contract-level values only -- the project-relative file and
 // the sha256 of the current server content. No host path is ever echoed
 // (the ATS-112 redaction stays the last line of defence for everything else).
 if(ats112Key==='STALE_EDIT_CONFLICT')return respond(res,409,{error:'STALE_EDIT_CONFLICT',
  ...(typeof e.file==='string'?{file:e.file}:{}),
  ...(typeof e.serverHash==='string'?{serverHash:e.serverHash}:{})});
 const status=/NOT_FOUND/.test(message)?404:/CONFLICT|ALREADY/.test(message)?409:/OUTSIDE|INVALID|REQUIRED|STALE|TOO_LARGE|NOT_INSTALLED/.test(message)?400:500;
 return err(res,status,redactLocalPaths(message));}
});
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 // ATS-105: a port conflict answers with a structured diagnosis and recovery
 // steps instead of a bare EADDRINUSE stack; the parent-death watch reaps
 // this Bridge when the shell dies without running its Exit event.
 installParentDeathWatch();
 // ATS-110: the startup handshake. Whatever port we ACTUALLY bind (the
 // requested one or the random fallback), the Host gate, the Origin
 // allowlist and the CSP follow it, and the endpoint is published three
 // ways: the handshake file in the data directory, the ATS_HANDSHAKE stdout
 // line, and the `port` field of /api/health + /api/session. The record
 // carries NO token -- the token only leaves through /api/session's gate.
 const startedAt=now();
 const onBound=({port},fallback)=>{
  LISTEN_PORT=port;ORIGINS=buildOrigins(port);
  const record={schema:1,pid:process.pid,port,host:'127.0.0.1',url:`http://127.0.0.1:${port}`,startedAt,requestedPort:PORT,fallback};
  try{writeHandshake(record);}catch(e){console.error(`the handshake file (${handshakePath()}) could not be written: ${e.message}`);}
  console.log(`AI Test Studio bridge: http://127.0.0.1:${port}/fallback.html`);
  console.log(`ATS_HANDSHAKE ${JSON.stringify(record)}`);
 };
 // Best-effort cleanup on the NORMAL exit paths. A force-kill runs no hooks:
 // the file may survive, and a reader must check the pid (docs/53 §7) -- the
 // same stale-holder reasoning the single-instance lock already uses.
 process.on('exit',()=>{try{const h=readHandshake(handshakePath());if(h&&h.pid===process.pid)removeHandshake(handshakePath());}catch{/* best effort */}});
 for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>process.exit(0));
 listenWithDiagnostics(server,{port:PORT}).then((addr)=>onBound(addr,null)).catch((e)=>{
  // ATS-110: the SAFE FALLBACK. When the policy says 'random' (docs/53
  // §3.1: explicit ATS_PORT_FALLBACK=random, or the default port with no
  // explicit ATS_PORT), a port conflict binds an OS-assigned free port
  // instead of exiting -- the diagnosis stays visible, the occupant is
  // never touched, and the handshake publishes the actual endpoint.
  const conflict=e&&e.diagnostic&&e.diagnostic.kind==='port-conflict';
  if(conflict&&portFallbackPolicy(process.env)==='random'){
   console.error(`${e.diagnostic.message}\n${(e.diagnostic.recovery||[]).map(s=>'- '+s).join('\n')}`);
   console.error('ATS-110: falling back to an OS-assigned random port; the actual endpoint is in the handshake file and the ATS_HANDSHAKE line.');
   listenWithDiagnostics(server,{port:0}).then((addr)=>onBound(addr,{requestedPort:PORT,reason:'port-conflict'})).catch((e2)=>{
    if(e2&&e2.diagnostic){console.error(`${e2.diagnostic.message}\n${(e2.diagnostic.recovery||[]).map(s=>'- '+s).join('\n')}`);}else{console.error(e2);}
    process.exit(1);
   });
   return;
  }
  // The strict path keeps the ATS-105 contract byte for byte: diagnose,
  // exit 1 (tests/ats105-bridge-it.test.mjs IT-105-01 freezes this).
  if(e&&e.diagnostic){console.error(`${e.diagnostic.message}\n${(e.diagnostic.recovery||[]).map(s=>'- '+s).join('\n')}`);}else{console.error(e);}
  process.exit(1);
 });
}
export {server};
