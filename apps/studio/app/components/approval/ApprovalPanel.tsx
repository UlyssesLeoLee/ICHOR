'use client';
/**
 * ATS-408 泳道 B ｜ 人工审批闭环面板（`ai-approval-loop-view/v1`）
 *
 * 验收标准（WBS 原文）：「未经审批无法入主工作区；审批后所有步骤留下事件」；
 * 约束：「AI 不可直接改主分支」。
 *
 * 本组件以导出交付，集成者接线（不在本泳道文件面）：
 *   <ApprovalPanel
 *     session={session}
 *     actor={actor}
 *     onApprove={({approver, reviewDigest, reason}) => ...}
 *     onReject={({approver, reason}) => ...}
 *     onRevoke={({approver, reason}) => ...}
 *     onRunStep={(step) => ...}
 *     onClose={() => setSession(null)}
 *   />
 * `session` 由集成者从 `/api/approval-loop/sessions/:id` 获取后注入；本组件不发请求、
 * 不写文件、不调用 git，也不提供任何主分支自动落地入口。
 *
 * 依赖：`apps/studio/package.json` 已声明 `react ^19.2.0`、`lucide-react ^0.468.0`。
 */
import React, { useMemo, useState } from 'react';
import { AlertTriangle, ShieldCheck, X } from 'lucide-react';
import {
  APPROVAL_LOOP_VIEW_CONTRACT_VERSION,
  buildApprovalView,
  selectEvent,
} from './view.mjs';

export type ApprovalActor = {
  kind: string;
  id?: string;
};

export type ApprovalPanelProps = {
  session: any;
  actor?: ApprovalActor | null;
  onApprove?: (payload: { approver: string; reviewDigest: string; reason: string }) => void;
  onReject?: (payload: { approver: string; reason: string }) => void;
  onRevoke?: (payload: { approver: string; reason: string }) => void;
  onRunStep?: (step: string) => void;
  onClose?: () => void;
};

const STEP_ROWS: Array<{ step: string; label: string }> = [
  { step: 'typecheck', label: '类型检查' },
  { step: 'test-run', label: '测试运行' },
  { step: 'git-review', label: 'Git 审核' },
];

function stepOf(stateText: string): string | null {
  const match = /^(typecheck|test|git-review)-/.exec(stateText || '');
  return match ? match[1] : null;
}

function labelOfStep(step: string | null): string {
  return STEP_ROWS.find((row) => row.step === step)?.label ?? '当前合法步骤';
}

type TimelineItem = {
  seq: number;
  type: string;
  label: string;
  actor: { kind: string; id: string };
  from: string;
  to: string;
  eventDigest: string;
};

