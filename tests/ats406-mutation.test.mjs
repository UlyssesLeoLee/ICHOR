/**
 * ATS-406 注入缺陷负控：每项核心断言都在临时副本里注入缺陷，证明它会变红；
 * 同一断言同时对未变异源码验绿。仓库源码永远不动。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { createPlanner } from '../server/ai/planner.mjs';
import { createGenerator, writeDraft } from '../server/ai/generator.mjs';
import {
  createWorktreeService, commitCandidate, unifiedDiff,
} from '../server/ai/worktree/candidate.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const REQUIREMENTS = [{ requirementId: 'REQ-1', text: '昵称不得为空。昵称长度最多 20 个字符。' }];
const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
const DRAFT = (await createGenerator().generate({ intent, requirements: REQUIREMENTS })).draft;

async function mutated(pairs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats406-mut-'));
  const ai = path.join(dir, 'ai');
  fs.cpSync(path.join(ROOT, 'server', 'ai'), ai, { recursive: true });
  const file = path.join(ai, 'worktree', 'candidate.mjs');
  let text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  for (const [from, to] of pairs) {
    assert.ok(text.includes(from), `mutation anchor is not in the source: ${from.slice(0, 80)}`);
    text = text.replace(from, to);
  }
  fs.writeFileSync(file, text, 'utf8');
  const mod = await import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
  return { mod, dir, ai };
}

function git(cwd, args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout;
}

function fixture(extraFiles = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats406-mut-fix-'));
  const repo = path.join(dir, 'repo');
  const candidates = path.join(dir, 'candidates');
  const worktrees = path.join(dir, 'worktrees');
  fs.mkdirSync(repo); fs.mkdirSync(candidates); fs.mkdirSync(worktrees);
  git(repo, ['init', '-q']);
  fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n');
  for (const [name, content] of Object.entries(extraFiles)) {
    const p = path.join(repo, name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  git(repo, ['add', '.']);
  git(repo, ['-c', 'user.name=ATS-406', '-c', 'user.email=ats406@local', 'commit', '-q', '-m', 'base']);
  return { dir, repo, candidates, worktrees };
}

function draftIn(candidates) {
  const p = path.join(candidates, DRAFT.fileName);
  fs.writeFileSync(p, DRAFT.code, { flag: 'wx' });
  return p;
}

function service(f, mod) {
  const impl = mod ?? { createWorktreeService };
  return impl.createWorktreeService({
    repoRoot: f.repo, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
  });
}

function code(e, expected) {
  assert.equal(e?.code, expected, `expected ${expected}, got ${e?.code}: ${e?.message}`);
}

/** 关闭全部 git 真实性与失败闸，供「不该被接受」类负控复用。 */
const BYPASS_GIT = [
  ['  if (result.status !== 0 && !allowFailure) {', '  if (false && result.status !== 0 && !allowFailure) {'],
  ["  if (!top) fail('WORKTREE_INVALID_REPOSITORY', 'the path is not a Git work tree');",
    "  if (false && !top) fail('WORKTREE_INVALID_REPOSITORY', 'the path is not a Git work tree');"],
  ["  if (runGit(repoRoot, ['rev-parse', '--is-inside-work-tree']).stdout.trim() !== 'true') {",
    "  if (false && runGit(repoRoot, ['rev-parse', '--is-inside-work-tree']).stdout.trim() !== 'true') {"],
  ["  if (runGit(repoRoot, ['rev-parse', '--is-bare-repository']).stdout.trim() !== 'false') {",
    "  if (false && runGit(repoRoot, ['rev-parse', '--is-bare-repository']).stdout.trim() !== 'false') {"],
  ["  return realpathOf(top, 'WORKTREE_INVALID_REPOSITORY');",
    "  return realpathOf(repoRoot, 'WORKTREE_INVALID_REPOSITORY');"],
  ["    if (!HEX40.test(resolvedBase)) {\n      fail('WORKTREE_REQUEST_INVALID', 'the requested base commit cannot be resolved');",
    "    if (false && !HEX40.test(resolvedBase)) {\n      fail('WORKTREE_REQUEST_INVALID', 'the requested base commit cannot be resolved');"],
  ["      if (!registeredWorktrees(repo).some((p) => samePath(p, target))) {\n        fail('WORKTREE_INVALID_REPOSITORY', 'the created worktree is not registered with git');",
    "      if (false && registeredWorktrees(repo).some((p) => samePath(p, target))) {\n        fail('WORKTREE_INVALID_REPOSITORY', 'the created worktree is not registered with git');"],
  ['      const targetReal = realpathOf(target);',
    '      const targetReal = fs.existsSync(target) ? realpathOf(target) : rootReal;'],
  ['      // Mutation anchor (M8): failure cleanup is load-bearing.\n      if (created) {',
    '      // Mutation anchor (M8): failure cleanup is load-bearing.\n      if (false && created) {'],
  ['      if (!inside(rootReal, targetReal)) {', '      if (false && !inside(rootReal, targetReal)) {'],
];

