'use client';
/**
 * ATS-312 ｜ 测试追踪覆盖矩阵组件（CoverageMatrix）
 *
 * 验收标准（WBS 原文）：「测试追踪矩阵 UI；按需求统计覆盖/未验证/失败；
 * 总数能复算」。
 *
 * 本组件以**导出交付，集成者接线**（泳道独占，不改 page.tsx/globals.css）：
 *   <CoverageMatrix />
 *
 * 它做四件事：
 *   1. 三态矩阵：每需求一行——覆盖（最近运行通过）/ 未验证（无运行或
 *      环境阻断）/ 失败（最近运行失败），明细可展开（用例/结果/最近运行）。
 *   2. 对账徽标：总数能由明细复算则绿字「对账一致」；否则红字
 *      「对账不一致」并逐条列出 mismatch——不可信的矩阵必须自己说出来。
 *   3. 按级别（UT/IT/ST）用例计数小表 + 按判定筛选。
 *   4. 报表导出：JSON/CSV/MD。经 /api/coverage/export 的**导出信封**
 *      （会话闸门只认请求头，浏览器无法用裸链接下载；content 是文件
 *      精确字节，前端只做 Blob 落盘，不重复实现序列化——一个方言）。
 *
 * 它**不做**的事：只读（全部请求都是 GET），不写任何状态；样式全部内联。
 * 端口口径：一律经 lib/api.ts 的 api()（Bridge 默认端口 ATS_PORT），
 * 组件内不出现端口字面量。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';

/** 三态判定（与 server/traceability/coverage.mjs 的 COVERAGE_BUCKET 同一闭集）。 */
export const BUCKETS = [
  { value: 'covered', label: '覆盖', hint: '有关联测试且最近运行通过', color: '#1a7f37' },
  { value: 'unverified', label: '未验证', hint: '无运行或环境阻断', color: '#6e7781' },
  { value: 'failed', label: '失败', hint: '最近运行失败', color: '#b00020' },
] as const;
export type BucketValue = (typeof BUCKETS)[number]['value'];

const BUCKET_LABEL: Record<string, string> = { covered: '覆盖', unverified: '未验证', failed: '失败' };
const BUCKET_COLOR: Record<string, string> = { covered: '#1a7f37', unverified: '#6e7781', failed: '#b00020' };

type LatestRun = { uid: string; key: string; status: string | null; at: string | null; gitCommit: string | null };
type CaseDetail = {
  testcase: string; uid: string; present: boolean; level: string | null;
  declaredStatus: string | null; state: string; reason: string; outcome: string;
  latestRun: LatestRun | null; latestRuns: LatestRun[]; executions: number;
};
type MatrixRow = {
  requirement: string; uid: string; title: string | null; bucket: string;
  reasons: string[]; cases: CaseDetail[]; bestCoverage: string;
};
type Mismatch = { kind: string; requirement?: string; field?: string; declared: unknown; recomputed: unknown };
type CoverageMatrixData = {
  version: number; rows: MatrixRow[];
  totals: { requirements: number; covered: number; unverified: number; failed: number };
  byLevel: Record<string, { cases: number; covered: number; unverified: number; failed: number }>;
  reconciliation: { ok: boolean; mismatches: Mismatch[]; recomputed: Record<string, number> };
};
type ExportEnvelope = { format: string; mediaType: string; filename: string; content: string };

