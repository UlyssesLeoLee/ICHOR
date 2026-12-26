/**
 * ATS-407 ｜ unified diff 解析器（纯内存、确定性）。
 *
 * 解析 ATS-406 `unifiedDiff()` 产出的差异文本：多文件、多 hunk、
 * context/del/add 行，`diff --git` / `new file mode` / `--- /dev/null` /
 * `+++ b/...` / `@@ -0,0 +1,N @@`。路径受白名单约束，行数逐 hunk 复算，
 * 截断、超长、统计不符一律抛 `DIFF_REVIEW_DIFF_INVALID`。
 */
import { fail, isSafeDiffPath } from './contract.mjs';

const MAX_DIFF_CHARS = 1_000_000;
const MAX_DIFF_LINES = 20_000;
const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/;
const FILE_MODE = /^[0-7]{6}$/;

function invalid(detail) {
  fail('DIFF_REVIEW_DIFF_INVALID', 'the unified diff is malformed, truncated or uses a forbidden path', { detail });
}

function parseGitHeader(line) {
  const parts = line.slice('diff --git '.length).trim().split(/\s+/);
  if (parts.length !== 2) invalid('git-header-arity');
  const [from, to] = parts;
  if (!to.startsWith('b/')) invalid('git-header-target');
  // Mutation anchor (M1): the path allowlist is load-bearing.
  const path = to.slice(2);
  if (!isSafeDiffPath(path)) invalid('git-header-path');
  if (from !== '/dev/null' && from !== `a/${path}`) invalid('git-header-source');
  // 状态由 `---` 行决定：ATS-406 的 `diff --git` 两侧都写 `a/... b/...`，
  // 而 `--- /dev/null` 才是新文件标志。
  return { path, status: null };
}

function parseHunkHeader(line) {
  const m = HUNK_HEADER.exec(line);
  if (!m) invalid('hunk-header');
  return {
    header: line,
    oldStart: Number(m[1]),
    oldCount: m[2] === undefined ? 1 : Number(m[2]),
    newStart: Number(m[3]),
    newCount: m[4] === undefined ? 1 : Number(m[4]),
    rows: [],
  };
}

function newFileStats() {
  return { add: 0, del: 0, context: 0, hunks: 0 };
}

function hunkComplete(hunk, oldSeen, newSeen) {
  return oldSeen === hunk.oldCount && newSeen === hunk.newCount;
}

/**
 * 解析 unified diff 文本。
 * @returns {{files: Array, stats: {files:number, added:number, removed:number, context:number, hunks:number}}}
 */
export function parseUnifiedDiff(diffText) {
  if (typeof diffText !== 'string' || !diffText.trim()) invalid('empty');
  if (diffText.length > MAX_DIFF_CHARS) invalid('too-large');
  const normalized = diffText.replace(/\r\n/g, '\n');
  const lines = normalized.endsWith('\n') ? normalized.slice(0, -1).split('\n') : normalized.split('\n');
  if (lines.length > MAX_DIFF_LINES) invalid('too-many-lines');

  const files = [];
  let current = null;
  let sawMinus = false;
  let sawPlus = false;
  let oldSeen = 0;
  let newSeen = 0;

  const finishFile = () => {
    if (!current) return;
    if (!current.hunks.length) invalid('file-without-hunks');
    const hunk = current.hunks[current.hunks.length - 1];
    // Mutation anchor (M2): truncation detection is load-bearing.
    if (!hunkComplete(hunk, oldSeen, newSeen)) invalid('truncated-hunk');
  };

  for (const line of lines) {
    if (/[\x00-\x1F\x7F]/.test(line.replace(/\t/g, ''))) invalid('control-character');

    if (line.startsWith('diff --git ')) {
      finishFile();
      const { path, status } = parseGitHeader(line);
      current = { path, status, hunks: [], stats: newFileStats() };
      files.push(current);
      sawMinus = false;
      sawPlus = false;
      oldSeen = 0;
      newSeen = 0;
      continue;
    }
    if (!current) invalid('missing-git-header');

    if (line.startsWith('new file mode ')) {
      if (sawMinus || sawPlus || current.hunks.length || (current.status !== null && current.status !== 'added')) {
        invalid('mode-line');
      }
      if (!FILE_MODE.test(line.slice('new file mode '.length).trim())) invalid('mode-bits');
      continue;
    }
    if (line.startsWith('--- ')) {
      if (sawMinus || sawPlus || current.hunks.length) invalid('minus-line-order');
      const from = line.slice(4).split('\t')[0].trim();
      if (from === '/dev/null') {
        current.status = 'added';
      } else if (from === `a/${current.path}`) {
        current.status = 'modified';
      } else {
        invalid('minus-path');
      }
      sawMinus = true;
      continue;
    }
    if (line.startsWith('+++ ')) {
      if (!sawMinus || sawPlus || current.hunks.length) invalid('plus-line-order');
      const to = line.slice(4).split('\t')[0].trim();
      if (to !== `b/${current.path}`) invalid('plus-path');
      sawPlus = true;
      continue;
    }
    if (!sawPlus) invalid('before-file-headers');

    if (line.startsWith('@@ ')) {
      if (current.hunks.length && !hunkComplete(current.hunks[current.hunks.length - 1], oldSeen, newSeen)) {
        invalid('truncated-hunk');
      }
      const hunk = parseHunkHeader(line);
      current.hunks.push(hunk);
      current.stats.hunks += 1;
      oldSeen = 0;
      newSeen = 0;
      continue;
    }
    if (!current.hunks.length) invalid('row-before-hunk');
    if (line.startsWith('\\ No newline at end of file')) {
      if (!current.hunks[current.hunks.length - 1].rows.length) invalid('no-newline-marker');
      continue;
    }
    const prefix = line[0];
    if (prefix !== ' ' && prefix !== '+' && prefix !== '-') invalid('unknown-line');
    const hunk = current.hunks[current.hunks.length - 1];
    const kind = prefix === ' ' ? 'context' : (prefix === '+' ? 'add' : 'del');
    let oldLine = null;
    let newLine = null;
    if (kind === 'context' || kind === 'del') {
      // Mutation anchor (M2b): actual line counts must not exceed the hunk header.
      oldSeen += 1;
      if (oldSeen > hunk.oldCount) invalid('old-count-overflow');
      oldLine = hunk.oldStart + oldSeen - 1;
    }
    if (kind === 'context' || kind === 'add') {
      newSeen += 1;
      if (newSeen > hunk.newCount) invalid('new-count-overflow');
      newLine = hunk.newStart + newSeen - 1;
    }
    hunk.rows.push({ kind, oldLine, newLine, text: line.slice(1) });
    current.stats[kind] += 1;
  }

  finishFile();
  // Mutation anchor (M3): stats are recomputed from actual rows, never copied.
  const stats = {
    files: files.length,
    added: files.reduce((sum, f) => sum + f.stats.add, 0),
    removed: files.reduce((sum, f) => sum + f.stats.del, 0),
    context: files.reduce((sum, f) => sum + f.stats.context, 0),
    hunks: files.reduce((sum, f) => sum + f.stats.hunks, 0),
  };
  const normalizedFiles = files.map((f) => ({
    ...f,
    stats: { added: f.stats.add, removed: f.stats.del, context: f.stats.context, hunks: f.stats.hunks },
  }));
  return { files: normalizedFiles, stats };
}
