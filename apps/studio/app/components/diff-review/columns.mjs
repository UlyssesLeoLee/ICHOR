/**
 * ATS-407 -- the UNIFIED DIFF REVIEW VIEW MODEL (`ai-diff-review-view/v1`).
 *
 * WHAT THIS MODULE IS
 * -------------------
 * A pure ES module (no React, no JSX, no fs, no network, no DOM) that projects
 * an `ai-diff-review/v1` review object into a line-aligned, two-column review
 * view. It is the single source of truth for column alignment, file selection,
 * evidence/test aggregation, the not-adopted banner and the view digest.
 *
 * HARD BOUNDARIES
 * ---------------
 *   - Read-only: never mutates `review`, never writes files, never runs git,
 *     never issues HTTP requests.
 *   - `selectFile` accepts ONLY exact membership in `review.files[].path`. It
 *     never resolves, normalises or joins filesystem paths.
 *   - `banner.adoptionControls` is always false: there is no adopt / apply /
 *     merge / commit path in this layer (ATS-408 owns approval).
 *   - SHA-256 is implemented in pure JS so the same module can be imported by
 *     Node tests and by a Next.js client component without a Node builtin.
 */

export const DIFF_REVIEW_VIEW_CONTRACT_VERSION = 'ai-diff-review-view/v1';
export const NO_IMPACTED_TESTS_LABEL = '无自动识别的影响测试';

const BANNER = Object.freeze({
  kind: 'not-adopted',
  label: '默认不采纳：请人工逐文件审查',
  adoptionControls: false,
});

/** Windows drive / UNC / POSIX absolute path marker -- never display these. */
const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/;

export function displayRefValue(value) {
  if (typeof value !== 'string') return '';
  return ABSOLUTE_PATH.test(value) ? '[已隐藏本机路径]' : value;
}

function isSafeSelectionPath(path) {
  return typeof path === 'string' && path.length > 0 &&
    !path.includes('..') && !path.startsWith('/') &&
    !path.includes('\\') && !/[\x00-\x1f\x7f]/.test(path);
}

function invalidPath() {
  const error = new Error('diff review path is not listed in review.files');
  error.code = 'DIFF_REVIEW_VIEW_PATH_INVALID';
  return error;
}

/**
 * Select a file by EXACT path membership in `review.files`.
 *
 * Any other path (including `..`, absolute paths, backslashes, control
 * characters, unlisted paths and non-strings) is rejected structurally.
 */
export function selectFile(review, path) {
  const files = Array.isArray(review?.files) ? review.files : [];
  // anchor-M5: exact membership in review.files is the only path authority.
  if (!isSafeSelectionPath(path) || !files.some((f) => f?.path === path)) {
    throw invalidPath();
  }
  return files.find((f) => f?.path === path);
}

function textOf(value) {
  return typeof value === 'string' ? value : '';
}

function lineOf(value) {
  return Number.isInteger(value) ? value : null;
}

function cell(kind, oldLine, newLine, text, path, hunk, row) {
  return Object.freeze({ kind, oldLine, newLine, text, path, hunk, row });
}

function emptyCell(path, hunk, row, separator) {
  return Object.freeze({
    kind: 'empty', oldLine: null, newLine: null, text: '', path, hunk, row,
    ...(separator ? { separator: true } : {}),
  });
}

/** Read-only projection of `review.files` with per-file diff line counts. */
function projectFiles(review) {
  const list = Array.isArray(review?.files) ? review.files : [];
  return Object.freeze(list.map((f) => {
    const hunks = Array.isArray(f?.hunks) ? f.hunks : [];
    let added = 0;
    let deleted = 0;
    let context = 0;
    for (const h of hunks) {
      for (const r of (Array.isArray(h?.rows) ? h.rows : [])) {
        if (r?.kind === 'add') added++;
        else if (r?.kind === 'del') deleted++;
        else if (r?.kind === 'context') context++;
      }
    }
    return Object.freeze({
      path: textOf(f?.path),
      status: textOf(f?.status),
      hunks: hunks.length,
      added,
      deleted,
      context,
      changed: added + deleted,
    });
  }));
}

/**
 * Build the strictly balanced left/right columns.
 *
 * `context` repeats the same text and line numbers on both sides; `del` pads
 * the right with `empty` and `add` pads the left with `empty`. A separator
 * `empty` row is inserted on both sides between hunks.
 */
function buildAlignedColumns(selectedFile) {
  const left = [];
  const right = [];
  const hunks = Array.isArray(selectedFile?.hunks) ? selectedFile.hunks : [];
  const path = textOf(selectedFile?.path);
  for (let hunkIndex = 0; hunkIndex < hunks.length; hunkIndex++) {
    if (hunkIndex > 0) {
      const sep = emptyCell(path, hunkIndex, null, true);
      left.push(sep);
      right.push(Object.freeze({ ...sep }));
    }
    const rows = Array.isArray(hunks[hunkIndex]?.rows) ? hunks[hunkIndex].rows : [];
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const r = rows[rowIndex];
      if (r?.kind === 'context') {
        left.push(cell('context', lineOf(r.oldLine), lineOf(r.newLine), textOf(r.text), path, hunkIndex, rowIndex));
        right.push(cell('context', lineOf(r.oldLine), lineOf(r.newLine), textOf(r.text), path, hunkIndex, rowIndex)); // anchor-M4
      } else if (r?.kind === 'del') {
        left.push(cell('del', lineOf(r.oldLine), null, textOf(r.text), path, hunkIndex, rowIndex));
        right.push(emptyCell(path, hunkIndex, rowIndex, false)); // anchor-M2
      } else if (r?.kind === 'add') {
        left.push(emptyCell(path, hunkIndex, rowIndex, false)); // anchor-M1
        right.push(cell('add', null, lineOf(r.newLine), textOf(r.text), path, hunkIndex, rowIndex));
      }
    }
  }
  // anchor-M3: right/left balance
  return { left, right };
}

