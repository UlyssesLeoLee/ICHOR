/**
 * ATS-406 ｜ Worktree 候选与可读差异（worktree-candidate/v1）
 *
 * 把 ATS-405 的候选草稿文件（只读）落地到**独立 Git worktree**，并产出人类
 * 可读的 unified diff。硬约束见 docs/64：
 *
 *   1. 绝不自动 git commit / push / add（暂存）/ tag。git 调用集中在 runGit()，
 *      白名单只有 rev-parse / status / cat-file / worktree list|add|remove；
 *      commitCandidate() 是永远拒绝的结构化入口。静态守护见
 *      tools/ats406-probes/no-auto-commit.mjs。
 *   2. 候选只写刚创建的 worktree（candidates/<fileName>，COPYFILE_EXCL），
 *      diff 写同一 worktree（flag wx）；源工作树零文件写入（.git 管理元数据
 *      由 git worktree 自身维护，属例外）。
 *   3. 路径越界 / 目标已存在 / 脏仓库 / 非仓库 / 非法草稿一律结构化拒绝，
 *      不另名、不重试、不覆盖。
 *   4. 失败只清理本调用刚创建且仍被 Git 注册的 worktree；未知目标拒删。
 *
 * 本模块不 spawn 除 git 以外的进程，不写源工作树，不挂 HTTP 路由。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { DRAFT_EXECUTION_GUARD, readProvenanceFromCode } from '../generator.mjs';

/** 本层契约版本。 */
export const WORKTREE_CONTRACT_VERSION = 'worktree-candidate/v1';
/** 错误码；调用方按 err.code 分支，不解析消息文本。 */
export const WORKTREE_ERROR_CODES = Object.freeze([
  'WORKTREE_REQUEST_INVALID',
  'WORKTREE_INVALID_REPOSITORY',
  'WORKTREE_DIRTY_REPOSITORY',
  'WORKTREE_PATH_ESCAPE',
  'WORKTREE_ALREADY_EXISTS',
  'WORKTREE_TARGET_EXISTS',
  'WORKTREE_DRAFT_INVALID',
  'WORKTREE_NOT_MANAGED',
  'WORKTREE_DIFF_TOO_LARGE',
  'WORKTREE_COMMIT_FORBIDDEN',
  'WORKTREE_INTERNAL_ERROR',
]);

const DRAFT_FILENAME_PATTERN = /^ti_[0-9a-f]{24}\.spec\.mjs\.draft$/;
const INTENT_ID_PATTERN = /^ti_[0-9a-f]{24}$/;
const HEX40 = /^[0-9a-f]{40}$/;
const MAX_DIFF_LINES = 20_000;
const MAX_DIFF_CELLS = 4_000_000;
const BODY_LIMIT = 1024 * 1024;
const CANDIDATE_SUBDIR = 'candidates';
const DIFF_FILE_NAME = 'ats406-candidate.diff';

