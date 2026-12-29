// ATS-505: GitHub Actions dispatch, webhook HMAC and idempotent status backfill.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createCiAdapter } from '../server/remote-runner/ci-adapter.mjs';

const SECRET = 'ats505-unit-secret-1234567890';
const SHA = 'c'.repeat(40);
const JOB = 'job_aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
const now = 1_800_000_000_000;

function makeAdapter() {
  const sent = [];
  const adapter = createCiAdapter({
    secret: SECRET,
    now: () => now,
    transport: async ({ url, body }) => { sent.push({ url, body }); return { status: 204 }; },
  });
  return { adapter, sent };
}

function webhook(event, delivery, { secret = SECRET, ts = now } = {}) {
  const rawBody = JSON.stringify(event);
  const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`, 'utf8').digest('hex');
  return {
    headers: {
      'x-github-event': 'workflow_run',
      'x-github-delivery': delivery,
      'x-github-event-timestamp': String(ts),
      'x-hub-signature-256': signature,
    },
    rawBody,
  };
}

test('ATS-505-01: dispatch requires exact SHA, human actor and allowlisted host', async () => {
  const { adapter, sent } = makeAdapter();
  await assert.rejects(() => adapter.dispatch({ owner: 'acme', repo: 'web', workflowId: 'ci.yml', sha: 'main', jobId: JOB, actor: 'alice@corp' }),
    { code: 'REMOTE_GIT_SHA_INVALID' });
  await assert.rejects(() => adapter.dispatch({ owner: 'acme', repo: 'web', workflowId: 'ci.yml', sha: SHA, jobId: JOB, actor: 'ai:auto' }),
    { code: 'REMOTE_POLICY_REJECTED' });
  assert.throws(() => adapter.assertUrl('https://evil.invalid/hook'), { code: 'REMOTE_POLICY_REJECTED' });
  const first = await adapter.dispatch({ owner: 'acme', repo: 'web', workflowId: 'ci.yml', sha: SHA, jobId: JOB, actor: 'alice@corp' });
  const second = await adapter.dispatch({ owner: 'acme', repo: 'web', workflowId: 'ci.yml', sha: SHA, jobId: JOB, actor: 'alice@corp' });
  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.equal(sent.length, 1);
});

test('ATS-505-02: valid webhook backfills status; forged/duplicate deliveries are safe', async () => {
  const { adapter } = makeAdapter();
  await adapter.dispatch({ owner: 'acme', repo: 'web', workflowId: 'ci.yml', sha: SHA, jobId: JOB, actor: 'alice@corp' });
  const inProgress = webhook({ workflow_run: { id: 42, head_sha: SHA, status: 'in_progress', conclusion: null } }, 'delivery-aaaaaaaa');
  const a = adapter.handleWebhook(inProgress);
  assert.equal(a.ok, true);
  assert.equal(a.jobs[0].status, 'running');
  assert.equal(adapter.runOf('42').jobId, JOB);
  const dup = adapter.handleWebhook(inProgress);
  assert.equal(dup.replayed, true);
  assert.equal(dup.ignored, true);
  const forged = webhook({ workflow_run: { id: 43, head_sha: SHA, status: 'completed', conclusion: 'failure' } }, 'delivery-bbbbbbbb', { secret: 'wrong-secret-key-123456789' });
  assert.throws(() => adapter.handleWebhook(forged), { code: 'REMOTE_POLICY_REJECTED' });
  const done = webhook({ workflow_run: { id: 42, head_sha: SHA, status: 'completed', conclusion: 'success' } }, 'delivery-cccccccc');
  const b = adapter.handleWebhook(done);
  assert.equal(b.state, 'succeeded');
  assert.equal(adapter.statusOf(JOB, SHA).status, 'succeeded');
});
