#!/usr/bin/env node
/**
 * ATS-115 / ai-test-studio/release-bundle/1
 *
 * Generate an SPDX 2.3 SBOM from the committed dependency manifest and a
 * deterministic, reproducible release ZIP from the HEAD tree, then (with
 * --verify) extract it to a clean temp directory and boot the Bridge on a
 * free alternate port to prove the bundle is runnable.
 *
 * The ZIP is a build artefact (docs/evidence/RELEASE/*.zip is gitignored);
 * the SBOM, manifest and verification log are committed evidence.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs/evidence/RELEASE');
const MANIFEST = path.join(ROOT, 'docs/dependencies/dependency-manifest.json');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const ZIP_NAME = `ai-test-studio-v${VERSION}.zip`;
const SBOM_NAME = 'sbom.spdx.json';
const FIXED_ISO = '2026-12-29T00:00:00Z';

const git = (args, input) => execFileSync('git', args, { cwd: ROOT, input, maxBuffer: 256 * 1024 * 1024 });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
function u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; }
function u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; }
const FIXED_DOS_DATE = u16(0x0021); // 1980-01-01
const FIXED_DOS_TIME = u16(0x0000); // 00:00:00 -- reproducible

/** Minimal deterministic ZIP writer (deflate, sorted entries, fixed timestamp). */
function buildZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const compressed = zlib.deflateRawSync(data, { level: 6 });
    const local = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0x0800), u16(8), FIXED_DOS_TIME, FIXED_DOS_DATE,
      u32(crc), u32(compressed.length), u32(data.length), u16(nameBuf.length), u16(0), nameBuf,
    ]);
    locals.push(local, compressed);
    const central = Buffer.concat([
      u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(8), FIXED_DOS_TIME, FIXED_DOS_DATE,
      u32(crc), u32(compressed.length), u32(data.length), u16(nameBuf.length), u16(0), u16(0),
      u16(0), u16(0), u32(0), u32(offset), nameBuf,
    ]);
    centrals.push(central);
    offset += local.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length),
    u32(cd.length), u32(offset), u16(0),
  ]);
  return Buffer.concat([...locals, cd, eocd]);
}

function hexFromIntegrity(integrity) {
  const b64 = String(integrity || '').replace(/^sha512-/, '');
  if (!b64) return null;
  try { return Buffer.from(b64, 'base64').toString('hex'); } catch { return null; }
}
function buildSbom(manifest, head) {
  const packages = manifest.projects.flatMap(p => p.packages || []);
  const doc = {
    spdxVersion: 'SPDX-2.3',
    dataLicense: 'CC0-1.0',
    SPDXID: 'SPDXRef-DOCUMENT',
    name: `AI-Test-Studio-v${VERSION}-SBOM`,
    documentNamespace: `https://ai-test-studio.local/spdx/v${VERSION}/${head}`,
    creationInfo: {
      created: FIXED_ISO,
      creators: ['Tool: ai-test-studio/build_release_bundle.mjs-1', 'Organization: AI Test Studio'],
      licenseListVersion: '3.25',
    },
    packages: packages.map((p, i) => {
      const id = `SPDXRef-Package-${i + 1}`;
      const lic = p.spdx || (p.licence && p.licence !== 'UNKNOWN' ? p.licence : 'NOASSERTION');
      const sha = hexFromIntegrity(p.integrity);
      return {
        name: p.name, SPDXID: id, versionInfo: p.version,
        downloadLocation: p.resolved || 'NOASSERTION',
        filesAnalyzed: false,
        licenseConcluded: lic,
        licenseDeclared: lic,
        copyrightText: 'NOASSERTION',
        ...(sha ? { checksums: [{ algorithm: 'SHA256', checksumValue: sha }] } : {}),
        primaryPackagePurpose: 'LIBRARY',
      };
    }),
    relationships: [
      { spdxElementId: 'SPDXRef-DOCUMENT', relatedSpdxElement: 'SPDXRef-DOCUMENT', relationshipType: 'DESCRIBES' },
      ...packages.map((_, i) => ({ spdxElementId: 'SPDXRef-DOCUMENT', relatedSpdxElement: `SPDXRef-Package-${i + 1}`, relationshipType: 'DESCRIBES' })),
    ],
  };
  return JSON.stringify(doc, null, 2) + '\n';
}