export default function ApprovalPanel({
  session,
  actor,
  onApprove,
  onReject,
  onRevoke,
  onRunStep,
  onClose,
}: ApprovalPanelProps) {
  const [reason, setReason] = useState('');
  const [reviewDigestConfirm, setReviewDigestConfirm] = useState('');
  const [selectedEvent, setSelectedEvent] = useState<TimelineItem | null>(null);

  const view = useMemo(() => buildApprovalView(session, { actor }), [session, actor]);
  const ledger = useMemo(() => STEP_ROWS.map((row) => {
    const matches = (view.timeline as TimelineItem[]).filter((item) =>
      stepOf(item.to) === row.step || stepOf(item.from) === row.step || item.type === row.step);
    return { ...row, latest: matches.length ? matches[matches.length - 1] : null, count: matches.length };
  }), [view]);

  const isHuman = actor?.kind === 'human';
  const humanId = isHuman ? String(actor?.id ?? '') : '';
  const canApprove = view.allowedActions.includes('approve') && Boolean(humanId);
  const canReject = view.allowedActions.includes('reject') && Boolean(humanId);
  const canRevoke = view.allowedActions.includes('revoke') && Boolean(humanId);
  const canRunStep = view.allowedActions.includes('run-step')
    && view.allowedSteps.length === 1
    && view.currentStep === view.allowedSteps[0];
  const digestConfirmed = view.reviewDigest.length > 0
    && reviewDigestConfirm.trim() === view.reviewDigest;
  const approveEnabled = canApprove && Boolean(reason.trim()) && digestConfirmed;
  const rejectEnabled = canReject && Boolean(reason.trim());
  const revokeEnabled = canRevoke && Boolean(reason.trim());

  const handleSelectEvent = (seq: number) => {
    try {
      setSelectedEvent(selectEvent(view, seq));
    } catch {
      setSelectedEvent(null);
    }
  };

  const handleApproveForm = (event: React.FormEvent) => {
    event.preventDefault();
    if (!approveEnabled) return;
    onApprove?.({
      approver: humanId,
      reviewDigest: view.reviewDigest,
      reason: reason.trim(),
    });
    setReason('');
    setReviewDigestConfirm('');
  };

  return (
    <section
      className="approval-loop-panel"
      role="region"
      aria-label="人工审批闭环"
      data-approval-loop-contract={APPROVAL_LOOP_VIEW_CONTRACT_VERSION}
      data-approval-state={view.state}
      data-merge-performed="false"
    >
      <div className="approval-loop-head">
        <div className="approval-loop-heading">
          <ShieldCheck size={18} />
          <h2 className="approval-loop-title">人工审批闭环</h2>
        </div>
        <span className="approval-loop-state" role="status" aria-live="polite">
          当前状态：{view.state || '未知'}
        </span>
        {onClose ? (
          <button type="button" className="approval-loop-close" aria-label="关闭审批闭环" onClick={onClose}>
            <X size={16} />
          </button>
        ) : null}
      </div>

      <div
        className="approval-loop-banner"
        role="status"
        data-merge-performed={String(view.banner.mergePerformed)}
      >
        <AlertTriangle size={16} />
        <span>{view.banner.label}</span>
      </div>

      <dl className="approval-loop-meta">
        <div className="approval-loop-meta-item">
          <dt>审查摘要（reviewDigest）</dt>
          <dd><code className="approval-loop-digest">{view.reviewDigest || '未提供'}</code></dd>
        </div>
        <div className="approval-loop-meta-item">
          <dt>事件数</dt>
          <dd>{view.summary.eventCount}</dd>
        </div>
        <div className="approval-loop-meta-item">
          <dt>视图摘要（digest）</dt>
          <dd><code className="approval-loop-digest">{view.digest}</code></dd>
        </div>
        {view.summary.approvalActor ? (
          <div className="approval-loop-meta-item">
            <dt>审批人</dt>
            <dd>{view.summary.approvalActor}</dd>
          </div>
        ) : null}
        {view.summary.handoff ? (
          <div className="approval-loop-meta-item">
            <dt>人工合入交接</dt>
            <dd><code>{view.summary.handoff.mergeAction}</code></dd>
          </div>
        ) : null}
      </dl>

      <section className="approval-loop-timeline-section" aria-label="事件时间线">
        <h3>事件时间线（按 seq 升序）</h3>
        <table className="approval-loop-timeline" aria-label="审批闭环事件时间线">
          <thead>
            <tr>
              <th scope="col">seq</th>
              <th scope="col">类型</th>
              <th scope="col">中文标签</th>
              <th scope="col">操作者</th>
              <th scope="col">状态迁移</th>
              <th scope="col">事件摘要</th>
            </tr>
          </thead>
          <tbody>
            {(view.timeline as TimelineItem[]).map((item) => (
              <tr key={item.seq} data-approval-seq={item.seq}>
                <td>
                  <button
                    type="button"
                    className="approval-loop-event-btn"
                    aria-label={`查看事件 ${item.seq}：${item.label}`}
                    aria-current={selectedEvent?.seq === item.seq ? 'true' : undefined}
                    onClick={() => handleSelectEvent(item.seq)}
                  >
                    {item.seq}
                  </button>
                </td>
                <td><code>{item.type}</code></td>
                <td>{item.label}</td>
                <td>{item.actor.kind}:{item.actor.id}</td>
                <td>{item.from || '—'} → {item.to || '—'}</td>
                <td><code className="approval-loop-digest">{item.eventDigest}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
        {selectedEvent ? (
          <div className="approval-loop-detail" role="status" aria-live="polite">
            已选事件 seq {selectedEvent.seq}：{selectedEvent.label}（
            <code>{selectedEvent.eventDigest}</code>）
          </div>
        ) : null}
      </section>

      <section className="approval-loop-ledger" aria-label="步骤台账">
        <h3>步骤台账</h3>
        <table className="approval-loop-ledger-table" aria-label="步骤执行台账">
          <thead>
            <tr>
              <th scope="col">步骤</th>
              <th scope="col">最近事件</th>
              <th scope="col">状态</th>
              <th scope="col">事件序号</th>
            </tr>
          </thead>
          <tbody>
            {ledger.map((row) => (
              <tr key={row.step} data-approval-step={row.step}>
                <td>{row.label}（{row.step}）</td>
                <td>{row.latest ? row.latest.label : '尚未执行'}</td>
                <td>{row.latest ? (row.latest.to || row.latest.from || '—') : '—'}</td>
                <td>{row.latest ? row.latest.seq : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <form className="approval-loop-form" aria-label="人工审批表单" onSubmit={handleApproveForm}>
        <h3>人工审批表单</h3>
        <div className="approval-loop-field">
          <label htmlFor="approval-loop-approver">审批人</label>
          <input
            id="approval-loop-approver"
            className="approval-loop-input"
            type="text"
            aria-label="审批人"
            readOnly
            value={humanId}
          />
        </div>
        <div className="approval-loop-field">
          <label htmlFor="approval-loop-reason">理由</label>
          <textarea
            id="approval-loop-reason"
            className="approval-loop-textarea"
            aria-label="审批理由"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <div className="approval-loop-field">
          <label htmlFor="approval-loop-digest-confirm">reviewDigest 确认</label>
          <input
            id="approval-loop-digest-confirm"
            className="approval-loop-input"
            type="text"
            aria-label="reviewDigest 确认"
            value={reviewDigestConfirm}
            placeholder={view.reviewDigest || '无可用 reviewDigest'}
            onChange={(e) => setReviewDigestConfirm(e.target.value)}
          />
        </div>
        <div className="approval-loop-actions">
          <button type="submit" className="approval-loop-approve" disabled={!approveEnabled}>
            批准
          </button>
          <button
            type="button"
            className="approval-loop-reject"
            disabled={!rejectEnabled}
            onClick={() => {
              if (!rejectEnabled) return;
              onReject?.({ approver: humanId, reason: reason.trim() });
              setReason('');
            }}
          >
            驳回
          </button>
          <button
            type="button"
            className="approval-loop-revoke"
            disabled={!revokeEnabled}
            onClick={() => {
              if (!revokeEnabled) return;
              onRevoke?.({ approver: humanId, reason: reason.trim() });
              setReason('');
            }}
          >
            撤销
          </button>
          <button
            type="button"
            className="approval-loop-run"
            disabled={!canRunStep}
            onClick={() => {
              if (canRunStep && view.currentStep) onRunStep?.(view.currentStep);
            }}
          >
            运行步骤：{labelOfStep(view.currentStep)}
          </button>
        </div>
      </form>
    </section>
  );
}
