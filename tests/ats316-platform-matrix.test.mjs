/**
 * ATS-316 / ai-test-studio/platform-matrix/1 -- deterministic digest and honest
 * platform-boundary assertions.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PLATFORM_MATRIX_CONTRACT, canonicalJson, digestOf, probePlatform, renderMarkdown } from '../tools/probe_platform_matrix.mjs';

const root = path.resolve(import.meta.dirname, '..');

test('UT-316-01: canonicalJson ignores undefined and keeps array order', () => {
  assert.equal(canonicalJson({ b: 2, a: undefined, c: 1 }), '{"b":2,"c":1}');
  assert.equal(canonicalJson({ x: [3, 1, 2] }), '{"x":[3,1,2]}');
  assert.equal(digestOf({ a: 1, b: 2 }), digestOf({ b: 2, a: 1 }));
  assert.notEqual(digestOf({ a: [1, 2] }), digestOf({ a: [2, 1] }));
});

test('UT-316-02: real probe reports Windows measured + macOS/Linux unverified', () => {
  const r = probePlatform();
  assert.equal(r.contract, PLATFORM_MATRIX_CONTRACT);
  assert.equal(r.host.platform, process.platform);
  assert.equal(r.digest, digestOf({ ...r, digest: undefined }));
  assert.deepEqual([...r.unverifiedPlatforms], ['darwin', 'linux']);
  assert.equal(r.capabilities.bridgeNode.status, 'verified');
  assert.equal(r.capabilities.localTms.status, 'verified');
  assert.equal(r.capabilities.dockerDaemon.status, 'unavailable');
  assert.equal(r.capabilities.webview2Runtime.status, 'not-probed');
  const md = renderMarkdown(r);
  assert.ok(md.includes('macOS (darwin) | 未验证'));
  assert.ok(md.includes('Linux | 未验证'));
  assert.ok(md.includes(r.digest));
});

test('UT-316-03: committed evidence file matches a fresh probe digest shape', () => {
  const json = JSON.parse(fs.readFileSync(path.join(root, 'docs/evidence/PLATFORM-MATRIX.json'), 'utf8'));
  const md = fs.readFileSync(path.join(root, 'docs/evidence/PLATFORM-MATRIX.md'), 'utf8');
  assert.equal(json.contract, PLATFORM_MATRIX_CONTRACT);
  assert.equal(json.digest, digestOf({ ...json, digest: undefined }));
  assert.ok(md.includes(json.digest));
});