function trackedEntries() {
  const tracked = git(['ls-files']).toString('utf8').split(/\r?\n/).filter(Boolean)
    .filter(p => !p.startsWith('.workbuddy/') && !p.startsWith('docs/evidence/RELEASE/')
      && !p.endsWith('.xlsx.bak') && !p.includes('/node_modules/'))
    .sort();
  const payload = tracked.map(p => 'HEAD:' + p + '\n').join('');
  const batch = git(['cat-file', '--batch'], Buffer.from(payload));
  const entries = [];
  let pos = 0;
  for (const p of tracked) {
    const nl = batch.indexOf(0x0a, pos);
    const size = Number(batch.subarray(pos, nl).toString('utf8').split(' ')[2]);
    const start = nl + 1;
    entries.push({ name: p, data: batch.subarray(start, start + size) });
    pos = start + size + 1;
  }
  return entries;
}

async function freePort() {
  const net = await import('node:net');
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

async function verifyZip(zipPath) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-release-verify-'));
  const py = `import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])`;
  execFileSync('python', ['-c', py, zipPath, dir]);
  const port = await freePort();
  const cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: dir,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(dir, 'state') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  cp.stderr.on('data', d => { stderr += String(d); });
  const lines = [];
  try {
    let health = null;
    for (let i = 0; i < 300; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
        if (r.ok) { health = await r.json(); break; }
      } catch {}
      await new Promise(r => setTimeout(r, 40));
    }
    if (!health?.ok) throw new Error('extracted bridge did not boot: ' + stderr.slice(-400));
    lines.push(`health: ok version=${health.version} port=${port}`);
    const token = (await (await fetch(`http://127.0.0.1:${port}/api/session`)).json()).token;
    const contracts = [
      ['/api/tms/contract', 'ai-test-tms/v1'],
      ['/api/quality-gate/contract', 'ai-quality-gate/v1'],
      ['/api/assertion-guard/contract', 'ai-assertion-guard/v1'],
      ['/api/isolation/contract', 'ai-isolation-policy/v1'],
      ['/api/adversarial-st/contract', 'ai-adversarial-st/v1'],
      ['/api/engines/contract', 'ai-engine-evidence/v1'],
    ];
    for (const [ep, expected] of contracts) {
      const r = await fetch(`http://127.0.0.1:${port}${ep}`, { headers: { 'X-ATS-Token': token } });
      const j = await r.json();
      if (r.status !== 200 || j.contract !== expected) throw new Error(`${ep} expected ${expected}, got ${r.status} ${j.contract}`);
      lines.push(`contract ${ep}: ${j.contract}`);
    }
    const ui = await fetch(`http://127.0.0.1:${port}/fallback.html`);
    if (ui.status !== 200) throw new Error('fallback.html missing in extracted bundle');
    lines.push('fallback.html: 200');
    lines.push('RESULT: OK');
    return lines;
  } finally {
    cp.kill('SIGTERM');
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const head = git(['rev-parse', '--short', 'HEAD']).toString('utf8').trim();
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const sbom = buildSbom(manifest, head);
  fs.writeFileSync(path.join(OUT, SBOM_NAME), sbom, 'utf8');
  const entries = trackedEntries();
  const zipBytes = buildZip(entries);
  const zipPath = path.join(OUT, ZIP_NAME);
  fs.writeFileSync(zipPath, zipBytes);
  const crypto = await import('node:crypto');
  const sha256 = crypto.createHash('sha256').update(zipBytes).digest('hex');
  const summary = {
    contract: 'ai-test-studio/release-bundle/1', head,
    spdxVersion: 'SPDX-2.3',
    sbomFile: `docs/evidence/RELEASE/${SBOM_NAME}`,
    zipFile: `docs/evidence/RELEASE/${ZIP_NAME}`,
    zipSha256: sha256,
    zipBytes: zipBytes.length,
    entries: entries.length,
    packages: manifest.totals.packages,
    licenceKnown: manifest.totals.licenceKnown,
    fixedTimestamp: FIXED_ISO,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (process.argv.includes('--verify')) {
    const lines = await verifyZip(zipPath);
    fs.writeFileSync(path.join(OUT, 'verify-log.txt'), lines.join('\n') + '\n', 'utf8');
    summary.verify = 'OK';
    fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
    console.log(lines.join('\n'));
  } else {
    fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error(e); process.exit(1); });
}