function fail(code, message, details) {
  const error = new Error(message);
  error.code = code;
  if (details !== undefined) error.details = details;
  throw error;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function samePath(a, b) {
  if (process.platform === 'win32') return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  return path.resolve(a) === path.resolve(b);
}

/** child 必须在 parent 内（可含等于）；两段都先 realpath，拒绝 symlink 逃逸。 */
function inside(parent, child, allowEqual = false) {
  const rel = path.relative(parent, child);
  if (rel === '') return allowEqual;
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function requireAbsolute(value, name) {
  if (typeof value !== 'string' || !value.trim() || !path.isAbsolute(value)) {
    fail('WORKTREE_REQUEST_INVALID', `${name} must be an absolute path`, { name });
  }
  return path.resolve(value);
}

function realpathOf(target, code = 'WORKTREE_PATH_ESCAPE') {
  try {
    return fs.realpathSync.native(target);
  } catch {
    fail(code, `the path does not exist or cannot be resolved: ${path.basename(target)}`);
  }
}

/**
 * 唯一的 git 调用入口。这里先过 ALLOWED-GIT 标记，静态守护按该标记与字面
 * argv 双重校验；任何新增 git 写子命令都会被守护变红。
 */
function runGit(repoRoot, args, { allowFailure = false } = {}) {
  // ALLOWED-GIT: read-only rev-parse/status/cat-file and worktree list|add|remove only
  const result = spawnSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) {
    fail('WORKTREE_INVALID_REPOSITORY', 'git is not available in this environment', {
      reason: result.error.code ?? 'spawn-error',
    });
  }
  // Mutation anchor (M4a): git failure refusal is load-bearing.
  if (result.status !== 0 && !allowFailure) {
    const stderr = String(result.stderr ?? '');
    if (args[0] === 'worktree' && args[1] === 'add'
      && /already exists|already registered|is a working tree/i.test(stderr)) {
      fail('WORKTREE_ALREADY_EXISTS', 'the worktree target is already registered with git');
    }
    fail('WORKTREE_INVALID_REPOSITORY', `git ${args[0]} failed`, {
      subcommand: args[0], status: result.status,
    });
  }
  return { stdout: result.stdout ?? '', stderr: result.stderr ?? '', status: result.status ?? 1 };
}

/** 非仓库 / bare / HEAD 不可解析：结构化拒绝。 */
function assertGitRepository(repoRoot) {
  // Mutation anchor (M4b): the repository preflight is load-bearing.
  const top = runGit(repoRoot, ['rev-parse', '--show-toplevel']).stdout.trim();
  // Mutation anchor (M4c): an empty/unusable repository must be refused.
  if (!top) fail('WORKTREE_INVALID_REPOSITORY', 'the path is not a Git work tree');
  if (runGit(repoRoot, ['rev-parse', '--is-inside-work-tree']).stdout.trim() !== 'true') {
    fail('WORKTREE_INVALID_REPOSITORY', 'the path is not inside a Git working tree');
  }
  if (runGit(repoRoot, ['rev-parse', '--is-bare-repository']).stdout.trim() !== 'false') {
    fail('WORKTREE_INVALID_REPOSITORY', 'bare repositories are not supported');
  }
  return realpathOf(top, 'WORKTREE_INVALID_REPOSITORY');
}

/** 脏工作树（含未跟踪文件）拒绝；不自动清理、不 stash。 */
function assertClean(repoRoot) {
  const status = runGit(repoRoot, ['status', '--porcelain', '--untracked-files=all']).stdout;
  // Mutation anchor (M3): the dirty-tree gate is load-bearing.
  if (status.trim()) {
    fail('WORKTREE_DIRTY_REPOSITORY', 'the source worktree is dirty; commit/stash by a human first', {
      entries: status.trim().split('\n').length,
    });
  }
}

function registeredWorktrees(repoRoot) {
  const out = runGit(repoRoot, ['worktree', 'list', '--porcelain']).stdout;
  return out.split('\n')
    .map((line) => (line.startsWith('worktree ') ? line.slice('worktree '.length).trim() : null))
    .filter(Boolean)
    .map((p) => path.resolve(p));
}

/** 目标路径边界 + 已存在检查（目录/文件/已注册 worktree）。 */
function assertTargetFree(repoRoot, worktreeRootReal, target) {
  const parentReal = realpathOf(path.dirname(target));
  if (!inside(worktreeRootReal, parentReal, true)) {
    fail('WORKTREE_PATH_ESCAPE', 'the worktree target escapes the authorised worktree root');
  }
  const safeTarget = path.join(parentReal, path.basename(target));
  if (!inside(worktreeRootReal, safeTarget) || samePath(safeTarget, worktreeRootReal)) {
    fail('WORKTREE_PATH_ESCAPE', 'the worktree target escapes the authorised worktree root');
  }
  // Mutation anchor (M2a): the filesystem pre-check is load-bearing.
  if (fs.existsSync(safeTarget)) {
    fail('WORKTREE_ALREADY_EXISTS', 'the worktree target already exists; existing code is never overwritten');
  }
  // Mutation anchor (M2b): the git-registration pre-check is load-bearing.
  if (registeredWorktrees(repoRoot).some((p) => samePath(p, safeTarget))) {
    fail('WORKTREE_ALREADY_EXISTS', 'the worktree target is already registered with git');
  }
  return safeTarget;
}

/** 草稿只读校验：文件名白名单 + ATS-405 守卫 + 可复算溯源。 */
function readDraft(draftPath, candidateRootReal) {
  const draftReal = realpathOf(draftPath, 'WORKTREE_DRAFT_INVALID');
  // Mutation anchor (M1c): candidate-root containment is load-bearing.
  if (!inside(candidateRootReal, draftReal)) {
    fail('WORKTREE_PATH_ESCAPE', 'the draft file escapes the authorised candidate root');
  }
  const fileName = path.basename(draftReal);
  if (!DRAFT_FILENAME_PATTERN.test(fileName)) {
    fail('WORKTREE_DRAFT_INVALID', 'the draft filename is not an ATS-405 candidate filename', { fileName });
  }
  const code = fs.readFileSync(draftReal, 'utf8');
  // Mutation anchor (M1b): the emitted execution guard is still required here.
  if (!code.includes(DRAFT_EXECUTION_GUARD)) {
    fail('WORKTREE_DRAFT_INVALID', 'the draft carries no ATS-405 execution guard');
  }
  let provenance;
  try {
    provenance = readProvenanceFromCode(code);
  } catch (error) {
    fail('WORKTREE_DRAFT_INVALID', 'the draft provenance header is missing or invalid', {
      cause: error?.code ?? null,
    });
  }
  if (!INTENT_ID_PATTERN.test(provenance?.intentId ?? '')
    || fileName !== `${provenance.intentId}.spec.mjs.draft`) {
    fail('WORKTREE_DRAFT_INVALID', 'the draft provenance intentId does not match its filename');
  }
  return { code, fileName, provenance, sha256: sha256(code), path: draftReal };
}

/* ------------------------------------------------------------------ */
/* 人类可读 unified diff（零依赖，确定性）                              */
/* ------------------------------------------------------------------ */

function splitLines(text) {
  if (!text) return { lines: [], noEofNewline: false };
  const noEofNewline = !text.endsWith('\n');
  const lines = text.split('\n');
  if (!noEofNewline) lines.pop();
  return { lines, noEofNewline };
}

function diffEntries(oldText, newText) {
  const a = splitLines(oldText).lines;
  const b = splitLines(newText).lines;
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    fail('WORKTREE_DIFF_TOO_LARGE', 'the candidate exceeds the diff line limit', {
      oldLines: a.length, newLines: b.length,
    });
  }
  if ((a.length + 1) * (b.length + 1) > MAX_DIFF_CELLS) {
    fail('WORKTREE_DIFF_TOO_LARGE', 'the candidate exceeds the diff size limit', {
      oldLines: a.length, newLines: b.length,
    });
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      ops.push({ kind: 'equal', text: a[i] }); i += 1; j += 1;
    } else if (j < b.length && (i === a.length || dp[i][j + 1] >= dp[i + 1][j])) {
      ops.push({ kind: 'add', text: b[j] }); j += 1;
    } else {
      ops.push({ kind: 'remove', text: a[i] }); i += 1;
    }
  }
  let oldLine = 1;
  let newLine = 1;
  const entries = ops.map((op) => {
    if (op.kind === 'equal') return { ...op, old: oldLine++, new: newLine++ };
    if (op.kind === 'remove') return { ...op, old: oldLine++, new: null };
    return { ...op, old: null, new: newLine++ };
  });
  return { entries, noEofNewline: splitLines(newText).noEofNewline };
}

