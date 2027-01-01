#!/usr/bin/env node
/**
 * READ-ONLY discovery of end-to-end test assets in external local projects.
 *
 * Writes ONLY inside ICHOR (default docs/evidence/EXTERNAL-E2E/). Never creates,
 * edits, moves, deletes or executes a file in any discovered project.
 *
 * Usage:
 *   node tools/external-e2e/discover.mjs
 *   node tools/external-e2e/discover.mjs --roots=F:/ --out-dir=docs/evidence/EXTERNAL-E2E
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXTERNAL_E2E_CONTRACT, CATALOG_VERSION,
  externalProjectUid, externalCaseUid, classifyCopyKind,
  frameworkFromConfig, classifyFramework, frameworkForFile, isExecutableE2eFile,
  commandTemplate, priorityOf, toTmsCasesCsv, catalogDigest, sha256,
} from '../../server/external-e2e/catalog.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DEFAULT_ROOTS = ['F:/', 'C:/Users/leo19/Documents', 'C:/Users/leo19/WorkBuddy'];
const DEFAULT_OUT = 'docs/evidence/EXTERNAL-E2E';
const MAX_DEPTH = 8;
const MAX_FILES_PER_TREE = 60000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** Known container directories whose REAL project roots live one level deeper. */
const CONTAINER_PROJECT_ROOTS = Object.freeze({
  'F:/hermes': ['F:/hermes/hermes-agent'],
});
/** Container directories that hold only historical gate snapshots, not an independent project. */
const CONTAINER_EXCLUSIONS = Object.freeze({
  'F:/pime-gate': 'historical gate snapshots (m1..m5); not an independent project',
});

const SKIP_TOP = new Set([
  '$RECYCLE.BIN', 'System Volume Information', 'Config.Msi', 'Program Files',
  'PostgreSQL', 'OneDrive', 'OneDriveTemp', 'WSL', 'DevCache', 'ClaudeTemp',
  'Temp', 'Users', 'E清理', '.ladon', '.NEMA', 'CloudMusic', 'TencentDocs',
  'ICHOR', 'ICHOR-wt', 'AppData',
]);
const SKIP_DIR = new Set([
  'node_modules', 'target', 'dist', 'build', '.git', 'venv', '.venv', '__pycache__',
  'AppData', 'test-results', 'playwright-report', 'coverage', 'bin', 'obj',
  '.next', '.nuxt', '.cache', 'vendor', '.ladon', '.workbuddy', '.gradle', '.idea',
  '.vscode', '.tox', '.mypy_cache', '.pytest_cache', 'out', 'release', 'debug',
  '.claude', 'tmp', '_output', 'artifacts', 'screenshots', 'logs', 'log',
  'p20_run', 'p19_shard_sandbox', 'mutation',
]);

function flagsOf(argv) {
  const out = {};
  for (const a of argv) {
    const m = a.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (m) out[m[1]] = m[2] ?? true;
  }
  return out;
}

function relOf(root, full) {
  return path.relative(root, full).split(path.sep).join('/');
}

function scanTree(root) {
  const configs = [], files = [], markers = new Set(), rootMarkers = new Set();
  let scanned = 0;
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop();
    if (depth > MAX_DEPTH || scanned >= MAX_FILES_PER_TREE) continue;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { continue; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      if (SKIP_DIR.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH) stack.push({ dir: full, depth: depth + 1 });
      } else if (e.isFile()) {
        scanned++;
        if (scanned > MAX_FILES_PER_TREE) break;
        const rel = relOf(root, full);
        if (['package.json', 'Cargo.toml', 'pyproject.toml'].includes(e.name)) markers.add(e.name);
        if (depth === 0 && (['package.json', 'Cargo.toml', 'pyproject.toml'].includes(e.name) || frameworkFromConfig(e.name))) {
          rootMarkers.add(e.name);
        }
        const fw = frameworkFromConfig(e.name);
        if (fw || /^(cargo\.toml|package\.json|pyproject\.toml)$/.test(e.name)) configs.push(rel);
        if (isExecutableE2eFile(rel)) files.push(rel);
      }
    }
  }
  return { configs, files, markers, rootMarkers, scanned };
}

function digestFile(full) {
  const st = fs.statSync(full);
  if (st.size > MAX_FILE_BYTES) return null;
  return { sha256: sha256(fs.readFileSync(full, 'utf8')), sizeBytes: st.size, mtimeMs: Math.round(st.mtimeMs) };
}

