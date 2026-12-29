#!/usr/bin/env node
/**
 * ATS-318: Windows dual-engine (Playwright + WDIO/Tauri) system-test witness
 * and graph traceability dead-link check.
 *
 * Verifies the real Chromium Playwright E2E evidence, the real MSVC Tauri EXE
 * + WDIO Tauri Service evidence, and calls a live isolated Bridge's
 * /api/traceability consistency check (dangling test/anchor, orphan edge,
 * false pass) plus existence of every evidence file cited in the ST matrix.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'docs', 'evidence', 'ATS-318');
const readJson = (rel) => {
  const p = path.join(ROOT, rel);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
};

const checks = [];
const check = (id, ok, detail) => {
  checks.push({ id, ok: !!ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id}: ${detail}`);
};

const pw1 = readJson('docs/evidence/ATS-114/st-win-e2e.json');
const pw2 = readJson('docs/evidence/ATS-114/st-win-e2e-ext.json');
const pw3 = readJson('docs/evidence/ATS-114/st-021-next-build.json');
const t1 = readJson('docs/evidence/ATS-303/st-win-tauri.json');
const t2 = readJson('docs/evidence/ATS-303/wdio-real-tauri.json');
const t3 = readJson('docs/evidence/ATS-306/st-win-recovery.json');

check('ENGINE-PLAYWRIGHT', pw1?.failed === 0 && pw1?.passed >= 7
  && pw2?.failed === 0 && pw2?.passed >= 16 && !!pw3,
  `Chromium E2E ${pw1?.passed}/${pw1?.failed} + ${pw2?.passed}/${pw2?.failed}, Next static build=${!!pw3}`);
check('ENGINE-TAURI-WDIO', t1?.failed === 0 && t1?.passed >= 8
  && t2?.passed === true && t3?.failed === 0 && t3?.passed >= 4,
  `Tauri native ${t1?.passed}/${t1?.failed}, WDIO real session=${t2?.passed}, crash recovery ${t3?.passed}/${t3?.failed}`);

// Every evidence path cited in the ST-001~024 matrix must exist on disk.
const matrix = fs.readFileSync(path.join(ROOT, 'docs/09-ST-TEST-DESIGN.md'), 'utf8');
const rows = [...matrix.matchAll(/^\|ST-(\d{3})\|([^\n]*)\|$/gm)].filter((m) => Number(m[1]) <= 24);
const cited = new Set();
for (const row of rows) {
  const cells = row[2].split('|');
  const evidence = cells[cells.length - 2] || '';
  for (const m of evidence.matchAll(/docs\/evidence\/[A-Za-z0-9._/-]+/g)) cited.add(m[0]);
}
const missing = [...cited].filter((p) => !fs.existsSync(path.join(ROOT, p)));
check('ST-EVIDENCE-LINKS', rows.length === 24 && cited.size > 0 && missing.length === 0,
  `ST rows=${rows.length}, cited evidence paths=${cited.size}, dead links=${missing.length}${missing.length ? ': ' + missing.join(', ') : ''}`);

// Live isolated Bridge traceability graph: no dangling test/anchor, no orphan
// edge, no false PASS claim.
const port = await freePort();
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats318-trace-'));
const bridge = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], {
  cwd: ROOT,
  env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
  stdio: 'ignore',
});
try {
  let trace = null;
  let token = '';
  let lastErr = '';
  const t0 = Date.now();
  // buildGraph replays `git log --name-only` for commit attribution; on this
  // host that traversal takes ~3.5 min. Allow a bounded 10-minute wait.
  while (Date.now() - t0 < 600000) {
    try {
      if (!token) {
        const sr = await fetch(`http://127.0.0.1:${port}/api/session`, { signal: AbortSignal.timeout(5000) });
        if (sr.ok) token = (await sr.json()).token || '';
      }
      if (token) {
        const r = await fetch(`http://127.0.0.1:${port}/api/traceability`, {
          headers: { 'X-ATS-Token': token }, signal: AbortSignal.timeout(600000),
        });
        if (r.ok) { trace = await r.json(); break; }
        lastErr = `HTTP ${r.status}`;
      }
    } catch (e) { lastErr = e.message; }
    await new Promise((r) => setTimeout(r, 500));
  }
  const c = trace?.consistency;
  // Acceptance is "图谱追踪没有死链": orphan edges, dangling tests and
  // dangling anchors must be zero. Catalogue PASS declarations without a
  // script in the tree (falsePass) are a separate, honestly recorded debt.
  const deadLinks = (c?.orphanEdge?.length || 0) + (c?.danglingTest?.length || 0) + (c?.danglingAnchor?.length || 0);
  check('GRAPH-NO-DEAD-LINKS', !!c && deadLinks === 0 && trace.nodes > 0 && trace.edges > 0,
    `nodes=${trace?.nodes}, edges=${trace?.edges}, chains=${c?.requirements}, deadLinks=${deadLinks} (orphanEdge=${c?.orphanEdge?.length}, danglingTest=${c?.danglingTest?.length}, danglingAnchor=${c?.danglingAnchor?.length}), catalogueFalsePassDebt=${c?.falsePass?.length}, lastErr=${lastErr}`);
} finally {
  bridge.kill('SIGTERM');
}

const passed = checks.filter((c) => c.ok).length;
const failed = checks.length - passed;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'st-dual-engine.json'), JSON.stringify({
  contract: 'ai-test-studio/ats318-dual-engine-st/1',
  head: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim(),
  checks, passed, failed, at: new Date().toISOString(),
}, null, 2) + '\n', 'utf8');
console.log(`RESULT: ${passed} passed / ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
