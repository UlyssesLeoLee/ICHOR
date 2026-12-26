/**
 * ATS-408 泳道 B -- approval-loop view-model & component-source unit tests.
 *
 * Run: node --test tests/ats408-view.test.mjs
 * Mutation probe overrides: ATS408_VIEW_PATH / ATS408_PANEL_PATH.
 *
 * The fixture is a self-contained `ai-approval-loop/v1` session object: this
 * lane must not depend on the server-side model or a live Bridge.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve(import.meta.dirname, '..');
const VIEW_PATH = resolve(process.env.ATS408_VIEW_PATH
  ?? resolve(ROOT, 'apps/studio/app/components/approval/view.mjs'));
const PANEL_PATH = resolve(process.env.ATS408_PANEL_PATH
  ?? resolve(ROOT, 'apps/studio/app/components/approval/ApprovalPanel.tsx'));

const model = await import(`${pathToFileURL(VIEW_PATH).href}?v=${Date.now()}-${Math.random()}`);
const {
  APPROVAL_LOOP_VIEW_CONTRACT_VERSION,
  HUMAN_ONLY_MERGE_ACTION,
  buildApprovalView,
  selectEvent,
} = model;

const REVIEW_DIGEST = createHash('sha256').update('ats408-review').digest('hex');
const HUMAN = { kind: 'human', id: 'alice' };
const AI = { kind: 'provider', id: 'gpt-runner' };
const FORBIDDEN = ['apply', 'merge', 'commit', 'push', 'auto-adopt'];

const evDigest = (label) => createHash('sha256').update(`ats408-${label}`).digest('hex');

function ev(seq, type, from, to, actor, payload, tag = `${seq}:${type}`) {
  return Object.freeze({
    seq,
    type,
    from,
    to,
    actor,
    reviewDigest: REVIEW_DIGEST,
    payload: payload ?? {},
    prevEventDigest: seq === 1 ? '0'.repeat(64) : evDigest(`prev-${seq}`),
    eventDigest: evDigest(tag),
  });
}

/** Realistic session with events deliberately out of order in the array. */
function makeSession() {
  return {
    contract: 'ai-approval-loop/v1',
    sessionId: 'al_' + 'a'.repeat(24),
    state: 'test-failed',
    reviewDigest: REVIEW_DIGEST,
    producedBy: { kind: 'generator', id: 'gen-1' },
    approvers: ['alice'],
    events: [
      ev(4, 'step-passed', 'typecheck-running', 'typecheck-passed',
        { kind: 'runner', id: 'local' }, { step: 'typecheck', ok: true }),
      ev(2, 'approval-granted', 'pending-approval', 'approved', HUMAN, { reason: 'reviewed' }),
      ev(6, 'step-failed', 'test-running', 'test-failed',
        { kind: 'runner', id: 'local' }, { step: 'test-run', ok: false }),
      ev(1, 'session-created', null, 'pending-approval',
        { kind: 'system', id: 'ats408' }, {}),
      ev(3, 'step-started', 'approved', 'typecheck-running',
        { kind: 'runner', id: 'local' }, { step: 'typecheck' }),
      ev(5, 'step-started', 'typecheck-passed', 'test-running',
        { kind: 'runner', id: 'local' }, { step: 'test-run' }),
    ],
  };
}

