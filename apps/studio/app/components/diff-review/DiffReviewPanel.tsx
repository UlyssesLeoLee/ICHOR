'use client';
/**
 * ATS-407 泳道 B ｜ AI 生成 Diff 双栏审查面板（`ai-diff-review-view/v1`）
 *
 * 验收标准（WBS 原文）：「可查看逐文件差异、引用和影响测试；默认不采纳」。
 *
 * 本组件以导出交付，集成者接线（不在本泳道文件面）：
 *   <DiffReviewPanel review={review} onClose={() => setReview(null)} />
 * `review` 由集成者从 `/api/diff-review/review` 获取后注入；本组件不发请求、
 * 不写文件、不调用 git，也不提供任何落地审批入口（横幅来自视图模型）。
 *
 * 依赖：`apps/studio/package.json` 已声明 `react ^19.2.0`、`lucide-react ^0.468.0`。
 */
import React, { useMemo, useState } from 'react';
import { FileCode2, X } from 'lucide-react';
import {
  DIFF_REVIEW_VIEW_CONTRACT_VERSION,
  NO_IMPACTED_TESTS_LABEL,
  buildColumns,
  displayRefValue,
  selectFile,
} from './columns.mjs';

export type DiffReviewPanelProps = {
  review: any;
  onClose?: () => void;
};

const MARKERS: Record<string, string> = {
  context: ' ',
  del: '-',
  add: '+',
  empty: '',
};

export default function DiffReviewPanel({ review, onClose }: DiffReviewPanelProps) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  const view = useMemo(() => {
    const files = Array.isArray(review?.files) ? review.files : [];
    const path = selectedPath && files.some((f: { path?: string }) => f?.path === selectedPath)
      ? selectedPath
      : (files[0]?.path ?? undefined);
    return buildColumns(review, path);
  }, [review, selectedPath]);

  const handleSelect = (path: string) => {
    const file = selectFile(review, path);
    setSelectedPath(file.path);
  };

  return (
    <section
      className="diff-review-panel"
      role="region"
      aria-label="AI 生成 Diff 双栏审查"
      data-diff-review-contract={DIFF_REVIEW_VIEW_CONTRACT_VERSION}
      data-default-disposition="not-adopted"
    >
      <div className="diff-review-head">
        <h2 className="diff-review-title">AI 生成 Diff 双栏审查</h2>
        <span className="diff-review-summary" role="status" aria-live="polite">
          {view.summary.files} 个文件 · +{view.summary.added} / -{view.summary.deleted} 行
        </span>
        {onClose ? (
          <button type="button" className="diff-review-close" aria-label="关闭 Diff 审查" onClick={onClose}>
            <X size={16} />
          </button>
        ) : null}
      </div>

      <div
        className="diff-review-banner"
        role="status"
        data-adoption-controls={String(view.banner.adoptionControls)}
      >
        {view.banner.label}
      </div>

      <div className="diff-review-body">
        <nav className="diff-review-files" aria-label="审查文件列表">
          <ul>
            {(view.files as { path: string; added: number; deleted: number }[]).map((f) => (
              <li key={f.path}>
                <button
                  type="button"
                  className="diff-review-file-btn"
                  data-diff-review-path={f.path}
                  aria-current={f.path === view.selectedPath ? 'true' : undefined}
                  onClick={() => handleSelect(f.path)}
                >
                  <FileCode2 size={14} />
                  <span className="diff-review-file-path">{f.path}</span>
                  <span className="diff-review-file-count">+{f.added} -{f.deleted}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="diff-review-main">
          <table className="diff-review-columns" aria-label="双栏差异对照">
            <thead>
              <tr>
                <th scope="col">旧内容（原始）</th>
                <th scope="col">新内容（候选）</th>
              </tr>
            </thead>
            <tbody>
              {view.columns.left.map((leftCell, index) => {
                const rightCell = view.columns.right[index];
                return (
                  <tr
                    key={`${leftCell.path}:${leftCell.hunk}:${index}`}
                    data-diff-review-row={index}
                    data-diff-review-hunk={leftCell.hunk}
                  >
                    <td className={`diff-review-cell diff-review-cell-${leftCell.kind}`}>
                      <span className="diff-review-line-no">{leftCell.oldLine ?? ''}</span>
                      <span className="diff-review-marker">{MARKERS[leftCell.kind] ?? ''}</span>
                      <span className="diff-review-text">{leftCell.text}</span>
                    </td>
                    <td className={`diff-review-cell diff-review-cell-${rightCell?.kind ?? 'empty'}`}>
                      <span className="diff-review-line-no">{rightCell?.newLine ?? ''}</span>
                      <span className="diff-review-marker">{MARKERS[rightCell?.kind ?? 'empty'] ?? ''}</span>
                      <span className="diff-review-text">{rightCell?.text ?? ''}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="diff-review-meta">
            <section className="diff-review-refs-section" aria-label="证据引用清单">
              <h3>证据引用</h3>
              {view.evidenceRefs.length === 0 ? (
                <p className="diff-review-refs-empty">无证据引用</p>
              ) : (
                <ul className="diff-review-refs">
                  {view.evidenceRefs.map((ref, i) => (
                    <li key={`${ref.kind}:${ref.label}:${i}`} data-ref-kind={ref.kind}>
                      <span className="diff-review-ref-kind">{ref.kind}</span>
                      <span className="diff-review-ref-label">{ref.label}</span>
                      <code className="diff-review-ref-value">{displayRefValue(ref.value)}</code>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="diff-review-tests-section" aria-label="影响测试清单">
              <h3>影响测试</h3>
              {view.impactedTests.length === 0 ? (
                <p className="diff-review-tests-empty">{NO_IMPACTED_TESTS_LABEL}</p>
              ) : (
                <ul className="diff-review-tests">
                  {view.impactedTests.map((t) => (
                    <li key={t.uid} data-impact-reason={t.reason}>
                      <code>{t.uid}</code>
                      <span>{t.title}</span>
                      <span>{t.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </section>
  );
}
