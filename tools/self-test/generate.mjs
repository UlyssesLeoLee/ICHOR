#!/usr/bin/env node
/**
 * ATS-SELFTEST: generate the project's own automated test inventory and the
 * consolidated self-test script.
 *
 * Input : tests/*.test.mjs, src-tauri/tests/*.rs, gate scripts.
 * Output: docs/evidence/SELF-TEST/manifest.json
 *         docs/evidence/SELF-TEST/cases.csv        (TMS cases-csv format)
 *         tests/project-self-test-suite.test.mjs   (generated aggregate script)
 *
 * Deterministic: no wall-clock timestamps in generated artefacts, so the
 * committed inventory can be checked by CHECKSUMS.sha256 and replayed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');
const EVIDENCE = path.join(ROOT, 'docs/evidence/SELF-TEST');
const GENERATED_SUITE = 'project-self-test-suite.test.mjs';

const gates = [
  { id: 'gate-ats301', file: 'tools/ats301-probes/check-ats301-gate.sh', category: 'gate', command: 'bash tools/ats301-probes/check-ats301-gate.sh' },
  { id: 'gate-dep-manifest', file: 'tools/gen_dep_manifest.mjs', category: 'gate', command: 'node tools/gen_dep_manifest.mjs --check' },
  { id: 'gate-desktop-build', file: 'tools/build_desktop_frontend.mjs', category: 'gate', command: 'node tools/build_desktop_frontend.mjs (idempotency)' },
];

function categoryOf(file) {
  if (file.includes('mutation')) return 'mutation';
  if (file.includes('bridge-it') || file.includes('-it.') || file.endsWith('-it.test.mjs')) return 'bridge-it';
  if (file.includes('-ui.')) return 'ui';
  return 'unit';
}
function atsOf(name) {
  const m = name.match(/^ats(\d+)/i);
  return m ? `ATS-${m[1]}` : (name.startsWith('tms-') ? 'ATS-TMS' : 'ATS-CORE');
}
function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function generateInventory() {
  const testDir = path.join(ROOT, 'tests');
  const files = fs.readdirSync(testDir).filter(f => f.endsWith('.test.mjs')).sort();
  if (!files.includes(GENERATED_SUITE)) files.push(GENERATED_SUITE);
  files.sort();
  const cases = files.map(f => {
    const slug = f.replace(/\.test\.mjs$/, '');
    const category = categoryOf(f);
    return {
      uid: 'st_' + slug.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      title: f,
      suite: category,
      type: 'automated',
      priority: category === 'bridge-it' || category === 'mutation' ? 'P1' : 'P2',
      tags: [category, atsOf(slug)],
      refs: [atsOf(slug)],
      preconditions: 'Node.js >= 22; local-first checkout',
      steps: [{ action: `node --test tests/${f}`, expected: 'pass or triaged environment blocker' }],
      customFields: { runner: 'node --test', file: `tests/${f}`, category },
    };
  });
  const rustDir = path.join(ROOT, 'src-tauri/tests');
  if (fs.existsSync(rustDir)) {
    for (const f of fs.readdirSync(rustDir).filter(x => x.endsWith('.rs')).sort()) {
      const slug = f.replace(/\.rs$/, '');
      cases.push({
        uid: 'st_rust_' + slug.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        title: `rustc --test src-tauri/tests/${f}`,
        suite: 'rust',
        type: 'automated',
        priority: 'P1',
        tags: ['rust', 'tauri'],
        refs: ['ATS-TMS'],
        preconditions: 'rustc available',
        steps: [{ action: `rustc --test src-tauri/tests/${f}`, expected: 'all Rust unit tests pass' }],
        customFields: { runner: 'rustc --test', file: `src-tauri/tests/${f}`, category: 'rust' },
      });
    }
  }
  const mockDir = path.join(ROOT, 'tests', 'mocks');
  if (fs.existsSync(mockDir)) {
    for (const f of fs.readdirSync(mockDir).filter(x => x.endsWith('.mjs')).sort()) {
      const rel = `tests/mocks/${f}`;
      const slug = f.replace(/\.mjs$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
      const action = `node tools/mock-framework-probe.mjs --file=${rel}`;
      cases.push({
        id: `mock-${slug}`,
        uid: `st_mock_${slug}`,
        title: action,
        suite: 'mock',
        type: 'automated',
        priority: 'P2',
        tags: ['mock', 'contract'],
        refs: ['ATS-MOCK'],
        preconditions: 'Node.js >= 22; local-first checkout',
        steps: [{ action, expected: 'mock contract asset exports valid' }],
        customFields: { runner: 'mock-contract', file: rel, category: 'mock' },
      });
    }
  }
  for (const g of gates) {
    cases.push({
      id: g.id,
      uid: 'st_' + g.id.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      title: g.command,
      suite: 'gate',
      type: 'automated',
      priority: 'P1',
      tags: ['gate'],
      refs: ['ATS-301'],
      preconditions: 'clean working tree',
      steps: [{ action: g.command, expected: 'exit 0' }],
      customFields: { runner: 'shell', file: g.file, category: 'gate' },
    });
  }
  let head = 'unknown';
  try { head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch {}
  return {
    contract: 'ai-test-self-suite/v1',
    head,
    generatedSuite: `tests/${GENERATED_SUITE}`,
    categories: ['unit', 'bridge-it', 'mutation', 'ui', 'rust', 'mock', 'gate'],
    cases,
    counts: cases.reduce((acc, c) => { acc[c.suite] = (acc[c.suite] || 0) + 1; return acc; }, {}),
  };
}

function buildCsv(cases) {
  const header = ['ID', 'Title', 'Section', 'Type', 'Priority', 'Tags', 'Refs', 'Preconditions', 'Steps', 'Expected Result', 'Custom Fields', 'Review Status'];
  const rows = [header];
  for (const c of cases) {
    rows.push([
      c.uid, c.title, c.suite, c.type, c.priority, c.tags.join(';'), c.refs.join(';'),
      c.preconditions, c.steps.map(s => s.action).join('\n'), c.steps.map(s => s.expected).join('\n'),
      JSON.stringify(c.customFields), 'approved',
    ]);
  }
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const SUITE_SOURCE = `/**
 * GENERATED by tools/self-test/generate.mjs -- do not edit by hand.
 * Consolidated self-test suite for the ICHOR project itself.
 *
 * Verifies the generated inventory, the dedicated alternate-port Bridge,
 * baseline gates, dependency manifest, desktop asset idempotency, checksum
 * integrity, quality registrations and the Rust handshake parser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

import { freePort } from './helpers/free-port.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const run = (cmd, args = [], opts = {}) => execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/evidence/SELF-TEST/manifest.json'), 'utf8'));

test('SELF-01: generated inventory covers every automated test script', () => {
  const actual = fs.readdirSync(path.join(ROOT, 'tests')).filter(f => f.endsWith('.test.mjs')).sort();
  const listed = manifest.cases.filter(c => c.customFields?.runner === 'node --test').map(c => c.title).sort();
  assert.deepEqual(listed, actual, 'manifest is out of sync with tests/*.test.mjs');
  for (const cat of manifest.categories) assert.ok(manifest.counts[cat] > 0, cat);
  assert.equal(manifest.contract, 'ai-test-self-suite/v1');
});

test('SELF-02: dedicated alternate-port Bridge boots with the full contract surface', async () => {
  const port = await freePort();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'selftest-bridge-'));
  const cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  cp.stderr.on('data', d => { stderr += String(d); });
  try {
    let health = null;
    for (let i = 0; i < 300; i++) {
      try {
        const r = await fetch(\`http://127.0.0.1:\${port}/api/health\`, { signal: AbortSignal.timeout(1500) });
        if (r.ok) { health = await r.json(); break; }
      } catch {}
      await new Promise(r => setTimeout(r, 40));
    }
    assert.ok(health?.ok, 'bridge failed to boot on alternate port: ' + stderr.slice(-400));
    assert.equal(health.port, port);
    const token = (await (await fetch(\`http://127.0.0.1:\${port}/api/session\`)).json()).token;
    assert.ok(token);
    const unauth = await fetch(\`http://127.0.0.1:\${port}/api/tms/state\`);
    assert.equal(unauth.status, 401);
    for (const [endpoint, contract] of [
      ['/api/tms/contract', 'ai-test-tms/v1'],
      ['/api/quality-gate/contract', 'ai-quality-gate/v1'],
      ['/api/assertion-guard/contract', 'ai-assertion-guard/v1'],
      ['/api/isolation/contract', 'ai-isolation-policy/v1'],
      ['/api/adversarial-st/contract', 'ai-adversarial-st/v1'],
      ['/api/engines/contract', 'ai-engine-evidence/v1'],
    ]) {
      const r = await fetch(\`http://127.0.0.1:\${port}\${endpoint}\`, { headers: { 'X-ATS-Token': token } });
      assert.equal(r.status, 200, endpoint);
      assert.equal((await r.json()).contract, contract, endpoint);
    }
    const forbidden = await fetch(\`http://127.0.0.1:\${port}/api/tms/release\`, {
      method: 'POST', headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(forbidden.status, 403);
    assert.equal((await forbidden.json()).error, 'TMS_HUMAN_ONLY_REQUIRED');
    for (const asset of ['/fallback.html', '/vendor/three.module.js', '/comic-3d.mjs']) {
      assert.equal((await fetch(\`http://127.0.0.1:\${port}\${asset}\`)).status, 200, asset);
    }
    const desktopIndex = fs.readFileSync(path.join(ROOT, 'apps/studio/desktop/index.html'), 'utf8');
    assert.match(desktopIndex, /comic-stage/);
    assert.doesNotMatch(desktopIndex, /@tauri-apps|__TAURI__/);
  } finally {
    cp.kill('SIGTERM');
  }
});

test('SELF-03: ATS-301 baseline gate and dependency manifest pass', () => {
  const gate = run('bash', ['tools/ats301-probes/check-ats301-gate.sh']);
  assert.match(gate, /RESULT: OK/);
  const deps = run(process.execPath, ['tools/gen_dep_manifest.mjs', '--check']);
  assert.match(deps, /RESULT: OK/);
});

test('SELF-04: desktop frontend assembly is idempotent', () => {
  const first = run(process.execPath, ['tools/build_desktop_frontend.mjs']);
  const second = run(process.execPath, ['tools/build_desktop_frontend.mjs']);
  assert.match(first, /\\d+ files/);
  assert.match(second, /0 updated/);
});

test('SELF-05: CHECKSUMS.sha256 matches the HEAD tree with zero drift', () => {
  const EXCLUDE = new Set(['CHECKSUMS.sha256', 'docs/WBS.xlsx', 'AGENTS.md']);
  const git = (args, input = undefined) => execFileSync('git', args, {
    cwd: ROOT, input, maxBuffer: 128 * 1024 * 1024,
  });
  const tracked = git(['ls-files']).toString('utf8').split(/\\r?\\n/)
    .filter(p => p && !EXCLUDE.has(p) && !p.startsWith('.multica/')).sort();
  const manifestLines = fs.readFileSync(path.join(ROOT, 'CHECKSUMS.sha256'), 'utf8').replace(/\\r\\n/g, '\\n').split(/\\n/).filter(Boolean);
  const entries = new Map(manifestLines.map(l => l.split('  ').reverse()));
  assert.equal(entries.size, manifestLines.length, 'duplicate entries in CHECKSUMS.sha256');
  assert.deepEqual([...entries.keys()].sort(), tracked, 'tracked tree differs from checksum manifest');
  const payload = tracked.map(p => 'HEAD:' + p + '\\n').join('');
  const batch = git(['cat-file', '--batch'], Buffer.from(payload));
  let pos = 0;
  for (const p of tracked) {
    const nl = batch.indexOf(0x0a, pos);
    const size = Number(batch.subarray(pos, nl).toString('utf8').split(' ')[2]);
    const blob = batch.subarray(nl + 1, nl + 1 + size);
    pos = nl + 1 + size + 1;
    assert.equal(crypto.createHash('sha256').update(blob).digest('hex'), entries.get(p), p);
  }
});

test('SELF-06: .quality file registrations have zero Source-SHA256 drift', () => {
  const gitBlob = (p) => execFileSync('git', ['cat-file', 'blob', 'HEAD:' + p], {
    cwd: ROOT, maxBuffer: 32 * 1024 * 1024,
  });
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
  const files = [...walk(path.join(ROOT, '.quality/docs')), ...walk(path.join(ROOT, '.quality/test-design'))]
    .filter(f => f.endsWith('.md'));
  let checked = 0, skipped = 0;
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const src = text.match(/Source: \`([^\`]+)\`/);
    const hash = text.match(/Source-SHA256: \`([0-9a-f]{64})\`/);
    if (!src || !hash) continue;
    const rel = src[1].replace(/\\\\/g, '/');
    if (rel.endsWith('/')) { skipped++; continue; } // directory-level legacy fixture
    const actual = crypto.createHash('sha256').update(gitBlob(rel)).digest('hex');
    assert.equal(hash[1], actual, path.relative(ROOT, f));
    checked++;
  }
  assert.ok(checked >= 190, 'too few registrations checked: ' + checked);
  assert.equal(skipped, 2, 'legacy directory registrations changed');
});

test('SELF-07: Rust handshake parser standalone unit tests pass', { skip: (() => {
  try { execFileSync('rustc', ['--version'], { stdio: 'ignore' }); return false; } catch { return 'rustc unavailable'; }
})() }, () => {
  const exe = path.join(os.tmpdir(), 'ats-self-test-handshake.exe');
  run('rustc', ['--test', 'src-tauri/tests/handshake.rs', '-o', exe]);
  const out = execFileSync(exe, { encoding: 'utf8' });
  assert.match(out, /2 passed; 0 failed/);
});
`;

export function generate() {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  const inv = generateInventory();
  fs.writeFileSync(path.join(EVIDENCE, 'manifest.json'), JSON.stringify(inv, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(EVIDENCE, 'cases.csv'), buildCsv(inv.cases), 'utf8');
  fs.writeFileSync(path.join(ROOT, 'tests', GENERATED_SUITE), SUITE_SOURCE, 'utf8');
  return inv;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inv = generate();
  console.log(`self-test inventory: ${inv.cases.length} cases, counts=${JSON.stringify(inv.counts)}, generated ${GENERATED_SUITE}`);
}
