#!/usr/bin/env node
/**
 * ATS-315 -- the figures the evidence README quotes, CHECKED against the
 * committed logs. A number typed in prose is a number that can disagree
 * with the thing it describes (the ATS-308 lesson); the check lives in
 * code.
 *
 * What is checked:
 *   1. each suite log carries `# fail 0` and a `# pass N`;
 *   2. the README's table row for that log quotes the SAME N;
 *   3. the mutation log's mutations M1..M9 all ran ok;
 *   4. the gate log says RESULT: OK;
 *   5. the WBS copy log says IDEMPOTENT and ORDER-INDEPENDENT;
 *   6. the updater refuses to write when a log is missing (its guard is
 *      exercised by reading its source for the refusal branch).
 *
 * Run: node tools/ats315-probes/check-doc-consistency.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..');
const evidence = path.join(root, 'docs', 'evidence', 'ATS-315');
const readme = fs.readFileSync(path.join(evidence, 'README.md'), 'utf8');

let fail = 0;
const ok = (m) => console.log(`  PASS  ${m}`);
const bad = (m) => { console.log(`  FAIL  ${m}`); fail = 1; };

console.log('=== ATS-315: document figures vs the committed logs ===');

const suites = [
  '01-node-test-ats315-ut.log',
  '02-node-test-ats315-it.log',
  '03-node-test-ats315-mutation.log',
  '04-node-test-ats314-regression.log',
];
for (const name of suites) {
  const text = fs.readFileSync(path.join(evidence, name), 'utf8');
  const pass = text.match(/^# pass (\d+)$/m);
  const failCount = text.match(/^# fail (\d+)$/m);
  if (!pass || !failCount) { bad(`${name}: no pass/fail figures`); continue; }
  if (failCount[1] !== '0') { bad(`${name}: fail ${failCount[1]}`); continue; }
  const row = readme.split('\n').find((l) => l.includes(name));
  if (!row) { bad(`README has no row for ${name}`); continue; }
  if (!row.includes(`pass ${pass[1]}`) || !row.includes('fail 0')) {
    bad(`README row for ${name} does not quote pass ${pass[1]} / fail 0`);
    continue;
  }
  ok(`${name}: pass ${pass[1]} / fail 0, README agrees`);
}

const mutation = fs.readFileSync(path.join(evidence, '03-node-test-ats315-mutation.log'), 'utf8');
for (let i = 1; i <= 9; i += 1) {
  if (mutation.includes(`ok ${i} - M${i}:`)) ok(`mutation M${i} ran ok`);
  else bad(`mutation M${i} is not ok in the log`);
}

const gate = fs.readFileSync(path.join(evidence, '05-ats301-gate.log'), 'utf8');
if (gate.includes('RESULT: OK')) ok('ATS-301 gate: RESULT: OK');
else bad('ATS-301 gate did not say RESULT: OK');

const wbs = fs.readFileSync(path.join(evidence, '06-wbs-copy-verify.log'), 'utf8');
for (const token of ['IDEMPOTENT', 'ORDER-INDEPENDENT', 'RESULT: OK']) {
  if (wbs.includes(token)) ok(`WBS copy verification: ${token}`);
  else bad(`WBS copy verification lacks ${token}`);
}

const updater = fs.readFileSync(path.join(root, 'tools', 'update_wbs_ats315.py'), 'utf8');
if (updater.includes('refusing to write: evidence log missing')) ok('the updater refuses to write without the logs');
else bad('the updater lost its missing-log refusal');

console.log(fail === 0 ? 'RESULT: OK' : 'RESULT: DEFECT');
process.exit(fail);