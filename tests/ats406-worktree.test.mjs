/**
 * ATS-406 UT：独立 worktree 候选与可读 diff 的核心断言。
 * 全部夹具在 OS 临时目录；仓库自身的工作树从不作为夹具、从不写入。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator, writeDraft } from '../server/ai/generator.mjs';
import {
  createWorktreeService, cleanupCandidateWorktree, commitCandidate,
  unifiedDiff, describeWorktreeContract, WORKTREE_ERROR_CODES,
} from '../server/ai/worktree/candidate.mjs';

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '用户登录后可以修改昵称。昵称不得为空。' }];
const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
const DRAFT = (await createGenerator().generate({ intent, requirements: REQUIREMENTS })).draft;

function temp(prefix = 'ats406-ut-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const repo = path.join(dir, 'repo');
  const candidates = path.join(dir, 'candidates');
  const worktrees = path.join(dir, 'worktrees');
  fs.mkdirSync(repo);
  fs.mkdirSync(candidates);
  fs.mkdirSync(worktrees);
  return { dir, repo, candidates, worktrees };
}

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function initRepo(repo, extraFiles = {}) {
  git(repo, ['init', '-q']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n');
  for (const [name, content] of Object.entries(extraFiles)) {
    const p = path.join(repo, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  git(repo, ['add', '.']);
  git(repo, ['-c', 'user.name=ATS-406', '-c', 'user.email=ats406@local', 'commit', '-q', '-m', 'base']);
  return git(repo, ['rev-parse', 'HEAD']).trim();
}

function draftIn(candidates, fileName = DRAFT.fileName, code = DRAFT.code) {
  const p = path.join(candidates, fileName);
  fs.writeFileSync(p, code, { flag: 'wx' });
  return p;
}

function snapshot(repo) {
  const out = new Map();
  const walk = (dir, rel = '') => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const abs = path.join(dir, entry.name);
      const key = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(abs, key);
      else out.set(key, sha(fs.readFileSync(abs, 'utf8')));
    }
  };
  walk(repo);
  return out;
}

function service(f) {
  return createWorktreeService({ repoRoot: f.repo, candidateRoot: f.candidates, worktreeRoot: f.worktrees });
}

function code(e, expected) {
  assert.equal(e?.code, expected, `expected ${expected}, got ${e?.code}: ${e?.message}`);
}

test('UT-01 create: candidate + readable diff only inside the detached worktree', async () => {
  const f = temp();
  const base = initRepo(f.repo);
  const draftPath = draftIn(f.candidates);
  const before = snapshot(f.repo);
  const result = await service(f).create({ draftPath });
  assert.equal(result.contract, 'worktree-candidate/v1');
  assert.equal(result.baseCommit, base);
  assert.equal(path.dirname(result.worktreePath), f.worktrees);
  assert.equal(path.basename(result.worktreePath), `ats406-${intent.id}`);
  assert.equal(result.candidate.relativePath, `candidates/${DRAFT.fileName}`);
  assert.equal(fs.readFileSync(path.join(result.worktreePath, result.candidate.relativePath), 'utf8'), DRAFT.code);
  assert.equal(result.candidate.sha256, sha(DRAFT.code));
  assert.ok(result.diff.text.startsWith(`diff --git a/candidates/${DRAFT.fileName} b/candidates/${DRAFT.fileName}\n`));
  assert.ok(result.diff.text.includes('new file mode 100644'));
  assert.ok(result.diff.text.includes('--- /dev/null'));
  assert.ok(result.diff.text.includes(`@@ -0,0 +1,${DRAFT.code.split('\n').length - 1} @@`));
  assert.equal(result.diff.text, fs.readFileSync(path.join(result.worktreePath, 'ats406-candidate.diff'), 'utf8'));
  assert.equal(result.diff.sha256, sha(result.diff.text));
  assert.equal(result.diff.stats.added, DRAFT.code.split('\n').length - 1);
  assert.equal(result.diff.stats.removed, 0);
  assert.equal(git(f.repo, ['rev-parse', 'HEAD']).trim(), base, 'no commit was created');
  assert.equal(git(f.repo, ['status', '--porcelain']).trim(), '', 'source worktree stays clean');
  assert.deepEqual(snapshot(f.repo), before, 'source files are byte-identical');
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-02 diff is deterministic and handles both added and changed lines', () => {
  const a = 'alpha\nbeta\ngamma\n';
  const b = 'alpha\nBETA\ngamma\ndelta\n';
  const one = unifiedDiff({ oldText: a, newText: b, fromLabel: 'a/f', toLabel: 'b/f' });
  const two = unifiedDiff({ oldText: a, newText: b, fromLabel: 'a/f', toLabel: 'b/f' });
  assert.equal(one.text, two.text);
  assert.ok(one.text.includes('@@ -1,3 +1,4 @@'));
  assert.ok(one.text.includes('-beta'));
  assert.ok(one.text.includes('+BETA'));
  assert.ok(one.text.includes('+delta'));
  assert.deepEqual(one.stats, { added: 2, removed: 1, hunks: 1 });
  assert.equal(unifiedDiff({ newText: 'x\n'.repeat(3000) }).stats.added, 3000);
  assert.throws(() => unifiedDiff({ newText: 'x\n'.repeat(20001) }),
    (e) => e.code === 'WORKTREE_DIFF_TOO_LARGE');
});

test('UT-03 path escape: draft outside candidateRoot is refused', async () => {
  const f = temp();
  initRepo(f.repo);
  const outside = path.join(f.dir, 'outside', DRAFT.fileName);
  fs.mkdirSync(path.dirname(outside));
  fs.writeFileSync(outside, DRAFT.code);
  await assert.rejects(() => service(f).create({ draftPath: outside }),
    (e) => { code(e, 'WORKTREE_PATH_ESCAPE'); return true; });
  assert.ok(!fs.existsSync(path.join(f.worktrees, `ats406-${intent.id}`)));
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-04 path escape: worktreeRoot inside the source repository is refused', async () => {
  const f = temp();
  initRepo(f.repo);
  const draftPath = draftIn(f.candidates);
  const nested = path.join(f.repo, 'nested-worktrees');
  fs.mkdirSync(nested);
  const s = createWorktreeService({ repoRoot: f.repo, candidateRoot: f.candidates, worktreeRoot: nested });
  await assert.rejects(() => s.create({ draftPath }),
    (e) => { code(e, 'WORKTREE_PATH_ESCAPE'); return true; });
  assert.equal(fs.readdirSync(nested).length, 0);
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-05 pre-existing target is refused and existing bytes survive', async () => {
  const f = temp();
  initRepo(f.repo);
  const draftPath = draftIn(f.candidates);
  const target = path.join(f.worktrees, `ats406-${intent.id}`);
  fs.mkdirSync(target);
  const sentinel = path.join(target, 'user-file.txt');
  fs.writeFileSync(sentinel, 'do not touch');
  await assert.rejects(() => service(f).create({ draftPath }),
    (e) => { code(e, 'WORKTREE_ALREADY_EXISTS'); return true; });
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'do not touch');
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-06 dirty source worktree (tracked or untracked) is refused', async () => {
  const f = temp();
  initRepo(f.repo);
  const draftPath = draftIn(f.candidates);
  fs.writeFileSync(path.join(f.repo, 'untracked.txt'), 'dirty');
  await assert.rejects(() => service(f).create({ draftPath }),
    (e) => { code(e, 'WORKTREE_DIRTY_REPOSITORY'); return true; });
  fs.rmSync(path.join(f.repo, 'untracked.txt'));
  fs.writeFileSync(path.join(f.repo, 'README.md'), '# dirty tracked\n');
  await assert.rejects(() => service(f).create({ draftPath }),
    (e) => { code(e, 'WORKTREE_DIRTY_REPOSITORY'); return true; });
  assert.ok(!fs.existsSync(path.join(f.worktrees, `ats406-${intent.id}`)));
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-07 non-repository and bare repository are refused', async () => {
  const f = temp();
  initRepo(f.repo);
  const draftPath = draftIn(f.candidates);
  const plain = path.join(f.dir, 'plain');
  fs.mkdirSync(plain);
  await assert.rejects(() => createWorktreeService({
    repoRoot: plain, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
  }).create({ draftPath }), (e) => { code(e, 'WORKTREE_INVALID_REPOSITORY'); return true; });
  const bare = path.join(f.dir, 'bare.git');
  git(f.dir, ['init', '-q', '--bare', bare]);
  await assert.rejects(() => createWorktreeService({
    repoRoot: bare, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
  }).create({ draftPath }), (e) => { code(e, 'WORKTREE_INVALID_REPOSITORY'); return true; });
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-08 invalid draft (no provenance / wrong filename) is refused', async () => {
  const f = temp();
  initRepo(f.repo);
  const stripped = DRAFT.code.split('\n').filter((l) => !l.startsWith('// provenance: ')).join('\n');
  const badPath = draftIn(f.candidates, DRAFT.fileName, stripped);
  await assert.rejects(() => service(f).create({ draftPath: badPath }),
    (e) => { code(e, 'WORKTREE_DRAFT_INVALID'); return true; });
  const wrongName = 'ti_0123456789abcdef01234567.spec.mjs.draft';
  const wrongPath = draftIn(f.candidates, wrongName);
  await assert.rejects(() => service(f).create({ draftPath: wrongPath }),
    (e) => { code(e, 'WORKTREE_DRAFT_INVALID'); return true; });
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-09 existing candidate in the base tree is never overwritten', async () => {
  const f = temp();
  const sentinel = '// existing checked-in code\n';
  initRepo(f.repo, { [`candidates/${DRAFT.fileName}`]: sentinel });
  const draftPath = draftIn(f.candidates);
  const before = snapshot(f.repo);
  await assert.rejects(() => service(f).create({ draftPath }),
    (e) => { code(e, 'WORKTREE_TARGET_EXISTS'); return true; });
  assert.equal(fs.readFileSync(path.join(f.repo, 'candidates', DRAFT.fileName), 'utf8'), sentinel);
  assert.ok(!fs.existsSync(path.join(f.worktrees, `ats406-${intent.id}`)), 'failure cleanup removed the worktree');
  assert.deepEqual(snapshot(f.repo), before);
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-10 cleanup requires a managed worktree and removes a managed one', async () => {
  const f = temp();
  initRepo(f.repo);
  const draftPath = draftIn(f.candidates);
  const result = await service(f).create({ draftPath });
  const foreign = path.join(f.worktrees, 'foreign');
  fs.mkdirSync(foreign);
  fs.writeFileSync(path.join(foreign, 'x.txt'), 'user data');
  assert.throws(() => cleanupCandidateWorktree({
    repoRoot: f.repo, worktreeRoot: f.worktrees, worktreePath: foreign,
  }), (e) => { code(e, 'WORKTREE_NOT_MANAGED'); return true; });
  assert.equal(fs.readFileSync(path.join(foreign, 'x.txt'), 'utf8'), 'user data');
  assert.equal(service(f).cleanup({ worktreePath: result.worktreePath }).removed, true);
  assert.ok(!fs.existsSync(result.worktreePath));
  assert.ok(!git(f.repo, ['worktree', 'list', '--porcelain']).includes(result.worktreePath));
  assert.throws(() => service(f).cleanup({ worktreePath: result.worktreePath }),
    (e) => { code(e, 'WORKTREE_NOT_MANAGED'); return true; });
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-11 commitCandidate is a permanently refusing entry point', () => {
  assert.throws(() => commitCandidate(), (e) => { code(e, 'WORKTREE_COMMIT_FORBIDDEN'); return true; });
});

test('UT-12 explicit base commit, contract description and error surface', async () => {
  const f = temp();
  const base = initRepo(f.repo);
  const draftPath = draftIn(f.candidates);
  const s = service(f);
  const result = await s.create({ draftPath, baseCommit: base });
  assert.equal(result.baseCommit, base);
  await assert.rejects(() => s.create({ draftPath: path.join(f.candidates, 'missing.draft') }),
    (e) => { code(e, 'WORKTREE_DRAFT_INVALID'); return true; });
  await assert.rejects(() => s.create({ draftPath, baseCommit: 'deadbeef' }),
    (e) => { code(e, 'WORKTREE_REQUEST_INVALID'); return true; });
  const described = s.describe();
  assert.deepEqual(described.errorCodes, [...WORKTREE_ERROR_CODES]);
  assert.ok(described.commitPolicy.includes('no git add') && described.commitPolicy.includes('commitCandidate'));
  assert.ok(!JSON.stringify(described).includes(f.repo), 'contract carries no local path');
  s.cleanup({ worktreePath: result.worktreePath });
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-13 symlink escape from candidateRoot is refused when symlinks are available', async () => {
  const f = temp();
  initRepo(f.repo);
  const outside = path.join(f.dir, 'outside', DRAFT.fileName);
  fs.mkdirSync(path.dirname(outside));
  fs.writeFileSync(outside, DRAFT.code);
  const link = path.join(f.candidates, DRAFT.fileName);
  try {
    fs.symlinkSync(outside, link, 'file');
  } catch (e) {
    assert.ok(['EPERM', 'EACCES', 'ENOSYS'].includes(e.code), `unexpected symlink failure: ${e.code}`);
    fs.rmSync(f.dir, { recursive: true, force: true });
    return; // Windows may require developer mode; the traversal case above still applies.
  }
  await assert.rejects(() => service(f).create({ draftPath: link }),
    (e) => { code(e, 'WORKTREE_PATH_ESCAPE'); return true; });
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('UT-14 describeWorktreeContract exposes no absolute paths', () => {
  const json = JSON.stringify(describeWorktreeContract());
  assert.ok(!json.includes('F:\\') && !json.includes(os.tmpdir()));
  assert.ok(json.includes('worktree add') && json.includes('WORKTREE_COMMIT_FORBIDDEN'));
});