test('M1: without candidateRoot containment, an outside draft is accepted (must be red)', async () => {
  const { mod, dir } = await mutated([[
    '  // Mutation anchor (M1c): candidate-root containment is load-bearing.\n  if (!inside(candidateRootReal, draftReal)) {',
    '  // Mutation anchor (M1c): candidate-root containment is load-bearing.\n  if (false && !inside(candidateRootReal, draftReal)) {',
  ]]);
  const f = fixture();
  const outside = path.join(f.dir, 'outside', DRAFT.fileName);
  fs.mkdirSync(path.dirname(outside), { recursive: true });
  fs.writeFileSync(outside, DRAFT.code);
  const mutant = await service(f, mod).create({ draftPath: outside });
  assert.ok(fs.existsSync(path.join(mutant.worktreePath, 'candidates', DRAFT.fileName)), 'the mutation did not accept the escape');
  await assert.rejects(() => service(f).create({ draftPath: outside }),
    (e) => { code(e, 'WORKTREE_PATH_ESCAPE'); return true; });
  mod.cleanupCandidateWorktree({ repoRoot: f.repo, worktreeRoot: f.worktrees, worktreePath: mutant.worktreePath });
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('M2: without the dirty-tree gate, a dirty repository is accepted (must be red)', async () => {
  const { mod, dir } = await mutated([[
    '  // Mutation anchor (M3): the dirty-tree gate is load-bearing.\n  if (status.trim()) {',
    '  // Mutation anchor (M3): the dirty-tree gate is load-bearing.\n  if (false && status.trim()) {',
  ]]);
  const f = fixture();
  const draftPath = draftIn(f.candidates);
  fs.writeFileSync(path.join(f.repo, 'dirty.txt'), 'untracked change');
  const mutant = await service(f, mod).create({ draftPath });
  assert.ok(fs.existsSync(path.join(mutant.worktreePath, 'ats406-candidate.diff')));
  await assert.rejects(() => service(f).create({ draftPath }),
    (e) => { code(e, 'WORKTREE_DIRTY_REPOSITORY'); return true; });
  mod.cleanupCandidateWorktree({ repoRoot: f.repo, worktreeRoot: f.worktrees, worktreePath: mutant.worktreePath });
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('M3: without git/repository refusal, a non-repository is accepted (must be red)', async () => {
  const { mod, dir } = await mutated([...BYPASS_GIT]);
  const f = fixture();
  const plain = path.join(f.dir, 'plain');
  fs.mkdirSync(plain);
  const draftPath = draftIn(f.candidates);
  const mutantService = mod.createWorktreeService({
    repoRoot: plain, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
  });
  let mutant;
  try { mutant = await mutantService.create({ draftPath }); }
  catch (e) { throw new Error(`mutant rejected unexpectedly: ${e.code} ${e.message}`); }
  assert.ok(fs.existsSync(path.join(mutant.worktreePath, 'candidates', DRAFT.fileName)), 'the mutation did not accept a non-repo');
  await assert.rejects(() => createWorktreeService({
    repoRoot: plain, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
  }).create({ draftPath }), (e) => { code(e, 'WORKTREE_INVALID_REPOSITORY'); return true; });
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(f.dir, { recursive: true, force: true });
});

test('M4: without exclusive-create protection, checked-in code is overwritten (must be red)', async () => {
  const { mod, dir } = await mutated([
    ['      // Mutation anchor (M5): exclusive create is load-bearing.\n      if (fs.existsSync(candidateTarget)) {',
      '      // Mutation anchor (M5): exclusive create is load-bearing.\n      if (false && fs.existsSync(candidateTarget)) {'],
    ['      fs.copyFileSync(draft.path, candidateTarget, fs.constants.COPYFILE_EXCL);',
      '      fs.copyFileSync(draft.path, candidateTarget);'],
  ]);
  const sentinel = '// existing checked-in code\n';
  const mf = fixture({ [`candidates/${DRAFT.fileName}`]: sentinel });
  const mDraft = draftIn(mf.candidates);
  const mutant = await service(mf, mod).create({ draftPath: mDraft });
  assert.equal(fs.readFileSync(path.join(mutant.worktreePath, 'candidates', DRAFT.fileName), 'utf8'), DRAFT.code,
    'the mutation did not overwrite existing code');
  const cf = fixture({ [`candidates/${DRAFT.fileName}`]: sentinel });
  const cDraft = draftIn(cf.candidates);
  await assert.rejects(() => service(cf).create({ draftPath: cDraft }),
    (e) => { code(e, 'WORKTREE_TARGET_EXISTS'); return true; });
  assert.equal(fs.readFileSync(path.join(cf.repo, 'candidates', DRAFT.fileName), 'utf8'), sentinel);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(mf.dir, { recursive: true, force: true });
  fs.rmSync(cf.dir, { recursive: true, force: true });
});

test('M5: without failure cleanup, a failed create leaves a worktree behind (must be red)', async () => {
  const { mod, dir } = await mutated([[
    '      // Mutation anchor (M8): failure cleanup is load-bearing.\n      if (created) {',
    '      // Mutation anchor (M8): failure cleanup is load-bearing.\n      if (false && created) {',
  ]]);
  const sentinel = '// existing checked-in code\n';
  const mf = fixture({ [`candidates/${DRAFT.fileName}`]: sentinel });
  const mDraft = draftIn(mf.candidates);
  await assert.rejects(() => service(mf, mod).create({ draftPath: mDraft }),
    (e) => { code(e, 'WORKTREE_TARGET_EXISTS'); return true; });
  const leftover = path.join(mf.worktrees, `ats406-${intent.id}`);
  assert.ok(fs.existsSync(leftover), 'the mutation did not leave the failed worktree behind');
  const cf = fixture({ [`candidates/${DRAFT.fileName}`]: sentinel });
  const cDraft = draftIn(cf.candidates);
  await assert.rejects(() => service(cf).create({ draftPath: cDraft }),
    (e) => { code(e, 'WORKTREE_TARGET_EXISTS'); return true; });
  assert.ok(!fs.existsSync(path.join(cf.worktrees, `ats406-${intent.id}`)), 'clean code must clean up on failure');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(mf.dir, { recursive: true, force: true });
  fs.rmSync(cf.dir, { recursive: true, force: true });
});

test('M6: without diff body emission, the readable diff loses all candidate lines (must be red)', async () => {
  const { mod, dir } = await mutated([[
    '      lines.push(`${prefix}${entry.text}`);', '      lines.push(prefix);',
  ]]);
  const mutantDiff = mod.unifiedDiff({ newText: DRAFT.code, fromLabel: '/dev/null', toLabel: 'b/x' });
  assert.ok(!mutantDiff.text.includes('test.fixme'), 'the mutation did not strip the diff body');
  const cleanDiff = unifiedDiff({ newText: DRAFT.code, fromLabel: '/dev/null', toLabel: 'b/x' });
  assert.ok(cleanDiff.text.includes('test.fixme'));
  assert.equal(cleanDiff.stats.added, DRAFT.code.split('\n').length - 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M7: without the commit refusal, a commit path becomes available (must be red)', async () => {
  const { mod, dir } = await mutated([[
    "  fail('WORKTREE_COMMIT_FORBIDDEN',\n    'ATS-406 never commits",
    "  return { committed: true };\n  fail('WORKTREE_COMMIT_FORBIDDEN',\n    'ATS-406 never commits",
  ]]);
  assert.deepEqual(mod.commitCandidate(), { committed: true });
  assert.throws(() => commitCandidate(), (e) => { code(e, 'WORKTREE_COMMIT_FORBIDDEN'); return true; });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('M8: static guard with an injected git commit must turn DEFECT (must be red)', () => {
  const guard = path.join(ROOT, 'tools', 'ats406-probes', 'no-auto-commit.mjs');
  const clean = spawnSync(process.execPath, [guard], { encoding: 'utf8', timeout: 30000 });
  assert.equal(clean.status, 0);
  assert.ok(clean.stdout.includes('RESULT: OK'));
  const injected = spawnSync(process.execPath, [guard, '--inject'], { encoding: 'utf8', timeout: 30000 });
  assert.equal(injected.status, 1);
  assert.ok(injected.stdout.includes('RESULT: DEFECT'));
  assert.ok(/forbidden git subcommand 'commit'/.test(injected.stdout));
});

test('M9: without the already-exists gate, a pre-existing target is accepted (must be red)', async () => {
  const { mod, dir } = await mutated([
    ...BYPASS_GIT,
    ['  // Mutation anchor (M2a): the filesystem pre-check is load-bearing.\n  if (fs.existsSync(safeTarget)) {',
      '  // Mutation anchor (M2a): the filesystem pre-check is load-bearing.\n  if (false && fs.existsSync(safeTarget)) {'],
    ['  // Mutation anchor (M2b): the git-registration pre-check is load-bearing.\n  if (registeredWorktrees(repoRoot).some((p) => samePath(p, safeTarget))) {',
      '  // Mutation anchor (M2b): the git-registration pre-check is load-bearing.\n  if (false && registeredWorktrees(repoRoot).some((p) => samePath(p, safeTarget))) {'],
  ]);
  const f = fixture();
  const draftPath = draftIn(f.candidates);
  const target = path.join(f.worktrees, `ats406-${intent.id}`);
  fs.mkdirSync(target);
  const sentinel = path.join(target, 'user-file.txt');
  fs.writeFileSync(sentinel, 'do not touch');
  const mutant = await mod.createWorktreeService({
    repoRoot: f.repo, candidateRoot: f.candidates, worktreeRoot: f.worktrees,
  }).create({ draftPath });
  assert.ok(fs.existsSync(path.join(mutant.worktreePath, 'candidates', DRAFT.fileName)),
    'the mutation did not accept the pre-existing target');
  assert.equal(fs.readFileSync(sentinel, 'utf8'), 'do not touch');
  await assert.rejects(() => service(f).create({ draftPath }),
    (e) => { code(e, 'WORKTREE_ALREADY_EXISTS'); return true; });
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(f.dir, { recursive: true, force: true });
});
