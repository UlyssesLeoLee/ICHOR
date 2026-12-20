#!/usr/bin/env node
/**
 * ATS-406 可行性探针（先探针后实施；只读被探针源码；不写仓库树）。
 *
 * P1 git 可用并报告版本；P2 干净临时仓库的 status 为空；P3 detach worktree
 * 创建并注册；P4 COPYFILE_EXCL 拒覆盖；P5 脏树对 status 可见；P6 worktree
 * remove -f -f 可安全回收；P7 本模块全链创建候选+diff 且源树文件摘要不变；
 * P8 未注册目录被 cleanup 结构化拒绝。
 *
 * 所有 git 写操作只发生在 OS 临时目录里新建的夹具仓库；不碰当前仓库。
 * Usage: node tools/ats406-probes/probe-worktree.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

import { createPlanner } from '../../server/ai/planner.mjs';
import { createGenerator, writeDraft } from '../../server/ai/generator.mjs';
import { createWorktreeService } from '../../server/ai/worktree/candidate.mjs';

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const rows = [];
const record = (id, ok, detail) => {
  rows.push(ok);
  console.log(`\n[${ok ? 'PASS' : 'FAIL'}] ${id}\n  ${String(detail).replace(/\n/g, '\n  ')}`);
};
const git = (cwd, args) => spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true });

console.log('=== ATS-406 worktree feasibility probe ===');
console.log(`node      : ${process.version}`);
console.log(`platform  : ${process.platform} ${process.arch}`);
console.log('network   : NONE -- local deterministic planner/generator only');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats406-probe-'));
const repo = path.join(tmp, 'repo');
const candidates = path.join(tmp, 'candidates');
const worktrees = path.join(tmp, 'worktrees');
fs.mkdirSync(repo, { recursive: true });
fs.mkdirSync(candidates, { recursive: true });
fs.mkdirSync(worktrees, { recursive: true });

try {
  const version = git(repo, ['--version']);
  record('P1 git available', version.status === 0, (version.stdout || version.stderr).trim());

  for (const args of [
    ['init', '-q'],
    ['-c', 'user.name=ATS-406', '-c', 'user.email=ats406@local', 'commit', '-q', '--allow-empty', '-m', 'base'],
  ]) {
    const r = git(repo, args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  }
  fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n');
  git(repo, ['add', 'README.md']);
  git(repo, ['-c', 'user.name=ATS-406', '-c', 'user.email=ats406@local', 'commit', '-q', '-m', 'readme']);
  const clean = git(repo, ['status', '--porcelain', '--untracked-files=all']);
  record('P2 clean fixture repository', clean.status === 0 && !clean.stdout.trim(),
    `status bytes=${clean.stdout.length}`);

  const target = path.join(worktrees, 'probe-wt');
  const added = git(repo, ['worktree', 'add', '--detach', target, 'HEAD']);
  const list = git(repo, ['worktree', 'list', '--porcelain']).stdout;
  const registered = list.split('\n')
    .filter((line) => line.startsWith('worktree '))
    .some((line) => path.resolve(line.slice('worktree '.length).trim()) === path.resolve(target));
  record('P3 detached worktree created and registered',
    added.status === 0 && registered && git(repo, ['status', '--porcelain']).stdout.trim() === '',
    `added=${added.status} registered=${registered}`);

  const p = path.join(target, 'file.txt');
  fs.writeFileSync(p, 'original');
  let exclusive = false;
  try { fs.writeFileSync(p, 'overwrite', { flag: 'wx' }); } catch (e) { exclusive = e.code === 'EEXIST'; }
  record('P4 COPYFILE_EXCL refuses an existing target',
    exclusive && fs.readFileSync(p, 'utf8') === 'original', 'EEXIST and bytes unchanged');

  fs.writeFileSync(path.join(repo, 'dirty.txt'), 'untracked');
  const dirty = git(repo, ['status', '--porcelain', '--untracked-files=all']).stdout;
  record('P5 dirty worktree is visible to status', dirty.includes('dirty.txt'), dirty.trim());
  fs.rmSync(path.join(repo, 'dirty.txt'));

  const removed = git(repo, ['worktree', 'remove', '-f', '-f', '--', target]);
  record('P6 worktree remove -f -f reclaims the directory',
    removed.status === 0 && !fs.existsSync(target), `status=${removed.status}`);

  const requirements = [{ requirementId: 'REQ-1', text: '用户登录后可以修改昵称。昵称不得为空。' }];
  const { intent } = await createPlanner().plan({ requirements });
  const { draft } = await createGenerator().generate({ intent, requirements });
  const written = writeDraft(draft, { candidateDir: candidates });
  const before = new Map();
  for (const f of fs.readdirSync(repo)) {
    if (f === '.git') continue;
    before.set(f, sha(fs.readFileSync(path.join(repo, f), 'utf8')));
  }
  const service = createWorktreeService({ repoRoot: repo, candidateRoot: candidates, worktreeRoot: worktrees });
  const result = await service.create({ draftPath: written.path });
  const headAfter = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  const unchanged = [...before].every(([f, digest]) => sha(fs.readFileSync(path.join(repo, f), 'utf8')) === digest);
  record('P7 module creates candidate + readable diff, source tree unchanged',
    result.diff.text.includes('@@ -0,0 +1,')
    && result.diff.text.includes('diff --git a/candidates/')
    && result.diff.stats.added > 0
    && fs.existsSync(path.join(result.worktreePath, 'ats406-candidate.diff'))
    && unchanged && headAfter === result.baseCommit,
    `added=${result.diff.stats.added} hunks=${result.diff.stats.hunks} base=${result.baseCommit.slice(0, 12)}`);

  const foreign = path.join(worktrees, 'not-a-worktree');
  fs.mkdirSync(foreign);
  let refused = false;
  try { service.cleanup({ worktreePath: foreign }); } catch (e) { refused = e.code === 'WORKTREE_NOT_MANAGED'; }
  record('P8 cleanup refuses an unregistered directory',
    refused && fs.existsSync(foreign), 'WORKTREE_NOT_MANAGED, directory untouched');
  service.cleanup({ worktreePath: result.worktreePath });
} catch (error) {
  console.error(`PROBE ERROR: ${error?.stack ?? error}`);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

const pass = rows.filter(Boolean).length;
console.log(`\nPROBE pass: ${pass} / ${rows.length}`);
if (pass !== rows.length) process.exitCode = 1;
