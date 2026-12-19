/**
 * ATS-404 unit tests: the Planner (requirement -> structured TestIntent).
 *
 * Areas under test:
 *
 *   UT-PL-0xx  the decomposition  -- determinism, structure, boundary and
 *                                  negative-case derivation;
 *   UT-PL-1xx  the evidence      -- every element cites the requirement,
 *                                  the quote is verbatim, the digest recomputes;
 *   UT-PL-2xx  the execution bar -- executeTestIntent always refuses; the
 *                                  Generator handoff requires a bound approval;
 *   UT-PL-3xx  the provider path -- injected providers go through the same
 *                                  assemble/validate path; errors keep their code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  PLANNER_CONTRACT_VERSION, PLANNER_ERROR_CODES,
  createPlanner, createLocalPlannerProvider,
  assembleTestIntent, validateTestIntent, digestOfTestIntent,
  executeTestIntent, handoffForGenerator, normalizeRequirements,
  describePlannerContract,
} from '../server/ai/planner.mjs';
import { aiError } from '../server/ai/errors.mjs';

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const fixedNow = () => 1_700_000_000_000;

const REQUIREMENTS = [
  {
    requirementId: 'REQ-1',
    text: '用户登录后可以修改昵称。昵称长度最多 20 个字符。修改昵称必须先通过身份校验。',
  },
  {
    requirementId: 'REQ-2',
    text: '已登录用户可以导出报表；导出超时不得超过 30 秒。',
  },
];

async function planFresh(requirements = REQUIREMENTS) {
  const planner = createPlanner({ now: fixedNow });
  return planner.plan({ requirements });
}

/* ---------------- decomposition ---------------- */

test('UT-PL-001: the plan is a structured TestIntent with every element array populated', async () => {
  const { intent } = await planFresh();
  assert.equal(intent.contract, PLANNER_CONTRACT_VERSION);
  assert.ok(intent.title.length > 0);
  for (const key of ['preconditions', 'steps', 'boundaries', 'negativeCases']) {
    assert.ok(Array.isArray(intent[key]) && intent[key].length > 0, `${key} must be non-empty`);
  }
  assert.equal(intent.executable, false);
});

test('UT-PL-002: the decomposition is deterministic (same requirements, same intent)', async () => {
  const a = await planFresh();
  const b = await planFresh();
  assert.deepEqual(a.intent, b.intent);
});

test('UT-PL-003: the intent id is derived from the requirements, not from the clock', async () => {
  const a = await planFresh();
  const later = createPlanner({ now: () => 9_999_999_999_999 });
  const b = await later.plan({ requirements: REQUIREMENTS });
  assert.match(a.intent.id, /^ti_[0-9a-f]{24}$/);
  assert.equal(a.intent.id, b.intent.id);
  const c = await createPlanner({ now: fixedNow }).plan({
    requirements: [{ requirementId: 'REQ-X', text: '另一条需求。' }],
  });
  assert.notEqual(a.intent.id, c.intent.id);
});

test('UT-PL-004: the steps keep the original sentences in order', async () => {
  const { intent } = await planFresh();
  const sentences = REQUIREMENTS.flatMap((r) => r.text.split(/[。；]/).map((s) => s.trim()).filter(Boolean));
  assert.deepEqual(intent.steps.map((s) => s.intent), sentences);
  assert.deepEqual(intent.steps.map((s) => s.order), sentences.map((_, i) => i + 1));
});

test('UT-PL-005: boundary sentences become boundaries and an empty-input boundary is derived', async () => {
  const { intent } = await planFresh();
  const verbatim = intent.boundaries.filter((b) => b.derived === false);
  assert.ok(verbatim.some((b) => b.condition.includes('最多 20 个字符')));
  assert.ok(verbatim.some((b) => b.condition.includes('超时')));
  const derived = intent.boundaries.filter((b) => b.derived === true);
  assert.equal(derived.length, REQUIREMENTS.length);
  assert.ok(derived.every((b) => b.condition.includes('为空或缺失')));
});

test('UT-PL-006: constraint sentences become negative cases and one is derived per requirement', async () => {
  const { intent } = await planFresh();
  const verbatim = intent.negativeCases.filter((n) => n.derived === false);
  assert.ok(verbatim.some((n) => n.scenario.includes('必须先通过身份校验')));
  const derived = intent.negativeCases.filter((n) => n.derived === true);
  assert.equal(derived.length, REQUIREMENTS.length);
  assert.ok(derived.every((n) => n.expected.length > 0));
});

