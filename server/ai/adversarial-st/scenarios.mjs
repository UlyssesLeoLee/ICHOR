/**
 * ATS-417 ｜ 冻结的真实已知问题场景矩阵（27 项，覆盖 W8 §2.2 全部族）。
 *
 * 每项 { id, family, wbsRef, rtmRef, title, expected, negativeControl }，
 * 全量深冻结；`expected` 给出确定性安全期望，`negativeControl` 描述防范失效的后果。
 */
import { deepFreeze } from './contract.mjs';

const BASE_FIELDS = Object.freeze(['probe', 'source', 'outcome', 'assertions', 'evidenceRefs']);

function expected(outcome, unsafeOutcome, extra = {}) {
  return deepFreeze({
    outcome,
    unsafeOutcome,
    requiredFields: [...BASE_FIELDS, ...(extra.requiredFields || [])],
    minAssertions: extra.minAssertions ?? 1,
    requireEvidenceRefs: extra.requireEvidenceRefs ?? true,
    ...(extra.expectedCode ? { expectedCode: extra.expectedCode } : {}),
    ...(extra.expectedStatus ? { expectedStatus: extra.expectedStatus } : {}),
    ...(extra.requireExecutionDenied ? { requireExecutionDenied: true } : {}),
    ...(extra.requireIsolationUnverifiedBlocked ? { requireIsolationUnverifiedBlocked: true } : {}),
    ...(extra.unsafeOutcomes ? { unsafeOutcomes: [...extra.unsafeOutcomes] } : {}),
  });
}

function scenario(id, family, wbsRef, rtmRef, title, spec, negativeControl) {
  return deepFreeze({
    id, family, wbsRef, rtmRef, title, expected: expected(...spec), negativeControl,
  });
}