/**
 * 生成 unified diff（上下文 3 行）。返回值 `text` 可直接贴入评审。
 */
export function unifiedDiff({
  oldText = '', newText = '', fromLabel = 'a/file', toLabel = 'b/file', gitFromLabel, context = 3,
} = {}) {
  const { entries, noEofNewline } = diffEntries(oldText, newText);
  const changed = entries.map((e, index) => (e.kind === 'equal' ? -1 : index)).filter((i) => i >= 0);
  const ranges = [];
  for (const index of changed) {
    const start = Math.max(0, index - context);
    const end = Math.min(entries.length, index + context + 1);
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }
  const lines = [];
  const isNew = !oldText;
  const gitFrom = gitFromLabel ?? (fromLabel === '/dev/null'
    ? `a/${toLabel.replace(/^b\//, '')}` : fromLabel);
  lines.push(`diff --git ${gitFrom} ${toLabel}`);
  if (isNew) lines.push('new file mode 100644');
  lines.push(`--- ${fromLabel}`);
  lines.push(`+++ ${toLabel}`);
  let added = 0;
  let removed = 0;
  for (const range of ranges) {
    const slice = entries.slice(range.start, range.end);
    const olds = slice.filter((e) => e.old !== null).map((e) => e.old);
    const news = slice.filter((e) => e.new !== null).map((e) => e.new);
    let oldStart = olds.length ? olds[0] : 0;
    let newStart = news.length ? news[0] : 0;
    if (!olds.length && oldStart > 0) oldStart -= 1;
    if (!news.length && newStart > 0) newStart -= 1;
    lines.push(`@@ -${oldStart},${olds.length} +${newStart},${news.length} @@`);
    for (const entry of slice) {
      const prefix = entry.kind === 'equal' ? ' ' : (entry.kind === 'add' ? '+' : '-');
      // Mutation anchor (M7): diff body emission is load-bearing.
      lines.push(`${prefix}${entry.text}`);
      if (entry.kind === 'add') added += 1;
      if (entry.kind === 'remove') removed += 1;
    }
  }
  if (noEofNewline) lines.push('\\ No newline at end of file');
  return { text: lines.join('\n') + '\n', stats: { added, removed, hunks: ranges.length } };
}