function makeClosedSession(overrides = {}) {
  return {
    contract: 'ai-approval-loop/v1',
    sessionId: 'al_' + 'c'.repeat(24),
    state: 'closed',
    reviewDigest: REVIEW_DIGEST,
    approvers: ['alice'],
    events: [
      ev(1, 'session-created', null, 'pending-approval', { kind: 'system', id: 'ats408' }, {}),
      ev(2, 'approval-granted', 'pending-approval', 'approved', HUMAN, {}),
      ev(3, 'step-started', 'approved', 'typecheck-running', { kind: 'runner', id: 'local' }, { step: 'typecheck' }),
      ev(4, 'step-passed', 'typecheck-running', 'typecheck-passed', { kind: 'runner', id: 'local' }, { step: 'typecheck' }),
      ev(5, 'step-started', 'typecheck-passed', 'test-running', { kind: 'runner', id: 'local' }, { step: 'test-run' }),
      ev(6, 'step-passed', 'test-running', 'test-passed', { kind: 'runner', id: 'local' }, { step: 'test-run' }),
      ev(7, 'step-started', 'test-passed', 'git-review-running', { kind: 'runner', id: 'local' }, { step: 'git-review' }),
      ev(8, 'git-review-passed', 'git-review-running', 'closed', { kind: 'runner', id: 'local' }, { step: 'git-review' }),
    ],
    handoff: {
      mergeAction: HUMAN_ONLY_MERGE_ACTION,
      reason: 'git review complete; human handoff',
      reviewDigest: REVIEW_DIGEST,
      eventCount: 8,
    },
    ...overrides,
  };
}

function makeBlockedSession() {
  return {
    contract: 'ai-approval-loop/v1',
    state: 'git-review-blocked',
    reviewDigest: REVIEW_DIGEST,
    events: [
      ev(1, 'session-created', null, 'pending-approval', { kind: 'system', id: 'ats408' }, {}),
      ev(2, 'approval-granted', 'pending-approval', 'approved', HUMAN, {}),
      ev(3, 'git-review-blocked', 'git-review-running', 'git-review-blocked',
        { kind: 'runner', id: 'local' }, { step: 'git-review', ok: false }),
    ],
  };
}

/** Independent canonical SHA-256 used to falsify the model's own digest. */
function canonical(value) {
  if (value === undefined || value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function digestOf(value) {
  return createHash('sha256').update(canonical(value), 'utf8').digest('hex');
}

function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).reverse().map((k) => [k, reverseKeys(value[k])]));
  }
  return value;
}

