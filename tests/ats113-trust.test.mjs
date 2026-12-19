/**
 * ATS-113 -- unit tests of the execution-confirmation layer
 * (server/discovery/trust.mjs, docs/54 §2.2).
 *
 * UT-113-01..08: the risk vocabulary, the confirmation record round trip,
 * acknowledgement completeness (missing / unknown / non-array refused),
 * revocation clearing the consent, and the assertRunAllowed truth table
 * across legacy / strict modes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRUST, EXECUTION_RISKS, TrustConfirmationError,
  withTrust, trustOf,
  executionConfirmationOf, isExecutionConfirmed,
  withExecutionConfirmation, withoutExecutionConfirmation, assertRunAllowed,
} from '../server/discovery/trust.mjs';

const project = { uid: 'proj_1_abc', id: 'proj_1_abc', root: 'C:/repo' };
const ALL = EXECUTION_RISKS.map((r) => r.id);

test('UT-113-01: the risk vocabulary names script execution and Trace evidence', () => {
  assert.deepEqual(ALL, ['script-execution', 'trace-evidence']);
  for (const r of EXECUTION_RISKS) {
    assert.ok(r.title && r.detail, 'every risk carries a title and a detail');
  }
  assert.match(EXECUTION_RISKS[0].detail, /权限|沙箱/);
  assert.match(EXECUTION_RISKS[1].detail, /Trace|敏感/);
});

test('UT-113-02: a complete acknowledgement persists a confirmation record', () => {
  const s = withExecutionConfirmation({}, project, { acknowledged: ALL, at: '2026-12-19T00:00:00.000Z' });
  const rec = executionConfirmationOf(s, project);
  assert.ok(rec);
  assert.deepEqual(rec.acknowledged, ALL);
  assert.equal(rec.at, '2026-12-19T00:00:00.000Z');
  assert.equal(isExecutionConfirmed(s, project), true);
  // The record is keyed by the project UID and does not touch other keys.
  assert.ok(s.executionConfirmations[project.uid]);
});

test('UT-113-03: a partial acknowledgement is REFUSED, not partially stored', () => {
  for (const partial of [[ALL[0]], [ALL[1]], []]) {
    assert.throws(
      () => withExecutionConfirmation({}, project, { acknowledged: partial }),
      (e) => e instanceof TrustConfirmationError && e.code === 'INVALID_TRUST_ACKNOWLEDGEMENT'
        && e.details.missing.length > 0,
    );
  }
});

test('UT-113-04: unknown ids and non-arrays are refused', () => {
  assert.throws(
    () => withExecutionConfirmation({}, project, { acknowledged: [...ALL, 'not-a-risk'] }),
    (e) => e.code === 'INVALID_TRUST_ACKNOWLEDGEMENT' && e.details.unknown.includes('not-a-risk'),
  );
  for (const bad of ['script-execution', null, undefined, 42]) {
    assert.throws(
      () => withExecutionConfirmation({}, project, { acknowledged: bad }),
      (e) => e.code === 'INVALID_TRUST_ACKNOWLEDGEMENT',
    );
  }
});

test('UT-113-05: revocation clears the confirmation (consent does not survive its trust)', () => {
  let s = withTrust({}, project, { trust: TRUST.TRUSTED });
  s = withExecutionConfirmation(s, project, { acknowledged: ALL });
  assert.equal(isExecutionConfirmed(s, project), true);
  s = withTrust(s, project, { trust: TRUST.UNTRUSTED, reason: 'revoked' });
  s = withoutExecutionConfirmation(s, project);
  assert.equal(executionConfirmationOf(s, project), null);
  assert.equal(isExecutionConfirmed(s, project), false);
  // Removing a missing confirmation is a no-op.
  const again = withoutExecutionConfirmation(s, project);
  assert.equal(executionConfirmationOf(again, project), null);
});

test('UT-113-06: assertRunAllowed truth table -- legacy mode', () => {
  // Never vouched: the ADR-005 legacy contract (docs/54 §2.3).
  assert.equal(assertRunAllowed({}, project), true);
  // Trusted, no explicit execution confirmation: legacy allows.
  const trusted = withTrust({}, project, { trust: TRUST.TRUSTED });
  assert.equal(assertRunAllowed(trusted, project), true);
  // Confirmed: allows.
  const confirmed = withExecutionConfirmation(trusted, project, { acknowledged: ALL });
  assert.equal(assertRunAllowed(confirmed, project), true);
  // EXPLICITLY untrusted: refused in EVERY mode.
  const revoked = withTrust(trusted, project, { trust: TRUST.UNTRUSTED, reason: 'revoked' });
  assert.throws(() => assertRunAllowed(revoked, project), (e) => e.code === 'TRUST_CONFIRMATION_REQUIRED');
});

test('UT-113-07: assertRunAllowed truth table -- strict mode', () => {
  // Never vouched: refused.
  assert.throws(() => assertRunAllowed({}, project, { strict: true }), (e) => e.code === 'TRUST_CONFIRMATION_REQUIRED');
  // Trusted but NOT explicitly confirmed: refused (trust alone is not the
  // execution acknowledgement).
  const trusted = withTrust({}, project, { trust: TRUST.TRUSTED });
  assert.throws(() => assertRunAllowed(trusted, project, { strict: true }), (e) => e.code === 'TRUST_CONFIRMATION_REQUIRED');
  // Confirmed: allowed.
  const confirmed = withExecutionConfirmation(trusted, project, { acknowledged: ALL });
  assert.equal(assertRunAllowed(confirmed, project, { strict: true }), true);
  // Revoked AFTER confirmation: refused, and the refusal carries the risk
  // vocabulary and the trust verdict (contract-level facts only).
  const revoked = withoutExecutionConfirmation(withTrust(confirmed, project, { trust: TRUST.UNTRUSTED }), project);
  assert.throws(
    () => assertRunAllowed(revoked, project, { strict: true }),
    (e) => e.code === 'TRUST_CONFIRMATION_REQUIRED'
      && Array.isArray(e.details.risks) && e.details.risks.length === 2
      && e.details.trust.trust === 'untrusted'
      && !JSON.stringify(e.details).includes('C:/repo'),
  );
});

test('UT-113-08: a project without a UID is refused confirmation, never guessed', () => {
  assert.throws(() => withExecutionConfirmation({}, {}, { acknowledged: ALL }), (e) => e.code === 'PROJECT_UID_REQUIRED');
  assert.equal(executionConfirmationOf({}, {}), null);
  assert.equal(isExecutionConfirmed({}, {}), false);
});