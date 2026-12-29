// ATS-514: scoped exploration proposals, budget and human confirmation gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createExplorationAgent, inScope } from '../server/ai/exploration/contract.mjs';

const model = {
  propose: async ({ maxCandidates }) => [
    { target: 'examples/real-browser-fixture/tests/pass.spec.ts', script: "test('explored', () => {});", rationale: 'covers login' },
    { target: '../../outside/secret.spec.ts', script: "test('bad', () => {});" },
    { target: 'examples/real-browser-fixture/tests/auto.spec.ts', script: 'autoCommit();' },
    ...Array.from({ length: maxCandidates }, (_, i) => ({
      target: `examples/real-browser-fixture/tests/extra-${i}.spec.ts`, script: `test('extra ${i}', () => {});`,
    })),
  ],
};

test('ATS-514-01: scope and forbidden-action filtering keeps only safe proposals', async () => {
  const agent = createExplorationAgent({ model });
  assert.equal(inScope('examples/real-browser-fixture/tests/pass.spec.ts', ['examples/real-browser-fixture']), true);
  assert.equal(inScope('examples/real-browser-fixture/../outside.spec.ts', ['examples/real-browser-fixture']), false);
  const out = await agent.explore({
    scope: ['examples/real-browser-fixture'], timeBudgetMs: 60_000, maxCandidates: 5, actor: 'alice@corp',
  });
  assert.equal(out.ok, true);
  assert.ok(out.proposals.length > 0);
  assert.ok(out.rejected.some((r) => r.reason === 'scope_violation'));
  assert.ok(out.rejected.some((r) => r.reason === 'forbidden_action_or_empty_script'));
  assert.equal(out.proposals.every((p) => p.status === 'pending_human_confirmation' && p.baselineUpdated === false), true);
});

test('ATS-514-02: human confirmation token required; baseline is never auto-updated', async () => {
  const agent = createExplorationAgent({ model });
  const out = await agent.explore({ scope: ['examples/real-browser-fixture'], actor: 'alice@corp' });
  const id = out.proposals[0].proposalId;
  assert.throws(() => agent.confirmProposal({ proposalId: id, actor: 'ai:planner', confirmToken: `confirm:${id}:ai:planner` }),
    { code: 'REMOTE_POLICY_REJECTED' });
  assert.throws(() => agent.confirmProposal({ proposalId: id, actor: 'alice@corp', confirmToken: 'wrong' }),
    { code: 'REMOTE_POLICY_REJECTED' });
  const ok = agent.confirmProposal({ proposalId: id, actor: 'alice@corp', confirmToken: `confirm:${id}:alice@corp` });
  assert.equal(ok.ok, true);
  assert.equal(ok.proposal.status, 'confirmed');
  assert.equal(ok.proposal.baselineUpdated, false);
  assert.equal(ok.requiresManualBaselineCommit, true);
  assert.equal(agent.contract.autoCommit, false);
  assert.equal(agent.contract.autoMerge, false);
});

test('ATS-514-03: AI actor cannot start exploration', async () => {
  const agent = createExplorationAgent({ model });
  await assert.rejects(() => agent.explore({ scope: ['examples'], actor: 'ai:bot' }), { code: 'REMOTE_POLICY_REJECTED' });
});
