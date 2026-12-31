/**
 * ATS-TMS / ai-test-tms/v1 -- real Bridge integration & negative controls.
 *
 * Boots `server/index.mjs` on a free port with an isolated ATS_DATA_DIR and
 * exercises the desktop benchmark layer over real HTTP with the session token
 * gate: case library, plans, results, JUnit/CSV round-trip, traceability,
 * release readiness, audit chain replay, and constant refusal of auto actions.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { freePort } from './helpers/free-port.mjs';
import { FORBIDDEN_AUTO_ACTIONS } from '../server/tms/contract.mjs';

const root = path.resolve(import.meta.dirname, '..');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-tms-it-'));
const port = await freePort();
let cp, token, serverStderr = '';

async function ready() {
  for (let i = 0; i < 400; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('server did not boot');
}
async function api(endpoint, method = 'GET', payload, withToken = true) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}` + endpoint, {
        method,
        headers: { ...(withToken ? { 'X-ATS-Token': token } : {}), 'Content-Type': 'application/json' },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
      const text = await r.text();
      let body;
      try { body = JSON.parse(text); } catch { body = text; }
      return [r.status, body];
    } catch (e) {
      last = e;
      if (!['ECONNRESET', 'ECONNREFUSED', 'EPIPE'].includes(e?.cause?.code)) break;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  throw new Error(`fetch ${method} ${endpoint} failed: ${last?.message}; server stderr: ${serverStderr.slice(-600)}`, { cause: last });
}
const HUMAN = { actor: 'alice-qa', timestamp: '2026-12-28T00:00:00.000Z' };
const JUNIT = `<?xml version="1.0"?><testsuites><testsuite name="desktop" tests="2" failures="1">
<testcase name="首页加载" classname="tests/home.spec.ts" time="0.12"/>
<testcase name="登录失败" classname="tests/login.spec.ts" time="0.42"><failure message="expected 200 got 500">stack</failure></testcase>
</testsuite></testsuites>`;
const CSV = 'ID,Title,Section,Type,Priority,Tags,Refs,Preconditions,Steps,Expected Result\n"tc_csv","Quoted, ""title""","Auth","automated","P1","smoke;api","REQ-7","logged out","open site\nlogin","ready\nok"\n';

test('IT-TMS-SETUP: bridge boots with the wired ai-test-tms/v1 routes', async () => {
  cp = spawn(process.execPath, ['server/index.mjs'], {
    cwd: root,
    env: { ...process.env, ATS_PORT: String(port), ATS_DATA_DIR: path.join(data, 'state') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  cp.stderr.on('data', (chunk) => { serverStderr += String(chunk); });
  await ready();
  token = (await api('/api/session'))[1].token;
  assert.ok(token);
});

test('IT-TMS-01: every TMS endpoint sits behind the session token gate', async () => {
  const calls = [
    ['/api/tms/contract', 'GET'], ['/api/tms/state', 'GET'], ['/api/tms/audit', 'GET'],
    ['/api/tms/matrix', 'GET'], ['/api/tms/readiness', 'GET'], ['/api/tms/trend', 'GET'],
    ['/api/tms/export?format=json', 'GET'], ['/api/tms/import', 'POST'], ['/api/tms/cases', 'POST'],
    ['/api/tms/plans', 'POST'], ['/api/tms/defects', 'POST'],
  ];
  for (const [endpoint, method] of calls) {
    const [status, body] = await api(endpoint, method, method === 'POST' ? { ...HUMAN } : undefined, false);
    assert.equal(status, 401, endpoint);
    assert.equal(body.error, 'INVALID_SESSION', endpoint);
  }
});

test('IT-TMS-02: contract vocabulary and empty local-first state', async () => {
  const [cs, contract] = await api('/api/tms/contract');
  assert.equal(cs, 200);
  assert.equal(contract.contract, 'ai-test-tms/v1');
  assert.equal(contract.humanOnlyMutations, true);
  assert.deepEqual(contract.forbiddenActions, [...FORBIDDEN_AUTO_ACTIONS]);
  assert.ok(contract.vocabulary.resultStatus.includes('retest'));
  assert.ok(contract.benchmark.analytics.includes('release-readiness'));
  const [ss, state] = await api('/api/tms/state');
  assert.equal(ss, 200);
  assert.deepEqual(state.auditCheck, { ok: true, count: 0 });
  assert.equal(state.analytics.readiness.score, 0);
});

test('IT-TMS-03: case library versions, custom fields, human review and archive', async () => {
  const [s1, c1] = await api('/api/tms/cases', 'POST', {
    ...HUMAN, uid: 'tc_auth_1', title: 'Login', suite: 'Auth', tags: ['smoke'],
    customFields: { jira: 'AUTH-1' }, refs: ['REQ-1'], steps: [{ action: 'goto', expected: 'login' }],
  });
  assert.equal(s1, 200);
  assert.equal(c1.version, 1);
  const [s2, c2] = await api('/api/tms/cases/tc_auth_1', 'PUT', {
    ...HUMAN, title: 'Login v2', customFields: { owner: 'bob' },
    reviewStatus: 'approved', reviewer: 'alice-qa', approvedBy: 'alice-qa',
  });
  assert.equal(s2, 400);
  assert.equal(c2.error, 'TMS_REVIEW_REQUIRES_HUMAN');
  const [s3, c3] = await api('/api/tms/cases/tc_auth_1', 'PUT', {
    ...HUMAN, title: 'Login v2', customFields: { owner: 'bob' },
    reviewStatus: 'approved', reviewer: 'bob', approvedBy: 'alice-qa',
  });
  assert.equal(s3, 200);
  assert.equal(c3.version, 2);
  assert.deepEqual(c3.customFields, { jira: 'AUTH-1', owner: 'bob' });
  const [s4, archived] = await api('/api/tms/cases/tc_auth_1/archive', 'POST', { ...HUMAN });
  assert.equal(s4, 200);
  assert.equal(archived.archived, true);
});

test('IT-TMS-04: plans, manual results and closure discipline over real HTTP', async () => {
  const [ps, plan] = await api('/api/tms/plans', 'POST', {
    ...HUMAN, name: 'R1', milestone: 'M1', environment: 'chromium', caseUids: ['tc_auth_1', 'tc_auth_2'],
  });
  assert.equal(ps, 201);
  const [rs, result] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/results`, 'POST', {
    ...HUMAN, uid: 'tc_auth_1', status: 'passed', steps: [{ action: 'goto', status: 'passed' }],
  });
  assert.equal(rs, 201);
  assert.equal(result.planId, plan.id);
  const [bad, errBody] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/results`, 'POST', {
    ...HUMAN, uid: 'tc_outside', status: 'passed',
  });
  assert.equal(bad, 404);
  assert.equal(errBody.error, 'TMS_CASE_NOT_IN_PLAN');
  const [cs, closed] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/close`, 'POST', { ...HUMAN });
  assert.equal(cs, 200);
  assert.equal(closed.status, 'closed');
  const [late, lateBody] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/results`, 'POST', {
    ...HUMAN, uid: 'tc_auth_1', status: 'failed',
  });
  assert.equal(late, 400);
  assert.equal(lateBody.error, 'TMS_PLAN_CLOSED');
});

test('IT-TMS-05: JUnit XML and cases CSV ingestion/export round-trip', async () => {
  const [js, imported] = await api('/api/tms/import', 'POST', { ...HUMAN, format: 'junit', content: JUNIT });
  assert.equal(js, 200);
  assert.deepEqual(imported.parsed, { suites: 1, cases: 2, passed: 1, failed: 1, skipped: 0, flaky: 0 });
  assert.equal(imported.checks.parsedCasesMatchDeclared, true);
  assert.equal(imported.results.length, 2);
  const [xs, xml] = await api(`/api/tms/export?format=junit&planId=${encodeURIComponent(imported.plan.id)}`);
  assert.equal(xs, 200);
  assert.match(xml, /<testsuite/);
  assert.match(xml, /expected 200 got 500/);
  const [cs, csvImport] = await api('/api/tms/import', 'POST', { ...HUMAN, format: 'cases-csv', content: CSV });
  assert.equal(cs, 200);
  assert.equal(csvImport.imported, 1);
  assert.equal(csvImport.errors.length, 0);
  const [es, csv] = await api('/api/tms/export?format=cases-csv');
  assert.equal(es, 200);
  assert.match(csv, /"Quoted, ""title"""/);
  const [ms, md] = await api('/api/tms/export?format=markdown');
  assert.equal(ms, 200);
  assert.match(md, /发布就绪度/);
});

test('IT-TMS-06: traceability, release readiness, trend and replayable audit chain', async () => {
  const [ds, defect] = await api('/api/tms/defects', 'POST', {
    ...HUMAN, title: '登录 500', severity: 'critical', verdict: 'needs-dev-fix',
    externalRef: 'JIRA-42', linkedUids: [importedCases()[0]],
  });
  assert.equal(ds, 201);
  const [us, updated] = await api(`/api/tms/defects/${encodeURIComponent(defect.id)}`, 'PUT', { ...HUMAN, status: 'triaged' });
  assert.equal(us, 200);
  assert.equal(updated.status, 'triaged');
  assert.equal(updated.externalRef, 'JIRA-42');

  const [ss, state] = await api('/api/tms/state');
  assert.equal(ss, 200);
  assert.deepEqual(state.auditCheck, { ok: true, count: state.audit.length });
  assert.ok(state.audit.length >= 8);
  const [as, audit] = await api('/api/tms/audit');
  assert.equal(as, 200);
  assert.equal(audit.check.ok, true);
  assert.equal(audit.entries.length, state.audit.length);

  const [ms, matrix] = await api('/api/tms/matrix?projectId=examples/sample-playwright');
  assert.equal(ms, 200);
  assert.ok(matrix.summary.requirements >= 0);
  assert.equal(matrix.digest.length, 64);
  const [rs, readiness] = await api('/api/tms/readiness');
  assert.equal(rs, 200);
  assert.equal(readiness.checks.scoreMatchesComponents, true);
  assert.equal(readiness.components.criticalDefects, 1);
  assert.notEqual(readiness.band, 'ready');
  const [ts, trend] = await api('/api/tms/trend');
  assert.equal(ts, 200);
  assert.ok(trend.points.length >= 2);
  assert.equal(trend.points.reduce((n, p) => n + p.total, 0), state.results.length);
});

function importedCases() {
  // Deterministic UID from the first JUnit testcase in IT-TMS-05 (classname + name).
  // Read from the persisted state rather than duplicating the hash formula.
  const stateFile = path.join(data, 'state', 'tms', 'state.json');
  return JSON.parse(fs.readFileSync(stateFile, 'utf8')).results.map(r => r.uid);
}

test('IT-TMS-07: forbidden auto actions are constant-refused (403)', async () => {
  for (const action of FORBIDDEN_AUTO_ACTIONS) {
    const [s1, b1] = await api('/api/tms/import', 'POST', { ...HUMAN, format: 'junit', content: JUNIT, [action]: true });
    assert.equal(s1, 403, action);
    assert.equal(b1.error, 'TMS_HUMAN_ONLY_REQUIRED', action);
  }
  for (const endpoint of ['/api/tms/release', '/api/tms/auto-commit', '/api/tms/bypass', '/api/tms/force-pass']) {
    const [s, b] = await api(endpoint, 'POST', { ...HUMAN });
    assert.equal(s, 403, endpoint);
    assert.equal(b.error, 'TMS_HUMAN_ONLY_REQUIRED', endpoint);
  }
  const [s2, b2] = await api('/api/tms/cases', 'POST', { ...HUMAN, uid: 'bot', title: 'x', actor: 'agent-auto' });
  assert.equal(s2, 403);
  assert.equal(b2.error, 'TMS_HUMAN_ONLY_REQUIRED');
});

test('IT-TMS-08: foreign routes and portable UI still work (no handler shadowing)', async () => {
  const [hs, health] = await api('/api/health');
  assert.equal(hs, 200);
  assert.equal(health.ok, true);
  const [fs404, missing] = await api('/api/tms/does-not-exist');
  assert.equal(fs404, 405);
  assert.equal(missing.error, 'METHOD_NOT_ALLOWED');
  const page = await fetch(`http://127.0.0.1:${port}/fallback.html`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /comic-stage/);
  const three = await fetch(`http://127.0.0.1:${port}/vendor/three.module.js`);
  assert.equal(three.status, 200);
});

test('IT-TMS-10: analytics scale past the legacy 500-row guard (self-test dogfooding)', async () => {
  const cases = Array.from({ length: 520 }, (_, i) =>
    `<testcase name="case_${i}" classname="tests/bulk.spec.ts" time="0.01"/>`).join('');
  const bulk = `<?xml version="1.0"?><testsuites><testsuite name="bulk" tests="520" failures="0">${cases}</testsuite></testsuites>`;
  const [is, imported] = await api('/api/tms/import', 'POST', { ...HUMAN, format: 'junit', content: bulk });
  assert.equal(is, 200);
  assert.equal(imported.parsed.cases, 520);
  const [ss, state] = await api('/api/tms/state');
  assert.equal(ss, 200);
  assert.ok(state.results.length >= 520);
  assert.equal(state.auditCheck.ok, true);
  const [ts, trend] = await api('/api/tms/trend');
  assert.equal(ts, 200);
  assert.ok(trend.points.reduce((n, p) => n + p.total, 0) >= 520);
  const [ms, md] = await api('/api/tms/export?format=markdown');
  assert.equal(ms, 200);
  assert.match(md, /发布就绪度/);
});

test('IT-TMS-11: competitor analytics routes (compare / stability / gaps / prioritize)', async () => {
  const uids = ['cmp_a', 'cmp_b'];
  for (const uid of uids) {
    const [cs] = await api('/api/tms/cases', 'POST', {
      ...HUMAN, uid, title: uid, refs: ['REQ-CMP'], reviewStatus: 'approved',
      reviewer: 'bob-qa', approvedBy: 'carol-qa', priority: 'P0', severity: 'critical',
    });
    assert.equal(cs, 200);
  }
  const [p1s, p1] = await api('/api/tms/plans', 'POST', { ...HUMAN, name: 'cmp-from', caseUids: uids });
  const [p2s, p2] = await api('/api/tms/plans', 'POST', { ...HUMAN, name: 'cmp-to', caseUids: uids });
  assert.equal(p1s, 201);
  assert.equal(p2s, 201);
  for (const [planId, uid, status, t] of [
    [p1.id, 'cmp_a', 'passed', '2026-12-28T00:00:00Z'],
    [p1.id, 'cmp_b', 'passed', '2026-12-28T00:00:00Z'],
    [p2.id, 'cmp_a', 'failed', '2026-12-29T00:00:00Z'],
    [p2.id, 'cmp_b', 'passed', '2026-12-29T00:00:00Z'],
  ]) {
    const [s] = await api(`/api/tms/plans/${encodeURIComponent(planId)}/results`, 'POST',
      { ...HUMAN, uid, status, timestamp: t });
    assert.equal(s, 201);
  }
  const [cps, cmp] = await api(`/api/tms/compare?from=${encodeURIComponent(p1.id)}&to=${encodeURIComponent(p2.id)}&changesOnly=1`);
  assert.equal(cps, 200);
  assert.equal(cmp.rows.length, 1);
  assert.equal(cmp.rows[0].uid, 'cmp_a');
  assert.equal(cmp.rows[0].transition, 'regressed');
  assert.deepEqual(cmp.regressionSummary.regressions, ['cmp_a']);
  const [sps, stab] = await api('/api/tms/stability?flaky=true');
  assert.equal(sps, 200);
  assert.ok(Array.isArray(stab.cases));
  const [gs, gaps] = await api('/api/tms/gaps');
  assert.equal(gs, 200);
  assert.equal(gaps.digest.length, 64);
  const [deniedPrio, prioDenied] = await api('/api/tms/prioritize', 'POST',
    { overrides: { cmp_b: { rank: 1, tier: 'Very High' } } });
  assert.equal(deniedPrio, 403);
  assert.equal(prioDenied.error, 'TMS_HUMAN_ONLY_REQUIRED');
  const [deniedPrioBot] = await api('/api/tms/prioritize', 'POST',
    { ...HUMAN, actor: 'Claude', overrides: {} });
  assert.equal(deniedPrioBot, 403);
  const [prs, prio] = await api('/api/tms/prioritize', 'POST',
    { ...HUMAN, overrides: { cmp_b: { rank: 1, tier: 'Very High', reason: '人工裁定' } } });
  assert.equal(prs, 200);
  assert.equal(prio.items[0].uid, 'cmp_b');
  assert.equal(prio.summary.overriddenCount, 1);
  // Overrides persist in state and appear in the append-only human audit chain.
  const [prs2, prio2] = await api('/api/tms/prioritize');
  assert.equal(prs2, 200);
  assert.equal(prio2.items[0].uid, 'cmp_b');
  assert.equal(prio2.items[0].manualNote, '人工裁定');
  const [ss, state] = await api('/api/tms/state');
  assert.equal(ss, 200);
  assert.equal(state.auditCheck.ok, true);
  assert.ok(state.audit.some(a => a.action === 'priority.override' && a.actor === HUMAN.actor));
});

test('IT-TMS-12: failed-only rerun creates a human-audited anchor plan', async () => {
  const uids = ['rr_a', 'rr_b'];
  for (const uid of uids) {
    const [cs] = await api('/api/tms/cases', 'POST', { ...HUMAN, uid, title: uid, suite: uid });
    assert.equal(cs, 200);
  }
  const [ps, plan] = await api('/api/tms/plans', 'POST', { ...HUMAN, name: 'rerun-anchor', caseUids: uids });
  assert.equal(ps, 201);
  const [rs] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/results`, 'POST',
    { ...HUMAN, uid: 'rr_a', status: 'failed', error: 'boom' });
  assert.equal(rs, 201);
  const [rs2] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/results`, 'POST',
    { ...HUMAN, uid: 'rr_b', status: 'passed' });
  assert.equal(rs2, 201);
  const [r1, rerun] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/rerun`, 'POST',
    { ...HUMAN, mode: 'failed-tests', rerunGroup: 'ci-rerun-1' });
  assert.equal(r1, 201);
  assert.deepEqual(rerun.plan.caseUids, ['rr_a']);
  assert.equal(rerun.rerun.anchorPlanId, plan.id);
  assert.equal(rerun.rerun.rerunGroup, 'ci-rerun-1');
  // A subsequent rerun in the same group anchors on the group's latest
  // completed run, and each rerun gets a unique plan id.
  const [grs] = await api(`/api/tms/plans/${encodeURIComponent(rerun.plan.id)}/results`, 'POST',
    { ...HUMAN, uid: 'rr_a', status: 'failed', timestamp: '2026-12-30T01:00:00.000Z' });
  assert.equal(grs, 201);
  const [r1b, rerun2] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/rerun`, 'POST',
    { ...HUMAN, mode: 'failed-tests', rerunGroup: 'ci-rerun-1',
      timestamp: '2026-12-30T02:00:00.000Z' });
  assert.equal(r1b, 201);
  assert.equal(rerun2.rerun.anchorPlanId, rerun.plan.id);
  assert.notEqual(rerun2.plan.id, rerun.plan.id);
  const [rAll, rerunAll] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/rerun`, 'POST',
    { ...HUMAN, rerunAll: true, timestamp: '2026-12-30T03:00:00.000Z' });
  assert.equal(rAll, 201);
  assert.deepEqual(rerunAll.plan.caseUids, uids);
  const [r2, denied] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/rerun`, 'POST',
    { ...HUMAN, actor: 'agent-auto', mode: 'failed-tests' });
  assert.equal(r2, 403);
  assert.equal(denied.error, 'TMS_HUMAN_ONLY_REQUIRED');
  const [r3, denied2] = await api(`/api/tms/plans/${encodeURIComponent(plan.id)}/rerun`, 'POST',
    { ...HUMAN, autoCommit: true, mode: 'failed-tests' });
  assert.equal(r3, 403);
  assert.equal(denied2.error, 'TMS_HUMAN_ONLY_REQUIRED');
  const [ss, state] = await api('/api/tms/state');
  assert.equal(ss, 200);
  assert.equal(state.auditCheck.ok, true);
  assert.ok(state.audit.some(a => a.action === 'plan.rerun' && a.target === rerun.plan.id));
});

test('IT-TMS-13: local MCP endpoint is read-only and refuses mutating tools', async () => {
  const [is, init] = await api('/api/tms/mcp', 'POST', { jsonrpc: '2.0', id: 1, method: 'initialize' });
  assert.equal(is, 200);
  assert.equal(init.result.readOnly, true);
  assert.equal(init.result.capabilities.tools.listChanged, false);
  const [ls, list] = await api('/api/tms/mcp', 'POST', { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(ls, 200);
  assert.ok(list.result.tools.length >= 8);
  const [cs, call] = await api('/api/tms/mcp', 'POST', {
    jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'tms_gaps', arguments: {} },
  });
  assert.equal(cs, 200);
  assert.equal(call.result.isError, false);
  assert.equal(JSON.parse(call.result.content[0].text).digest.length, 64);
  const [ds, denied] = await api('/api/tms/mcp', 'POST', {
    jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'tms_auto_commit', arguments: {} },
  });
  assert.equal(ds, 403);
  assert.equal(denied.error.data.code, 'TMS_HUMAN_ONLY_REQUIRED');
  const [as, aiDenied] = await api('/api/tms/mcp', 'POST', {
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'tms_state', arguments: { actor: 'agent-auto' } },
  });
  assert.equal(as, 403);
  assert.equal(aiDenied.error, 'TMS_HUMAN_ONLY_REQUIRED');
  const [fs2, flagDenied] = await api('/api/tms/mcp', 'POST', {
    jsonrpc: '2.0', id: 6, method: 'tools/call',
    params: { name: 'tms_gaps', arguments: { autoCommit: 'yes' } },
  });
  assert.equal(fs2, 403);
  assert.equal(flagDenied.error, 'TMS_HUMAN_ONLY_REQUIRED');
  const [au, audit] = await api('/api/tms/mcp', 'POST', {
    jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'tms_audit', arguments: {} },
  });
  assert.equal(au, 200);
  assert.equal(audit.result.structuredContent.check.ok, true);
});

test('IT-TMS-09: negative control -- tampered TMS audit chain is refused, not repaired', async () => {
  const stateFile = path.join(data, 'state', 'tms', 'state.json');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.ok(state.audit.length > 0);
  state.audit[0] = { ...state.audit[0], actor: 'tampered' };
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n', 'utf8');
  const [s, body] = await api('/api/tms/state');
  assert.equal(s, 400);
  assert.equal(body.error, 'TMS_DIGEST_MISMATCH');
  const [as, audit] = await api('/api/tms/audit');
  assert.equal(as, 400);
  assert.equal(audit.error, 'TMS_DIGEST_MISMATCH');
});

test('IT-TMS-TEARDOWN: stop the isolated bridge', () => {
  if (cp && !cp.killed) cp.kill('SIGTERM');
});