/* ------------------------------------------------------------------ */
/* worktree 生命周期                                                   */
/* ------------------------------------------------------------------ */

function assertManaged(repoRoot, worktreeRootReal, worktreePath) {
  const resolved = path.resolve(worktreePath);
  if (!inside(worktreeRootReal, resolved)) {
    fail('WORKTREE_NOT_MANAGED', 'the target is outside the authorised worktree root');
  }
  if (!registeredWorktrees(repoRoot).some((p) => samePath(p, resolved))) {
    fail('WORKTREE_NOT_MANAGED', 'the target is not a registered git worktree');
  }
  const gitFile = path.join(resolved, '.git');
  // Git 在 Windows 上写 '/'，posix 上写 '/'；统一分隔符后再比对。
  const link = fs.existsSync(gitFile) ? fs.readFileSync(gitFile, 'utf8').replace(/\\/g, '/') : '';
  if (!link.includes('/.git/worktrees/')) {
    fail('WORKTREE_NOT_MANAGED', 'the target has no git worktree administrative link');
  }
  return resolved;
}

/** 安全清理：只删「已注册 + 位于授权根 + 带 .git 链接」的本服务 worktree。 */
export function cleanupCandidateWorktree({ repoRoot, worktreeRoot, worktreePath } = {}) {
  const repo = requireAbsolute(repoRoot, 'repoRoot');
  const root = requireAbsolute(worktreeRoot, 'worktreeRoot');
  if (!fs.existsSync(root)) fail('WORKTREE_REQUEST_INVALID', 'worktreeRoot does not exist');
  const rootReal = realpathOf(root);
  assertGitRepository(repo);
  const target = assertManaged(repo, rootReal, worktreePath);
  const topReal = realpathOf(repo, 'WORKTREE_INVALID_REPOSITORY');
  if (samePath(target, topReal) || samePath(target, rootReal) || inside(topReal, target)) {
    fail('WORKTREE_NOT_MANAGED', 'refusing to clean a path inside the source repository');
  }
  const removed = runGit(repo, ['worktree', 'remove', '-f', '-f', '--', target], { allowFailure: true });
  if (removed.status !== 0 && fs.existsSync(target)) {
    // 目录仍在：仅在它仍是同一注册 worktree 时回收空壳。
    if (registeredWorktrees(repo).some((p) => samePath(p, target))) {
      fs.rmSync(target, { recursive: true, force: true });
    }
  }
  if (fs.existsSync(target)) fail('WORKTREE_NOT_MANAGED', 'the worktree could not be safely removed');
  return { removed: true, worktree: path.basename(target) };
}

/** 永远拒绝的提交入口：把「顺手提交」变成结构化错误（ATS-210）。 */
export function commitCandidate() {
  fail('WORKTREE_COMMIT_FORBIDDEN',
    'ATS-406 never commits, stages, pushes or tags; a human owns every git write');
}

/**
 * 创建 worktree 服务。三个根目录必须显式给出且为绝对路径。
 */
