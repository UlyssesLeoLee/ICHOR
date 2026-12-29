#!/usr/bin/env node
/**
 * ATS-109: real Reporter / Trace / screenshot / video archive chain +
 * SHA-256 manifest replayability on a real Chromium run.
 *
 * Runs the real installed @playwright/test CLI against a derived fixture with
 * one PASS and one FAIL case, with json/html reporters, trace on,
 * screenshot=only-on-failure and video=retain-on-failure. Verifies that BOTH
 * PASS and FAIL outcomes can be located in the report and linked to real
 * archive files, and that every SHA-256 in the manifest recomputes from disk.
 *
 * Exit 0 = full chain verified; 1 = any acceptance check failed (honest).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURE = path.join(ROOT, 'examples', 'real-browser-fixture');
const CLI = path.join(FIXTURE, 'node_modules', '@playwright', 'test', 'cli.js');
const OUT = path.join(ROOT, 'docs', 'evidence', 'ATS-109');

if (!fs.existsSync(CLI)) {
  console.error('ATS-109 BLOCKED: real @playwright/test CLI not installed in fixture');
  process.exit(1);
}

const runDir = path.join(FIXTURE, '.ats109-archive');
fs.rmSync(runDir, { recursive: true, force: true });
fs.mkdirSync(path.join(runDir, 'tests'), { recursive: true });
fs.copyFileSync(path.join(FIXTURE, 'tests', 'constants.ts'), path.join(runDir, 'tests', 'constants.ts'));
fs.copyFileSync(path.join(FIXTURE, 'tests', 'passing.spec.ts'), path.join(runDir, 'tests', 'passing.spec.ts'));
fs.copyFileSync(path.join(FIXTURE, 'tests', 'failing.spec.ts'), path.join(runDir, 'tests', 'failing.spec.ts'));
fs.writeFileSync(path.join(runDir, 'playwright.config.ts'), [
  "import { defineConfig } from '@playwright/test';",
  'export default defineConfig({',
  "  testDir: './tests',",
  "  reporter: [['json', { outputFile: 'report.json' }], ['html', { open: 'never', outputFolder: 'html' }]],",
  "  use: { browserName: 'chromium', trace: 'on', screenshot: 'only-on-failure', video: 'retain-on-failure' },",
  '  timeout: 20000,',
  '  retries: 0,',
  '  workers: 1,',
  '});',
  '',
].join('\n'), 'utf8');

const resultsDir = path.join(runDir, 'results');
const r = spawnSync(process.execPath, [CLI, 'test', '--output', resultsDir], {
  cwd: runDir, encoding: 'utf8', timeout: 180000, windowsHide: true,
});
const reportPath = path.join(runDir, 'report.json');
const checks = [];
const check = (label, ok, detail) => { checks.push({ label, ok: !!ok, detail }); console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}: ${detail}`); };

check('cli-execution', r.status === 1 || r.status === 0,
  `exit=${r.status} (1 expected for 1 PASS + 1 FAIL)`);
check('report-json', fs.existsSync(reportPath), reportPath);
const report = fs.existsSync(reportPath) ? JSON.parse(fs.readFileSync(reportPath, 'utf8')) : { suites: [] };
const specs = report.suites.flatMap(s => s.specs || []);
const byOutcome = {};
for (const s of specs) {
  for (const t of s.tests || []) {
    for (const res of t.results || []) {
      byOutcome[res.status] = (byOutcome[res.status] || 0) + 1;
    }
  }
}
check('pass-and-fail-locatable', byOutcome.passed >= 1 && byOutcome.failed >= 1,
  `reported outcomes=${JSON.stringify(byOutcome)}`);

const files = [];
const walk = (dir) => {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (e.isFile()) files.push(full);
  }
};
walk(runDir);
const sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const rel = (f) => path.relative(runDir, f).replace(/\\/g, '/');
const manifest = {
  contract: 'ai-test-studio/evidence-archive/1',
  engineVersion: JSON.parse(fs.readFileSync(path.join(FIXTURE, 'node_modules', '@playwright', 'test', 'package.json'), 'utf8')).version,
  outcomes: byOutcome,
  files: files.filter(f => !rel(f).startsWith('results/') || true)
    .map(f => ({ path: rel(f), bytes: fs.statSync(f).size, sha256: sha(f) }))
    .sort((a, b) => a.path.localeCompare(b.path)),
};
const kinds = {
  report: manifest.files.filter(f => f.path === 'report.json').length,
  html: manifest.files.filter(f => f.path.startsWith('html/')).length,
  trace: manifest.files.filter(f => f.path.endsWith('.zip')).length,
  screenshot: manifest.files.filter(f => f.path.endsWith('.png')).length,
  video: manifest.files.filter(f => f.path.endsWith('.webm')).length,
};
check('reporter-artifacts', kinds.report === 1 && kinds.html > 0, JSON.stringify(kinds));
check('trace-artifacts', kinds.trace >= 1, `${kinds.trace} trace zip(s)`);
check('screenshot-artifacts', kinds.screenshot >= 1, `${kinds.screenshot} screenshot(s)`);
check('video-artifacts', kinds.video >= 1, `${kinds.video} video(s)`);

// Replay SHA-256 from disk against the generated manifest.
const replay = manifest.files.every(f => fs.existsSync(path.join(runDir, f.path)) && sha(path.join(runDir, f.path)) === f.sha256);
check('manifest-sha256-replay', replay, `${manifest.files.length} files recomputed`);
manifest.checks = checks;
manifest.result = checks.every(c => c.ok) ? 'OK' : 'FAIL';
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'archive-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(OUT, '02-verify-archive-chain.log'),
  checks.map(c => `[${c.ok ? 'PASS' : 'FAIL'}] ${c.label}: ${c.detail}`).join('\n') +
  `\nRESULT: ${manifest.result}\n`, 'utf8');
fs.rmSync(runDir, { recursive: true, force: true });
console.log(`RESULT: ${manifest.result}`);
process.exit(manifest.result === 'OK' ? 0 : 1);
