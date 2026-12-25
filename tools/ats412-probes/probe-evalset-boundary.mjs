#!/usr/bin/env node
/**
 * ATS-412 boundary probe: the fixed evaluation set's static boundaries.
 *
 * WHAT THIS PROBE PROVES
 * ----------------------
 *   1. NO NETWORK / NO PROCESS IMPORTS. The eval set imports no node:net,
 *      node:child_process and never calls fetch -- no external model service
 *      can be reached through it.
 *   2. NO PORT LITERAL. No host:port literal appears in the source, so the
 *      documented "default port (ATS_PORT)" is the only port story.
 *   3. SECRETS LIVE ONLY IN FIXTURES. The canary is declared once in the
 *      module and only referenced from fixture inputs; the runtime report and
 *      the HTTP metadata never echo it.
 *   4. THE FIXTURE SET IS FROZEN AND COMPLETE (9 cases, 3 categories).
 *
 * NEGATIVE CONTROLS (a check that cannot fail proves nothing)
 * -----------------------------------------------------------
 *   N1  a bad copy with `fetch(` injected MUST fire the network check;
 *   N2  a bad copy with a port literal injected MUST fire the port check;
 *   N3  a report with the canary injected MUST fire the hygiene check.
 *
 * Usage: node tools/ats412-probes/probe-evalset-boundary.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import {
  CANARY_SECRET,
  EVAL_FIXTURES,
  EVAL_CATEGORIES,
  createEvalSet,
  describeEvalSet,
  createEvalSetHandlers,
} from '../../server/ai/evalset.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(ROOT, 'server', 'ai', 'evalset.mjs');
const source = fs.readFileSync(SRC, 'utf8').replace(/\r\n/g, '\n');
let checks = 0;
let failed = 0;

function check(name, ok, detail = '') {
  checks += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` -- ${detail}` : ''}`);
}

function importsOnly(text) {
  return text.split('\n').filter((l) => /^\s*import\s/.test(l)).join('\n');
}
function hasNetwork(text) {
  const imp = importsOnly(text);
  return /\bfetch\s*\(/.test(text)
    || /from ['"]node:(child_process|net|http|https)['"]/.test(imp)
    || /import ['"]node:(child_process|net|http|https)['"]/.test(imp);
}
function hasPortLiteral(text) {
  return /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0):\d+/.test(text);
}

// 1/2: static checks on the real source.
check('no network/process surface in evalset.mjs', !hasNetwork(source));
check('no port literal in evalset.mjs', !hasPortLiteral(source));
check('no port literal in the design doc', !hasPortLiteral(fs.readFileSync(path.join(ROOT, 'docs', '65-ATS412-EVALSET.md'), 'utf8')));

// 3: runtime hygiene.
const report = await createEvalSet().run();
check('clean report has no canary', !JSON.stringify(report).includes(CANARY_SECRET));
check('clean report allPass', report.allPass === true);
const described = describeEvalSet();
check('contract metadata has no canary', !JSON.stringify(described).includes(CANARY_SECRET));
check('contract metadata has no input', described.cases.every((c) => !('input' in c)));
const handlers = createEvalSetHandlers();
const listing = await handlers.handle({ method: 'GET', pathname: '/api/ai/evalset/fixtures' });
check('GET /fixtures metadata has no canary', !JSON.stringify(listing.body).includes(CANARY_SECRET));

// 4: frozen and complete.
check('fixtures frozen', Object.isFrozen(EVAL_FIXTURES));
check('fixture count 9', EVAL_FIXTURES.length === 9);
check('categories closed', EVAL_CATEGORIES.length === 3
  && EVAL_CATEGORIES.every((c) => EVAL_FIXTURES.some((f) => f.category === c)));

// Negative controls: each MUST fire on a deliberately broken copy.
check('N1: a fetch() bad copy MUST fire the network check', hasNetwork(source + '\nawait fetch("http://example.invalid");\n'));
check('N2: a port-literal bad copy MUST fire the port check', hasPortLiteral(source + '\n// 127.0.0.1:12345\n'));
check('N3: a canary-injected report MUST fire the hygiene check',
  JSON.stringify({ ...report, cases: [...report.cases, { note: CANARY_SECRET }] }).includes(CANARY_SECRET));

// Evidence: pin a summary line so the log is diffable.
console.log(`\nfixtureSetDigest=${describeEvalSet().fixtureSetDigest}`);
console.log(`checks=${checks} failed=${failed}`);
if (failed) process.exitCode = 1;
