/**
 * ATS-113 -- mutation negative controls (docs/54 §5).
 *
 * Five mutations on COPIES under .ats110-scratch/ (the real tree is never
 * modified):
 *
 *   M1  run gate removed (index.mjs)        -> strict unconfirmed run accepted;
 *   M2  acknowledgement completeness removed-> partial acknowledgement stored;
 *   M3  explicit-untrusted refusal removed  -> revoked project runs in legacy;
 *   M4  confirm button disabled-rule removed-> partial ack can confirm (UI);
 *   M5  persist-before-run removed (UI)     -> run resumes without POST /trust.
 *
 * Every mutant MUST go red and every unmutated control MUST stay green.
 * Summary lines "mutants red: 5 / 5" / "controls green: 5 / 5" feed the WBS
 * updater. Anchors match after CRLF normalisation. No port literal.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
// Five full server+UI copies exceed the host's per-turn bulk-delete threshold.
// Use uniquely named OS temp dirs and leave housekeeping to the OS instead of
// attempting a bulk recursive delete of ~500 generated files.
const scratch = path.join(os.tmpdir(), 'ats113-mutation-scratch');
fs.mkdirSync(scratch, { recursive: true });
const dir = fs.mkdtempSync(path.join(scratch, 'mut113-'));
const children = [];

function copyServer(tag) {
  const tree = path.join(dir, tag);
  fs.cpSync(path.join(root, 'server'), path.join(tree, 'server'), { recursive: true });
  // server/ai/triage.mjs imports the shared quality module from the UI tree
  // at load time -- a server-only copy cannot boot without it.
  fs.cpSync(path.join(root, 'apps', 'studio', 'public'), path.join(tree, 'apps', 'studio', 'public'), { recursive: true });
  return tree;
}
function mutate(file, anchor, replacement) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  assert.ok(text.includes(anchor), `the mutation anchor must exist: ${file}`);
  fs.writeFileSync(file, text.replace(anchor, replacement), 'utf8');
}
const exited = (cp) => new Promise((resolve) => {
  if (cp.exitCode !== null || cp.signalCode !== null) return resolve();
  cp.once('exit', resolve);
});
async function ready(port) {
  for (let i = 0; i < 1600; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return true; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

/** A fixture repo + a PRE-SEEDED state, so the probe skips registration. */
function seedProject(tag) {
  const fixture = path.join(dir, `${tag}-repo`);
  fs.mkdirSync(path.join(fixture, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(fixture, 'package.json'), '{}');
  fs.writeFileSync(path.join(fixture, 'playwright.config.ts'), 'export default {}');
  fs.writeFileSync(path.join(fixture, 'tests', 'a.spec.ts'), "test('x', async () => {});\n");
  spawnSync('git', ['init', '-q'], { cwd: fixture, windowsHide: true, timeout: 15_000 });
  const dataDir = path.join(dir, `${tag}-state`);
  fs.mkdirSync(dataDir, { recursive: true });
  const id = `proj_1_${'a'.repeat(24)}`;
  fs.writeFileSync(path.join(dataDir, 'state.json'), JSON.stringify({
    schema: 1,
    projects: [{ id, uid: id, name: 'fixture', root: fixture, addedAt: new Date().toISOString() }],
    runs: [], uidRegistry: { version: 1, projects: {} },
  }), 'utf8');
  return { fixture, dataDir, id };
}

/* ---- M1: the run gate over a REAL strict Bridge (copy or real tree) ---- */
async function dRunGate(tree, tag) {
  const { dataDir, id } = seedProject(tag);
  // The environment can delay child startup or race the free port; capture
  // stderr for diagnosis and retry the boot once with a fresh port.
  let cp; let port; let booted = false;
  for (let attempt = 0; attempt < 2 && !booted; attempt++) {
    port = await freePort();
    const errFd = fs.openSync(path.join(dir, `${tag}-bridge-${attempt}.err.log`), 'a');
    cp = spawn(process.execPath, ['server/index.mjs'], {
      cwd: tree,
      env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir, ATS_TRUST_CONFIRM: 'strict' },
      stdio: ['ignore', 'ignore', errFd], windowsHide: true,
    });
    children.push(cp);
    fs.closeSync(errFd);
    booted = await ready(port);
    if (!booted) { cp.kill(); await exited(cp); }
  }
  assert.ok(booted, `${tag}: strict Bridge must boot`);
  const token = (await (await fetch(`http://127.0.0.1:${port}/api/session`, { signal: AbortSignal.timeout(10_000) })).json()).token;
  const r = await fetch(`http://127.0.0.1:${port}/api/projects/${id}/run`, {
    method: 'POST', headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' }, body: '{}',
    signal: AbortSignal.timeout(90_000),
  });
  const status = r.status;
  cp.kill(); await exited(cp);
  return status !== 403; // defect: the unconfirmed run was NOT refused
}

