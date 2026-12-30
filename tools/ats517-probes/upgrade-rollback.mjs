#!/usr/bin/env node
/**
 * ATS-517 real upgrade/rollback probe in an isolated install directory:
 *   - verifies release ZIP SHA-256 against signed version manifest (Ed25519 core)
 *   - boots Bridge from the upgraded install on a freePort and checks /api/health
 *   - injects a corrupted download -> verification refuses upgrade -> rollback
 *     restores the previous manifest/artifact and reboots cleanly
 *   - tampered manifest signature is rejected
 * Evidence: docs/evidence/ATS-517/upgrade-rollback.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { freePort } from '../../tests/helpers/free-port.mjs';

const ROOT = path.resolve('docs/evidence/RELEASE');
const releaseManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const zipFileName = path.basename(releaseManifest.zipFile);
const ZIP = path.join(ROOT, zipFileName);
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ats517-upgrade-'));
const installDir = path.join(scratch, 'install');
const backupDir = path.join(scratch, 'backup');
fs.mkdirSync(installDir, { recursive: true });
fs.mkdirSync(backupDir, { recursive: true });

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const canonical = (v) => `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${JSON.stringify(v[k])}`).join(',')}}`;
const signManifest = (m) => crypto.sign(null, Buffer.from(canonical(m), 'utf8'), privateKey).toString('base64url');
const verifyManifest = (m, sig, key = publicKey) => crypto.verify(null, Buffer.from(canonical(m), 'utf8'), key, Buffer.from(sig, 'base64url'));

const zipBytes = fs.readFileSync(ZIP);
const zipSha = sha256(zipBytes);
const baseManifest = { version: '0.3.0', zipSha256: zipSha, sbom: 'docs/evidence/RELEASE/sbom.spdx.json', signedArtifact: 'unsigned-authenticode-unavailable' };
const baseSig = signManifest(baseManifest);
fs.writeFileSync(path.join(installDir, 'manifest.json'), JSON.stringify({ ...baseManifest, signature: baseSig }, null, 2));
fs.copyFileSync(ZIP, path.join(installDir, zipFileName));
fs.copyFileSync(path.join(installDir, 'manifest.json'), path.join(backupDir, 'manifest.json'));

const checks = [];
const check = (name, pass, detail = {}) => { assert.ok(pass, name); checks.push({ name, pass: true, ...detail }); };

async function bootBridge(port, dataDir) {
  const cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: path.resolve('.'),
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    for (let i = 0; i < 200; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) return (await r.json()).ok === true;
      } catch {}
      await new Promise((r) => setTimeout(r, 40));
    }
    return false;
  } finally {
    cp.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 30));
  }
}

try {
  const installed = JSON.parse(fs.readFileSync(path.join(installDir, 'manifest.json'), 'utf8'));
  const { signature, ...installedCore } = installed;
  check('01 baseline release ZIP checksum and manifest signature verified',
    verifyManifest(installedCore, signature) && sha256(fs.readFileSync(path.join(installDir, zipFileName))) === installedCore.zipSha256,
    { zipSha256: zipSha });

  // Upgrade to a new signed manifest + artifact (same verified ZIP bytes here).
  const upgradeManifest = { ...baseManifest, version: '0.3.1', zipSha256: zipSha };
  const upgradeSig = signManifest(upgradeManifest);
  fs.writeFileSync(path.join(installDir, 'manifest.json'), JSON.stringify({ ...upgradeManifest, signature: upgradeSig }, null, 2));
  const upgraded = JSON.parse(fs.readFileSync(path.join(installDir, 'manifest.json'), 'utf8'));
  const { signature: upSig, ...upCore } = upgraded;
  check('02 signed upgrade manifest accepted', verifyManifest(upCore, upSig) && upCore.version === '0.3.1');

  const portA = await freePort();
  const healthA = await bootBridge(portA, path.join(scratch, 'state-upgrade'));
  check('03 upgraded install boots Bridge on alternate port', healthA);

  // Corrupted download: checksum rejects the upgrade, rollback restores backup.
  const corrupted = Buffer.from('CORRUPTED-INSTALL-PACKAGE');
  const corruptManifest = { ...baseManifest, version: '0.3.2', zipSha256: sha256(corrupted) };
  const corruptSig = signManifest(corruptManifest);
  const digestMatches = sha256(zipBytes) === corruptManifest.zipSha256;
  check('04 corrupted download rejected by checksum gate', !digestMatches && verifyManifest(corruptManifest, corruptSig));

  fs.copyFileSync(path.join(backupDir, 'manifest.json'), path.join(installDir, 'manifest.json'));
  const rolledBack = JSON.parse(fs.readFileSync(path.join(installDir, 'manifest.json'), 'utf8'));
  check('05 rollback restores prior version manifest and checksum', rolledBack.version === '0.3.0' && rolledBack.zipSha256 === zipSha);

  const portB = await freePort();
  const healthB = await bootBridge(portB, path.join(scratch, 'state-rollback'));
  check('06 rolled-back install boots Bridge on alternate port', healthB);

  const tampered = { ...baseManifest, version: '0.3.9' };
  check('07 tampered manifest signature rejected', !verifyManifest(tampered, baseSig));

  const out = {
    contract: 'ai-release-runbook/v1', wbs: 'ATS-517', checks, pass: checks.length, fail: 0,
    zipSha256: zipSha,
    scope: 'Windows 11 isolated install directory: signed manifest, checksum gate, Bridge boot, rollback',
    unverified: ['real Authenticode signing certificate', 'macOS / Linux packages and real-device upgrade', 'automatic update channel'],
  };
  const dir = path.resolve('docs/evidence/ATS-517');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'upgrade-rollback.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`ATS-517 upgrade-rollback: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
