#!/usr/bin/env node
/**
 * Register the READ-ONLY external E2E catalog into the local ICHOR platform.
 *
 * Safety invariants:
 *   * Never opens, reads for execution, edits or moves files inside external
 *     projects; consumes only docs/evidence/EXTERNAL-E2E/discovery.json + cases.csv.
 *   * Backs up the target TMS state before the first mutation (personal-data rule).
 *   * Uses the Bridge HTTP API so the audit chain, digest checks and human-only
 *     gate stay intact. Cases land as `draft` metadata with NOT_EXECUTED.
 *   * Never triggers a test run; registration is NOT execution and NOT sign-off.
 *
 * Usage:
 *   node tools/external-e2e/register.mjs [--dry-run] [--data-dir=C:/Users/leo19/.ai-test-studio]
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';
import {
  EXTERNAL_E2E_CONTRACT, validateCatalog, catalogDigest,
} from '../../server/external-e2e/catalog.mjs';
import { GITHUB_OWNERSHIP_CONTRACT, validateGithubAllowlist } from '../../server/external-e2e/ownership.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DISCOVERY_DIR = path.join(ROOT, 'docs', 'evidence', 'EXTERNAL-E2E');
const DEFAULT_DATA_DIR = 'C:/Users/leo19/.ai-test-studio';
const BATCH_SIZE = 40;
const ACTOR = 'local-human';

function flagsOf(argv) {
  const out = {};
  for (const a of argv) {
    const m = a.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (m) out[m[1]] = m[2] ?? true;
  }
  return out;
}

async function tryBridge(baseUrl) {
  try {
    const h = await fetch(baseUrl + '/api/health', { signal: AbortSignal.timeout(1500) });
    if (!h.ok) return null;
    const s = await (await fetch(baseUrl + '/api/session', { signal: AbortSignal.timeout(1500) })).json();
    return s.token ? { baseUrl, token: s.token, owned: false } : null;
  } catch { return null; }
}

async function acquireBridge(dataDir) {
  const handshake = path.join(dataDir, 'bridge-handshake.json');
  if (fs.existsSync(handshake)) {
    try {
      const hs = JSON.parse(fs.readFileSync(handshake, 'utf8'));
      if (hs.port) {
        const live = await tryBridge(`http://127.0.0.1:${hs.port}`);
        if (live) return live;
      }
    } catch {}
  }
  const port = await freePort();
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += String(d); });
  for (let i = 0; i < 200; i++) {
    const live = await tryBridge(`http://127.0.0.1:${port}`);
    if (live) return { ...live, owned: true, child };
    if (child.exitCode !== null) break;
    await new Promise(r => setTimeout(r, 40));
  }
  child.kill('SIGTERM');
  throw new Error(`failed to start Bridge on ${port}: ${stderr.slice(-400)}`);
}

async function api(baseUrl, token, endpoint, body) {
  const r = await fetch(baseUrl + endpoint, {
    method: 'POST',
    headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const data = await r.json().catch(() => ({ error: 'NON_JSON' }));
  return { status: r.status, data };
}

function backupState(dataDir, stamp) {
  const tmsState = path.join(dataDir, 'tms', 'state.json');
  const mainState = path.join(dataDir, 'state.json');
  const backups = [];
  for (const p of [tmsState, mainState]) {
    if (!fs.existsSync(p)) continue;
    const dst = p + `.bak-ext-e2e-${stamp}`;
    fs.copyFileSync(p, dst);
    backups.push(path.relative(ROOT, dst).split(path.sep).join('/'));
  }
  return backups;
}

async function main() {
  const f = flagsOf(process.argv.slice(2));
  const dryRun = f['dry-run'] === true;
  const dataDir = path.resolve(String(f['data-dir'] || DEFAULT_DATA_DIR));
  const catalog = JSON.parse(fs.readFileSync(path.join(DISCOVERY_DIR, 'discovery.json'), 'utf8'));
  if (catalog.contract !== EXTERNAL_E2E_CONTRACT) throw new Error('catalog contract mismatch');
  if (catalog.digest !== catalogDigest(catalog)) throw new Error('catalog digest mismatch');
  if (!catalog.githubAllowlist || catalog.githubAllowlist.contract !== GITHUB_OWNERSHIP_CONTRACT) {
    throw new Error('catalog is not bound to a GitHub ownership allowlist');
  }
  const allowDoc = JSON.parse(fs.readFileSync(path.join(ROOT, catalog.githubAllowlist.path), 'utf8'));
  const allowInfo = validateGithubAllowlist(allowDoc);
  if (allowInfo.digest !== catalog.githubAllowlist.digest || allowInfo.account !== catalog.githubAllowlist.account) {
    throw new Error('GitHub ownership allowlist digest mismatch');
  }
  const stats = validateCatalog(catalog);
  const csvText = fs.readFileSync(path.join(DISCOVERY_DIR, 'cases.csv'), 'utf8');
  const csvLines = csvText.replace(/\r\n/g, '\n').trimEnd().split('\n');
  const header = csvLines[0];
  const batches = [];
  for (let i = 1; i < csvLines.length; i += BATCH_SIZE) {
    batches.push([header, ...csvLines.slice(i, i + BATCH_SIZE)].join('\r\n') + '\r\n');
  }
  if (batches.length !== Math.ceil(stats.cases / BATCH_SIZE)) {
    throw new Error('CSV row count does not match catalog');
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const report = {
    contract: 'ai-external-e2e-registration/v1',
    catalogContract: EXTERNAL_E2E_CONTRACT,
    catalogDigest: catalog.digest,
    githubAllowlist: {
      contract: GITHUB_OWNERSHIP_CONTRACT, account: allowInfo.account,
      repoCount: allowInfo.repoCount, digest: allowInfo.digest,
    },
    dataDir: dataDir.split(path.sep).join('/'),
    dryRun,
    actor: ACTOR,
    projects: stats.primaryProjects,
    cases: stats.cases,
    batches: batches.length,
    backups: [],
    archivedCases: 0,
    tmsImports: [],
    nativeProjects: [],
    errors: [],
    honestyBoundary: '仅登记 GitHub 授权仓库 ∩ 本机 git origin 的外部 E2E 元数据（draft / NOT_EXECUTED / readOnly=true / evidenceEligible=false / realNameSignatures=0）；失效旧登记按审计链归档而不物理删除；未执行任何外部项目代码；非实名人工签字、非测试 PASS 结论。',
  };

  if (!dryRun) {
    report.backups = backupState(dataDir, stamp);
    const bridge = await acquireBridge(dataDir);
    try {
      const stateBefore = await (await fetch(bridge.baseUrl + '/api/tms/state', {
        headers: { 'X-ATS-Token': bridge.token }, signal: AbortSignal.timeout(15000),
      })).json();
      const activeNewUids = new Set(catalog.projects.flatMap(p => p.e2eFiles.map(f => f.caseUid)));
      const staleUids = (stateBefore.cases || [])
        .filter(c => !c.archived && c.customFields?.registerContract === EXTERNAL_E2E_CONTRACT && !activeNewUids.has(c.uid))
        .map(c => c.uid);
      for (const uid of staleUids) {
        const r = await fetch(`${bridge.baseUrl}/api/tms/cases/${encodeURIComponent(uid)}/archive`, {
          method: 'POST',
          headers: { 'X-ATS-Token': bridge.token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ actor: ACTOR }),
          signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) report.errors.push({ step: 'tms-archive', uid, status: r.status });
        else report.archivedCases++;
      }
      for (const content of batches) {
        const r = await api(bridge.baseUrl, bridge.token, '/api/tms/import', {
          format: 'cases-csv', content, actor: ACTOR,
        });
        report.tmsImports.push({ status: r.status, imported: r.data.imported ?? 0, errors: r.data.errors?.length ?? 0, error: r.data.error });
        if (r.status !== 200 || (r.data.errors?.length ?? 0) > 0) {
          report.errors.push({ step: 'tms-import', detail: r.data.error || r.data.errors?.slice(0, 3) });
        }
      }
      for (const p of catalog.projects.filter(x => x.nativePlaywrightRoot)) {
        const r = await api(bridge.baseUrl, bridge.token, '/api/projects', { path: p.root });
        const already = r.status === 500 && String(r.data.error).includes('PROJECT_ALREADY_REGISTERED');
        report.nativeProjects.push({ name: p.name, root: p.root, status: r.status, alreadyRegistered: already });
        if (r.status !== 201 && !already) report.errors.push({ step: 'native-project', name: p.name, status: r.status, error: r.data.error });
      }
      const state = await (await fetch(bridge.baseUrl + '/api/tms/state', {
        headers: { 'X-ATS-Token': bridge.token }, signal: AbortSignal.timeout(15000),
      })).json();
      report.tmsCaseTotal = state.cases?.length ?? null;
      report.auditCheck = state.auditCheck ?? null;
    } finally {
      if (bridge.owned && bridge.child) bridge.child.kill('SIGTERM');
    }
  }

  const md = [
    '# 外部项目 E2E 平台注册报告',
    '',
    `- 目录册：\`${catalog.digest}\` · 纳管项目 **${report.projects}** · 导入用例 **${report.cases}** · 批次 **${report.batches}**`,
    `- GitHub 归属白名单：\`${report.githubAllowlist.account}\` · ${report.githubAllowlist.repoCount} 仓库 · SHA-256 \`${report.githubAllowlist.digest}\``,
    `- 数据目录：\`${report.dataDir}\` · 模式：${dryRun ? 'DRY-RUN（未写入）' : '已写入平台'} · 归档失效旧登记 **${report.archivedCases}**`,
    `- 备份：${report.backups.length ? report.backups.map(b => '`' + b + '`').join('、') : '无'}`,
    `- TMS 用例总数：${report.tmsCaseTotal ?? '—'} · 审计链：${report.auditCheck?.ok ? 'PASS' : '—'}`,
    `- 原生 Playwright 项目注册：${report.nativeProjects.length}（${report.nativeProjects.filter(x => x.status === 201).length} 新增 / ${report.nativeProjects.filter(x => x.alreadyRegistered).length} 已存在）`,
    `- 错误：${report.errors.length}`,
    `- 诚实边界：${report.honestyBoundary}`,
    '',
  ];
  fs.writeFileSync(path.join(DISCOVERY_DIR, 'registration.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(DISCOVERY_DIR, 'registration.md'), md.join('\n'), 'utf8');
  console.log(`[external-e2e-register] cases=${report.cases} batches=${report.batches} errors=${report.errors.length} dryRun=${dryRun}`);
  if (report.errors.length) {
    console.log(JSON.stringify(report.errors.slice(0, 5), null, 2));
    process.exitCode = 1;
  }
}

main().catch(e => { console.error('[external-e2e-register] FATAL:', e.message); process.exitCode = 1; });
