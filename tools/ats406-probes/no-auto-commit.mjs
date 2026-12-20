#!/usr/bin/env node
/**
 * ATS-406 静态守护：证明 server/ai/worktree/** 里没有自动 git commit/push 路径。
 *
 * Usage:
 *   node tools/ats406-probes/no-auto-commit.mjs                # 正控：OK -> exit 0
 *   node tools/ats406-probes/no-auto-commit.mjs --inject       # 负控：DEFECT -> exit 1
 *   node tools/ats406-probes/no-auto-commit.mjs --scan <dir>   # 扫描指定目录副本
 *
 * 判据：所有 spawn/exec 调用中，第一参数必须是字面量 'git'；argv 必须是
 * 白名单子命令（rev-parse / status / cat-file / worktree list|add|remove）。
 * runGit() 的唯一入口带 `ALLOWED-GIT:` 标记（argv 含 spread，无法字面解析），
 * 但即便带标记，字面 argv 里出现 commit/push/tag/reset/rebase/merge 或未挂在
 * worktree 下的 add 也一律 DEFECT。--inject 把 `git commit` 注入临时副本，
 * 守护必须变红——这是负控，不是实现路径。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_SCAN = path.join(ROOT, 'server', 'ai', 'worktree');

const argv = process.argv.slice(2);
let scanDir = DEFAULT_SCAN;
let injected = false;
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--scan') scanDir = path.resolve(argv[++i]);
  else if (argv[i] === '--inject') injected = true;
  else throw new Error(`unknown option: ${argv[i]}`);
}

/** 去掉注释但保留字符串/模板字面量（argv 就藏在里面）。 */
function stripComments(source) {
  let out = '';
  let state = 'code';
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (c === '/' && next === '/') { state = 'line'; i += 1; out += '  '; continue; }
      if (c === '/' && next === '*') { state = 'block'; i += 1; out += '  '; continue; }
      if (c === "'" || c === '"' || c === '`') { state = c; }
      out += c;
    } else if (state === 'line') {
      if (c === '\n') { state = 'code'; out += c; } else out += ' ';
    } else if (state === 'block') {
      if (c === '*' && next === '/') { state = 'code'; i += 1; out += '  '; continue; }
      out += c === '\n' ? '\n' : ' ';
    } else {
      out += c;
      if (c === '\\') { out += source[++i] ?? ''; continue; }
      if (c === state) state = 'code';
    }
  }
  return out;
}

function filesIn(dir) {
  if (!fs.existsSync(dir)) throw new Error(`scan directory does not exist: ${dir}`);
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesIn(p);
    return entry.isFile() && p.endsWith('.mjs') ? [p] : [];
  });
}

const FORBIDDEN = new Set(['commit', 'push', 'tag', 'reset', 'rebase', 'merge', 'cherry-pick', 'stash', 'clean']);
const READ_ONLY = new Set(['rev-parse', 'status', 'cat-file', 'diff', 'log', 'show']);
const WORKTREE_OPS = new Set(['list', 'add', 'remove']);

function literals(argvSource) {
  const tokens = [];
  const re = /(['"`])((?:(?!\1)[\s\S])*)\1/g;
  let m;
  while ((m = re.exec(argvSource))) tokens.push(m[2]);
  return tokens;
}

function hasMarker(source, index) {
  const before = source.slice(0, index);
  const lines = before.split('\n').slice(-4).join('\n');
  return lines.includes('ALLOWED-GIT:');
}

/** 返回违规描述数组（空数组 = OK）。 */
function defectsIn(file) {
  const original = fs.readFileSync(file, 'utf8');
  const source = stripComments(original);
  const defects = [];
  const arrayCall = /\b(?:spawnSync|spawn|execFileSync|execFile|exec)\s*\(\s*(['"`])git\1\s*,\s*\[([\s\S]*?)\]/g;
  let m;
  while ((m = arrayCall.exec(source))) {
    const tokens = literals(m[2]);
    // '-C <repo>' 是全局参数，跳过其路径值；其余选项不计入子命令。
    const commands = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token === '-C' || token === '-c') { i += 1; continue; }
      if (token.startsWith('-')) continue;
      commands.push(token);
    }
    const bad = commands.find((t, i) => {
      if (FORBIDDEN.has(t)) return true;
      if (t === 'add' && commands[0] !== 'worktree') return true;
      if (i === 0 && !READ_ONLY.has(t) && t !== 'worktree') return true;
      if (i === 1 && commands[0] === 'worktree' && !WORKTREE_OPS.has(t)) return true;
      return false;
    });
    if (bad) {
      defects.push(`${path.basename(file)}: forbidden git subcommand '${bad}' in [${commands.join(' ')}]`);
    } else if (commands.length && !hasMarker(source, m.index) && commands[0] === 'worktree'
      && commands.length < 2) {
      defects.push(`${path.basename(file)}: incomplete worktree invocation [${commands.join(' ')}]`);
    }
  }
  // exec('git commit ...') 字符串形式（无 argv 数组）也必须被抓到。
  const stringCall = /\b(?:execSync|exec)\s*\(\s*(['"`])git\s+([^'"`\n]*)\1/g;
  while ((m = stringCall.exec(source))) {
    const sub = m[2].trim().split(/\s+/)[0];
    if (!READ_ONLY.has(sub) && !(sub === 'worktree' && WORKTREE_OPS.has(m[2].trim().split(/\s+/)[1]))) {
      defects.push(`${path.basename(file)}: forbidden git string invocation 'git ${m[2].trim()}'`);
    }
  }
  return defects;
}

let target = scanDir;
let cleanup = () => {};
if (injected) {
  target = fs.mkdtempSync(path.join(os.tmpdir(), 'ats406-inject-'));
  fs.cpSync(scanDir, target, { recursive: true });
  const injectedFile = path.join(target, 'candidate.mjs');
  fs.appendFileSync(injectedFile,
    "\n// NEGATIVE CONTROL ONLY -- injected write path, never present in the repository\n"
    + "const injectedWrite = spawnSync('git', ['commit', '-m', 'injected by ATS-406 guard negative control']);\n",
    'utf8');
  cleanup = () => fs.rmSync(target, { recursive: true, force: true });
  console.log(`INJECT: appended a git commit call to the temp copy: ${path.basename(injectedFile)}`);
}

console.log('=== ATS-406 static guard: no automatic git commit/push ===');
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch}`);
console.log(`scan dir  : ${injected ? '<temp copy of server/ai/worktree>' : 'server/ai/worktree'}`);

const defects = filesIn(target).flatMap(defectsIn);
for (const defect of defects) console.log(`DEFECT: ${defect}`);
if (defects.length) console.log(`RESULT: DEFECT (${defects.length})`);
else console.log('RESULT: OK -- no git staging/commit/push/tag path found');
cleanup();
process.exitCode = defects.length ? 1 : 0;
