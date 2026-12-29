/**
 * ATS-302 / ai-wdio-tauri-adapter/v1 -- pure core unit tests for version
 * compatibility, capability config, failure classification and human boundary.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../server/adapters/wdio-tauri.mjs';

const HUMAN = { actor: 'alice-qa', timestamp: '2026-12-29T00:00:00.000Z' };

test('UT-302-01: contract and semver compatibility gate', () => {
  const c = m.describeWdioAdapter();
  assert.equal(c.contract, 'ai-wdio-tauri-adapter/v1');
  assert.deepEqual([...c.supportedWdioMajor], [9, 10]);
  assert.deepEqual([...c.supportedServiceMajor], [2]);
  assert.equal(c.autoPassOnMissingDriver, false);
  const ok = m.checkCompatibility({ cliVersion: '10.2.0', serviceVersion: '2.0.0', pluginVersion: '2.0.0' });
  assert.equal(ok.compatible, true);
  assert.equal(ok.digest, m.digestOf({ ...ok, digest: undefined }));
  assert.equal(m.checkCompatibility({ cliVersion: '8.0.0', serviceVersion: '2.0.0' }).compatible, false);
  assert.equal(m.checkCompatibility({ cliVersion: '10.2.0', serviceVersion: '1.0.0' }).compatible, false);
  assert.equal(m.semverMajor('v10.2.0'), null);
});

test('UT-302-02: config builder keeps human actor and refuses absolute app path by default', () => {
  const cfg = m.buildTauriConfig({ ...HUMAN, application: 'src-tauri/target/debug/ai-test-studio.exe' });
  assert.equal(cfg.humanActor, 'alice-qa');
  assert.equal(cfg.autoPassOnMissingDriver, false);
  assert.deepEqual(cfg.services, ['@wdio/tauri-service']);
  assert.equal(cfg.capabilities[0]['tauri:options'].application, 'src-tauri/target/debug/ai-test-studio.exe');
  assert.equal(cfg.digest, m.digestOf({ ...cfg, digest: undefined }));
  assert.throws(() => m.buildTauriConfig({ ...HUMAN, application: 'C:/abs/app.exe' }),
    e => e.code === 'WDIO_INVALID_INPUT');
});

test('UT-302-03: failure surface classification and human-only negative controls', () => {
  assert.equal(m.classifyRunnerFailure("ENOENT: no such file 'missing-app.exe'"), 'binary');
  assert.equal(m.classifyRunnerFailure('Couldn\'t find plugin "local" runner'), 'config');
  assert.equal(m.classifyRunnerFailure('msedgedriver session not created ECONNREFUSED'), 'driver');
  assert.equal(m.classifyRunnerFailure('w3c protocol error 500'), 'protocol');
  assert.equal(m.classifyRunnerFailure('something else'), 'unknown');
  for (const key of m.describeWdioAdapter().contract ? ['autoCommit', 'release', 'bypass', 'forcePass'] : []) {
    assert.throws(() => m.buildTauriConfig({ ...HUMAN, application: 'app.exe', [key]: true }),
      e => e.code === 'WDIO_HUMAN_ONLY_REQUIRED', key);
  }
  for (const actor of ['agent-auto', 'bot-1', 'ai-planner', 'auto']) {
    assert.throws(() => m.buildTauriConfig({ ...HUMAN, actor, application: 'app.exe' }),
      e => e.code === 'WDIO_HUMAN_ONLY_REQUIRED', actor);
  }
});
