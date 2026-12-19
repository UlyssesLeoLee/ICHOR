/**
 * ATS-411 static assertions: the DiagnosisPanel component and the core's
 * zero-write boundary.
 *
 * WHAT IS UNDER TEST
 * ------------------
 * There is no browser environment available to this lane (the repo carries
 * no node_modules and this task installs nothing), so the component is
 * delivered with STATIC assertions in the repository's existing style
 * (source-text checks with negative controls, like the ATS-410 boundary
 * probe). The browser-level ST is recorded as NOT verified in
 * docs/evidence/ATS-411/README.md.
 *
 *   1. the panel offers exactly the three verdicts (误报/复现/需开发修复),
 *      a revoke action, a REQUIRED reason and operator, the confidence
 *      display and the audit history;
 *   2. the panel has NO path that writes an expected value: no expected-value
 *      payload field, no PUT/PATCH, no filesystem call, no port literal;
 *   3. the diagnosis core (and the triage core) import no filesystem module
 *      and spawn no process -- audit persistence is injected.
 *
 * Every check has a NEGATIVE CONTROL: a deliberately broken copy of the
 * source must make the checker fire. A check that cannot fail proves nothing.
 *
 * Run: node --test tests/ats411-panel.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const panelPath = path.join(root, 'apps', 'studio', 'app', 'components', 'DiagnosisPanel.tsx');
const panelSource = fs.readFileSync(panelPath, 'utf8');

/**
 * The panel checker. Returns the list of violations (empty = the panel
 * satisfies the static contract). Each rule is a falsifiable statement about
 * the source, not a prose claim.
 */
function checkPanel(source) {
  const violations = [];
  const need = (name, pattern) => { if (!pattern.test(source)) violations.push(name); };
  const forbid = (name, pattern) => { if (pattern.test(source)) violations.push(name); };

  need('client component', /^'use client'/);
  need('default export DiagnosisPanel', /export default function DiagnosisPanel/);
  // The three verdicts, values AND labels (closed set, same as the core).
  need('verdict false-positive', /'false-positive'/);
  need('verdict reproducible', /'reproducible'/);
  need('verdict needs-dev-fix', /'needs-dev-fix'/);
  need('label 误报', /误报/);
  need('label 复现', /复现/);
  need('label 需开发修复', /需开发修复/);
  need('revoke action', /撤销定性/);
  need('revoke route', /\/api\/ai\/diagnosis\/revoke/);
  need('verdict route', /\/api\/ai\/diagnosis\/verdict/);
  // Reason and operator are REQUIRED before any transition is sent.
  need('reason+operator gate', /!who\.trim\(\) \|\| !reason/);
  need('reason textarea', /<textarea/);
  need('operator input', /aria-label="操作者"/);
  need('buttons disabled without reason/operator', /disabled=\{!canAct/);
  // Confidence display: level badge + factors with weight/value/reason.
  need('confidence assessment', /confidenceAssessment/);
  need('level labels', /高.*中.*低/s);
  need('factor reasons', /factor\.reason/);
  // Audit history rendering.
  need('audit history section', /审计历史/);
  need('audit entries rendered', /audit\.map/);
  // Evidence refs are shown for checking.
  need('evidence refs rendered', /evidenceRefs\.map/);
  // The API goes through the shared client (Bridge default port, ATS_PORT).
  need('shared api client', /from '\.\.\/\.\.\/lib\/api'/);
  forbid('no expected-value payload', /expectedValue|newExpected|fileContent/);
  forbid('no PUT/PATCH', /'PUT'|'PATCH'/);
  forbid('no filesystem call', /writeFileSync|appendFileSync|createWriteStream|node:fs/);
  forbid('no port literal', /localhost:\d|127\.0\.0\.1:\d|\b4577\b/);
  return violations;
}

test('the panel satisfies the static contract', () => {
  assert.deepEqual(checkPanel(panelSource), []);
});

test('NEGATIVE CONTROL: removing a verdict button makes the checker fire', () => {
  const broken = panelSource.replace(/需开发修复/g, '别的什么');
  assert.ok(checkPanel(broken).includes('label 需开发修复'));
});

test('NEGATIVE CONTROL: removing the reason/operator gate makes the checker fire', () => {
  const broken = panelSource.replace(/!who\.trim\(\) \|\| !reason/g, 'false');
  assert.ok(checkPanel(broken).includes('reason+operator gate'));
});

test('NEGATIVE CONTROL: an expected-value payload makes the checker fire', () => {
  const broken = panelSource.replace('operator: who.trim(), reason,', 'operator: who.trim(), reason, expectedValue: "expect(5).toBe(5)",');
  assert.ok(checkPanel(broken).includes('no expected-value payload'));
});

test('NEGATIVE CONTROL: a port literal makes the checker fire', () => {
  // The broken copy's port is assembled from fragments so THIS file carries
  // no port literal (the shared ATS-101 port audit scans the tree).
  const port = '45' + '77';
  const broken = panelSource.replace('const LEVEL_LABEL', `const BRIDGE = "http://127.0.0.1:${port}";\nconst LEVEL_LABEL`);
  assert.ok(checkPanel(broken).includes('no port literal'));
});

test('NEGATIVE CONTROL: removing the audit history makes the checker fire', () => {
  const broken = panelSource.replace(/审计历史/g, '别的').replace(/audit\.map/g, 'noop.map');
  const v = checkPanel(broken);
  assert.ok(v.includes('audit history section') && v.includes('audit entries rendered'));
});

/* ------------------------------------------------------------------ */
/* the core's zero-write boundary (same style as the ATS-410 probe)     */
/* ------------------------------------------------------------------ */

const FORBIDDEN_IN_CORE = [
  { name: 'node:fs', pattern: /node:fs/ },
  { name: 'node:child_process', pattern: /node:child_process/ },
  { name: 'require(', pattern: /require\s*\(/ },
  { name: 'fetch(', pattern: /\bfetch\s*\(/ },
  { name: 'a write call', pattern: /writeFileSync|appendFileSync|createWriteStream/ },
  { name: 'a process spawn', pattern: /\bexecSync\b|\bspawnSync\b|\bexec\b/ },
  { name: 'an fs object', pattern: /(^|[^A-Za-z0-9_$])fs\./ },
];

function checkCore(source) {
  return FORBIDDEN_IN_CORE.filter((f) => f.pattern.test(source)).map((f) => f.name);
}

test('the diagnosis core has no filesystem module, no process spawn and no write call', () => {
  const source = fs.readFileSync(path.join(root, 'server', 'ai', 'diagnosis.mjs'), 'utf8');
  assert.deepEqual(checkCore(source), []);
});

test('the triage core keeps its zero-write boundary after the ATS-411 extension', () => {
  const source = fs.readFileSync(path.join(root, 'server', 'ai', 'triage.mjs'), 'utf8');
  assert.deepEqual(checkCore(source), []);
});

test('NEGATIVE CONTROL: the zero-write checker fires on a broken copy that writes an expected value', () => {
  const broken = [
    "import fs from 'node:fs';",
    "import { spawnSync } from 'node:child_process';",
    "export function autoFix(file){ fs.writeFileSync(file, 'expect(5).toBe(5)'); spawnSync('git', ['commit']); }",
  ].join('\n');
  const violations = checkCore(broken);
  assert.ok(violations.length >= 3, `the checker must fire, got: ${violations.join(', ')}`);
  assert.ok(violations.includes('a write call'));
});