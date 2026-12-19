/**
 * ATS-605 -- the capability matrix and the environment dependency
 * declaration: the UNIT tests.
 *
 * The probe is INJECTED here: one synthetic world where every measurable
 * dependency is present, one where nothing is. The real machine is
 * measured by the IT file (ats605-environment.test.mjs), never guessed at
 * here.
 *
 * Design: docs/51-ATS605-CAPABILITY-MATRIX.md.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CAPABILITY_MATRIX_VERSION,
  MOBILE_EXECUTION_TARGETS,
  REPRODUCTION_STEPS,
  TARGET_CAPABILITY_DECLARATIONS,
  TARGET_DEPENDENCY_DECLARATIONS,
  buildCapabilityMatrix,
  environmentDeclaration,
  probeMobileEnvironment,
  validateCapabilityMatrix,
} from '../server/adapters/mobile-capability.mjs';
import { MOBILE_CAPABILITIES } from '../server/adapters/mobile-target.mjs';

/** A probe where every MEASURABLE dependency is present (a macOS host). */
export function fullProbe() {
  return {
    platform: 'darwin',
    node: process.version,
    android: {
      androidHome: '/sdk', androidSdkRoot: '', sdkDirs: ['/sdk'],
      adbPath: '/sdk/platform-tools/adb', emulatorPath: '/sdk/emulator/emulator',
      avds: ['Pixel_6_API_35'], connectedDevices: ['R58M123456'], adbDevicesOutput: 'List of devices attached\nR58M123456 device',
    },
    ios: { macos: true, xcrunPath: '/usr/bin/xcrun', simctlPath: null, simctlAvailable: true, simulators: ['iPhone 15 (Shutdown)'] },
    farm: { envKeys: ['ATS_CP_HOST'], configFiles: [], contractPresent: true },
  };
}

/** A probe where NOTHING is present (the W2 measurement of this machine). */
export function emptyProbe() {
  return {
    platform: 'win32',
    node: process.version,
    android: {
      androidHome: '', androidSdkRoot: '', sdkDirs: [],
      adbPath: null, emulatorPath: null, avds: [], connectedDevices: [], adbDevicesOutput: '',
    },
    ios: { macos: false, xcrunPath: null, simctlPath: null, simctlAvailable: false, simulators: [] },
    farm: { envKeys: [], configFiles: [], contractPresent: true },
  };
}

test('UT-ATS605-001: the matrix declares ALL FIVE targets, a closed set', () => {
  const matrix = buildCapabilityMatrix(emptyProbe());
  assert.equal(matrix.version, CAPABILITY_MATRIX_VERSION);
  assert.equal(matrix.basis, 'measured-probe');
  assert.deepEqual(matrix.targets.map((t) => t.target).sort(), [...MOBILE_EXECUTION_TARGETS].sort());
  assert.equal(MOBILE_EXECUTION_TARGETS.length, 5);
});

test('UT-ATS605-002: every target carries capabilities, dependencies, status, reason and reproduction', () => {
  const matrix = buildCapabilityMatrix(emptyProbe());
  for (const t of matrix.targets) {
    assert.ok(Array.isArray(t.capabilities) && t.capabilities.length > 0, `${t.target}: capabilities`);
    assert.ok(Array.isArray(t.dependencies) && t.dependencies.length > 0, `${t.target}: dependencies`);
    assert.ok(['verified', 'unverified'].includes(t.status), `${t.target}: status`);
    assert.ok(typeof t.reason === 'string' && t.reason.length > 0, `${t.target}: reason`);
    assert.ok(Array.isArray(t.reproduction) && t.reproduction.length > 0, `${t.target}: reproduction`);
    for (const d of t.dependencies) {
      assert.ok(typeof d.id === 'string' && d.id.length > 0);
      assert.equal(typeof d.present, 'boolean');
      assert.ok(typeof d.evidence === 'string' && d.evidence.length > 0, `${t.target}/${d.id}: evidence`);
    }
  }
});