export default function CoverageMatrix() {
  const [matrix, setMatrix] = useState<CoverageMatrixData | null>(null);
  const [filter, setFilter] = useState<'all' | BucketValue>('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    setBusy(true); setError('');
    try {
      setMatrix(await api<CoverageMatrixData>('/api/coverage'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  /**
   * 导出：向导出端点要**信封**，content 是服务端序列化器产出的精确字节，
   * 前端只构造 Blob 落盘（不在客户端重复实现 CSV/MD 序列化）。
   */
  const exportAs = useCallback(async (format: 'json' | 'csv' | 'md') => {
    setBusy(true); setError('');
    try {
      const env = await api<ExportEnvelope>(`/api/coverage/export?format=${format}`);
      const blob = new Blob([env.content], { type: env.mediaType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = env.filename; a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, []);

  const rows = (matrix?.rows ?? []).filter((r) => filter === 'all' || r.bucket === filter);

  return (
    <section className="coverage-matrix" aria-label="测试追踪覆盖矩阵">
      <header style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }}>测试追踪覆盖矩阵</h3>
        <button onClick={() => void reload()} disabled={busy}>刷新</button>
        {(['json', 'csv', 'md'] as const).map((f) => (
          <button key={f} data-region={`coverage-export-${f}`} onClick={() => void exportAs(f)} disabled={busy || !matrix}>
            导出 {f.toUpperCase()}
          </button>
        ))}
      </header>
      {error && <p role="alert" style={{ color: '#b00020' }}>{error}</p>}
      {busy && <p>加载中…</p>}
      {matrix && (
        <p data-region="coverage-totals">
          {BUCKETS.map((b) => (
            <span key={b.value} style={{ color: b.color, marginRight: 12 }} title={b.hint}>
              {b.label} {matrix.totals[b.value]}
            </span>
          ))}
          <span>共 {matrix.totals.requirements} 条需求</span>
        </p>
      )}
      {matrix && (matrix.reconciliation.ok ? (
        <p data-region="coverage-reconcile-ok" style={{ color: '#1a7f37' }}>
          对账一致：总数可由明细复算（覆盖 {matrix.reconciliation.recomputed.covered} /
          未验证 {matrix.reconciliation.recomputed.unverified} / 失败 {matrix.reconciliation.recomputed.failed}）。
        </p>
      ) : (
        <div data-region="coverage-reconcile-bad" role="alert" style={{ color: '#b00020' }}>
          <p style={{ margin: '4px 0' }}>对账不一致：本矩阵的总数不可信。</p>
          <ul style={{ fontSize: 12, margin: 0 }}>
            {matrix.reconciliation.mismatches.map((m, i) => (
              <li key={i}>{m.kind}：{m.requirement ?? m.field} 声明 {String(m.declared)} / 复算 {String(m.recomputed)}</li>
            ))}
          </ul>
        </div>
      ))}
      {matrix && (
        <table data-region="coverage-levels" style={{ fontSize: 12, borderCollapse: 'collapse', margin: '8px 0' }}>
          <caption style={{ textAlign: 'left' }}>按级别（用例数）</caption>
          <thead>
            <tr><th>级别</th><th>用例</th><th>覆盖</th><th>未验证</th><th>失败</th></tr>
          </thead>
          <tbody>
            {Object.keys(matrix.byLevel).sort().map((level) => {
              const l = matrix.byLevel[level];
              return (
                <tr key={level}>
                  <td>{level}</td><td>{l.cases}</td><td>{l.covered}</td><td>{l.unverified}</td><td>{l.failed}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p data-region="coverage-filter" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button onClick={() => setFilter('all')} aria-pressed={filter === 'all'}>全部</button>
        {BUCKETS.map((b) => (
          <button key={b.value} onClick={() => setFilter(b.value)} aria-pressed={filter === b.value} title={b.hint}>
            只看{b.label}
          </button>
        ))}
      </p>
      {matrix && rows.length === 0 && <p>当前筛选下没有需求。</p>}
      {matrix && rows.length > 0 && (
        <table data-region="coverage-table" style={{ borderCollapse: 'collapse', width: '100%' }}>
          <thead>
            <tr><th align="left">需求</th><th align="left">标题</th><th align="left">判定</th><th align="left">用例明细</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.requirement} style={{ borderTop: '1px solid #ccc', verticalAlign: 'top' }}>
                <td>{r.requirement}</td>
                <td>{r.title ?? ''}</td>
                <td style={{ color: BUCKET_COLOR[r.bucket] }} data-bucket={r.bucket}>
                  {BUCKET_LABEL[r.bucket] ?? r.bucket}
                </td>
                <td>
                  <button
                    data-region={`coverage-cases-${r.requirement}`}
                    onClick={() => setExpanded((m) => ({ ...m, [r.requirement]: !m[r.requirement] }))}
                    aria-expanded={!!expanded[r.requirement]}
                  >
                    {r.cases.length} 个用例{expanded[r.requirement] ? '（收起）' : '（展开）'}
                  </button>
                  {expanded[r.requirement] && (
                    <ul style={{ fontSize: 12, margin: '4px 0', paddingLeft: 16 }}>
                      {r.cases.length === 0 && <li>无关联用例（no-testcase）。</li>}
                      {r.cases.map((c) => (
                        <li key={c.testcase}>
                          {c.testcase}（{c.level ?? '?'}）：{BUCKET_LABEL[c.state] ?? c.state}——{c.reason}；
                          结果 {c.outcome}；最近运行 {c.latestRun?.key ?? '无'}；执行 {c.executions} 次
                        </li>
                      ))}
                    </ul>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}