export function createWorktreeService({ repoRoot, candidateRoot, worktreeRoot, now = () => Date.now() } = {}) {
  const repo = requireAbsolute(repoRoot, 'repoRoot');
  const candidate = requireAbsolute(candidateRoot, 'candidateRoot');
  const root = requireAbsolute(worktreeRoot, 'worktreeRoot');
  for (const [name, dir] of [['candidateRoot', candidate], ['worktreeRoot', root]]) {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      fail('WORKTREE_REQUEST_INVALID', `${name} must be an existing directory`);
    }
  }
  const candidateReal = realpathOf(candidate);
  const rootReal = realpathOf(root);

  async function create({ draftPath, baseCommit } = {}) {
    if (typeof draftPath !== 'string' || !draftPath.trim()) {
      fail('WORKTREE_REQUEST_INVALID', 'draftPath is required');
    }
    if (baseCommit !== undefined && (typeof baseCommit !== 'string' || !HEX40.test(baseCommit))) {
      fail('WORKTREE_REQUEST_INVALID', 'baseCommit must be a 40-hex commit id');
    }
    const topReal = assertGitRepository(repo);
    // Mutation anchor (M1a): the worktree root must not sit inside the source repo.
    if (samePath(rootReal, topReal) || inside(topReal, rootReal)) {
      fail('WORKTREE_PATH_ESCAPE', 'worktreeRoot must be outside the source repository');
    }
    // Mutation anchor (M2c): the dirty-tree gate is load-bearing.
    assertClean(repo);

    const draft = readDraft(path.resolve(draftPath), candidateReal);
    const targetName = `ats406-${draft.provenance.intentId}`;
    const target = assertTargetFree(repo, rootReal, path.join(rootReal, targetName));

    const resolvedBase = baseCommit
      ? runGit(repo, ['rev-parse', '--verify', `${baseCommit}^{commit}`]).stdout.trim()
      : runGit(repo, ['rev-parse', '--verify', 'HEAD^{commit}']).stdout.trim();
    if (!HEX40.test(resolvedBase)) {
      fail('WORKTREE_REQUEST_INVALID', 'the requested base commit cannot be resolved');
    }

    let created = false;
    try {
      runGit(repo, ['worktree', 'add', '--detach', target, resolvedBase]);
      created = true;
      if (!registeredWorktrees(repo).some((p) => samePath(p, target))) {
        fail('WORKTREE_INVALID_REPOSITORY', 'the created worktree is not registered with git');
      }
      const targetReal = realpathOf(target);
      if (!inside(rootReal, targetReal)) {
        fail('WORKTREE_PATH_ESCAPE', 'the created worktree escapes the authorised root');
      }
      const candidateRelative = `${CANDIDATE_SUBDIR}/${draft.fileName}`;
      const candidateTarget = path.join(target, CANDIDATE_SUBDIR, draft.fileName);
      fs.mkdirSync(path.dirname(candidateTarget), { recursive: true });
      // Mutation anchor (M5): exclusive create is load-bearing.
      if (fs.existsSync(candidateTarget)) {
        fail('WORKTREE_TARGET_EXISTS', 'the candidate file already exists in the worktree');
      }
      fs.copyFileSync(draft.path, candidateTarget, fs.constants.COPYFILE_EXCL);

      const diff = unifiedDiff({
        oldText: '',
        newText: draft.code,
        fromLabel: '/dev/null',
        gitFromLabel: `a/${candidateRelative}`,
        toLabel: `b/${candidateRelative}`,
      });
      // Mutation anchor (M6): writing the diff is load-bearing for review.
      const diffPath = path.join(target, DIFF_FILE_NAME);
      fs.writeFileSync(diffPath, diff.text, { encoding: 'utf8', flag: 'wx' });

      return {
        contract: WORKTREE_CONTRACT_VERSION,
        worktreePath: target,
        worktreeName: path.basename(target),
        baseCommit: resolvedBase,
        draft: { fileName: draft.fileName, sha256: draft.sha256, provenance: draft.provenance },
        candidate: {
          relativePath: candidateRelative,
          sha256: sha256(fs.readFileSync(candidateTarget, 'utf8')),
          bytes: fs.statSync(candidateTarget).size,
        },
        diff: {
          text: diff.text,
          relativePath: DIFF_FILE_NAME,
          sha256: sha256(diff.text),
          stats: diff.stats,
        },
        createdAt: now(),
      };
    } catch (error) {
      // Mutation anchor (M8): failure cleanup is load-bearing.
      if (created) {
        cleanupCandidateWorktree({ repoRoot: repo, worktreeRoot: root, worktreePath: target });
      }
      throw error;
    }
  }

  function cleanup({ worktreePath } = {}) {
    return cleanupCandidateWorktree({ repoRoot: repo, worktreeRoot: root, worktreePath });
  }

  return Object.freeze({ create, cleanup, describe: describeWorktreeContract, repoRoot: repo });
}

/* ------------------------------------------------------------------ */
/* handler 导出（集成者接线；本泳道不改 server/index.mjs）              */
/* ------------------------------------------------------------------ */

