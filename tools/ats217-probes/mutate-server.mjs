#!/usr/bin/env node
/**
 * ATS-217: the mutation negative controls.
 *
 *   node tools/ats217-probes/mutate-server.mjs --kind index-delay|shared-event-seq
 *        --repo <root> --dest <scratch>/server-<kind>
 *
 * The mutation is applied to a COPY of `server/` in the scratch directory --
 * the real server tree is never edited (the task forbids touching
 * server/index.mjs / server/core.mjs). `apps/` is junctioned next to the copy
 * because server/ai/triage.mjs imports ../../apps/studio/public/quality.mjs.
 *
 * The ST bench then runs with --server-root <dest>:
 *   index-delay       -> PERF-INDEX-BUDGET must turn FAIL
 *   shared-event-seq  -> CONCURRENCY-NO-OVERLAP must turn FAIL
 *
 * Every anchor must match EXACTLY ONCE; a mutation that silently lands
 * nowhere would produce a false green, so this script refuses to continue.
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const KIND = arg('kind', null);
const REPO = path.resolve(arg('repo', '.'));
const DEST = path.resolve(arg('dest', ''));
if (!KIND || !DEST) {
  console.error('usage: mutate-server.mjs --kind index-delay|shared-event-seq --repo <root> --dest <scratch>/server-<kind>');
  process.exit(2);
}
// W3 hardening: an omitted --dest resolves to the CWD. Refuse any DEST that
// is the repo itself, the server tree, or an ANCESTOR of the repo -- the
// recursive cleanup below would otherwise delete real sources.
const SRC = path.join(REPO, 'server');
if (DEST === REPO || DEST === SRC || REPO.startsWith(DEST + path.sep)) {
  console.error(`FATAL: refusing to use ${DEST} as scratch -- it is the repo, the server tree, or an ancestor of the repo`);
  process.exit(2);
}

fs.rmSync(DEST, { recursive: true, force: true });
fs.cpSync(SRC, DEST, { recursive: true });
// The copied server resolves ../../apps relative to ITS OWN location.
const appsLink = path.join(path.dirname(DEST), 'apps');
if (!fs.existsSync(appsLink)) {
  fs.symlinkSync(path.join(REPO, 'apps'), appsLink, 'junction');
}

function patch(file, anchor, replacement) {
  const p = path.join(DEST, file);
  const text = fs.readFileSync(p, 'utf8');
  // The tree carries mixed line endings; the anchor must match the file's own.
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const a = anchor.replace(/\n/g, eol);
  const r = replacement.replace(/\n/g, eol);
  const hits = text.split(a).length - 1;
  if (hits !== 1) {
    console.error(`FATAL: anchor in ${file} matched ${hits} times (expected exactly 1) -- the mutation would be vacuous`);
    process.exit(2);
  }
  fs.writeFileSync(p, text.replace(a, r));
  console.log(`mutated ${file}: anchor matched once, replacement applied`);
}

if (KIND === 'index-delay') {
  patch('index.mjs',
    "if(action==='tests'&&req.method==='GET'){",
    "if(action==='tests'&&req.method==='GET'){\n   await new Promise((r)=>setTimeout(r,4000)); // ATS-217 NEGATIVE CONTROL: injected index delay");
} else if (KIND === 'shared-event-seq') {
  patch(path.join('execution', 'model.mjs'),
    'export function nextEventSeq(run) {\n  const current = Number(run?.eventSeq);\n  return Number.isInteger(current) && current > 0 ? current + 1 : 1;\n}',
    'let __ats217SharedSeq = 0; // ATS-217 NEGATIVE CONTROL: shared mutable event counter\nexport function nextEventSeq(run) {\n  __ats217SharedSeq += 1;\n  return __ats217SharedSeq;\n}');
} else {
  console.error(`unknown kind: ${KIND}`);
  process.exit(2);
}
console.log(`mutated server copy ready: ${DEST}`);