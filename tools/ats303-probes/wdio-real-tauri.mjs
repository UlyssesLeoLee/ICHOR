#!/usr/bin/env node
/**
 * ATS-302/303 real WebdriverIO Tauri Service session witness.
 *
 * Runs the real WDIO CLI against the MSVC-linked ai-test-studio.exe using the
 * CrabNebula WebDriver provider, and records the exit code and spec summary.
 * Fails closed when the driver, app binary or spec assertions fail.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'docs', 'evidence', 'ATS-303');
const EXE = process.env.ATS303_EXE || path.join(process.env.CARGO_TARGET_DIR || path.join(ROOT, 'src-tauri', 'target'), 'debug', 'ai-test-studio.exe');

const port = await freePort();
const dataDir = fs.mkdtempSync(path.join(process.env.TEMP || '/tmp', 'ats303-wdio-'));
const r = spawnSync(process.execPath, [
  path.join(ROOT, 'node_modules', '@wdio', 'cli', 'bin', 'wdio.js'),
  'run', 'examples/wdio-tauri/wdio.conf.mjs',
], {
  cwd: ROOT,
  env: {
    ...process.env,
    ATS_PORT: String(port),
    ATS_DATA_DIR: dataDir,
    WDIO_TAURI_APP: EXE,
  },
  encoding: 'utf8',
  timeout: 180000,
  windowsHide: true,
});
const combined = `${r.stdout || ''}\n${r.stderr || ''}`;
const passed = r.status === 0 && /Spec Files:\s*1 passed,\s*1 total/.test(combined);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'wdio-real-tauri.json'), JSON.stringify({
  contract: 'ai-test-studio/ats302-wdio-real-session/1',
  head: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim(),
  exe: EXE, exeSize: fs.existsSync(EXE) ? fs.statSync(EXE).size : 0,
  driverProvider: 'crabnebula', port, dataDir,
  exitCode: r.status, passed,
  summary: combined.split('\n').filter((l) => /PASSED|FAILED|Spec Files/.test(l)).slice(-6),
  at: new Date().toISOString(),
}, null, 2) + '\n', 'utf8');
console.log(`[${passed ? 'PASS' : 'FAIL'}] real WDIO Tauri session exit=${r.status} port=${port}`);
console.log(combined.split('\n').filter((l) => /PASSED|FAILED|Spec Files|WDIO_TAURI_/.test(l)).slice(-6).join('\n'));
process.exit(passed ? 0 : 1);