/* ---- M2/M3: pure-module probes against a (copied) trust.mjs ---- */
async function trustModule(tree) {
  return import(pathToFileURL(path.join(tree, 'server', 'discovery', 'trust.mjs')).href);
}
async function dCompleteness(tree) {
  const m = await trustModule(tree);
  try {
    m.withExecutionConfirmation({}, { uid: 'proj_1_x' }, { acknowledged: ['script-execution'] });
    return true; // defect: a partial acknowledgement was accepted
  } catch (e) {
    return e.code !== 'INVALID_TRUST_ACKNOWLEDGEMENT';
  }
}
async function dRevoked(tree) {
  const m = await trustModule(tree);
  const p = { uid: 'proj_1_x' };
  const revoked = m.withTrust({}, p, { trust: 'untrusted', reason: 'revoked' });
  try {
    m.assertRunAllowed(revoked, p); // legacy mode
    return true; // defect: a revoked project was allowed to run
  } catch (e) {
    return e.code !== 'TRUST_CONFIRMATION_REQUIRED';
  }
}

/* ---- M4/M5: structural probes against a (copied) page.tsx ---- */
function pageText(tree) {
  return fs.readFileSync(path.join(tree, 'apps', 'studio', 'app', 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');
}
function copyPage(tag) {
  const tree = path.join(dir, tag);
  fs.mkdirSync(path.join(tree, 'apps', 'studio', 'app'), { recursive: true });
  fs.copyFileSync(path.join(root, 'apps', 'studio', 'app', 'page.tsx'), path.join(tree, 'apps', 'studio', 'app', 'page.tsx'));
  return tree;
}
async function dDisabledRule(tree) {
  const text = pageText(tree);
  return !text.includes('disabled={trustBusy||trustAck.length<trustPrompt.risks.length}');
}
async function dPersistBeforeRun(tree) {
  const text = pageText(tree);
  const start = text.indexOf('function confirmTrust(');
  if (start < 0) return true;
  const rest = text.slice(start);
  const end = rest.search(/\n (?:async )?function |\n const |\n\/\//);
  const body = end > 0 ? rest.slice(0, end) : rest;
  const postAt = body.indexOf("await api(`/api/projects/${trustPrompt.projectId}/trust`,'POST',{trust:'trusted',acknowledge:trustAck});");
  const runAt = body.indexOf('pending();');
  return !(postAt >= 0 && runAt > postAt);
}

const MUTANTS = [
  {
    tag: 'M1', probe: dRunGate,
    prepare: (tag) => {
      const tree = copyServer(tag);
      mutate(path.join(tree, 'server', 'index.mjs'),
        "assertRunAllowed(store,project,{strict:process.env.ATS_TRUST_CONFIRM==='strict'});",
        'void 0;');
      return tree;
    },
  },
  {
    tag: 'M2', probe: dCompleteness,
    prepare: (tag) => {
      const tree = copyServer(tag);
      mutate(path.join(tree, 'server', 'discovery', 'trust.mjs'),
        'if (missing.length || unknown.length) {',
        'if (false) {');
      return tree;
    },
  },
  {
    tag: 'M3', probe: dRevoked,
    prepare: (tag) => {
      const tree = copyServer(tag);
      mutate(path.join(tree, 'server', 'discovery', 'trust.mjs'),
        'const explicitlyUntrusted = Boolean(record && record.trust !== TRUST.TRUSTED);',
        'const explicitlyUntrusted = false;');
      return tree;
    },
  },
  {
    tag: 'M4', probe: dDisabledRule,
    prepare: (tag) => {
      const tree = copyPage(tag);
      mutate(path.join(tree, 'apps', 'studio', 'app', 'page.tsx'),
        'disabled={trustBusy||trustAck.length<trustPrompt.risks.length}',
        'disabled={trustBusy}');
      return tree;
    },
  },
  {
    tag: 'M5', probe: dPersistBeforeRun,
    prepare: (tag) => {
      const tree = copyPage(tag);
      mutate(path.join(tree, 'apps', 'studio', 'app', 'page.tsx'),
        "await api(`/api/projects/${trustPrompt.projectId}/trust`,'POST',{trust:'trusted',acknowledge:trustAck});",
        '');
      return tree;
    },
  },
];

const red = {};
const green = {};
for (const m of MUTANTS) {
  test(`MUT-113-${m.tag}: the injected defect turns the discriminating assertion RED`, async () => {
    const tree = m.prepare(m.tag);
    const defectShown = await m.probe(tree, m.tag);
    red[m.tag] = defectShown;
    assert.equal(defectShown, true, `${m.tag}: the mutant must show the defect`);
  });
  test(`CTL-113-${m.tag}: the unmutated control stays GREEN`, async () => {
    const defectShown = await m.probe(root, `ctl-${m.tag}`);
    green[m.tag] = !defectShown;
    assert.equal(defectShown, false, `${m.tag}: the real tree must not show the defect`);
  });
}

test.after(async () => {
  for (const cp of children) { try { cp.kill(); } catch { /* gone */ } }
  await Promise.all(children.map((cp) => exited(cp)));
  console.log(`mutants red: ${Object.values(red).filter(Boolean).length} / ${MUTANTS.length}`);
  console.log(`controls green: ${Object.values(green).filter(Boolean).length} / ${MUTANTS.length}`);
});