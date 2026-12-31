/**
 * Isolated, deterministic fixtures for UT/IT.
 *
 * Boundary discipline: a generated fixture is synthetic input. It is never
 * real-browser evidence and can never satisfy ST acceptance. The real browser
 * PASS/FAIL fixture is defined separately in docs/31-REAL-BROWSER-FIXTURE.md.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FIXTURE_BOUNDARY = Object.freeze({
  kind: 'mock-fixture',
  isRealBrowserEvidence: false,
  stAcceptanceEligible: false,
});

export function createTempWorkspace(prefix = 'ichor-mock-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  let cleaned = false;
  return {
    root,
    cleanup() {
      if (cleaned) return;
      cleaned = true;
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Minimal lockfile-free synthetic Playwright project for adapter UT/IT. */
export function createProjectFixture({ root, cases = ['fixture case'] } = {}) {
  const ws = root ? { root, cleanup() {} } : createTempWorkspace('ichor-mock-project-');
  const dir = ws.root;
  fs.mkdirSync(path.join(dir, 'tests'), { recursive: true });
  const files = [
    'package.json',
    'playwright.config.ts',
    'tests/fixture.spec.ts',
    'tests/expected.json',
  ];
  fs.writeFileSync(path.join(dir, 'package.json'),
    JSON.stringify({ name: 'ichor-mock-fixture', private: true, version: '0.0.0' }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'playwright.config.ts'),
    `export default { testDir: './tests', timeout: 10000, retries: 0 };\n`);
  fs.writeFileSync(path.join(dir, 'tests/fixture.spec.ts'),
    cases.map((title, i) => `import { test } from '@playwright/test';\ntest(${JSON.stringify(title)}, async () => { if (${i} < 0) throw new Error('never'); });\n`).join('\n'));
  const expected = { suite: 'tests/fixture.spec.ts', tests: cases.map((title) => ({ title, expectedStatus: 'passed' })) };
  fs.writeFileSync(path.join(dir, 'tests/expected.json'), JSON.stringify(expected, null, 2) + '\n');
  return {
    ...ws,
    ...FIXTURE_BOUNDARY,
    files,
    expected,
    cleanup: ws.cleanup,
  };
}

/** Synthetic evidence bundle with real SHA-256 over generated mock content. */
export function createEvidenceFixture({ root, files = { 'report.json': { verdict: 'passed' } } } = {}) {
  const ws = root ? { root, cleanup() {} } : createTempWorkspace('ichor-mock-evidence-');
  const dir = ws.root;
  const names = [];
  const sha256 = {};
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n';
    fs.writeFileSync(target, text);
    names.push(name);
    sha256[name] = crypto.createHash('sha256').update(text, 'utf8').digest('hex');
  }
  return {
    ...ws,
    ...FIXTURE_BOUNDARY,
    manifest: { files: names, sha256 },
    cleanup: ws.cleanup,
  };
}

/** Build one fixture, run `fn`, then remove the temporary workspace. */
export async function withFixture(builder, fn) {
  const fixture = await builder();
  try {
    return await fn(fixture);
  } finally {
    fixture.cleanup();
  }
}