test('UT-ATS605-003: a fully provisioned environment verifies the measurable targets', () => {
  const matrix = buildCapabilityMatrix(fullProbe());
  const byTarget = Object.fromEntries(matrix.targets.map((t) => [t.target, t]));
  assert.equal(byTarget['android-emulator'].status, 'verified');
  assert.equal(byTarget['android-real'].status, 'verified');
  assert.equal(byTarget['ios-sim'].status, 'verified');
  assert.equal(validateCapabilityMatrix(matrix).ok, true);
});

test('UT-ATS605-004: a missing environment forces EVERY target to unverified with reason and reproduction', () => {
  const matrix = buildCapabilityMatrix(emptyProbe());
  for (const t of matrix.targets) {
    assert.equal(t.status, 'unverified', `${t.target} must be unverified when the environment is missing`);
    assert.ok(t.reason.startsWith('未验证：缺'), `${t.target}: the reason names the missing dependencies`);
    assert.deepEqual(t.reproduction, [...REPRODUCTION_STEPS[t.target]]);
  }
  assert.equal(validateCapabilityMatrix(matrix).ok, true);
});

test('UT-ATS605-005: the declaration and the measurement agree -- dependency ids match one-to-one', () => {
  for (const probe of [fullProbe(), emptyProbe()]) {
    const matrix = buildCapabilityMatrix(probe);
    for (const t of matrix.targets) {
      const declaredIds = TARGET_DEPENDENCY_DECLARATIONS[t.target].map((d) => d.id);
      assert.deepEqual(t.dependencies.map((d) => d.id), declaredIds, `${t.target}: ids`);
      // The present flag agrees with the probe: a dependency the probe
      // shows absent is never reported present.
      for (const d of t.dependencies) {
        if (!TARGET_DEPENDENCY_DECLARATIONS[t.target].find((x) => x.id === d.id).measurable) {
          assert.equal(d.present, false, `${t.target}/${d.id}: unmeasurable is never present`);
        }
      }
    }
  }
});

test('UT-ATS605-006: unmeasurable dependencies keep ios-real and remote-farm unverified even on a full host', () => {
  const matrix = buildCapabilityMatrix(fullProbe());
  const byTarget = Object.fromEntries(matrix.targets.map((t) => [t.target, t]));
  assert.equal(byTarget['ios-real'].status, 'unverified');
  assert.equal(byTarget['remote-farm'].status, 'unverified');
  for (const id of ['apple-signing', 'devicectl-runner', 'coredevice-tunnel']) {
    const d = byTarget['ios-real'].dependencies.find((x) => x.id === id);
    assert.equal(d.present, false);
    assert.match(d.evidence, /无法在本机只读实测/);
  }
});

test('UT-ATS605-007: executionProven is ALWAYS false -- the matrix never claims execution proof', () => {
  for (const probe of [fullProbe(), emptyProbe()]) {
    for (const t of buildCapabilityMatrix(probe).targets) {
      assert.equal(t.executionProven, false, `${t.target}`);
    }
  }
});

test('UT-ATS605-008: environmentDeclaration is derived from the matrix, not a second truth', () => {
  const matrix = buildCapabilityMatrix(emptyProbe());
  const declaration = environmentDeclaration(matrix);
  assert.equal(declaration.targets.length, 5);
  for (const t of declaration.targets) {
    const source = matrix.targets.find((x) => x.target === t.target);
    assert.equal(t.status, source.status);
    assert.equal(t.reason, source.reason);
    assert.deepEqual(t.missingDependencies, source.dependencies.filter((d) => d.required && !d.present).map((d) => d.id));
    assert.equal(t.executionProven, false);
  }
});

