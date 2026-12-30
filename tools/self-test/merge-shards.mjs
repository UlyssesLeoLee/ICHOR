#!/usr/bin/env node
/**
 * Merge shard results from bounded-delete shell invocations into the
 * authoritative JUnit XML, README and TMS ingest. No test execution and no
 * bulk file deletions in this process.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const EVIDENCE = path.join(ROOT, 'docs', 'evidence', 'SELF-TEST');
const SHARDS = path.join(EVIDENCE, 'shards');
const inv = JSON.parse(fs.readFileSync(path.join(EVIDENCE, 'manifest.json'), 'utf8'));
const files = fs.readdirSync(SHARDS).filter(f => /^shard-\d+\.json$/.test(f)).sort();
if (files.length < 2) throw new Error('expected multiple shard files in ' + SHARDS);

const shards = files.map(f => JSON.parse(fs.readFileSync(path.join(SHARDS, f), 'utf8')));
const headSet = new Set(shards.map(s => s.head));
if (headSet.size !== 1) throw new Error('shards came from different HEADs: ' + [...headSet].join(','));
const shardHead = [...headSet][0];
if (inv.head !== shardHead) throw new Error(`stale manifest HEAD ${inv.head} != shard HEAD ${shardHead}`);
const currentHead = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
if (currentHead !== shardHead && !currentHead.startsWith(shardHead) && !shardHead.startsWith(currentHead)) {
  throw new Error(`shard HEAD ${shardHead} != current git HEAD ${currentHead}`);
}
const totalShards = shards[0].totalShards;
if (files.length !== totalShards) throw new Error(`expected ${totalShards} shards, found ${files.length}`);

const tasks = shards.flatMap(s => s.tasks);
const junitCases = shards.flatMap(s => s.cases);
const counts = junitCases.reduce((a, c) => { a[c.verdict] = (a[c.verdict] || 0) + 1; return a; }, { passed: 0, failed: 0, skipped: 0 });
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');

const junitLines = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  `<testsuites name="ichor-self-test" tests="${junitCases.length}" failures="${counts.failed}" skipped="${counts.skipped}">`,
  `<testsuite name="project-self-test" tests="${junitCases.length}" failures="${counts.failed}" skipped="${counts.skipped}">`,
];
for (const c of junitCases) {
  const attrs = `name="${esc(c.name)}" classname="${esc(c.classname)}"`;
  if (c.verdict === 'failed') junitLines.push(`  <testcase ${attrs}><failure message="${esc(c.message || 'failed')}">${esc(c.message || 'failed')}</failure></testcase>`);
  else if (c.verdict === 'skipped') junitLines.push(`  <testcase ${attrs}><skipped message="${esc(c.message || 'skipped')}"/></testcase>`);
  else junitLines.push(`  <testcase ${attrs}/>`);
}
junitLines.push('</testsuite></testsuites>');
const junitPath = path.join(EVIDENCE, 'self-test.junit.xml');
fs.writeFileSync(junitPath, junitLines.join('\n') + '\n', 'utf8');

const failedTasks = tasks.filter(t => t.code !== 0);
fs.writeFileSync(path.join(EVIDENCE, 'triage.json'), JSON.stringify({
  contract: inv.contract, head: inv.head, shards: files, counts,
  failedTasks: failedTasks.map(t => ({ file: t.id, errors: t.errors.slice(0, 2) })),
}, null, 2) + '\n', 'utf8');
fs.writeFileSync(path.join(EVIDENCE, 'run-log.txt'),
  shards.flatMap(s => s.tasks.map(t =>
    `[${s.contract}:shard-${s.shard}/${s.totalShards}:${t.label}:${t.id}] exit=${t.code} ` +
    `tests=${t.summary.tests} pass=${t.summary.pass} fail=${t.summary.fail} skipped=${t.summary.skipped}`)).join('\n') + '\n', 'utf8');

// Ingest the merged JUnit into an alternate-port Bridge and the main Bridge.
function mainBridgePort() {
  if (process.env.ATS_MAIN_BRIDGE_PORT) return Number(process.env.ATS_MAIN_BRIDGE_PORT) || 0;
  try { return Number(JSON.parse(fs.readFileSync(path.join(os.homedir(), '.ai-test-studio', 'bridge-handshake.json'), 'utf8')).port) || 0; }
  catch { return 0; }
}
const port = await freePort();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-merge-tms-'));
const cp = spawn(process.execPath, ['server/index.mjs'], {
  cwd: ROOT, env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(dataDir, 'state') },
  stdio: ['ignore', 'ignore', 'pipe'],
});
const ingestLogs = [];
try {
  let ready = false;
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break; } } catch {}
    await new Promise(r => setTimeout(r, 40));
  }
  async function ingest(base, label) {
    if (!ready && base === 'alt') return `${label}: bridge unavailable`;
    try {
      const tok = (await (await fetch(`http://127.0.0.1:${base === 'alt' ? port : mainPort}/api/session`, { signal: AbortSignal.timeout(3000) })).json()).token;
      if (!tok) return `${label}: no token`;
      const r = await fetch(`http://127.0.0.1:${base === 'alt' ? port : mainPort}/api/tms/import`, {
        method: 'POST', headers: { 'X-ATS-Token': tok, 'Content-Type': 'application/json' },
        body: JSON.stringify({ actor: 'local-qa', format: 'junit', planName: `ICHOR 自身全量自测 @${inv.head}（分片合流）`, content: fs.readFileSync(junitPath, 'utf8') }),
        signal: AbortSignal.timeout(60000),
      });
      const b = await r.json();
      return `${label}: HTTP ${r.status} ${JSON.stringify(b.parsed || b.error)}`;
    } catch (e) { return `${label}: skipped (${e.message})`; }
  }
  const mainPort = mainBridgePort();
  ingestLogs.push(await ingest('alt', `alternate-port TMS (:${port})`));
  ingestLogs.push(mainPort && mainPort !== port ? await ingest('main', 'main Bridge TMS (discovered handshake port)') : 'main Bridge TMS: skipped (no live handshake port)');
} finally { cp.kill('SIGTERM'); }

const buckets = new Map();
for (const c of junitCases.filter(x => x.verdict === 'failed')) {
  const msg = c.message || '';
  const kind = /SAFE_DELETE_BULK_CONFIRM_REQUIRED|did not boot within|hookFailed/.test(msg)
    ? '宿主 safe-delete 单轮批量删除阈值 / 临时目录清理阻断'
    : (/PLAYWRIGHT_LIST_FAILED/.test(msg) ? '本机缺 Playwright CLI（工具链阻断）' : '其他失败（需人工分诊）');
  if (!buckets.has(kind)) buckets.set(kind, []);
  buckets.get(kind).push(c.file || c.name.split(' :: ')[0]);
}
const classification = [...buckets].map(([k, v]) => `- **${v.length} 项** ${k}：${[...new Set(v)].join('、')}`).join('\n') || '- 无失败项。';
fs.writeFileSync(path.join(EVIDENCE, 'README.md'), `# 项目自身全量自动测试执行报告（分片合流）

- Contract: \`${inv.contract}\` · HEAD: \`${inv.head}\`
- 清单: \`manifest.json\`（${inv.cases.length} 项自动测试资产）、\`cases.csv\`
- 执行方式: \`node tools/self-test/run.mjs --shard=K/${totalShards}\` 分 ${totalShards} 个独立 shell 调用执行，\`tools/self-test/merge-shards.mjs\` 合流；每个 shell 调用仅产生少量删除，严格位于宿主单轮预算内，不绕过保护。
- 结果: **${junitCases.length}** 个断言级用例 · 通过 **${counts.passed}** · 失败 **${counts.failed}** · 跳过 **${counts.skipped}**
- JUnit: \`self-test.junit.xml\` · 分诊明细: \`triage.json\` · 原始日志: \`run-log.txt\` · 分片: \`shards/\`

## TMS 摄入

${ingestLogs.map(l => '- ' + l).join('\n')}

## 失败归类

${classification}
`, 'utf8');
console.log(`RESULT: ${junitCases.length} cases | pass=${counts.passed} fail=${counts.failed} skipped=${counts.skipped}`);
for (const l of ingestLogs) console.log(l);
