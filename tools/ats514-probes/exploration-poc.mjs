#!/usr/bin/env node
/**
 * ATS-514 real local exploration PoC: scans a real fixture repo under a
 * declared scope, uses an injected deterministic model to propose candidate
 * scripts, and applies the scope/budget/human-confirmation gates.
 * Evidence: docs/evidence/ATS-514/exploration-poc.json
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createExplorationAgent } from '../../server/ai/exploration/contract.mjs';

const scopeRoot = 'examples/real-browser-fixture';
const fixtures = fs.readdirSync(path.join(scopeRoot, 'tests')).filter((f) => f.endsWith('.spec.ts') || f.endsWith('.spec.js')).sort();
const model = {
  propose: async ({ scope, maxCandidates }) => [
    ...fixtures.map((f) => ({
      target: `${scopeRoot}/tests/${f}`,
      script: `test('explored ${f}', async ({ page }) => { await page.goto('about:blank'); });`,
      rationale: 'local fixture exploration',
    })),
    { target: '../../outside/leak.spec.ts', script: "test('leak', () => {});", rationale: 'out of scope' },
    { target: `${scope}/tests/auto.spec.ts`, script: 'autoCommit();', rationale: 'forbidden' },
  ].slice(0, maxCandidates),
};
const checks = [];
const check = (name, pass, detail = {}) => { assert.ok(pass, name); checks.push({ name, pass: true, ...detail }); };
const caught = (fn) => { try { fn(); return { ok: false }; } catch (e) { return { ok: true, code: e.code }; } };

try {
  const agent = createExplorationAgent({ model });
  const result = await agent.explore({ scope: [scopeRoot], timeBudgetMs: 30_000, maxCandidates: 10, actor: 'alice@corp' });
  check('01 real fixture inventory discovered under declared scope', fixtures.length > 0 && result.proposals.length > 0,
    { fixtures: fixtures.length, proposals: result.proposals.length });
  check('02 out-of-scope and forbidden candidates rejected', result.rejected.some((r) => r.reason === 'scope_violation')
    && result.rejected.some((r) => r.reason === 'forbidden_action_or_empty_script'));
  const id = result.proposals[0].proposalId;
  const denied = caught(() => agent.confirmProposal({ proposalId: id, actor: 'alice@corp', confirmToken: 'bad' }));
  check('03 unconfirmed proposal cannot be applied', denied.code === 'REMOTE_POLICY_REJECTED'
    && result.proposals.every((p) => p.status === 'pending_human_confirmation' && p.baselineUpdated === false));
  const confirmed = agent.confirmProposal({ proposalId: id, actor: 'alice@corp', confirmToken: `confirm:${id}:alice@corp` });
  check('04 human confirmation recorded, baseline still untouched',
    confirmed.ok && confirmed.proposal.status === 'confirmed' && confirmed.proposal.baselineUpdated === false
    && confirmed.requiresManualBaselineCommit === true);

  const out = {
    contract: 'ai-exploration-poc/v1', wbs: 'ATS-514', checks, pass: checks.length, fail: 0,
    fixtureScope: scopeRoot, fixtures: fixtures.length,
    scope: 'Windows 11 local fixture exploration with injected deterministic model and human confirmation gate',
    unverified: ['real external model provider', 'pilot repository exploration'],
  };
  const dir = path.resolve('docs/evidence/ATS-514');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'exploration-poc.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`ATS-514 exploration-poc: ${checks.length}/${checks.length} PASS`);
  for (const c of checks) console.log('  PASS', c.name);
} catch (e) {
  console.error('ATS-514 FAILED', e);
  process.exitCode = 1;
}
