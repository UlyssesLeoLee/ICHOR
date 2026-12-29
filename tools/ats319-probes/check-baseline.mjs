#!/usr/bin/env node
/**
 * ATS-319: verify that the v0.3.0 baseline document's cited entities, APIs,
 * test IDs and evidence rules are traceable to real files and real state.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DOC = path.join(ROOT, 'docs', '80-ATS319-V030-BASELINE.md');
const OUT = path.join(ROOT, 'docs', 'evidence', 'ATS-319');
const doc = fs.readFileSync(DOC, 'utf8');

const checks = [];
const check = (id, ok, detail) => {
  checks.push({ id, ok: !!ok, detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${id}: ${detail}`);
};

const refs = [...doc.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
const paths = [...new Set(refs.filter((s) => /^(docs|server|tools|tests|examples|src-tauri|apps)\/[\w./-]+$/.test(s) && !s.includes('*')))];
const missingPaths = paths.filter((p) => !fs.existsSync(path.join(ROOT, p)));
check('TRACE-PATHS', paths.length >= 30 && missingPaths.length === 0,
  `cited paths=${paths.length}, missing=${missingPaths.length}${missingPaths.length ? ': ' + missingPaths.join(', ') : ''}`);

const apiRefs = [...new Set(refs.filter((s) => s.startsWith('/api/')))];
const walkMjs = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
  const p = path.join(dir, d.name);
  return d.isDirectory() ? walkMjs(p) : (d.name.endsWith('.mjs') ? [p] : []);
});
const serverSrc = walkMjs(path.join(ROOT, 'server')).map((p) => fs.readFileSync(p, 'utf8')).join('\n');
const missingApis = apiRefs.filter((a) => {
  if (a.includes('{')) return !serverSrc.includes(a.split('{')[0]);
  // /api/engines/contract is assembled from FAMILY + rest in engines/handler.mjs
  if (a === '/api/engines/contract') {
    return !(serverSrc.includes("const FAMILY = '/api/engines'") && serverSrc.includes("rest === 'contract'"));
  }
  // /api/source/review is a project action parameter in server/index.mjs
  if (a === '/api/source/review') return !serverSrc.includes("action==='source/review'");
  return !serverSrc.includes(a);
});
check('TRACE-APIS', apiRefs.length >= 4 && missingApis.length === 0,
  `cited APIs=${apiRefs.length}, missing=${missingApis.length}${missingApis.length ? ': ' + missingApis.join(', ') : ''}`);

const evidences = [...new Set(refs.filter((s) => s.startsWith('docs/evidence/') && s.endsWith('.json')))];
const missingEvidence = evidences.filter((p) => !fs.existsSync(path.join(ROOT, p)));
const badEvidence = [];
for (const p of evidences) {
  const full = path.join(ROOT, p);
  if (!fs.existsSync(full)) continue;
  try {
    const j = JSON.parse(fs.readFileSync(full, 'utf8'));
    if (j.failed > 0 || j.passed === false) badEvidence.push(`${p}(failed=${j.failed})`);
  } catch { badEvidence.push(`${p}(invalid-json)`); }
}
check('TRACE-EVIDENCE', evidences.length >= 5 && missingEvidence.length === 0 && badEvidence.length === 0,
  `cited evidence=${evidences.length}, missing=${missingEvidence.length}, non-green=${badEvidence.length}${badEvidence.length ? ': ' + badEvidence.join(', ') : ''}`);

const matrix = fs.readFileSync(path.join(ROOT, 'docs/09-ST-TEST-DESIGN.md'), 'utf8');
const st = [...matrix.matchAll(/^\|ST-(\d{3})\|[^\n]*\|(PASS|PENDING)\|\s*$/gm)]
  .filter((m) => Number(m[1]) <= 24);
const passed = st.filter((m) => m[2] === 'PASS').map((m) => Number(m[1]));
const pending = st.filter((m) => m[2] === 'PENDING').map((m) => Number(m[1]));
check('TRACE-ST-MATRIX', st.length === 24 && passed.length === 21 && pending.join(',') === '13,14,20'
  && doc.includes('21/24 PASS'),
  `ST rows=${st.length}, PASS=${passed.length}, PENDING=${pending.join(',')}`);

const selfTest = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/SELF-TEST/triage.json'), 'utf8'));
check('TRACE-SELF-SUITE', selfTest?.counts?.failed === 0 && selfTest?.counts?.passed >= 3000
  && selfTest?.failedTasks?.length === 0,
  `self-test counts=${JSON.stringify(selfTest?.counts)}, failedTasks=${selfTest?.failedTasks?.length}`);

const passedCount = checks.filter((c) => c.ok).length;
const failed = checks.length - passedCount;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'check-baseline.json'), JSON.stringify({
  contract: 'ai-test-studio/ats319-baseline-traceability/1',
  head: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim(),
  doc: 'docs/80-ATS319-V030-BASELINE.md', checks, passed: passedCount, failed,
  at: new Date().toISOString(),
}, null, 2) + '\n', 'utf8');
console.log(`RESULT: ${passedCount} passed / ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