test('UT-408-V01 contract version and pure ES module boundaries', () => {
  assert.equal(APPROVAL_LOOP_VIEW_CONTRACT_VERSION, 'ai-approval-loop-view/v1');
  assert.equal(HUMAN_ONLY_MERGE_ACTION, 'human-only; not performed');
  const src = readFileSync(VIEW_PATH, 'utf8');
  assert.ok(!/\bimport\s+.*\bfrom\b/.test(src), 'view.mjs must not import anything');
  assert.ok(!/\brequire\s*\(/.test(src), 'view.mjs must not require()');
  for (const banned of ['node:fs', 'node:child_process', 'fetch(', 'document.', 'window.']) {
    assert.ok(!src.includes(banned), `view.mjs must not depend on ${banned}`);
  }
  assert.ok(!/from ['"]react['"]|React\./.test(src), 'view.mjs must not depend on React');
});

test('UT-408-V02 timeline is a sorted read-only projection and freezes the view', () => {
  const session = makeSession();
  const before = JSON.stringify(session);
  const view = buildApprovalView(session, { actor: HUMAN });
  assert.equal(JSON.stringify(session), before, 'buildApprovalView must not mutate session');
  assert.equal(view.contract, 'ai-approval-loop-view/v1');
  assert.equal(view.state, 'test-failed');
  assert.equal(view.reviewDigest, REVIEW_DIGEST);
  assert.deepEqual(view.timeline.map((i) => i.seq), [1, 2, 3, 4, 5, 6], 'timeline must be sorted by seq');
  assert.deepEqual(
    view.timeline.map((i) => i.type),
    ['session-created', 'approval-granted', 'step-started', 'step-passed', 'step-started', 'step-failed'],
  );
  for (const item of view.timeline) {
    assert.deepEqual(Object.keys(item).sort(),
      ['actor', 'eventDigest', 'from', 'label', 'seq', 'to', 'type']);
    assert.deepEqual(Object.keys(item.actor).sort(), ['id', 'kind']);
    assert.equal(item.eventDigest, session.events.find((e) => e.seq === item.seq).eventDigest);
    assert.equal(item.from, session.events.find((e) => e.seq === item.seq).from);
    assert.equal(item.to, session.events.find((e) => e.seq === item.seq).to);
    assert.notEqual(item, session.events.find((e) => e.seq === item.seq), 'must be a projection');
  }
  assert.equal(Object.isFrozen(view), true);
  assert.equal(Object.isFrozen(view.timeline), true);
  assert.equal(Object.isFrozen(view.timeline[0]), true);
  assert.equal(Object.isFrozen(view.timeline[0].actor), true);
  assert.equal(Object.isFrozen(view.allowedActions), true);
  assert.equal(Object.isFrozen(view.banner), true);
  assert.equal(Object.isFrozen(view.summary), true);
  assert.throws(() => { view.timeline[0].label = '篡改'; }, TypeError);
});

test('UT-408-V03 Chinese event labels never show failed or blocked as passed', () => {
  const view = buildApprovalView(makeSession(), { actor: HUMAN });
  assert.deepEqual(view.timeline.map((i) => i.label), [
    '会话创建', '人工批准', '类型检查开始', '类型检查通过', '测试运行开始', '测试运行失败',
  ]);
  const blocked = buildApprovalView(makeBlockedSession(), { actor: HUMAN });
  assert.deepEqual(blocked.timeline.map((i) => i.label), [
    '会话创建', '人工批准', 'Git 审核阻断',
  ]);
  for (const item of [...view.timeline, ...blocked.timeline]) {
    if (/failed|blocked/i.test(item.type) || /-failed$|-blocked$/.test(item.to)) {
      assert.ok(!item.label.includes('通过'), `${item.type} must not display as passed: ${item.label}`);
    }
  }
  const rejected = buildApprovalView({
    state: 'rejected',
    events: [ev(1, 'rejected', 'pending-approval', 'rejected', HUMAN, {})],
  }, { actor: HUMAN });
  assert.equal(rejected.timeline[0].label, '驳回');
  const revoked = buildApprovalView({
    state: 'revoked',
    events: [ev(1, 'revoked', 'approved', 'revoked', HUMAN, {})],
  }, { actor: HUMAN });
  assert.equal(revoked.timeline[0].label, '撤销');
});

test('UT-408-V04 allowedActions: human-only gate and no automatic landing action', () => {
  const session = makeSession();
  const human = buildApprovalView(session, { actor: HUMAN });
  assert.deepEqual(human.allowedActions, [], 'terminal state has no allowed actions');
  const pending = buildApprovalView({ ...session, state: 'pending-approval' }, { actor: HUMAN });
  assert.deepEqual(pending.allowedActions, ['approve', 'reject', 'revoke']);
  for (const opts of [undefined, {}, { actor: null }, { actor: AI }, { actor: { kind: 'runner', id: 'local' } }]) {
    const v = buildApprovalView({ ...session, state: 'pending-approval' }, opts);
    assert.deepEqual(v.allowedActions, [], `non-human actor must get no actions: ${JSON.stringify(opts)}`);
  }
  for (const state of [
    'pending-approval', 'approved', 'typecheck-running', 'typecheck-passed', 'test-running',
    'test-passed', 'git-review-running', 'rejected', 'revoked', 'typecheck-failed',
    'test-failed', 'git-review-blocked', 'closed',
  ]) {
    for (const actor of [HUMAN, AI, undefined]) {
      const actions = buildApprovalView({ state }, { actor }).allowedActions;
      for (const forbidden of FORBIDDEN) {
        assert.ok(!actions.includes(forbidden), `${state} must never allow ${forbidden}`);
      }
    }
  }
});

test('UT-408-V05 run-step only for human in legal step states with the single legal step name', () => {
  const cases = [
    ['approved', ['revoke', 'run-step'], 'typecheck'],
    ['typecheck-running', ['revoke', 'run-step'], 'typecheck'],
    ['typecheck-passed', ['revoke', 'run-step'], 'test-run'],
    ['test-running', ['revoke', 'run-step'], 'test-run'],
    ['test-passed', ['revoke', 'run-step'], 'git-review'],
    ['git-review-running', ['revoke', 'run-step'], 'git-review'],
    ['pending-approval', ['approve', 'reject', 'revoke'], null],
    ['closed', [], null],
    ['rejected', [], null],
    ['revoked', [], null],
    ['typecheck-failed', [], null],
    ['test-failed', [], null],
    ['git-review-blocked', [], null],
  ];
  for (const [state, expected, step] of cases) {
    const view = buildApprovalView({ state }, { actor: HUMAN });
    assert.deepEqual(view.allowedActions, expected, `actions for ${state}`);
    assert.equal(view.currentStep, step, `legal step for ${state}`);
    assert.deepEqual(view.allowedSteps, step ? [step] : [], `allowedSteps for ${state}`);
    if (step) assert.ok(view.allowedActions.includes('run-step'));
  }
  const aiView = buildApprovalView({ state: 'test-passed' }, { actor: AI });
  assert.deepEqual(aiView.allowedActions, []);
  assert.equal(aiView.currentStep, null);
  assert.deepEqual(aiView.allowedSteps, []);
});

test('UT-408-V06 banner is always human-only with mergePerformed false', () => {
  for (const session of [makeSession(), makeClosedSession(), makeBlockedSession(), {}]) {
    const view = buildApprovalView(session, { actor: HUMAN });
    assert.deepEqual(view.banner, {
      kind: 'human-only',
      label: '人工审批闭环：AI 不可直接改主分支',
      mergePerformed: false,
    });
  }
});

test('UT-408-V07 summary counts, approvalActor and honest closed handoff', () => {
  const view = buildApprovalView(makeSession(), { actor: HUMAN });
  assert.equal(view.summary.state, 'test-failed');
  assert.equal(view.summary.eventCount, 6);
  assert.equal(view.summary.reviewDigest, REVIEW_DIGEST);
  assert.equal(view.summary.approvalActor, 'alice');

  const closed = buildApprovalView(makeClosedSession(), { actor: HUMAN });
  assert.equal(closed.summary.eventCount, 8);
  assert.equal(closed.summary.handoff.mergeAction, 'human-only; not performed');
  assert.equal(closed.summary.mergeAction, 'human-only; not performed');
  assert.ok(!JSON.stringify(closed.summary).includes('merged'));

  const tampered = buildApprovalView(makeClosedSession({
    handoff: { mergeAction: 'merged to main; performed by AI', merged: true },
  }), { actor: HUMAN });
  assert.equal(tampered.summary.handoff.mergeAction, 'human-only; not performed',
    'closed handoff must never claim a merge even if session claims one');
  assert.equal(tampered.summary.mergeAction, 'human-only; not performed');
  assert.equal(tampered.summary.handoff.merged, undefined);
});

test('UT-408-V08 digest is reproducible under canonical JSON and content-sensitive', () => {
  const view = buildApprovalView(makeSession(), { actor: HUMAN });
  const { digest, ...withoutDigest } = view;
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(digest, digestOf(withoutDigest));
  assert.equal(digestOf(reverseKeys(withoutDigest)), digest, 'key order must not affect digest');
  assert.equal(buildApprovalView(makeSession(), { actor: HUMAN }).digest, digest, 'deterministic');

  const dropped = makeSession();
  dropped.events.pop();
  assert.notEqual(buildApprovalView(dropped, { actor: HUMAN }).digest, digest, 'digest must cover timeline');

  const pendingHuman = buildApprovalView({ ...makeSession(), state: 'pending-approval' }, { actor: HUMAN });
  const pendingAI = buildApprovalView({ ...makeSession(), state: 'pending-approval' }, { actor: AI });
  assert.notEqual(pendingAI.digest, pendingHuman.digest, 'digest must cover allowedActions');

  const closed = buildApprovalView(makeClosedSession(), { actor: HUMAN });
  const { digest: closedDigest, ...closedWithoutDigest } = closed;
  assert.equal(closedDigest, digestOf(closedWithoutDigest));
  assert.notEqual(closedDigest, digest);
});

test('UT-408-V09 selectEvent accepts exact timeline seq only and never parses paths', () => {
  const view = buildApprovalView(makeSession(), { actor: HUMAN });
  for (const item of view.timeline) {
    assert.equal(selectEvent(view, item.seq), item, 'must return the exact timeline item reference');
  }
  const bad = ['1', '01', 1.5, -1, 0, 7, 99, NaN, Infinity, null, undefined, {}, [],
    '../1', 'C:/tmp/1', '/etc/passwd', true];
  for (const seq of bad) {
    assert.throws(() => selectEvent(view, seq),
      (e) => e instanceof Error && e.code === 'APPROVAL_LOOP_VIEW_SEQ_INVALID',
      `selectEvent accepted ${String(seq)}`);
  }
  assert.throws(() => selectEvent({}, 1),
    (e) => e instanceof Error && e.code === 'APPROVAL_LOOP_VIEW_SEQ_INVALID');
});

test('UT-408-V10 component source: model import, ARIA, approval form, no landing controls or I/O', () => {
  const src = readFileSync(PANEL_PATH, 'utf8');
  assert.match(src, /from '\.\/view\.mjs'/);
  for (const name of [
    'APPROVAL_LOOP_VIEW_CONTRACT_VERSION', 'buildApprovalView', 'selectEvent',
  ]) {
    assert.ok(src.includes(name), `component does not use ${name}`);
  }
  assert.match(src, /role="region"/);
  assert.match(src, /aria-label="人工审批闭环"/);
  assert.match(src, /<table className="approval-loop-timeline"/);
  assert.match(src, /<table className="approval-loop-ledger-table"/);
  assert.match(src, /data-merge-performed=\{String\(view\.banner\.mergePerformed\)\}/);
  assert.match(src, /aria-label="审批人"/);
  assert.match(src, /aria-label="审批理由"/);
  assert.match(src, /aria-label="reviewDigest 确认"/);
  assert.match(src, /view\.allowedActions\.includes\('approve'\)/);
  assert.match(src, /view\.reviewDigest/);
  assert.match(src, /onRunStep\?\.\(view\.currentStep\)/);
  assert.ok(!/data-state=/.test(src), 'must not use ATS-111 data-state');
  for (const forbiddenLabel of ['暂无内容', '加载失败', '已取消', '加载中']) {
    assert.ok(!src.includes(forbiddenLabel), `must not override ATS-111 label ${forbiddenLabel}`);
  }
  assert.ok(!/className="(?!approval-loop-)/.test(src), 'all class names must use .approval-loop-* prefix');

  // No button may carry a landing label (adopt/apply/merge/commit).
  for (const m of src.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)) {
    assert.ok(!/(采纳|应用|合并|提交)/.test(m[1]), 'a button offers a forbidden action');
  }
  assert.ok(!/(onAdopt|onApply|onMerge|onCommit|autoMerge|applyToMain|commitCandidate|autoAdopt)/.test(src),
    'no landing callback may exist');
  assert.ok(!/(fetch\s*\(|XMLHttpRequest|axios|\bapi\s*\(|writeFile|node:fs|child_process|execSync|spawnSync)/.test(src),
    'component must not do I/O or write files');
  const studioPkg = JSON.parse(readFileSync(resolve(ROOT, 'apps/studio/package.json'), 'utf8'));
  assert.ok(studioPkg.dependencies['lucide-react'], 'lucide-react must be declared');
});

test('UT-408-V11 empty and minimal sessions stay deterministic and frozen', () => {
  for (const session of [null, undefined, {}, { state: 'pending-approval' }]) {
    const view = buildApprovalView(session, { actor: HUMAN });
    assert.equal(view.contract, 'ai-approval-loop-view/v1');
    assert.deepEqual(view.timeline, []);
    assert.deepEqual(view.banner, {
      kind: 'human-only',
      label: '人工审批闭环：AI 不可直接改主分支',
      mergePerformed: false,
    });
    const { digest, ...withoutDigest } = view;
    assert.equal(digest, digestOf(withoutDigest));
  }
});
