#!/usr/bin/env node
/**
 * ATS-311: real Playwright trace JSONL -> original source location probe.
 * Uses a real Chromium run with trace:on, verifies exact file:line:column for
 * recorded steps and negative controls (no guessing, no AI actor).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { indexSteps, locateStep, describeTraceLocator } from '../../server/engines/trace-locator.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURE = path.join(ROOT, 'examples', 'real-browser-fixture');
const CLI = path.join(FIXTURE, 'node_modules', '@playwright', 'test', 'cli.js');
const OUT = path.join(ROOT, 'docs', 'evidence', 'ATS-311');
const checks = [];
const check = (label, ok, detail) => { checks.push({ label, ok: !!ok, detail }); console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}: ${detail}`); };

if (!fs.existsSync(CLI)) {
  console.error('ATS-311 BLOCKED: real @playwright/test CLI not installed in fixture');
  process.exit(1);
}

const work = path.join(FIXTURE, '.ats311-probe');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, 'tests'), { recursive: true });
fs.writeFileSync(path.join(work, 'playwright.config.ts'),
  "import { defineConfig } from '@playwright/test';\nexport default defineConfig({ testDir: './tests', use: { browserName: 'chromium', trace: 'on' }, timeout: 20000, retries: 0, workers: 1 });\n",
  'utf8');
for (const f of ['constants.ts', 'passing.spec.ts']) {
  fs.copyFileSync(path.join(FIXTURE, 'tests', f), path.join(work, 'tests', f));
}
const run = spawnSync(process.execPath, [CLI, 'test', '--output', path.join(work, 'results')], {
  cwd: work, encoding: 'utf8', timeout: 180000, windowsHide: true,
});
check('real-trace-run', run.status === 0, `Playwright CLI exit=${run.status}`);

const py = `import zipfile,sys,glob; z=zipfile.ZipFile(glob.glob(sys.argv[1]+'/**/*.zip',recursive=True)[0]); print(z.read('test.trace').decode('utf-8'))`;
let traceOut = '';
try {
  traceOut = spawnSync('python', ['-c', py, path.join(work, 'results')], {
    cwd: ROOT, encoding: 'utf8', timeout: 30000, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
  }).stdout || '';
} catch {}
const lines = traceOut.split('\n').filter(Boolean);
check('trace-jsonl-extracted', lines.length > 5, `${lines.length} JSONL lines`);

const idx = indexSteps(lines, { allowedRoots: [work] });
const setContent = locateStep(idx, { title: 'Set content', actor: 'alice-qa' });
const expectStep = locateStep(idx, { title: 'Expect "toHaveText"', actor: 'alice-qa' });
check('step-located-exact-line',
  setContent.outcome === 'located' && setContent.location?.file === 'tests/passing.spec.ts' && setContent.location.line === 14 && setContent.location.column === 14,
  JSON.stringify(setContent.location || setContent.outcome));
check('expect-located-exact-line',
  expectStep.outcome === 'located' && expectStep.location?.file === 'tests/passing.spec.ts' && expectStep.location.line === 15 && expectStep.location.column === 41,
  JSON.stringify(expectStep.location || expectStep.outcome));
check('digest-replay', idx.digest === (await import('../../server/engines/trace-locator.mjs')).digestOf({ ...idx, digest: undefined }),
  idx.digest.slice(0, 16) + '...');

let aiRefused = false;
try { locateStep(idx, { title: 'Set content', actor: 'agent-auto' }); } catch (e) { aiRefused = e.code === 'TRACE_HUMAN_ONLY_REQUIRED'; }
check('ai-actor-refused', aiRefused, 'agent-auto -> TRACE_HUMAN_ONLY_REQUIRED');
const unknown = locateStep(idx, { title: 'No such step in trace', actor: 'alice-qa' });
check('no-source-guessing', unknown.outcome === 'source-not-found', unknown.hint);

const result = checks.every(c => c.ok) ? 'OK' : 'FAIL';
fs.mkdirSync(OUT, { recursive: true });
const report = {
  contract: describeTraceLocator().contract,
  traceLines: lines.length,
  indexedSteps: idx.steps.length,
  indexDigest: idx.digest,
  located: { setContent: setContent.location, expect: expectStep.location },
  checks, result,
  uiClickNavigationVerified: false,
};
fs.writeFileSync(path.join(OUT, 'probe-trace-locator.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(OUT, '01-probe-trace-locator.log'),
  checks.map(c => `[${c.ok ? 'PASS' : 'FAIL'}] ${c.label}: ${c.detail}`).join('\n') + `\nRESULT: ${result}\n`, 'utf8');
fs.rmSync(work, { recursive: true, force: true });
console.log(`RESULT: ${result}`);
process.exit(result === 'OK' ? 0 : 1);
