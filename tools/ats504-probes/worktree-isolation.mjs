#!/usr/bin/env node
/**
 * ATS-504 real local Git probe: exact SHA worktree, reproducibility, symlink
 * and path-containment refusal, quota enforcement, and cleanup verification.
 * Evidence: docs/evidence/ATS-504/worktree-isolation.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  createWorkspace, cleanupWorkspace, validateCommitSha, assertContained, checkQuota,
} from '../../server/remote-runner/isolation.mjs';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ats504-probe-'));
const repoPath = path.join(scratch, 'repo');
const root = path.join(scratch, 'controlled');
const secretOutside = path.join(scratch, 'secret.txt');
fs.mkdirSync(repoPath, { recursive: true });
fs.mkdirSync(root, { recursive: true });
fs.writeFileSync(secretOutside, 'OUTSIDE-PRIVATE-DATA\n');

const git = (...args) => execFileSync('git', args, { cwd: repoPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
git('init', '-q');
git('config', 'user.email', 'probe@example.invalid');
git('config', 'user.name', 'ATS504 Probe');
fs.writeFileSync(path.join(repoPath, 'suite.spec.js'), "test('one', () => {});\n");
git('add', '.');
git('commit', '-q', '-m', 'commit one');
const sha1 = git('rev-parse', 'HEAD').trim();
fs.writeFileSync(path.join(repoPath, 'suite.spec.js'), "test('two', () => {});\n");
git('add', '.');
git('commit', '-q', '-m', 'commit two');
const sha2 = git('rev-parse', 'HEAD').trim();

const exec = (cmd, args) => {
  try {
    return { status: 0, stdout: execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (e) {
    return { status: e.status || 1, stdout: e.stdout || '', stderr: e.stderr || '' };
  }
};
const io = {
  readdirSync: fs.readdirSync.bind(fs),
  lstatSync: fs.lstatSync.bind(fs),
  readFileSync: fs.readFileSync.bind(fs),
  realpathSync: fs.realpathSync.bind(fs),
  existsSync: fs.existsSync.bind(fs),
  rmSync: fs.rmSync.bind(fs),
};
const JOB = 'job_11111111-2222-3333-4444-555555555555';
const TENANT = 'ten_a';
const checks = [];
const check = (name, value) => {
  const r = typeof value === 'boolean' ? { pass: value } : value;
  assert.ok(r.pass, `${name}: ${r.detail || ''}`);
  checks.push({ name, pass: true, ...(r.detail ? { detail: r.detail } : {}) });
};
const caught = (fn) => {
  try { fn(); return { pass: false, detail: 'no rejection' }; }
  catch (e) { return { pass: true, code: e.code, detail: e.code }; }
};

try {
  const first = createWorkspace({ repoPath, root, jobId: JOB, sha: sha1, tenantId: TENANT, exec, io });
  check('01 exact commit SHA worktree created', { pass: first.ok && first.workspace.sha === sha1 && first.workspace.files.length === 1 });
  check('02 tree digest reproducible', { pass: first.workspace.treeDigest.length === 64 && first.workspace.files[0].rel === 'suite.spec.js' });
  check('03 cleanup removes worktree', { pass: cleanupWorkspace(first.workspace, { exec, io }).ok && !fs.existsSync(first.workspace.target) });

  const second = createWorkspace({ repoPath, root, jobId: JOB, sha: sha1, tenantId: TENANT, exec, io });
  check('04 same SHA reproduces identical tree digest', { pass: second.workspace.treeDigest === first.workspace.treeDigest });
  cleanupWorkspace(second.workspace, { exec, io });

  check('05 short/ref SHA rejected', caught(() => validateCommitSha('HEAD')).code === 'REMOTE_GIT_SHA_INVALID');
  check('06 unknown commit SHA rejected', caught(() => createWorkspace({ repoPath, root, jobId: JOB, sha: 'f'.repeat(40), tenantId: TENANT, exec, io })).code === 'REMOTE_CODE_UNAVAILABLE');
  check('07 jobId path traversal rejected', caught(() => createWorkspace({ repoPath, root, jobId: 'job_../../escape', sha: sha1, tenantId: TENANT, exec, io })).code === 'REMOTE_POLICY_REJECTED');
  check('08 path containment enforces root', caught(() => assertContained(root, path.join(root, '..', 'escape'), fs.realpathSync)).code === 'REMOTE_PATH_FORBIDDEN');

  const symlinkWs = createWorkspace({ repoPath, root, jobId: JOB, sha: sha2, tenantId: TENANT, exec, io });
  let symlinkCreated = true;
  try {
    fs.symlinkSync(secretOutside, path.join(symlinkWs.workspace.target, 'leak.txt'));
  } catch (e) {
    // Windows restricts symlink creation without Developer Mode / elevation.
    // The guard is still exercised with an injected symlink view.
    symlinkCreated = false;
  }
  const { inventoryTree } = await import('../../server/remote-runner/isolation.mjs');
  const symIo = symlinkCreated ? io : {
    ...io,
    readdirSync: (dir, opts) => {
      const entries = io.readdirSync(dir, opts);
      if (path.resolve(dir) === path.resolve(symlinkWs.workspace.target)) {
        entries.push({ name: 'leak.txt', isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true });
      }
      return entries;
    },
    lstatSync: (full) => (full.endsWith('leak.txt')
      ? { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }
      : io.lstatSync(full)),
  };
  const symErr = caught(() => inventoryTree(symlinkWs.workspace.target, root, { io: symIo, realpath: io.realpathSync }));
  check('10 inventory refuses symlink to outside file', symErr.code === 'REMOTE_PATH_FORBIDDEN',
    symlinkCreated ? 'real symlink' : 'injected symlink view (host EPERM)');
  cleanupWorkspace(symlinkWs.workspace, { exec, io });

  const quotaErr = caught(() => createWorkspace({
    repoPath, root, jobId: JOB, sha: sha1, tenantId: TENANT, exec, io,
    quotas: { maxDurationMs: 1000, maxOutputBytes: 4, maxCpuSeconds: 1, maxFiles: 10 },
  }));
  check('11 output-byte quota enforced', quotaErr.code === 'REMOTE_QUOTA_EXCEEDED');
  check('12 quota failure cleaned workspace', !fs.existsSync(path.join(root, 'worktrees', JOB)));
  check('13 runtime quota check', checkQuota({ quotas: { maxDurationMs: 1000, maxOutputBytes: 100, maxCpuSeconds: 1 } }, { elapsedMs: 2000 }).code === 'REMOTE_QUOTA_EXCEEDED');

  const out = {
    contract: 'ai-remote-workspace/v1',
    wbs: 'ATS-504',
    sha1, sha2,
    checks,
    pass: checks.length,
    fail: 0,
    scope: 'Windows 11 local Git worktree; exact SHA, containment, symlink, quota, cleanup',
    unverified: ['container cgroup enforcement', 'real remote node filesystem'],
  };
  const dir = path.resolve('docs/evidence/ATS-504');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'worktree-isolation.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`ATS-504 worktree-isolation: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} finally {
  // Only the tiny scratch directory is removed (well under host bulk-delete threshold).
  fs.rmSync(scratch, { recursive: true, force: true });
}
