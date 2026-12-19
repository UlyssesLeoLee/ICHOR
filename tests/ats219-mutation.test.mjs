/**
 * ATS-219 — mutation negative controls (docs/56 §2.3 N1-N3).
 * Injected defects on TEMPORARY COPIES under .ats219-scratch/ (never the
 * real tree, never /tmp): the copy MUST turn the assertion RED, the
 * original MUST stay GREEN.
 *
 * N1: the gate exempts environment-blocked failures -> the core rule red
 * N2: non-covered P0 rows are never named           -> the RTM gap red
 * N3: the docs/02 parser drops the NFR segment      -> P0=29 red
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const scratchRoot = path.join(root, '.ats219-scratch');
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, 'mut-'));

function mutatedCopy(rel, needle, replacement) {
  const src = fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(src.includes(needle), `mutation anchor must exist in ${rel}`);
  const file = path.join(scratch, path.basename(rel).replace('.mjs', `-${Math.random().toString(36).slice(2, 8)}.mjs`));
  fs.writeFileSync(file, src.replace(needle, replacement));
  return pathToFileURL(file).href;
}
const originalUrl = (rel) => pathToFileURL(path.join(root, rel)).href;

function runAssert(moduleUrl, body) {
  const script = `const M = await import(${JSON.stringify(moduleUrl)});${body}`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000 });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

const GATE = 'server/execution/quality-gate.mjs';
const P0LIB = 'tools/ats219-probes/lib-p0.mjs';

const greenFacts = `
  const facts={
    regression:{total:10,pass:9,fail:1,skipped:0,failures:[{name:'ST-browser',kind:'environment'}]},
    rtm:{p0:[{key:'FR-001',bucket:'covered'}]},
    operations:{updated:true,sections:[]},
  };`;

test('N1: exempting environment-blocked failures turns the core rule RED; original GREEN', () => {
  const body = `${greenFacts}
    const r=M.evaluateQualityGate(facts);
    if(r.verdict!=='review-required') throw new Error('environment failure was exempted: '+r.verdict);
    if(r.environmentBlocked!==1) throw new Error('blocked count wrong');
    console.log('GREEN: environment-blocked failure still forces review-required');`;
  const mutant = mutatedCopy(GATE,
    'const verdict = regression.fail === 0 &&',
    'const verdict = (regression.fail - regression.failures.filter((f) => f.kind === \'environment\').length) === 0 &&');
  const red = runAssert(mutant, body);
  assert.notEqual(red.status, 0, `N1 must be RED:\n${red.stdout}\n${red.stderr}`);
  const green = runAssert(originalUrl(GATE), body);
  assert.equal(green.status, 0, `N1 original must be GREEN:\n${green.stdout}\n${green.stderr}`);
  console.log(`N1 RED (exit ${red.status}) / GREEN (exit ${green.status})`);
});

test('N2: never naming non-covered P0 rows turns the RTM gap assertion RED; original GREEN', () => {
  const body = `
    const r=M.evaluateQualityGate({
      regression:{total:1,pass:1,fail:0,skipped:0,failures:[]},
      rtm:{p0:[{key:'FR-014',bucket:'unverified',reasons:['ST-001:no-transcript']}]},
      operations:{updated:true,sections:[]},
    });
    const gap=r.gaps.find((g)=>g.kind==='rtm-gap'&&g.key==='FR-014');
    if(!gap) throw new Error('the unverified P0 was NOT named');
    if(!gap.reasons.includes('ST-001:no-transcript')) throw new Error('reasons lost');
    console.log('GREEN: unverified P0 named with reasons');`;
  const mutant = mutatedCopy(GATE, "if (row.bucket !== 'covered') {", 'if (false) {');
  const red = runAssert(mutant, body);
  assert.notEqual(red.status, 0, `N2 must be RED:\n${red.stdout}\n${red.stderr}`);
  const green = runAssert(originalUrl(GATE), body);
  assert.equal(green.status, 0, `N2 original must be GREEN:\n${green.stdout}\n${green.stderr}`);
  console.log(`N2 RED (exit ${red.status}) / GREEN (exit ${green.status})`);
});

test('N3: dropping the NFR segment from the docs/02 parser turns P0=29 RED; original GREEN', () => {
  const docPath = JSON.stringify(path.join(root, 'docs', '02-REQUIREMENTS.md'));
  const body = `
    const fs = await import('node:fs');
    const p0=M.parseP0(fs.readFileSync(${docPath},'utf8'));
    if(p0.length!==29) throw new Error('P0 set is wrong: '+p0.length);
    if(!p0.includes('NFR-008')) throw new Error('NFR-008 lost');
    console.log('GREEN: 29 P0 parsed, NFR segment intact');`;
  const mutant = mutatedCopy(P0LIB, '((?:FR|NFR)-\\d{3})', '((?:FR)-\\d{3})');
  const red = runAssert(mutant, body);
  assert.notEqual(red.status, 0, `N3 must be RED:\n${red.stdout}\n${red.stderr}`);
  const green = runAssert(originalUrl(P0LIB), body);
  assert.equal(green.status, 0, `N3 original must be GREEN:\n${green.stdout}\n${green.stderr}`);
  console.log(`N3 RED (exit ${red.status}) / GREEN (exit ${green.status})`);
});

test('N99: cleanup the mutation scratch (best effort; the sandbox may defer deletion)', () => {
  try {
    fs.rmSync(scratch, { recursive: true, force: true });
  } catch (e) {
    console.log(`scratch cleanup deferred (${e.code || e.message}); final sweep removes .ats219-scratch`);
  }
});