function main() {
  const f = flagsOf(process.argv.slice(2));
  const roots = (f.roots || DEFAULT_ROOTS.join(',')).split(',').map(x => x.trim()).filter(Boolean);
  const outDir = path.resolve(ROOT, f['out-dir'] || DEFAULT_OUT);
  fs.mkdirSync(outDir, { recursive: true });

  const projects = [], excluded = [], containerRedirects = [], targets = [];
  for (const base of roots) {
    if (!fs.existsSync(base)) continue;
    for (const name of fs.readdirSync(base).sort()) {
      if (SKIP_TOP.has(name) || name.startsWith('.')) continue;
      const top = path.join(base, name);
      let st;
      try { st = fs.statSync(top); } catch { continue; }
      if (!st.isDirectory()) continue;
      const topNorm = top.split(path.sep).join('/');
      if (CONTAINER_EXCLUSIONS[topNorm]) {
        excluded.push({
          root: topNorm, name, copyKind: 'snapshot', e2eCandidates: 0,
          reason: CONTAINER_EXCLUSIONS[topNorm],
        });
        continue;
      }
      const redirect = CONTAINER_PROJECT_ROOTS[topNorm];
      if (redirect) {
        containerRedirects.push({ container: topNorm, projectRoots: redirect, reason: 'container directory; scan real project roots only' });
        for (const r of redirect) {
          const p = path.resolve(r);
          if (fs.existsSync(p)) targets.push({ root: p, name: path.basename(p), redirectedFrom: topNorm });
        }
        continue;
      }
      targets.push({ root: top, name, redirectedFrom: null });
    }
  }
  for (const t of targets) {
    const { root, name, redirectedFrom } = t;
    const copyKind = classifyCopyKind(root);
    const scanned = scanTree(root);
    const hasCargoToml = scanned.markers.has('Cargo.toml');
    const framework = classifyFramework({
      files: scanned.files, configs: scanned.configs, hasCargoToml,
    });
    const e2eFiles = [];
    for (const rel of scanned.files.sort()) {
      const d = digestFile(path.join(root, rel));
      if (!d) continue;
      const fileFramework = frameworkForFile(rel, { configs: scanned.configs, hasCargoToml });
      e2eFiles.push({
        caseUid: externalCaseUid(root, rel),
        relPath: rel,
        framework: fileFramework,
        sha256: d.sha256,
        sizeBytes: d.sizeBytes,
        mtimeMs: d.mtimeMs,
        command: commandTemplate({
          framework: fileFramework, root: root.split(path.sep).join('/'), relPath: rel, configs: scanned.configs,
        }),
        priority: priorityOf({ framework: fileFramework, relPath: rel }),
      });
    }
    // Only primary projects with at least one executable E2E script enter the catalog.
    if (copyKind !== 'primary' || e2eFiles.length === 0) {
      excluded.push({
        root: root.split(path.sep).join('/'),
        name,
        copyKind,
        e2eCandidates: e2eFiles.length,
        reason: copyKind !== 'primary' ? `excluded duplicate: ${copyKind}` : 'no executable E2E files',
      });
      continue;
    }
    const uid = externalProjectUid(root);
    projects.push({
      uid,
      name,
      root: root.split(path.sep).join('/'),
      redirectedFrom,
      copyKind,
      framework,
      markers: [...scanned.markers].sort(),
      configs: scanned.configs.sort(),
      filesScanned: scanned.scanned,
      e2eFiles,
      nativePlaywrightRoot: scanned.rootMarkers.has('package.json')
        && [...scanned.rootMarkers].some(x => /^playwright\.config\.[cm]?[jt]s$/.test(x)),
    });
  }
  projects.sort((a, b) => a.root.localeCompare(b.root));
  const catalog = {
    contract: EXTERNAL_E2E_CONTRACT,
    version: CATALOG_VERSION,
    roots,
    projects,
    excluded,
    containerRedirects,
    honestyBoundary: 'READ-ONLY 元数据登记；未执行任何外部项目代码，未修改任何外部文件；executionStatus=NOT_EXECUTED，readOnly=true，evidenceEligible=false，realNameSignatures=0。',
  };
  catalog.digest = catalogDigest(catalog);
  fs.writeFileSync(path.join(outDir, 'discovery.json'), JSON.stringify(catalog, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(outDir, 'cases.csv'), toTmsCasesCsv(catalog), 'utf8');

  const totalCases = projects.reduce((a, p) => a + p.e2eFiles.length, 0);
  const byFw = {};
  for (const p of projects) for (const f of p.e2eFiles) byFw[f.framework] = (byFw[f.framework] || 0) + 1;
  const lines = [
    '# 本机外部项目端到端测试只读发现清单',
    '',
    `- 契约：\`${EXTERNAL_E2E_CONTRACT}\` · 目录册 SHA-256：\`${catalog.digest}\``,
    `- 扫描根：${roots.map(r => '`' + r + '`').join('、')}`,
    `- 纳管真实独立项目：**${projects.length}**，可执行 E2E 用例：**${totalCases}**，排除副本/快照/无 E2E 目录：**${excluded.length}**`,
    `- 框架分布：${Object.entries(byFw).sort().map(([k, v]) => `${k}=${v}`).join(' · ')}`,
    `- 诚实边界：${catalog.honestyBoundary}`,
    '',
    '## 纳管项目明细',
    '',
    '| 项目 | 根目录 | 框架 | E2E 用例 | 原生 Playwright 根 | 配置数 | 扫描文件数 |',
    '|---|---|---|---:|---|---:|---:|',
    ...projects.map(p => `| ${p.name} | \`${p.root}\` | ${p.framework} | ${p.e2eFiles.length} | ${p.nativePlaywrightRoot ? '是' : '否'} | ${p.configs.length} | ${p.filesScanned} |`),
    '',
    ...(containerRedirects.length ? [
      '## 容器目录重定向（只扫真实项目根）',
      '',
      '| 容器目录 | 真实项目根 | 说明 |',
      '|---|---|---|',
      ...containerRedirects.map(c => `| \`${c.container}\` | ${c.projectRoots.map(r => '`' + r + '`').join('、')} | ${c.reason} |`),
      '',
    ] : []),
    '## 排除明细（副本 / 工作树 / 历史快照 / 无 E2E）',
    '',
    '| 目录 | 分类 | 候选数 | 原因 |',
    '|---|---|---:|---|',
    ...excluded.map(e => `| \`${e.root}\` | ${e.copyKind} | ${e.e2eCandidates} | ${e.reason} |`),
    '',
  ];
  fs.writeFileSync(path.join(outDir, 'discovery.md'), lines.join('\n'), 'utf8');
  console.log(`[external-e2e] projects=${projects.length} cases=${totalCases} excluded=${excluded.length} digest=${catalog.digest.slice(0, 12)}`);
  console.log(`[external-e2e] frameworks=${JSON.stringify(byFw)}`);
  console.log(`[external-e2e] out=${path.relative(ROOT, outDir).split(path.sep).join('/')}`);
}

main();