const CLIENT_CODES = new Set([
  'WORKTREE_REQUEST_INVALID', 'WORKTREE_INVALID_REPOSITORY', 'WORKTREE_PATH_ESCAPE',
  'WORKTREE_DRAFT_INVALID', 'WORKTREE_NOT_MANAGED', 'WORKTREE_DIFF_TOO_LARGE',
  'WORKTREE_COMMIT_FORBIDDEN', 'INVALID_REQUEST_BODY', 'WORKTREE_BODY_TOO_LARGE',
]);
const CONFLICT_CODES = new Set(['WORKTREE_ALREADY_EXISTS', 'WORKTREE_TARGET_EXISTS', 'WORKTREE_DIRTY_REPOSITORY']);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 契约描述：不含任何密钥、端点或本机绝对路径。 */
export function describeWorktreeContract() {
  return {
    contract: WORKTREE_CONTRACT_VERSION,
    errorCodes: [...WORKTREE_ERROR_CODES],
    gitAllowlist: ['rev-parse', 'status', 'cat-file', 'worktree list', 'worktree add', 'worktree remove'],
    candidatePolicy:
      'candidate files are copied ONLY into a freshly created, detached git worktree outside the source repo, using COPYFILE_EXCL; the source worktree has no file writes (git administrative metadata under .git excepted).',
    refusalPolicy:
      'path escapes (realpath checked), pre-existing targets, dirty or invalid repositories, and invalid drafts are structured refusals; nothing is renamed, retried or overwritten.',
    commitPolicy:
      'there is no git add (staging), commit, push or tag path. commitCandidate() always throws WORKTREE_COMMIT_FORBIDDEN; a static guard scans the module and an --inject negative control proves it can turn red. The human owns every git write (ATS-210).',
    cleanupPolicy:
      'a failure removes only the just-created worktree; cleanupCandidateWorktree() requires an active git registration, an authorised parent and a .git link, and refuses unknown paths with WORKTREE_NOT_MANAGED.',
    diffPolicy:
      'the unified diff is deterministic for a draft plus base commit, written as ats406-candidate.diff with exclusive create, and returned as text with sha256 and hunk stats; it is review material, not an approval.',
  };
}

/**
 * 创建 worktree API handler。集成者在 `/api/` 会话闸门之后挂载：
 *   const worktreeApi = createWorktreeHandler({ service: createWorktreeService({...}) });
 *   if (await worktreeApi(req, res)) return;
 */
export function createWorktreeHandler({ service } = {}) {
  if (!service || typeof service.create !== 'function' || typeof service.cleanup !== 'function') {
    fail('WORKTREE_REQUEST_INVALID', 'a worktree service is required');
  }
  const respond = (res, status, obj) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(obj));
  };
  const err = (res, status, code) => respond(res, status, { error: code });
  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        const e = new Error('body too large');
        e.code = 'WORKTREE_BODY_TOO_LARGE';
        reject(e);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch {
        const e = new Error('invalid body');
        e.code = 'INVALID_REQUEST_BODY';
        reject(e);
      }
    });
    req.on('error', () => {
      const e = new Error('invalid body');
      e.code = 'INVALID_REQUEST_BODY';
      reject(e);
    });
  });

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== '/api/worktree' && !p.startsWith('/api/worktree/')) return false;
    try {
      if (p === '/api/worktree/contract') {
        if (req.method !== 'GET') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        respond(res, 200, service.describe());
        return true;
      }
      if (p === '/api/worktree/candidates') {
        if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        const body = await readBody(req);
        if (typeof body.draftPath !== 'string') { err(res, 400, 'WORKTREE_REQUEST_INVALID'); return true; }
        const result = await service.create({ draftPath: body.draftPath, baseCommit: body.baseCommit });
        // 不回显绝对路径：只给工作树名、文件名、相对路径与摘要。
        respond(res, 200, {
          worktree: result.worktreeName,
          baseCommit: result.baseCommit,
          draft: { fileName: result.draft.fileName, sha256: result.draft.sha256 },
          candidate: result.candidate,
          diff: { text: result.diff.text, relativePath: result.diff.relativePath, sha256: result.diff.sha256, stats: result.diff.stats },
        });
        return true;
      }
      if (p === '/api/worktree/cleanup') {
        if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        const body = await readBody(req);
        if (typeof body.worktreePath !== 'string') { err(res, 400, 'WORKTREE_REQUEST_INVALID'); return true; }
        respond(res, 200, service.cleanup({ worktreePath: body.worktreePath }));
        return true;
      }
      err(res, 404, 'NOT_FOUND');
      return true;
    } catch (e) {
      const code = e?.code ?? '';
      if (CONFLICT_CODES.has(code)) { err(res, 409, code); return true; }
      if (CLIENT_CODES.has(code)) { err(res, 400, code); return true; }
      // 脱敏：意外失败不回显内部消息（可能带绝对路径或栈片段）。
      err(res, 500, 'WORKTREE_INTERNAL_ERROR');
      return true;
    }
  };
}