/**
 * Collect review -> selected file -> selected file's hunks evidence refs.
 * Deduplicate by [kind,label,value,source] while preserving the first source
 * and origin; refs from unselected files never enter the view.
 */
function collectEvidenceRefs(review, selectedFile) {
  const out = [];
  const seen = new Set();
  const add = (ref, origin) => {
    if (!ref || typeof ref !== 'object') return;
    const item = Object.freeze({
      kind: textOf(ref.kind),
      label: textOf(ref.label),
      value: textOf(ref.value),
      source: textOf(ref.source) || 'ats406-result',
      origin,
    });
    const key = JSON.stringify([item.kind, item.label, item.value, item.source]);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  for (const ref of (Array.isArray(review?.evidenceRefs) ? review.evidenceRefs : [])) add(ref, 'review');
  for (const ref of (Array.isArray(selectedFile?.evidenceRefs) ? selectedFile.evidenceRefs : [])) add(ref, 'file');
  const hunks = Array.isArray(selectedFile?.hunks) ? selectedFile.hunks : [];
  for (let i = 0; i < hunks.length; i++) {
    for (const ref of (Array.isArray(hunks[i]?.evidenceRefs) ? hunks[i].evidenceRefs : [])) {
      add(ref, `hunk:${i}`);
    }
  }
  return Object.freeze(out);
}

/** Collect impacted tests from the same scopes, deduplicated by uid. */
function collectImpactedTests(review, selectedFile) {
  const out = [];
  const seen = new Set();
  const add = (t, origin) => {
    if (!t || typeof t !== 'object') return;
    const uid = textOf(t.uid);
    if (!uid || seen.has(uid)) return;
    seen.add(uid);
    const item = {
      uid,
      title: textOf(t.title),
      reason: textOf(t.reason),
      matchedIn: textOf(t.matchedIn),
      origin,
    };
    if (Number.isInteger(t.line)) item.line = t.line;
    out.push(Object.freeze(item));
  };
  for (const t of (Array.isArray(review?.impactedTests) ? review.impactedTests : [])) add(t, 'review');
  for (const t of (Array.isArray(selectedFile?.impactedTests) ? selectedFile.impactedTests : [])) add(t, 'file');
  const hunks = Array.isArray(selectedFile?.hunks) ? selectedFile.hunks : [];
  for (let i = 0; i < hunks.length; i++) {
    for (const t of (Array.isArray(hunks[i]?.impactedTests) ? hunks[i].impactedTests : [])) {
      add(t, `hunk:${i}`);
    }
  }
  return Object.freeze(out);
}

/** Canonical JSON: sorted object keys, no undefined, arrays in original order. */
function canonicalJson(value) {
  if (value === undefined || value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/* --- pure JS SHA-256 (FIPS 180-4) ------------------------------------- */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n));
}

function sha256Hex(bytes) {
  const bitLen = bytes.length * 8;
  const padded = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(padded);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(padded - 8, Math.floor(bitLen / 0x100000000), false);
  dv.setUint32(padded - 4, bitLen >>> 0, false);
  let [h0, h1, h2, h3, h4, h5, h6, h7] = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const w = new Uint32Array(64);
  for (let off = 0; off < padded; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0')).join('');
}

/**
 * Build the `ai-diff-review-view/v1` projection of a review.
 *
 * `selectedPath` defaults to the first file; any explicit path goes through
 * `selectFile` and is rejected if not exactly listed.
 */
export function buildColumns(review, selectedPath) {
  const files = projectFiles(review);
  const path = selectedPath === undefined
    ? (files[0]?.path ?? null)
    : selectFile(review, selectedPath).path;
  const selectedFile = path === null ? null : selectFile(review, path);
  const { left, right } = buildAlignedColumns(selectedFile);
  const evidenceRefs = collectEvidenceRefs(review, selectedFile); // anchor-M8
  const impactedTests = collectImpactedTests(review, selectedFile); // anchor-M9
  const summary = Object.freeze({
    contract: textOf(review?.contract) || null,
    defaultDisposition: 'not-adopted',
    files: files.length,
    hunks: files.reduce((n, f) => n + f.hunks, 0),
    added: files.reduce((n, f) => n + f.added, 0),
    deleted: files.reduce((n, f) => n + f.deleted, 0),
    changed: files.reduce((n, f) => n + f.changed, 0),
    rows: left.length,
    selectedPath: path,
    impactedTestsUnknown: impactedTests.length === 0,
    noImpactedTestsLabel: NO_IMPACTED_TESTS_LABEL,
  });
  const viewWithoutDigest = Object.freeze({
    files,
    selectedPath: path,
    columns: Object.freeze({ left: Object.freeze(left), right: Object.freeze(right) }),
    summary,
    banner: BANNER,
    evidenceRefs,
    impactedTests,
  });
  return Object.freeze({
    ...viewWithoutDigest,
    digest: sha256Hex(new TextEncoder().encode(canonicalJson(viewWithoutDigest))), // anchor-M7
  });
}
