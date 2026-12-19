#!/usr/bin/env node
/**
 * ATS-210 static guard: no git WRITE command may exist in the server.
 *
 * The ATS-401 contract keeps model output out of the repository; ATS-210 adds
 * the write-side guarantee for the editor: the review gate writes the working
 * tree only. A `git add/commit/push/tag` issued from the server would turn a
 * "save" into a silent commit, so any such spawn is a defect.
 *
 * Usage:
 *   node tools/ats210-probes/no-auto-commit.mjs                 # scan shipped tree
 *   node tools/ats210-probes/no-auto-commit.mjs --inject <file> # negative control:
 *       scan a COPY of the tree with a git-commit spawn injected into <file>;
 *       the guard MUST report DEFECT (exit 1). The original is untouched.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SERVER = path.join(ROOT, 'server');

// A git WRITE is a spawn/exec call whose arguments contain `git` followed by
// a mutating sub-command. Matching the CALL SHAPE (not prose) is deliberate:
// `a git checkout` in a comment is a noun phrase, and `git log` / `git diff`
// in `execFileSync('git', ['log', ...])` are the read-only history the trace
// builder relies on. Both must stay legal. What must turn red is code like
// `spawn('git', ['commit', ...])` or `execSync('git commit ...')`.
const WRITE_SUBCMD = /\b(add|commit|push|tag|rm|mv|reset|checkout)\b/i;
const GIT_CALL = /(\b(?:spawn|spawnSync|exec|execSync|execFile|execFileSync)\s*\(\s*['"`]git['"`]|['"`]git['"`]\s*,\s*\[)|\bgit\s+(?:add|commit|push|tag|rm|mv|reset|checkout)\b/i;

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, acc);
    else if (entry.isFile() && /\.(mjs|js|cjs)$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

function scan(serverDir) {
  const findings = [];
  for (const file of walk(serverDir)) {
    const rel = path.relative(serverDir === SERVER ? ROOT : path.dirname(serverDir), file).replace(/\\/g, '/');
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      const trimmed = line.trim();
      // Skip pure comment lines: prose may say "not a git checkout" without
      // issuing any command. Executable lines are matched by call shape.
      if (trimmed.startsWith('*') || trimmed.startsWith('//') || trimmed.startsWith('/*')) return;
      if (GIT_CALL.test(line) && WRITE_SUBCMD.test(line)) findings.push(`${rel}:${i + 1}: ${trimmed.slice(0, 120)}`);
    });
  }
  return findings;
}

function report(label, findings) {
  console.log(`=== ATS-210 no-auto-commit: ${label} ===`);
  console.log(`scan dir : ${SERVER}`);
  for (const f of findings) console.log(`  DEFECT  ${f}`);
  console.log(`findings : ${findings.length}`);
  return findings.length === 0;
}

const injectIdx = process.argv.indexOf('--inject');
if (injectIdx >= 0) {
  // Negative control: build a temp tree, inject a spawn('git',['commit',...])
  // into the named server file, and require the guard to flag it.
  const target = process.argv[injectIdx + 1];
  if (!target) { console.error('--inject needs a file path'); process.exit(2); }
  const abs = path.isAbsolute(target) ? target : path.join(ROOT, target);
  if (!fs.existsSync(abs)) { console.error(`not found: ${abs}`); process.exit(2); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats210-inject-'));
  const tmpServer = path.join(tmp, 'server');
  fs.cpSync(SERVER, tmpServer, { recursive: true });
  const dst = path.join(tmpServer, path.basename(abs));
  const injected = "spawn('git', ['commit', '-m', 'x']);\n" + fs.readFileSync(abs, 'utf8');
  fs.writeFileSync(dst, injected);
  const clean = report('negative control (injected)', scan(tmpServer));
  fs.rmSync(tmp, { recursive: true, force: true });
  if (clean) {
    console.log('RESULT: DEFECT -- the guard FAILED to catch an injected git commit');
    process.exit(1);
  }
  console.log('RESULT: OK -- injected git commit was caught (negative control passed)');
  process.exit(0);
}

const clean = report('shipped tree', scan(SERVER));
if (!clean) {
  console.log('RESULT: DEFECT -- a git write command exists in the server');
  process.exit(1);
}
console.log('RESULT: OK -- no git write command in the server');
