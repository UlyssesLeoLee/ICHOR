/**
 * ATS-605 -- the capability matrix measured on THIS machine: the IT.
 *
 * No injection here: `probeMobileEnvironment()` runs its real read-only
 * checks (where/which, directory presence, environment variables) and the
 * matrix must agree with what was measured. On the W2 probe machine
 * (win32, no Android SDK/ADB/AVD, no iOS, no farm) every target is
 * unverified -- the honest declaration IS the deliverable (docs/25 §7,
 * NFR-013). A skip is never a pass.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MOBILE_EXECUTION_TARGETS,
  TARGET_DEPENDENCY_DECLARATIONS,
  buildCapabilityMatrix,
  environmentDeclaration,
  probeMobileEnvironment,
  validateCapabilityMatrix,
} from '../server/adapters/mobile-capability.mjs';

test('IT-ATS605-001: the real probe measures this machine and the matrix passes the honesty validator', () => {
  const probe = probeMobileEnvironment();
  const matrix = buildCapabilityMatrix(probe);
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, true, JSON.stringify(verdict.violations, null, 2));
  assert.equal(matrix.basis, 'measured-probe');
  assert.equal(matrix.platform, process.platform);
  // The measurement is reported, not hidden: the evidence log carries it.
  console.log(`[IT-ATS605-001] platform=${probe.platform} adb=${probe.android.adbPath ?? '(none)'} avds=${probe.android.avds.length} sdkDirs=${probe.android.sdkDirs.length} xcrun=${probe.ios.xcrunPath ?? '(none)'} farmEnvKeys=${probe.farm.envKeys.length}`);
  for (const t of matrix.targets) {
    console.log(`[IT-ATS605-001] ${t.target}: ${t.status} -- ${t.reason}`);
  }
});

test('IT-ATS605-002: a target whose required dependency is measured absent is NEVER verified', () => {
  const matrix = buildCapabilityMatrix();
  for (const t of matrix.targets) {
    const missing = t.dependencies.filter((d) => d.required && !d.present);
    if (missing.length > 0) {
      assert.equal(t.status, 'unverified', `${t.target}: missing ${missing.map((d) => d.id).join(',')} must force unverified`);
      assert.ok(t.reason.includes(missing[0].id), `${t.target}: the reason names the missing dependency`);
      assert.ok(t.reproduction.length > 0, `${t.target}: reproduction steps`);
    }
    assert.equal(t.executionProven, false);
  }
});

test('IT-ATS605-003: iOS and the remote farm are unverified on this host, with reasons and reproduction', () => {
  const matrix = buildCapabilityMatrix();
  const byTarget = Object.fromEntries(matrix.targets.map((t) => [t.target, t]));
  // The iOS toolchain only exists on macOS; this repository's evidence
  // machine is win32. On any non-darwin host both iOS targets MUST be
  // unverified -- no iOS "pass" claim is possible (NFR-013).
  if (process.platform !== 'darwin') {
    assert.equal(byTarget['ios-sim'].status, 'unverified');
    assert.equal(byTarget['ios-real'].status, 'unverified');
    assert.match(byTarget['ios-sim'].reason, /macos-host/);
  }
  // The real-device preconditions and the farm deployment are not
  // measurable read-only, so these two are unverified on ANY host.
  assert.equal(byTarget['ios-real'].status, 'unverified');
  assert.equal(byTarget['remote-farm'].status, 'unverified');
  for (const target of ['ios-real', 'remote-farm']) {
    assert.ok(byTarget[target].reproduction.length >= 2);
  }
});

test('IT-ATS605-004: the W2 probe conclusion reproduces -- no SDK/ADB/AVD means the Android targets are unverified', () => {
  const probe = probeMobileEnvironment();
  const matrix = buildCapabilityMatrix(probe);
  const byTarget = Object.fromEntries(matrix.targets.map((t) => [t.target, t]));
  if (!probe.android.adbPath || probe.android.avds.length === 0) {
    assert.equal(byTarget['android-emulator'].status, 'unverified');
  }
  if (!probe.android.adbPath || probe.android.connectedDevices.length === 0) {
    assert.equal(byTarget['android-real'].status, 'unverified');
  }
  // The declaration covers every measurable dependency id of every target.
  for (const t of matrix.targets) {
    assert.deepEqual(
      t.dependencies.map((d) => d.id),
      TARGET_DEPENDENCY_DECLARATIONS[t.target].map((d) => d.id),
    );
  }
});

test('IT-ATS605-005: the probe is idempotent and read-only -- two runs measure the same environment', () => {
  const a = probeMobileEnvironment();
  const b = probeMobileEnvironment();
  assert.deepEqual(a.android.sdkDirs, b.android.sdkDirs);
  assert.equal(a.android.adbPath, b.android.adbPath);
  assert.deepEqual(a.android.avds, b.android.avds);
  assert.deepEqual(a.android.connectedDevices, b.android.connectedDevices);
  assert.equal(a.ios.macos, b.ios.macos);
  assert.deepEqual(a.farm.envKeys, b.farm.envKeys);
});

test('IT-ATS605-006: the default environmentDeclaration is the measured one and validates', () => {
  const declaration = environmentDeclaration();
  assert.equal(declaration.basis, 'measured-probe');
  assert.deepEqual(declaration.targets.map((t) => t.target).sort(), [...MOBILE_EXECUTION_TARGETS].sort());
  for (const t of declaration.targets) {
    assert.ok(['verified', 'unverified'].includes(t.status));
    if (t.status === 'unverified') {
      assert.ok(t.reason.length > 0);
      assert.ok(t.reproduction.length > 0);
      assert.ok(t.missingDependencies.length > 0);
    }
    assert.equal(t.executionProven, false);
  }
  assert.equal(validateCapabilityMatrix(buildCapabilityMatrix()).ok, true);
});