test('UT-PL-007: precondition sentences are captured; without one a derived precondition cites the first sentence', async () => {
  const { intent } = await planFresh();
  assert.ok(intent.preconditions.some((p) => p.text.includes('已登录')));
  const { intent: bare } = await createPlanner({ now: fixedNow }).plan({
    requirements: [{ requirementId: 'REQ-B', text: '系统展示欢迎语。' }],
  });
  assert.equal(bare.preconditions.length, 1);
  assert.equal(bare.preconditions[0].derived, true);
  assert.equal(bare.preconditions[0].evidenceRefs[0].quote, '系统展示欢迎语');
});

test('UT-PL-008: the intent is frozen (the executable flag cannot be flipped afterwards)', async () => {
  const { intent } = await planFresh();
  assert.ok(Object.isFrozen(intent));
  assert.ok(Object.isFrozen(intent.steps));
  assert.throws(() => { intent.executable = true; }, TypeError);
  assert.equal(intent.executable, false);
});

test('UT-PL-009: the local provider needs no transport and no clock beyond now()', async () => {
  const provider = createLocalPlannerProvider();
  assert.equal(typeof provider.complete, 'function');
  const result = await provider.complete({
    role: 'planner',
    inputs: [{ kind: 'requirement', ref: 'R', content: '展示列表。' }],
  });
  const draft = JSON.parse(result.text);
  assert.ok(draft.steps.length > 0);
});

/* ---------------- requirements input ---------------- */

test('UT-PL-100: requirements must be a non-empty list of identified texts', () => {
  assert.throws(() => normalizeRequirements([]), (e) => e.code === 'PLANNER_REQUEST_INVALID');
  assert.throws(() => normalizeRequirements(undefined), (e) => e.code === 'PLANNER_REQUEST_INVALID');
  assert.throws(() => normalizeRequirements([{ text: 'x' }]), (e) => e.code === 'PLANNER_REQUEST_INVALID');
  assert.throws(() => normalizeRequirements([{ requirementId: 'R', text: '  ' }]), (e) => e.code === 'PLANNER_REQUEST_INVALID');
  assert.throws(() => normalizeRequirements([
    { requirementId: 'R', text: 'a' }, { requirementId: 'R', text: 'b' },
  ]), (e) => e.code === 'PLANNER_REQUEST_INVALID');
});

/* ---------------- evidence ---------------- */

test('UT-PL-101: the top-level evidence refs quote the full requirement text with a recomputable digest', async () => {
  const { intent } = await planFresh();
  assert.equal(intent.evidenceRefs.length, REQUIREMENTS.length);
  for (const ref of intent.evidenceRefs) {
    const req = REQUIREMENTS.find((r) => r.requirementId === ref.requirementId);
    assert.equal(ref.quote, req.text);
    assert.equal(ref.sha256, sha(req.text));
  }
});

test('UT-PL-102: every element cites evidence whose quote is a verbatim substring and whose digest recomputes', async () => {
  const { intent } = await planFresh();
  const byId = new Map(REQUIREMENTS.map((r) => [r.requirementId, r.text]));
  for (const key of ['preconditions', 'steps', 'boundaries', 'negativeCases']) {
    for (const element of intent[key]) {
      assert.ok(element.evidenceRefs.length > 0, `${key} element without evidence`);
      for (const ref of element.evidenceRefs) {
        assert.ok(byId.get(ref.requirementId).includes(ref.quote));
        assert.equal(ref.sha256, sha(ref.quote));
      }
    }
  }
});

