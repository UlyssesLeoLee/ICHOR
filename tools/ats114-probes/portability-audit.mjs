#!/usr/bin/env node
/**
 * ATS-114 ST-020 local portability audit (static, read-only).
 *
 * Scans shipped runtime sources for Windows-only literals/commands that are
 * NOT guarded by a `win32` / `process.platform` check. A clean report is a
 * local engineering signal toward NFR-007, NOT a macOS/Linux实机 PASS: the
 * real cross-OS verdict still comes from external-env-probe.mjs --case ST-020
 * on Linux and macOS hosts (or .github/workflows/ats114-cross-os.yml).
 *
 * Usage: node tools/ats114-probes/portability-audit.mjs
 * Output: docs/evidence/ATS-114/st020-portability-audit.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'docs/evidence/ATS-114/st020-portability-audit.json');

const TARGET_DIRS = ['server', 'apps/studio/desktop-src', 'apps/studio/app', 'apps/studio/lib', 'apps/studio/public', 'src-tauri/src'];
const TARGET_FILES = ['start.sh', 'start.ps1'];
const EXTS = new Set(['.mjs', '.js', '.ts', '.tsx', '.rs', '.sh', '.ps1']);

const PATTERNS = [
  { id: 'drive-path-runtime', re: /(?:['"`])[A-Za-z]:[\\/]/, label: 'Windows absolute drive path in a runtime argument' },
  { id: 'win-shell-spawn', re: /\b(?:cmd\.exe|powershell(?:\.exe)?|taskkill(?:\.exe)?|wmic(?:\.exe)?|reg\.exe|'taskkill'|"taskkill")\b/i, label: 'Windows shell executable used by spawn/exec' },
  { id: 'win-env', re: /process\.env\.(?:USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|COMSPEC)\b/, label: 'Windows-only environment variable' },
  { id: 'win-api', re: /\b(?:winreg|GetModuleFileNameW)\b/, label: 'Windows-only API / module' },
];

const isComment = (line) => /^\s*(?:\/\/|\/\*|\*|#|<!--)/.test(line);
const GUARD_RE = /win32|process\.platform|isWindows|killWindows|Windows:|\/\*\s*Windows|platform\s*===/i;

function collect(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'out', 'target', 'dist'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(full, acc);
    else if (entry.isFile() && EXTS.has(path.extname(entry.name))) acc.push(full);
  }
  return acc;
}

const files = [
  ...TARGET_DIRS.flatMap((d) => collect(path.join(ROOT, d))),
  ...TARGET_FILES.map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f)),
].sort();

const guarded = [];
const hard = [];
let ignoredComments = 0;
for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, idx) => {
    for (const p of PATTERNS) {
      if (!p.re.test(line)) continue;
      if (isComment(line)) { ignoredComments++; continue; }
      // Only count runtime-effect lines: spawn/exec calls, fs/path operations,
      // process.env access, or imports. UI placeholder text and harmless
      // candidate-path arrays checked by exists() are not unguarded calls.
      const runtimeEffect = /\b(?:spawn|exec|execFile|execSync|spawnSync|readFile|writeFile|existsSync|path\.join|require|import|process\.env)\b/.test(line);
      if (!runtimeEffect) continue;
      const window = lines.slice(Math.max(0, idx - 15), Math.min(lines.length, idx + 8)).join('\n');
      const isGuard = GUARD_RE.test(window) || rel.endsWith('.ps1');
      const finding = {
        file: rel, line: idx + 1, rule: p.id, label: p.label,
        text: line.trim().slice(0, 160), guarded: !!isGuard,
      };
      (isGuard ? guarded : hard).push(finding);
    }
  });
}

const report = {
  contract: 'ai-test-studio/ats114-portability-audit/v1',
  timestamp: new Date().toISOString(),
  head: spawnSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim(),
  scope: { directories: TARGET_DIRS, files: TARGET_FILES, scannedFiles: files.length },
  patterns: PATTERNS.map((p) => ({ id: p.id, label: p.label })),
  hardFindings: hard,
  guardedFindings: guarded,
  ignoredCommentLines: ignoredComments,
  verdict: hard.length === 0 ? 'CLEAN' : 'FINDINGS',
  honestBoundary: '静态可移植性审计不等同于 Linux/macOS 实机运行；ST-020 仍需 external-env-probe.mjs --case ST-020 在授权外部环境的真实 PASS 证据。',
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n', 'utf8');
console.log(`ST-020 portability audit: ${report.verdict} (scanned=${files.length}, hard=${hard.length}, guarded=${guarded.length})`);
for (const f of hard.slice(0, 20)) console.log(`  HARD ${f.file}:${f.line} [${f.rule}] ${f.text}`);
