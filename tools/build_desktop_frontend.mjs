#!/usr/bin/env node
/**
 * ATS-TMS: assemble the Tauri desktop frontend from the portable UI assets.
 *
 * Tauri bundles `apps/studio/desktop` (frontendDist). That directory is a
 * BUILD ARTEFACT: the sources are `apps/studio/desktop-src/` plus the shared
 * ES modules and the localised Three.js build under `apps/studio/public/`.
 * Running this script twice with an unchanged input tree yields identical
 * bytes (idempotent, no timestamps in output).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC = path.join(ROOT, 'apps', 'studio', 'public');
const SRC = path.join(ROOT, 'apps', 'studio', 'desktop-src');
const OUT = path.join(ROOT, 'apps', 'studio', 'desktop');

const ASSETS = [
  'comic-3d.mjs', 'quality.mjs', 'case-search.mjs',
  'evidence-workbench.mjs', 'evidence-workbench-index.mjs', 'evidence-workbench-vocabulary.mjs',
];
const VENDOR = ['three.module.js', 'three.core.js', 'LICENSE.three'];
const SHELL = ['index.html', 'desktop.css', 'desktop.mjs'];

function copy(src, dst) {
  if (!fs.existsSync(src)) throw new Error(`missing desktop frontend source: ${src}`);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const bytes = fs.readFileSync(src);
  if (fs.existsSync(dst) && Buffer.compare(bytes, fs.readFileSync(dst)) === 0) return false;
  fs.writeFileSync(dst, bytes);
  return true;
}

fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'vendor'), { recursive: true });
let written = 0;
for (const f of SHELL) if (copy(path.join(SRC, f), path.join(OUT, f))) written++;
for (const f of ASSETS) if (copy(path.join(PUBLIC, f), path.join(OUT, 'assets', f))) written++;
for (const f of VENDOR) if (copy(path.join(PUBLIC, 'vendor', f), path.join(OUT, 'vendor', f))) written++;
console.log(`desktop frontend: ${SHELL.length + ASSETS.length + VENDOR.length} files, ${written} updated -> ${path.relative(ROOT, OUT)}`);