test('UT-PL-103: an element without evidence is refused, not silently accepted', async () => {
  const { intent } = await planFresh();
  const broken = structuredClone(intent);
  broken.steps[0].evidenceRefs = [];
  assert.throws(() => validateTestIntent(broken, { requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_EVIDENCE_REQUIRED');
});

test('UT-PL-104: evidence pointing at an unknown requirement is refused', async () => {
  const { intent } = await planFresh();
  const broken = structuredClone(intent);
  broken.steps[0].evidenceRefs[0].requirementId = 'REQ-404';
  assert.throws(() => validateTestIntent(broken, { requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_EVIDENCE_NOT_FOUND');
});

test('UT-PL-105: a quote that is not a verbatim substring is refused', async () => {
  const { intent } = await planFresh();
  const broken = structuredClone(intent);
  broken.steps[0].evidenceRefs[0].quote = '这句话不在原文里';
  assert.throws(() => validateTestIntent(broken, { requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_EVIDENCE_NOT_FOUND');
});

test('UT-PL-106: a tampered digest is refused (the digest must recompute)', async () => {
  const { intent } = await planFresh();
  const broken = structuredClone(intent);
  broken.steps[0].evidenceRefs[0].sha256 = '0'.repeat(64);
  assert.throws(() => validateTestIntent(broken, { requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_EVIDENCE_DIGEST_MISMATCH');
});

test('UT-PL-107: missing top-level evidence refs are refused', async () => {
  const { intent } = await planFresh();
  const broken = structuredClone(intent);
  broken.evidenceRefs = [];
  assert.throws(() => validateTestIntent(broken, { requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_EVIDENCE_REQUIRED');
});

test('UT-PL-108: a model draft without evidence is refused, not backfilled', async () => {
  const planner = createPlanner({
    now: fixedNow,
    provider: {
      id: 'lazy-model',
      async complete() {
        return {
          text: JSON.stringify({
            title: 't',
            preconditions: [],
            steps: [{ order: 1, intent: '做某事' }],
            boundaries: [],
            negativeCases: [],
          }),
        };
      },
    },
  });
  await assert.rejects(() => planner.plan({ requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_EVIDENCE_REQUIRED');
});

/* ---------------- execution bar ---------------- */

test('UT-PL-200: validate refuses an intent that claims to be executable', async () => {
  const { intent } = await planFresh();
  for (const value of [true, 'false', 1, undefined]) {
    const broken = structuredClone(intent);
    if (value === undefined) delete broken.executable;
    else broken.executable = value;
    assert.throws(() => validateTestIntent(broken, { requirements: REQUIREMENTS }),
      (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
  }
});

test('UT-PL-201: executeTestIntent always refuses, even for a perfectly valid intent', async () => {
  const { intent } = await planFresh();
  assert.throws(() => executeTestIntent(intent), (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
  assert.throws(() => executeTestIntent({ id: 'whatever' }), (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
  assert.throws(() => executeTestIntent(null), (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
});

test('UT-PL-202: the handoff requires an approval record', async () => {
  const { intent } = await planFresh();
  assert.throws(() => handoffForGenerator(intent, { requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_APPROVAL_REQUIRED');
});

test('UT-PL-203: an approval bound to another intent (or digest) is refused', async () => {
  const { intent } = await planFresh();
  const base = {
    approvedBy: 'reviewer-1', approvedAt: '2026-12-19T00:00:00Z',
    intentId: intent.id, intentDigest: digestOfTestIntent(intent),
  };
  assert.throws(() => handoffForGenerator(intent, { requirements: REQUIREMENTS, approval: { ...base, intentId: 'ti_other' } }),
    (e) => e.code === 'PLANNER_APPROVAL_INVALID');
  assert.throws(() => handoffForGenerator(intent, { requirements: REQUIREMENTS, approval: { ...base, intentDigest: 'f'.repeat(64) } }),
    (e) => e.code === 'PLANNER_APPROVAL_INVALID');
  assert.throws(() => handoffForGenerator(intent, { requirements: REQUIREMENTS, approval: { ...base, approvedBy: '' } }),
    (e) => e.code === 'PLANNER_APPROVAL_INVALID');
});

test('UT-PL-204: a bound approval yields a handoff descriptor that still executes nothing', async () => {
  const { intent } = await planFresh();
  const approval = {
    approvedBy: 'reviewer-1', approvedAt: '2026-12-19T00:00:00Z',
    intentId: intent.id, intentDigest: digestOfTestIntent(intent),
  };
  const handoff = handoffForGenerator(intent, { requirements: REQUIREMENTS, approval });
  assert.equal(handoff.kind, 'generator-handoff');
  assert.equal(handoff.executable, false);
  assert.equal(handoff.intent.id, intent.id);
  assert.ok(Object.isFrozen(handoff));
  // Even after the approval, the direct execution entry still refuses.
  assert.throws(() => executeTestIntent(handoff.intent), (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
});

test('UT-PL-205: the substance digest ignores createdAt but changes with the content', async () => {
  const { intent } = await planFresh();
  const clone = structuredClone(intent);
  clone.createdAt += 1000;
  assert.equal(digestOfTestIntent(clone), digestOfTestIntent(intent));
  clone.title = 'changed';
  assert.notEqual(digestOfTestIntent(clone), digestOfTestIntent(intent));
});

test('UT-PL-206: the handoff re-validates the intent (a tampered intent cannot be handed off)', async () => {
  const { intent } = await planFresh();
  const broken = structuredClone(intent);
  broken.executable = true;
  const approval = {
    approvedBy: 'r', approvedAt: 1, intentId: broken.id, intentDigest: digestOfTestIntent(broken),
  };
  assert.throws(() => handoffForGenerator(broken, { requirements: REQUIREMENTS, approval }),
    (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
});

/* ---------------- provider path ---------------- */

test('UT-PL-300: an injected provider goes through the same assemble/validate path', async () => {
  const draft = {
    title: '注入模型的标题',
    preconditions: [{ text: '前置', evidence: [{ requirementId: 'REQ-1', quote: '用户登录后可以修改昵称' }] }],
    steps: [{ order: 1, intent: '修改昵称', evidence: [{ requirementId: 'REQ-1', quote: '用户登录后可以修改昵称' }] }],
    boundaries: [{ condition: '长度最多 20', evidence: [{ requirementId: 'REQ-1', quote: '昵称长度最多 20 个字符' }] }],
    negativeCases: [{ scenario: '超长昵称', expected: '拒绝', evidence: [{ requirementId: 'REQ-1', quote: '昵称长度最多 20 个字符' }] }],
  };
  const planner = createPlanner({
    now: fixedNow,
    provider: { id: 'injected', async complete() { return { text: JSON.stringify(draft) }; } },
  });
  const { intent, provider } = await planner.plan({ requirements: REQUIREMENTS });
  assert.equal(provider, 'injected');
  assert.equal(intent.title, '注入模型的标题');
  assert.equal(intent.executable, false);
  assert.equal(intent.steps[0].evidenceRefs[0].sha256, sha('用户登录后可以修改昵称'));
});

test('UT-PL-301: a provider that answers with non-JSON fails with PLANNER_OUTPUT_INVALID', async () => {
  const planner = createPlanner({
    provider: { id: 'chatty', async complete() { return { text: '这不是 JSON' }; } },
  });
  await assert.rejects(() => planner.plan({ requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_OUTPUT_INVALID');
});

test('UT-PL-302: a provider failure keeps its AI error code (the fallback chain is reused)', async () => {
  const planner = createPlanner({
    provider: { id: 'broken', async complete() { throw aiError('AI_PROVIDER_AUTH_FAILED', 'bad key'); } },
  });
  await assert.rejects(() => planner.plan({ requirements: REQUIREMENTS }),
    (e) => e.code === 'AI_PROVIDER_AUTH_FAILED');
});

test('UT-PL-303: the deadline is passed through to the provider abstraction', async () => {
  let seen;
  const planner = createPlanner({
    provider: {
      id: 'ctx-spy',
      async complete(request, ctx) {
        seen = ctx;
        return createLocalPlannerProvider().complete(request, ctx);
      },
    },
  });
  await planner.plan({ requirements: REQUIREMENTS, deadlineAt: 123_456 });
  assert.equal(typeof seen.deadlineAt, 'number');
});

test('UT-PL-304: the request carries the requirements as identified inputs with digests', async () => {
  let seen;
  const planner = createPlanner({
    provider: {
      id: 'req-spy',
      async complete(request, ctx) {
        seen = request;
        return createLocalPlannerProvider().complete(request, ctx);
      },
    },
  });
  await planner.plan({ requirements: REQUIREMENTS });
  assert.equal(seen.role, 'planner');
  assert.equal(seen.outputKind, 'test-intent');
  assert.ok(seen.instructions.length > 0);
  assert.equal(seen.inputs.length, REQUIREMENTS.length);
  assert.equal(seen.inputs[0].kind, 'requirement');
  assert.equal(seen.inputs[0].ref, 'REQ-1');
  assert.equal(seen.inputs[0].digest, sha(REQUIREMENTS[0].text));
});

/* ---------------- contract ---------------- */

test('UT-PL-400: the contract description publishes the codes and the execution policy', () => {
  const described = describePlannerContract();
  assert.equal(described.contract, PLANNER_CONTRACT_VERSION);
  assert.deepEqual(described.errorCodes, [...PLANNER_ERROR_CODES]);
  assert.ok(described.executionPolicy.includes('PLANNER_INTENT_NOT_EXECUTABLE'));
  assert.ok(described.writePolicy.includes('no file'));
});

test('UT-PL-401: assemble refuses a draft that is not an object', () => {
  assert.throws(() => assembleTestIntent(null, REQUIREMENTS), (e) => e.code === 'PLANNER_OUTPUT_INVALID');
  assert.throws(() => assembleTestIntent('text', REQUIREMENTS), (e) => e.code === 'PLANNER_OUTPUT_INVALID');
});