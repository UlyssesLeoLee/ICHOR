/**
 * ATS-202: the TRUST GATE of the authoritative discovery.
 *
 * `playwright test --list` is not a read-only operation. It LOADS the project
 * config (executing the config's top level) and it EVALUATES the test files
 * (executing their top level) in order to collect the cases. Running it on a
 * repository therefore means RUNNING that repository's code -- the same
 * trust boundary as `playwright test` itself.
 *
 * The v0.1 product already has this boundary (ADR-005: "只允许可信项目"),
 * but it is expressed as a PROPOSITION of the user: "a project is registered
 * here, so it is a project the user works on". That proposition is enough for
 * the RUN path -- the user asked for the run. It is NOT enough for the
 * DISCOVERY path: the index is read whenever the user opens the catalogue,
 * so an index that silently executes code would turn "browse the catalogue"
 * into "run the repository's code", without the user asking for it.
 *
 * This module makes the trust decision EXPLICIT and PERSISTED:
 *
 *   * a project is TRUSTED when the user vouched for it, and the vouch is
 *     recorded in the state file next to the project;
 *   * a project is UNTRUSTED until then, and an untrusted project is never
 *     asked to run `--list`;
 *   * the decision can be given per project, and the reason is always
 *     reported.
 *
 * The rule that matters: **the discovery of an untrusted project falls back
 * to the static heuristic and SAYS SO.** It does not fail, and it does not
 * silently pretend to be authoritative. The caller sees `discovery: 'static'`
 * and a warning that says why.
 */
import fs from 'node:fs';
import path from 'node:path';

/** The trust vocabulary. */
export const TRUST = Object.freeze({
  TRUSTED: 'trusted',
  UNTRUSTED: 'untrusted',
});

/**
 * The reasons a project can be untrusted. They are stable codes so that a
 * UI can explain the situation without parsing a sentence.
 */
export const TRUST_REASON = Object.freeze({
  NOT_VOUCHED: 'the project has not been vouched for by the user',
  REVOKED: 'the user revoked the trust for this project',
});

/**
 * Reads the trust record of every project out of the state file.
 *
 * The record lives in `state.json` under `trust`, keyed by the project UID,
 * because the project UID is the stable identifier of the project (the root
 * path can change, the UID cannot).
 */
export function readTrustMap(state) {
  const map = state?.trust;
  if (!map || typeof map !== 'object') return {};
  return map;
}

/** True when the project is vouched for. */
export function isTrusted(state, project) {
  const uid = projectUidOfTrust(project);
  if (!uid) return false;
  const record = readTrustMap(state)[uid];
  return Boolean(record && record.trust === TRUST.TRUSTED);
}

/**
 * The trust state of one project, with the reason it is not trusted.
 *
 * Returns `{trust, reason, at}`:
 *   * `trust`   -- `trusted` or `untrusted`;
 *   * `reason`  -- a stable code when the project is not trusted, '' otherwise;
 *   * `at`      -- when the decision was taken.
 */
export function trustOf(state, project) {
  const uid = projectUidOfTrust(project);
  if (!uid) return { trust: TRUST.UNTRUSTED, reason: TRUST_REASON.NOT_VOUCHED, at: null };
  const record = readTrustMap(state)[uid];
  if (!record) return { trust: TRUST.UNTRUSTED, reason: TRUST_REASON.NOT_VOUCHED, at: null };
  if (record.trust !== TRUST.TRUSTED) {
    return { trust: TRUST.UNTRUSTED, reason: record.reason || TRUST_REASON.REVOKED, at: record.at ?? null };
  }
  return { trust: TRUST.TRUSTED, reason: '', at: record.at ?? null };
}

/**
 * Records the trust decision of a project and returns the new state.
 *
 * The state is not written here: the caller owns the state file and decides
 * when to persist it. That keeps the module free of IO beyond reading.
 */
