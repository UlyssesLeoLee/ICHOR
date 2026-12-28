#!/usr/bin/env node
/**
 * ATS-415 静态守护：证明 server/ai/isolation/** 无本地执行 / 写操作路径。
 *
 * Usage:
 *   node tools/ats415-probes/no-local-exec.mjs              # 正控：POSITIVE_EXIT 0 -> exit 0
 *   node tools/ats415-probes/no-local-exec.mjs --inject     # 负控：INJECT_EXIT 1 -> exit 1
 *   node tools/ats415-probes/no-local-exec.mjs --scan <dir> # 扫描指定目录副本
 *
 * 判据：核心源码（去注释后）不得出现 fs.writeFile / git commit / git push /
 * execSync / spawn 等写与进程调用，也不得导入 node:fs / node:child_process / 网络模块。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_SCAN = path.join(ROOT, 'server', 'ai', 'isolation');

const argv = process.argv.slice(2);
let scanDir = DEFAULT_SCAN;
let injected = false;
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--scan') scanDir = path.resolve(argv[++i]);
  else if (argv[i] === '--inject') injected = true;
  else throw new Error(`unknown option: ${argv[i]}`);
}

/** 去掉注释但保留字符串/模板字面量（违禁调用就藏在里面）。 */
function stripComments(source) {
  let out = '';
  let state = 'code';
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (c === '/' && next === '/') { state = 'line'; i += 1; out += '  '; continue; }
      if (c === '/' && next === '*') { state = 'block'; i += 1; out += '  '; continue; }
      if (c === "'" || c === '"' || c === '`') state = c;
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

const FORBIDDEN = [
  ['process-spawn', /(?<!\.)\b(?:execSync|execFileSync|execFile|exec|spawnSync|spawn)\s*\(/],
  ['child-process-import', /\bfrom\s+['"](?:node:)?child_process['"]|\brequire\s*\(\s*['"](?:node:)?child_process['"]/],
  ['fs-import', /\bfrom\s+['"](?:node:)?fs(?:\/promises)?['"]|\brequire\s*\(\s*['"](?:node:)?fs(?:\/promises)?['"]/],
  ['fs-write', /\bfs\s*\.\s*(?:writeFile|writeFileSync|appendFile|appendFileSync|mkdir|mkdirSync|rm|rmSync|unlink|unlinkSync|copyFile|copyFileSync|open|openSync|createWriteStream|promises)\b/],
  ['git-write', /\bgit\s+(?:commit|push|add|merge|tag|reset|rebase|checkout)\b/i],
  ['network-import', /\bfrom\s+['"](?:node:)?(?:net|http|https|dgram|tls)['"]|\brequire\s*\(\s*['"](?:node:)?(?:net|http|https|dgram|tls)['"]/],
];

function defectsIn(file) {
  const source = stripComments(fs.readFileSync(file, 'utf8'));
  const defects = [];
  for (const [rule, re] of FORBIDDEN) {
    const m = re.exec(source);
    if (m) defects.push(`${path.basename(file)}: ${rule} -> ${m[0].trim()}`);
  }
  return defects;
}

let target = scanDir;
let cleanup = () => {};
if (injected) {
  target = fs.mkdtempSync(path.join(os.tmpdir(), 'ats415-inject-'));
  fs.cpSync(scanDir, target, { recursive: true });
  const injectedFile = path.join(target, 'handler.mjs');
  fs.appendFileSync(injectedFile,
    "\n// NEGATIVE CONTROL ONLY -- injected local execution and write path\n"
    + "import { execSync } from 'node:child_process';\n"
    + "execSync('git commit -m injected by ATS-415 guard negative control');\n"
    + "import fs from 'node:fs';\n"
    + "fs.writeFileSync('local-artifact.txt', 'forbidden');\n",
    'utf8');
  cleanup = () => fs.rmSync(target, { recursive: true, force: true });
  console.log(`INJECT: appended forbidden local execution + write calls to the temp copy: ${path.basename(injectedFile)}`);
}

console.log('=== ATS-415 static guard: no local execution / no write operations ===');
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch}`);
console.log(`scan dir  : ${injected ? '<temp copy of server/ai/isolation>' : (scanDir === DEFAULT_SCAN ? 'server/ai/isolation' : '<--scan copy>')}`);

const files = filesIn(target);
const defects = files.flatMap(defectsIn);
for (const defect of defects) console.log(`DEFECT: ${defect}`);
if (defects.length) {
  console.log(`RESULT: DEFECT (${defects.length} across ${files.length} files)`);
  cleanup();
  console.log(injected ? 'INJECT_EXIT 1' : 'POSITIVE_EXIT 1');
  process.exitCode = 1;
} else {
  console.log(`RESULT: OK -- no local execution or write path found in ${files.length} files`);
  cleanup();
  console.log(injected ? 'INJECT_EXIT 0' : 'POSITIVE_EXIT 0');
  process.exitCode = 0;
}
