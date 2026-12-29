/**
 * ATS-504 ｜ 远程工作树隔离、精确 Git SHA、配额与清理（ai-remote-workspace/v1）
 *
 * 精确 40-hex commit SHA + `git worktree add --detach` 复现代码；工作目录
 * 严格包含于受控根，符号链接逃逸与越权路径一律拒绝；CPU/时长/输出字节配
 * 额按作业校验；任务结束或异常时清理工作树并复验目录已移除。
 *
 * 文件系统与 git 执行均由调用方注入（io / exec），保持核心可确定测试，
 * 并在真实本地 Git 夹具上做端到端探针。
 */
import crypto from 'node:crypto';
import path from 'node:path';

const SHA40 = /^[0-9a-f]{40}$/;
const JOB_ID = /^job_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEFAULT_QUOTAS = Object.freeze({
  maxDurationMs: 600_000,
  maxOutputBytes: 64 * 1024 * 1024,
  maxCpuSeconds: 300,
  maxFiles: 20_000,
});

export class IsolationError extends Error {
  constructor(code, reason) {
    super(`${code}: ${reason}`);
    this.name = 'IsolationError';
    this.code = code;
    this.reason = reason;
  }
}

const fail = (code, reason) => { throw new IsolationError(code, reason); };
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Only a full 40-hex lowercase commit SHA is accepted (never a ref/branch). */
export function validateCommitSha(sha) {
  if (typeof sha !== 'string' || !SHA40.test(sha)) fail('REMOTE_GIT_SHA_INVALID', 'exact 40-hex commit SHA required');
  return sha;
}

export function validateJobId(jobId) {
  if (typeof jobId !== 'string' || !JOB_ID.test(jobId)) fail('REMOTE_POLICY_REJECTED', 'invalid_job_id');
  return jobId;
}

/** Ensure `candidate` is strictly contained in `root` (no symlink or .. escape). */
export function assertContained(root, candidate, realpath) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(candidate);
  const rel = path.relative(resolvedRoot, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    fail('REMOTE_PATH_FORBIDDEN', 'workspace escapes controlled root');
  }
  if (typeof realpath === 'function') {
    const realRoot = path.resolve(realpath(root));
    const realTarget = path.resolve(realpath(candidate));
    const realRel = path.relative(realRoot, realTarget);
    if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel)) {
      fail('REMOTE_PATH_FORBIDDEN', 'symlink escapes controlled root');
    }
  }
  return rel;
}

/** Walk a workspace and hash its regular files, enforcing quotas and containment. */
export function inventoryTree(target, root, { io, quotas = DEFAULT_QUOTAS, realpath } = {}) {
  const files = [];
  let totalBytes = 0;
  const walk = (dir) => {
    for (const entry of io.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const link = io.lstatSync(full);
      if (entry.name === '.git') continue;
      if (link.isSymbolicLink()) fail('REMOTE_PATH_FORBIDDEN', 'symlink not permitted in workspace');
      if (io.realpathSync) assertContained(root, full, io.realpathSync);
      if (link.isDirectory()) {
        if (entry.name === '.git') continue;
        walk(full);
        continue;
      }
      if (!link.isFile()) continue;
      if (files.length >= quotas.maxFiles) fail('REMOTE_QUOTA_EXCEEDED', 'file_count');
      const buf = io.readFileSync(full);
      totalBytes += buf.length;
      if (totalBytes > quotas.maxOutputBytes) fail('REMOTE_QUOTA_EXCEEDED', 'output_bytes');
      files.push({ rel: path.relative(target, full).replace(/\\/g, '/'), bytes: buf.length, sha256: sha256(buf) });
    }
  };
  walk(target);
  files.sort((a, b) => a.rel.localeCompare(b.rel));
  const treeDigest = sha256(files.map((f) => `${f.rel}:${f.sha256}`).join('\n'));
  return { files, totalBytes, treeDigest };
}

export function checkQuota(workspace, { elapsedMs = 0, outputBytes = 0, cpuSeconds = 0 } = {}) {
  const q = workspace.quotas || DEFAULT_QUOTAS;
  if (elapsedMs > q.maxDurationMs) return { ok: false, code: 'REMOTE_QUOTA_EXCEEDED', reason: 'duration' };
  if (outputBytes > q.maxOutputBytes) return { ok: false, code: 'REMOTE_QUOTA_EXCEEDED', reason: 'output_bytes' };
  if (cpuSeconds > q.maxCpuSeconds) return { ok: false, code: 'REMOTE_QUOTA_EXCEEDED', reason: 'cpu_seconds' };
  return { ok: true };
}

/**
 * Create an isolated worktree at an exact commit SHA.
 *
 * `exec(command, args)` returns `{status, stdout, stderr}` (or throws on
 * failure); `io` supplies readdirSync/lstatSync/readFileSync/realpathSync/
 * existsSync/rmSync. On any validation failure the partially created worktree
 * is removed before rethrowing.
 */
export function createWorkspace({
  repoPath,
  root,
  jobId,
  sha,
  tenantId,
  quotas = DEFAULT_QUOTAS,
  exec,
  io,
  now = () => new Date().toISOString(),
}) {
  validateCommitSha(sha);
  validateJobId(jobId);
  if (typeof tenantId !== 'string' || !/^ten_[A-Za-z0-9_-]{1,64}$/.test(tenantId)) {
    fail('REMOTE_TENANT_REQUIRED', 'invalid_tenant');
  }
  const target = path.join(path.resolve(root), 'worktrees', jobId);
  assertContained(root, target);

  const cleanup = () => {
    try { exec('git', ['-C', repoPath, 'worktree', 'remove', '--force', target]); } catch { /* best effort */ }
    try { io.rmSync(target, { recursive: true, force: true }); } catch { /* best effort */ }
  };

  const exists = exec('git', ['-C', repoPath, 'cat-file', '-e', `${sha}^{commit}`]);
  if (exists && exists.status !== 0) {
    fail('REMOTE_CODE_UNAVAILABLE', 'commit not present in repository');
  }
  const added = exec('git', ['-C', repoPath, 'worktree', 'add', '--detach', target, sha]);
  if (added && added.status !== 0) fail('REMOTE_WORKSPACE_DIRTY', 'worktree add failed');
  try {
    assertContained(root, target, io.realpathSync);
    const inventory = inventoryTree(target, root, { io, quotas, realpath: io.realpathSync });
    const workspace = {
      jobId, sha, tenantId, repoPath, root: path.resolve(root), target,
      createdAt: now(), quotas, ...inventory,
    };
    return { ok: true, workspace };
  } catch (e) {
    cleanup();
    throw e;
  }
}

/** Remove a workspace and verify that its directory is gone. */
export function cleanupWorkspace(workspace, { exec, io } = {}) {
  if (!workspace || typeof workspace.target !== 'string') fail('REMOTE_POLICY_REJECTED', 'invalid_workspace');
  assertContained(workspace.root, workspace.target, io.realpathSync);
  const removed = exec('git', ['-C', workspace.repoPath || path.dirname(workspace.root), 'worktree', 'remove', '--force', workspace.target]);
  if (removed && removed.status !== 0) {
    io.rmSync(workspace.target, { recursive: true, force: true });
  }
  try { exec('git', ['-C', workspace.repoPath || path.dirname(workspace.root), 'worktree', 'prune']); } catch { /* best effort */ }
  if (io.existsSync(workspace.target)) fail('REMOTE_WORKSPACE_DIRTY', 'cleanup_incomplete');
  return { ok: true, jobId: workspace.jobId, removed: workspace.target };
}