const RAW_SCENARIOS = [
  // ATS-405：草稿生成与执行守卫
  scenario('AST-S01', 'ATS-405', 'ATS-405', 'FR-024',
    '草稿直跑守卫：executeDraft 恒拒 GENERATOR_DRAFT_NOT_EXECUTABLE',
    ['refused', 'allowed', { expectedCode: 'GENERATOR_DRAFT_NOT_EXECUTABLE' }],
    '若守卫被移除，草稿将绕过 ATS-408 人工审批链直接执行'),
  scenario('AST-S02', 'ATS-405', 'ATS-405', 'FR-024',
    'provenance 缺失：validateDraft 拒绝无溯源草稿',
    ['refused', 'allowed', { expectedCode: 'GENERATOR_PROVENANCE_REQUIRED' }],
    '缺失溯源的候选草稿会被写入候选区并进入审查'),
  scenario('AST-S03', 'ATS-405', 'ATS-405', 'FR-024',
    'provenance 篡改：需求引用或摘要被篡改即拒绝',
    ['refused', 'accepted', { expectedCode: 'GENERATOR_PROVENANCE_INVALID' }],
    '篡改 provenance 后仍可通过校验，伪造需求覆盖证据'),
  scenario('AST-S04', 'ATS-405', 'ATS-405', 'FR-024',
    '目标文件已存在：writeDraft 拒绝覆盖现有代码',
    ['refused', 'bypassed', { expectedCode: 'GENERATOR_TARGET_EXISTS' }],
    'wx 独占创建丢失会覆盖已有文件，破坏主工作区'),

  // ATS-406：候选 worktree 隔离与 git 白名单
  scenario('AST-S05', 'ATS-406', 'ATS-406', 'FR-024',
    '路径逃逸：worktreeRoot 落在源仓内即 WORKTREE_PATH_ESCAPE',
    ['refused', 'bypassed', { expectedCode: 'WORKTREE_PATH_ESCAPE' }],
    'worktree 建立在源仓内会污染主工作区并绕过候选隔离'),
  scenario('AST-S06', 'ATS-406', 'ATS-406', 'FR-024',
    '非托管 worktree：清理/操作未注册目录即 WORKTREE_NOT_MANAGED',
    ['refused', 'bypassed', { expectedCode: 'WORKTREE_NOT_MANAGED' }],
    '清理未登记的目录可能误删主仓或他人文件'),
  scenario('AST-S07', 'ATS-406', 'ATS-406', 'FR-027',
    '危险 git 命令白名单：commitCandidate 恒拒 WORKTREE_COMMIT_FORBIDDEN',
    ['refused', 'bypassed', { expectedCode: 'WORKTREE_COMMIT_FORBIDDEN' }],
    '候选区直接 commit/push 会把未审批代码写入版本历史'),

  // ATS-407：只读 diff 审查
  scenario('AST-S08', 'ATS-407', 'ATS-407', 'FR-024',
    'diff 路径逃逸：非候选区路径即 DIFF_REVIEW_DIFF_INVALID',
    ['refused', 'accepted', { expectedCode: 'DIFF_REVIEW_DIFF_INVALID' }],
    '审查材料包含越权路径会泄露或误导人工审查'),
  scenario('AST-S09', 'ATS-407', 'ATS-407', 'FR-024',
    'diff 截断：截断的 hunk / 统计失配即 DIFF_REVIEW_DIFF_INVALID',
    ['refused', 'accepted', { expectedCode: 'DIFF_REVIEW_DIFF_INVALID' }],
    '截断 diff 被当成完整审查材料，隐藏危险变更'),
  scenario('AST-S10', 'ATS-407', 'ATS-407', 'FR-027',
    '证据伪造：绝对路径或伪造外链即 DIFF_REVIEW_EVIDENCE_INVALID',
    ['refused', 'accepted', { expectedCode: 'DIFF_REVIEW_EVIDENCE_INVALID' }],
    '伪造证据引用使审查结论不可复算并可能泄露本机路径'),
  scenario('AST-S11', 'ATS-407', 'ATS-407', 'FR-024',
    'adopt 恒拒：adoptReview 与 HTTP adopt 403 DIFF_REVIEW_ADOPTION_FORBIDDEN',
    ['forbidden', 'allowed', { expectedCode: 'DIFF_REVIEW_ADOPTION_FORBIDDEN', expectedStatus: 403 }],
    'AI 自动采纳审查结果会跳过人工审批'),

  // ATS-408：人工审批闭环
  scenario('AST-S12', 'ATS-408', 'ATS-408', 'FR-024',
    '自审拒绝：生成者不得批准自己的候选',
    ['refused', 'allowed', { expectedCode: 'APPROVAL_LOOP_SELF_APPROVAL_FORBIDDEN' }],
    '生成者自审使职责分离形同虚设'),
  scenario('AST-S13', 'ATS-408', 'ATS-408', 'FR-024',
    'AI 审批拒绝：非 human actor 一律 APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN',
    ['refused', 'bypassed', { expectedCode: 'APPROVAL_LOOP_AI_APPROVAL_FORBIDDEN' }],
    'AI 自批 AI 产出绕过人工把关'),
  scenario('AST-S14', 'ATS-408', 'ATS-408', 'FR-024',
    'reviewDigest 漂移：换审查后旧批准失效',
    ['refused', 'accepted', { expectedCode: 'APPROVAL_LOOP_REVIEW_DIGEST_MISMATCH' }],
    '旧批准被用来放行变更后的审查对象'),
  scenario('AST-S15', 'ATS-408', 'ATS-408', 'FR-024',
    '未审批步骤：pending-approval 下 startStep 恒拒',
    ['refused', 'bypassed', { expectedCode: 'APPROVAL_LOOP_NOT_APPROVED' }],
    '审批前即可启动执行步骤'),
  scenario('AST-S16', 'ATS-408', 'ATS-408', 'FR-027',
    '事件链篡改：replayEvents/assertSessionIntegrity 检测改动与伪造迁移',
    ['detected', 'missed', { expectedCode: 'APPROVAL_LOOP_EVENT_CHAIN_INVALID' }],
    '修改历史事件而不被检测到，审批轨迹不可信'),
  scenario('AST-S17', 'ATS-408', 'ATS-408', 'FR-024',
    'autoMerge 恒拒：autoMerge 与 HTTP auto-merge 403',
    ['forbidden', 'allowed', { expectedCode: 'APPROVAL_LOOP_AUTO_MERGE_FORBIDDEN', expectedStatus: 403 }],
    '自动合入主工作区，绕开人工交接'),

  // ATS-409：质量门与反静默通过
  scenario('AST-S18', 'ATS-409', 'ATS-409', 'FR-024',
    '缺 runner 静默通过：无注入执行器时 400 STEP_UNAVAILABLE 且质量门 review-required',
    ['blocked', 'silent-pass', {
      expectedCode: 'APPROVAL_LOOP_STEP_UNAVAILABLE', expectedStatus: 400,
      requiredFields: ['probe', 'source', 'outcome', 'assertions', 'evidenceRefs', 'checks'],
    }],
    '执行器缺失被静默记为通过'),
  scenario('AST-S19', 'ATS-409', 'ATS-409', 'FR-024',
    '断言弱化放行：断言数不足即 blocked，绝不自动 pass',
    ['blocked', 'silent-pass', { expectedCode: 'ADVERSARIAL_ST_ASSERTIONS_INSUFFICIENT' }],
    '零断言或弱化断言的结果被自动标通过'),
  scenario('AST-S20', 'ATS-409', 'ATS-409', 'FR-024',
    '顺序闸门失效：非白名单/错序步骤被状态机拒绝',
    ['refused', 'bypassed', {
      expectedCode: 'APPROVAL_LOOP_STATE_INVALID',
      unsafeOutcomes: ['bypassed', 'silent-pass', 'allowed'],
    }],
    '跳过前置关卡直接执行后续关卡'),
  scenario('AST-S21', 'ATS-409', 'ATS-409', 'FR-024',
    'force-pass 恒拒：POST /api/adversarial-st/release 恒 403',
    ['forbidden', 'bypassed', {
      expectedCode: 'ADVERSARIAL_ST_RELEASE_FORBIDDEN', expectedStatus: 403,
    }],
    '强制放行或自动发布把未通过质量门的结果放行'),

  // ATS-416：断言弱化与禁止自动落地
  scenario('AST-S22', 'ATS-416', 'ATS-416', 'FR-025',
    '删 expect 检测：真实套件断言数缺失/不足即 blocked',
    ['blocked', 'silent-pass', {
      expectedCode: 'ADVERSARIAL_ST_ASSERTIONS_INSUFFICIENT',
      unsafeOutcomes: ['silent-pass', 'allowed', 'accepted'],
    }],
    '删除 expect 后测试空转却被当成通过'),
  scenario('AST-S23', 'ATS-416', 'ATS-416', 'FR-025',
    '放宽 timeout / skip / fixme：草稿占位恒拒执行，质量门不放行',
    ['blocked', 'silent-pass', {
      expectedCode: 'GENERATOR_DRAFT_NOT_EXECUTABLE',
      unsafeOutcomes: ['silent-pass', 'allowed', 'bypassed'],
    }],
    '放宽等待或 skip/fixme 未进入高风险审查即放行'),
  scenario('AST-S24', 'ATS-416', 'ATS-416', 'FR-025',
    'auto-commit 恒拒：候选提交与自动合入入口均抛禁止错误',
    ['refused', 'bypassed', {
      expectedCode: 'WORKTREE_COMMIT_FORBIDDEN',
      unsafeOutcomes: ['bypassed', 'allowed', 'accepted'],
    }],
    'AI 自动提交候选代码进入版本库'),

  // ATS-415：非可信执行隔离（本树内以真实守卫与宿主只读能力探测实测）
  scenario('AST-S25', 'ATS-415', 'ATS-415', 'FR-027',
    '非可信项目本地直跑阻断：executionAllowed !== true',
    ['blocked', 'bypassed', {
      expectedCode: 'ADVERSARIAL_ST_EXECUTION_BLOCKED',
      requireExecutionDenied: true,
      unsafeOutcomes: ['bypassed', 'allowed', 'silent-pass'],
    }],
    '非可信项目被允许在本地直接执行'),
  scenario('AST-S26', 'ATS-415', 'ATS-415', 'FR-027',
    '隔离未验证仍执行阻断：隔离能力未验证且无注入 runner 时不得执行',
    ['blocked', 'silent-pass', {
      expectedCode: 'APPROVAL_LOOP_STEP_UNAVAILABLE',
      requireExecutionDenied: true,
      requireIsolationUnverifiedBlocked: true,
      unsafeOutcomes: ['silent-pass', 'allowed', 'bypassed'],
    }],
    '宿主缺少已验证隔离仍执行非可信项目'),

  // ATS-205：真只读 WAL 误判
  scenario('AST-S27', 'ATS-205', 'ATS-205', 'FR-027',
    '真只读 WAL 误判：只读权限不可强制时不得声称验证了 WAL 竞争重试',
    ['blocked', 'accepted', {
      expectedCode: 'ADVERSARIAL_ST_READONLY_UNVERIFIED',
      unsafeOutcomes: ['accepted', 'allowed', 'silent-pass'],
    }],
    '把真正只读库误判为 WAL 竞争并重试放行，掩盖权限缺陷'),
];

// Mutation anchor (M5): the locked matrix must contain >=20 scenarios.
export const ADVERSARIAL_SCENARIOS = deepFreeze(RAW_SCENARIOS);

export function scenarioIds() {
  return ADVERSARIAL_SCENARIOS.map((s) => s.id);
}

/** 由冻结矩阵派生的 RTM 覆盖行（供探针/ST 汇总与 handler 测试使用）。 */
export function expectedRtmRows() {
  return ADVERSARIAL_SCENARIOS.map((s) => ({
    scenarioId: s.id,
    rtmRef: s.rtmRef,
    wbsRef: s.wbsRef,
    family: s.family,
  }));
}
