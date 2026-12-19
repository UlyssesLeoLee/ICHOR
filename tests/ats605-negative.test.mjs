/**
 * ATS-605 -- the NEGATIVE CONTROLS: every dishonest or incomplete matrix
 * must turn the validator RED, and the unmutated matrix must stay green.
 *
 * Each test mutates a matrix built from a fully MISSING environment (the
 * deterministic world: every target unverified) and asserts the validator
 * names the violation. A pass here means the mutant was CAUGHT.
 *
 * Design: docs/51-ATS605-CAPABILITY-MATRIX.md §3.3.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCapabilityMatrix,
  validateCapabilityMatrix,
} from '../server/adapters/mobile-capability.mjs';

/** The deterministic missing-environment probe (no machine dependency). */
function emptyProbe() {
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

const baseMatrix = () => buildCapabilityMatrix(emptyProbe());
const codesOf = (verdict) => verdict.violations.map((v) => v.code);

test('NEG-ATS605-001: claiming an unverified target as verified turns RED', () => {
  const matrix = baseMatrix();
  matrix.targets.find((t) => t.target === 'android-emulator').status = 'verified';
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  assert.ok(codesOf(verdict).includes('VERIFIED_WITHOUT_EVIDENCE'));
  assert.ok(verdict.violations.some((v) => v.target === 'android-emulator' && v.code === 'VERIFIED_WITHOUT_EVIDENCE'));
});

test('NEG-ATS605-002: claiming ALL targets verified turns RED for every target with missing dependencies', () => {
  const matrix = baseMatrix();
  for (const t of matrix.targets) t.status = 'verified';
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  const flagged = new Set(verdict.violations.filter((v) => v.code === 'VERIFIED_WITHOUT_EVIDENCE').map((v) => v.target));
  assert.deepEqual([...flagged].sort(), [...matrix.targets.map((t) => t.target)].sort());
});

test('NEG-ATS605-003: removing a dependency declaration turns RED', () => {
  const matrix = baseMatrix();
  matrix.targets.find((t) => t.target === 'ios-sim').dependencies = [];
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.violations.some((v) => v.target === 'ios-sim' && v.code === 'DEPENDENCIES_UNDECLARED'));
});

test('NEG-ATS605-004: dropping ONE declared dependency id turns RED', () => {
  const matrix = baseMatrix();
  const emulator = matrix.targets.find((t) => t.target === 'android-emulator');
  emulator.dependencies = emulator.dependencies.filter((d) => d.id !== 'adb');
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.violations.some((v) => v.target === 'android-emulator' && v.code === 'DEPENDENCIES_UNDECLARED' && /adb/.test(v.message)));
});

test('NEG-ATS605-005: a missing target turns RED', () => {
  const matrix = baseMatrix();
  matrix.targets = matrix.targets.filter((t) => t.target !== 'remote-farm');
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.violations.some((v) => v.target === 'remote-farm' && v.code === 'TARGET_MISSING'));
});

test('NEG-ATS605-006: an unverified target without a reason turns RED', () => {
  const matrix = baseMatrix();
  matrix.targets.find((t) => t.target === 'android-real').reason = '';
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  assert.ok(codesOf(verdict).includes('UNVERIFIED_WITHOUT_REASON'));
});

test('NEG-ATS605-007: an unverified target without reproduction steps turns RED', () => {
  const matrix = baseMatrix();
  matrix.targets.find((t) => t.target === 'ios-sim').reproduction = [];
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  assert.ok(codesOf(verdict).includes('UNVERIFIED_WITHOUT_REASON'));
});

test('NEG-ATS605-008: a status outside the closed set turns RED', () => {
  const matrix = baseMatrix();
  matrix.targets.find((t) => t.target === 'android-emulator').status = 'passed';
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  assert.ok(codesOf(verdict).includes('STATUS_INVALID'));
});

test('NEG-ATS605-009: a capability outside the ATS-601 vocabulary turns RED', () => {
  const matrix = baseMatrix();
  matrix.targets.find((t) => t.target === 'android-emulator').capabilities.push({ name: 'ui.swipe', declared: true });
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  assert.ok(codesOf(verdict).includes('CAPABILITY_UNKNOWN'));
});

test('NEG-ATS605-010: a verified claim whose dependency evidence was removed turns RED', () => {
  const matrix = baseMatrix();
  const emulator = matrix.targets.find((t) => t.target === 'android-emulator');
  emulator.status = 'verified';
  // Even with the status flipped, the measured present flags stay false:
  // the claim has no measurement behind it.
  const verdict = validateCapabilityMatrix(matrix);
  assert.equal(verdict.ok, false);
  const count = verdict.violations.filter((v) => v.target === 'android-emulator' && v.code === 'VERIFIED_WITHOUT_EVIDENCE').length;
  assert.equal(count, emulator.dependencies.filter((d) => d.required).length);
});

test('NEG-ATS605-011: the UNMUTATED matrix stays GREEN (the control of the controls)', () => {
  const verdict = validateCapabilityMatrix(baseMatrix());
  assert.equal(verdict.ok, true, JSON.stringify(verdict.violations, null, 2));
  assert.deepEqual(verdict.violations, []);
});