export function withTrust(state, project, { trust, reason = '', at = null }) {
  const uid = projectUidOfTrust(project);
  if (!uid) throw new Error('PROJECT_UID_REQUIRED');
  const next = { ...(state ?? {}) };
  const map = { ...readTrustMap(next) };
  if (trust === TRUST.TRUSTED) {
    map[uid] = { trust: TRUST.TRUSTED, reason: '', at: at ?? new Date().toISOString() };
  } else {
    map[uid] = { trust: TRUST.UNTRUSTED, reason: reason || TRUST_REASON.REVOKED, at: at ?? new Date().toISOString() };
  }
  next.trust = map;
  return next;
}

/**
 * The stable identifier of a project, taken from the record itself.
 *
 * The trust record is keyed by the project UID. A record that predates the
 * UID scheme carries the legacy `proj_<uuid>` id, which is still the key
 * that identifies it, so the raw id is accepted as a fallback.
 */
function projectUidOfTrust(project) {
  if (!project) return null;
  if (typeof project.uid === 'string' && project.uid) return project.uid;
  if (typeof project.id === 'string' && project.id) return project.id;
  if (typeof project.root === 'string' && project.root) return path.resolve(project.root);
  return null;
}

/**
 * Writes the trust map into the state file, atomically.
 *
 * The write follows the same rule as the rest of the state file: a temporary
 * file and a rename, so a crash cannot leave a half-written state behind.
 */
export function persistTrust(state, file) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/* ------------------------------------------------------------------ */
/* ATS-113: the EXECUTION CONFIRMATION layer.                          */
/*                                                                   */
/* ATS-202's trust gate decides DISCOVERY (an untrusted project is     */
/* never asked to run `--list`). ATS-113 adds the RUN side: an explicit, */
/* persisted confirmation that the user accepts the two risks of       */
/* running a repository's code, plus a structured refusal for runs     */
/* that are not allowed.                                               */
/*                                                                   */
/* COMPATIBILITY (docs/54 §2.3, measured against the frozen baseline): */
/* the legacy API contract (ADR-005: registration is the user's vouch) */
/* is preserved for NEVER-VOUCHED projects in the default mode -- ~15  */
/* existing suites POST /run on unvouched fixtures and expect 202. The */
/* PRODUCT flow (the workbench UI) always enforces the explicit        */
/* confirmation before a first run, an EXPLICITLY untrusted (revoked)  */
/* project is refused in EVERY mode, and `ATS_TRUST_CONFIRM=strict`    */
/* enforces confirmation at the API level too.                         */
/* ------------------------------------------------------------------ */

/**
 * The risk vocabulary the confirmation must acknowledge. The UI renders
 * THESE entries (server-owned wording), so the two surfaces cannot drift.
 */
export const EXECUTION_RISKS = Object.freeze([
  Object.freeze({
    id: 'script-execution',
    title: '脚本执行权限',
    detail: '测试脚本与项目配置是可执行代码：运行会以当前操作系统用户的完整权限执行（Node 子进程不是沙箱），可读写文件、访问网络与环境变量。仅运行你信任的仓库。',
  }),
  Object.freeze({
    id: 'trace-evidence',
    title: 'Trace 敏感证据',
    detail: '运行产生的 Trace/截图/日志/报告可能包含敏感数据（Cookie、令牌、个人信息、被测系统数据）。证据保存在本地数据目录，导出或分享前请审查内容。',
  }),
]);

/** The ids a complete acknowledgement must cover, exactly. */
const RISK_IDS = EXECUTION_RISKS.map((r) => r.id);

/**
 * A coded refusal of the execution-confirmation layer. `code` is the stable
 * contract value; `details` carries contract-level facts only (the risk
 * vocabulary, the trust verdict, the missing/unknown ids) -- never a local
 * path.
 */
export class TrustConfirmationError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.code = code;
    this.details = details;
  }
}

