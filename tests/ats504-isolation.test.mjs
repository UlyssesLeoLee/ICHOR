// ATS-504: exact SHA policy, path containment and quota checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  validateCommitSha, validateJobId, assertContained, checkQuota, IsolationError,
} from '../server/remote-runner/isolation.mjs';

const rejects = (fn, code) => {
  try { fn(); assert.fail('expected rejection'); }
  catch (e) { assert.equal(e.code, code); assert.ok(e instanceof IsolationError); }
};

test('ATS-504-01: only full lowercase 40-hex commit SHA is accepted', () => {
  assert.equal(validateCommitSha('a'.repeat(40)), 'a'.repeat(40));
  for (const bad of ['HEAD', 'main', 'a'.repeat(39), 'A'.repeat(40), 'g'.repeat(40), '../a'.repeat(40)]) {
    rejects(() => validateCommitSha(bad), 'REMOTE_GIT_SHA_INVALID');
  }
});

test('ATS-504-02: job identifier rejects traversal and path separators', () => {
  const good = 'job_11111111-2222-3333-4444-555555555555';
  assert.equal(validateJobId(good), good);
  for (const bad of ['../escape', 'job_1/../../x', 'job_1\\..\\x', 'job_bad']) {
    rejects(() => validateJobId(bad), 'REMOTE_POLICY_REJECTED');
  }
});

test('ATS-504-03: containment checks reject parent, sibling and symlink escapes', () => {
  const root = path.join(path.sep, 'tmp', 'ats-root');
  const inside = path.join(root, 'worktrees', 'job_1');
  assert.equal(assertContained(root, inside), path.join('worktrees', 'job_1'));
  rejects(() => assertContained(root, path.join(root, '..', 'outside')), 'REMOTE_PATH_FORBIDDEN');
  rejects(() => assertContained(root, path.join(root)), 'REMOTE_PATH_FORBIDDEN');
  const realpath = (p) => (p === inside ? path.join(path.sep, 'tmp', 'elsewhere') : p);
  rejects(() => assertContained(root, inside, realpath), 'REMOTE_PATH_FORBIDDEN');
});

test('ATS-504-04: duration, output and CPU quotas are enforced', () => {
  const workspace = { quotas: { maxDurationMs: 1000, maxOutputBytes: 100, maxCpuSeconds: 2 } };
  assert.equal(checkQuota(workspace, { elapsedMs: 999, outputBytes: 100, cpuSeconds: 2 }).ok, true);
  assert.equal(checkQuota(workspace, { elapsedMs: 1001 }).reason, 'duration');
  assert.equal(checkQuota(workspace, { outputBytes: 101 }).reason, 'output_bytes');
  assert.equal(checkQuota(workspace, { cpuSeconds: 3 }).reason, 'cpu_seconds');
});
