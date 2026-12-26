/**
 * ATS-408 ｜ 证据与步骤结果校验（纯内存）。
 *
 * 目标：步骤结果只含 {ok, summary, evidenceRefs, checks?}，
 * 不回显绝对路径、UNC、盘符或伪造的外部链接。
 */
import {
  EVIDENCE_SOURCES,
  deepFreeze, fail, hasAbsolutePathShape, isPlainObject, isSafeText,
} from './contract.mjs';

const KIND = /^[a-z0-9][a-z0-9._:-]{0,40}$/;
const CHECK_KEY = /^[A-Za-z0-9_.-]{1,60}$/;
const EVIDENCE_KEYS = ['kind', 'label', 'source', 'value'];

export function assertSafeText(value, label, maxLength = 500) {
  if (!isSafeText(value, maxLength)) {
    fail('APPROVAL_LOOP_EVIDENCE_INVALID',
      `${label} contains an unsafe absolute path, external link or control character`);
  }
  return value;
}

export function validateEvidenceRefs(refs, step) {
  if (!Array.isArray(refs)) {
    fail('APPROVAL_LOOP_EVIDENCE_INVALID', 'evidenceRefs must be an array');
  }
  if (refs.length > 64) {
    fail('APPROVAL_LOOP_EVIDENCE_INVALID', 'evidenceRefs exceeds the maximum count');
  }
  const allowedSource = new Set([...EVIDENCE_SOURCES, `runner:${step}`]);
  const normalized = refs.map((ref, i) => {
    if (!isPlainObject(ref)) {
      fail('APPROVAL_LOOP_EVIDENCE_INVALID', `evidenceRefs[${i}] must be an object`);
    }
    const keys = Object.keys(ref).sort();
    if (keys.length !== EVIDENCE_KEYS.length || keys.some((k, j) => k !== EVIDENCE_KEYS[j])) {
      fail('APPROVAL_LOOP_EVIDENCE_INVALID', `evidenceRefs[${i}] must have exact keys kind,label,value,source`);
    }
    if (typeof ref.kind !== 'string' || !KIND.test(ref.kind)) {
      fail('APPROVAL_LOOP_EVIDENCE_INVALID', `evidenceRefs[${i}].kind is invalid`);
    }
    if (!allowedSource.has(ref.source)) {
      fail('APPROVAL_LOOP_EVIDENCE_INVALID', `evidenceRefs[${i}].source is not allowed`);
    }
    assertSafeText(ref.label, `evidenceRefs[${i}].label`, 120);
    assertSafeText(ref.value, `evidenceRefs[${i}].value`, 300);
    if (hasAbsolutePathShape(ref.value) || ref.value.includes('..') || ref.value.includes('\\')) {
      fail('APPROVAL_LOOP_EVIDENCE_INVALID', `evidenceRefs[${i}].value is unsafe`);
    }
    return Object.freeze({
      kind: ref.kind, label: ref.label, value: ref.value, source: ref.source,
    });
  });
  return deepFreeze(Object.freeze(normalized));
}

export function validateChecks(checks) {
  if (checks === undefined) return undefined;
  if (!isPlainObject(checks)) {
    fail('APPROVAL_LOOP_EVIDENCE_INVALID', 'checks must be a plain object');
  }
  const entries = Object.entries(checks);
  if (entries.length > 32) {
    fail('APPROVAL_LOOP_EVIDENCE_INVALID', 'checks exceeds the maximum count');
  }
  const out = {};
  for (const [key, value] of entries) {
    if (!CHECK_KEY.test(key)) {
      fail('APPROVAL_LOOP_EVIDENCE_INVALID', 'checks key is invalid');
    }
    if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) {
      out[key] = value;
    } else if (typeof value === 'string') {
      assertSafeText(value, `checks.${key}`, 200);
      out[key] = value;
    } else {
      fail('APPROVAL_LOOP_EVIDENCE_INVALID', `checks.${key} has an unsupported type`);
    }
  }
  return deepFreeze(out);
}

/** 校验注入 runner 的结果；只保留 {ok, summary, evidenceRefs, checks?}。 */
export function validateStepResult(result, step) {
  if (!isPlainObject(result)) {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'runner result must be a plain object');
  }
  if (typeof result.ok !== 'boolean') {
    fail('APPROVAL_LOOP_REQUEST_INVALID', 'runner result.ok must be a boolean');
  }
  assertSafeText(result.summary, 'runner result.summary', 500);
  const evidenceRefs = validateEvidenceRefs(result.evidenceRefs, step);
  const checks = validateChecks(result.checks);
  const clean = { ok: result.ok, summary: result.summary, evidenceRefs };
  if (checks !== undefined) clean.checks = checks;
  return deepFreeze(clean);
}

/** 校验无绝对路径的审批理由（可选，缺省为空串）。 */
export function validateReason(reason) {
  if (reason === undefined || reason === null) return '';
  assertSafeText(reason, 'reason', 300);
  return reason;
}