/** The persisted execution-confirmation record of a project, or null. */
export function executionConfirmationOf(state, project) {
  const uid = projectUidOfTrust(project);
  if (!uid) return null;
  const map = state?.executionConfirmations;
  if (!map || typeof map !== 'object') return null;
  const record = map[uid];
  if (!record || !Array.isArray(record.acknowledged)) return null;
  return record;
}

/** True when the user explicitly accepted every execution risk. */
export function isExecutionConfirmed(state, project) {
  const record = executionConfirmationOf(state, project);
  if (!record) return false;
  return RISK_IDS.every((id) => record.acknowledged.includes(id));
}

/**
 * Records an EXPLICIT execution confirmation. The acknowledgement must
 * cover exactly the risk vocabulary: a missing risk, an unknown id or a
 * non-array is a REFUSAL (`INVALID_TRUST_ACKNOWLEDGEMENT`), not a partial
 * confirmation -- consent to "some of the risks" is not consent.
 *
 * Like withTrust, this returns the new state and does not write: the caller
 * owns the state file.
 */
export function withExecutionConfirmation(state, project, { acknowledged, at = null }) {
  const uid = projectUidOfTrust(project);
  if (!uid) throw new TrustConfirmationError('PROJECT_UID_REQUIRED');
  if (!Array.isArray(acknowledged)) {
    throw new TrustConfirmationError('INVALID_TRUST_ACKNOWLEDGEMENT', { missing: [...RISK_IDS], unknown: [] });
  }
  const missing = RISK_IDS.filter((id) => !acknowledged.includes(id));
  const unknown = acknowledged.filter((id) => !RISK_IDS.includes(id));
  if (missing.length || unknown.length) {
    throw new TrustConfirmationError('INVALID_TRUST_ACKNOWLEDGEMENT', { missing, unknown });
  }
  const next = { ...(state ?? {}) };
  next.executionConfirmations = {
    ...(next.executionConfirmations && typeof next.executionConfirmations === 'object' ? next.executionConfirmations : {}),
    [uid]: { acknowledged: [...RISK_IDS], at: at ?? new Date().toISOString() },
  };
  return next;
}

/**
 * Removes the execution confirmation (the revocation path). Consent must
 * not survive the trust it was given under: a revoked project starts from
 * zero again.
 */
export function withoutExecutionConfirmation(state, project) {
  const uid = projectUidOfTrust(project);
  const next = { ...(state ?? {}) };
  if (!uid || !next.executionConfirmations || typeof next.executionConfirmations !== 'object') return next;
  const map = { ...next.executionConfirmations };
  delete map[uid];
  next.executionConfirmations = map;
  return next;
}

/**
 * The RUN gate. Refuses with `TRUST_CONFIRMATION_REQUIRED` when:
 *   * the project carries an EXPLICITLY untrusted record (revoked or marked
 *     untrusted by the user) -- in EVERY mode; or
 *   * `strict` is set and the project has no complete execution
 *     confirmation.
 * A never-vouched project in the default mode keeps the ADR-005 legacy
 * contract (docs/54 §2.3): the UI enforces the confirmation, and strict
 * mode enforces it at the API level.
 *
 * @param {object} state
 * @param {object} project
 * @param {{strict?:boolean}} [options]
 * @returns {true}
 */
export function assertRunAllowed(state, project, { strict = false } = {}) {
  const uid = projectUidOfTrust(project);
  const record = uid ? readTrustMap(state)[uid] : null;
  const explicitlyUntrusted = Boolean(record && record.trust !== TRUST.TRUSTED);
  const refused = explicitlyUntrusted || (strict && !isExecutionConfirmed(state, project));
  if (refused) {
    throw new TrustConfirmationError('TRUST_CONFIRMATION_REQUIRED', {
      risks: EXECUTION_RISKS.map((r) => ({ ...r })),
      trust: trustOf(state, project),
    });
  }
  return true;
}