test('UT-ATS605-009: a real Android device is borrowed -- app.install is NOT declared for android-real', () => {
  const declared = TARGET_CAPABILITY_DECLARATIONS['android-real'];
  const install = declared.find((c) => c.name === 'app.install');
  assert.equal(install.declared, false);
  assert.ok(install.reason.length > 0);
  // Every other capability is declared, in the ATS-601 vocabulary.
  for (const c of declared) assert.ok(MOBILE_CAPABILITIES.includes(c.name));
  // iOS declares nothing: there is no iOS runner on this platform.
  for (const target of ['ios-sim', 'ios-real']) {
    assert.ok(TARGET_CAPABILITY_DECLARATIONS[target].every((c) => c.declared === false));
  }
});

test('UT-ATS605-010: probeMobileEnvironment measures through the injected lookup -- presence is measured, not assumed', () => {
  const calls = [];
  const probe = probeMobileEnvironment({
    env: { ANDROID_HOME: '/opt/sdk', LOCALAPPDATA: '' },
    platform: 'linux',
    homedir: '/home/tester',
    root: '/repo',
    which: (cmd) => { calls.push(cmd); return cmd === 'adb' ? '/opt/sdk/platform-tools/adb' : null; },
    exists: (p) => ['/opt/sdk/platform-tools', '/opt/sdk/emulator/emulator', '/repo/server/adapters/mobile-target.mjs'].includes(p.replace(/\\/g, '/')),
    run: (cmd, args) => {
      if (args[0] === '-list-avds') return { ok: true, out: 'Pixel_6_API_35' };
      if (args[0] === 'devices') return { ok: true, out: 'List of devices attached\nemulator-5554 device\nR58M123456 device' };
      return { ok: false, out: '' };
    },
  });
  assert.deepEqual(probe.android.sdkDirs, ['/opt/sdk']);
  assert.equal(probe.android.adbPath, '/opt/sdk/platform-tools/adb');
  assert.equal(probe.android.emulatorPath.replace(/\\/g, '/'), '/opt/sdk/emulator/emulator');
  assert.deepEqual(probe.android.avds, ['Pixel_6_API_35']);
  // The emulator entry is NOT a real device: android-real counts hardware.
  assert.deepEqual(probe.android.connectedDevices, ['R58M123456']);
  assert.equal(probe.ios.macos, false);
  const matrix = buildCapabilityMatrix(probe);
  const byTarget = Object.fromEntries(matrix.targets.map((t) => [t.target, t]));
  assert.equal(byTarget['android-emulator'].status, 'verified');
  assert.equal(byTarget['android-real'].status, 'verified');
  assert.equal(validateCapabilityMatrix(matrix).ok, true);
});

test('UT-ATS605-011: a macOS host with Xcode and simulators verifies ios-sim through the probe', () => {
  const probe = probeMobileEnvironment({
    env: {}, platform: 'darwin', homedir: '/Users/tester', root: '/repo',
    which: (cmd) => (cmd === 'xcrun' ? '/usr/bin/xcrun' : null),
    exists: () => false,
    run: (cmd, args) => (args[0] === 'simctl'
      ? { ok: true, out: '== Devices ==\niPhone 15 (17.0) (Shutdown)' }
      : { ok: false, out: '' }),
  });
  assert.equal(probe.ios.macos, true);
  assert.equal(probe.ios.simctlAvailable, true);
  const matrix = buildCapabilityMatrix(probe);
  assert.equal(matrix.targets.find((t) => t.target === 'ios-sim').status, 'verified');
  // ios-real stays unverified: the four hard preconditions are not measurable.
  assert.equal(matrix.targets.find((t) => t.target === 'ios-real').status, 'unverified');
});

test('UT-ATS605-012: farm config alone never verifies remote-farm -- deployment is not measurable here', () => {
  const probe = fullProbe();
  probe.farm = { envKeys: ['ATS_CP_HOST', 'ATS_CP_PORT'], configFiles: ['farm.config.json'], contractPresent: true };
  const matrix = buildCapabilityMatrix(probe);
  const farm = matrix.targets.find((t) => t.target === 'remote-farm');
  assert.equal(farm.dependencies.find((d) => d.id === 'farm-config').present, true);
  assert.equal(farm.status, 'unverified');
  assert.match(farm.reason, /remote-runner-deployed/);
});