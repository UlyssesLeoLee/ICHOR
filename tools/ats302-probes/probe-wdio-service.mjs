#!/usr/bin/env node
/**
 * ATS-302: real WebdriverIO + @wdio/tauri-service compatibility probe and
 * missing-binary negative control. Never auto-passes or fakes a session.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkCompatibility, classifyRunnerFailure, describeWdioAdapter } from '../../server/adapters/wdio-tauri.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'docs', 'evidence', 'ATS-302');
const pkg = (name) => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version; }
  catch { return null; }
};
const cliVersion = pkg('@wdio/cli');
const serviceVersion = pkg('@wdio/tauri-service');
const pluginVersion = pkg('@wdio/tauri-plugin');
const cliEntry = path.join(ROOT, 'node_modules', '@wdio/cli', 'bin', 'wdio.js');

const checks = [];
const check = (label, ok, detail) => {
  checks.push({ label, ok: !!ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label}: ${detail}`);
};

let imported = null;
try { imported = Object.keys(await import('@wdio/tauri-service')).sort(); } catch (e) { imported = null; }
check('service-module-load', Array.isArray(imported) && imported.includes('launcher'),
  imported ? imported.join(', ') : 'module load failed');

const compat = checkCompatibility({ cliVersion, serviceVersion, pluginVersion });
check('version-compatibility', compat.compatible,
  `cli=${cliVersion} service=${serviceVersion} plugin=${pluginVersion || '-'} -> ${compat.reason}`);

let cliHelp = '';
try {
  cliHelp = spawnSync(process.execPath, [cliEntry, '--version'], {
    cwd: ROOT, encoding: 'utf8', timeout: 30000, windowsHide: true,
  }).stdout.trim();
} catch {}
check('cli-version-command', cliHelp === cliVersion, `wdio --version => ${cliHelp}`);

// Negative control: a nonexistent application binary must produce an explicit
// config/driver/binary error and a non-zero exit (never a silent pass).
const missingBinary = path.join(ROOT, 'examples', 'wdio-tauri', 'missing-app-binary.exe');
const neg = spawnSync(process.execPath, [cliEntry, 'run', 'examples/wdio-tauri/wdio.conf.mjs'], {
  cwd: ROOT,
  env: { ...process.env, WDIO_TAURI_APP: missingBinary },
  encoding: 'utf8',
  timeout: 90000,
  windowsHide: true,
});
const combined = String(neg.stdout || '') + '\n' + String(neg.stderr || '');
const kind = classifyRunnerFailure(combined);
check('missing-binary-negative-control', neg.status !== 0 && kind !== 'unknown',
  `exit=${neg.status} classified=${kind} excerpt=${combined.replace(/\s+/g, ' ').slice(0, 260)}`);

const result = checks.every(c => c.ok) ? 'OK' : 'FAIL';
const report = {
  contract: describeWdioAdapter().contract,
  cliVersion, serviceVersion, pluginVersion,
  compatibilityDigest: compat.digest,
  serviceExports: imported,
  negativeControl: { exit: neg.status, failureKind: kind },
  checks,
  result,
  realExeVerified: false,
};
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'probe-wdio-service.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(OUT, '01-probe-wdio-service.log'),
  checks.map(c => `[${c.ok ? 'PASS' : 'FAIL'}] ${c.label}: ${c.detail}`).join('\n') + `\nRESULT: ${result}\n`, 'utf8');
console.log(`RESULT: ${result}`);
process.exit(result === 'OK' ? 0 : 1);
