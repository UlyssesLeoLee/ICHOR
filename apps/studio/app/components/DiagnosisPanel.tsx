'use client';
/**
 * ATS-411 ｜ 诊断工作台组件（DiagnosisPanel）
 *
 * 验收标准（WBS 原文）：「可标误报/复现/需开发修复；不自动改期望值」。
 *
 * 本组件以**导出交付，集成者接线**（泳道 B 把它挂进 page.tsx 的运行详情）：
 *   <DiagnosisPanel runId={run.id} baselineRunId={baseline?.id} />
 *
 * 它做四件事：
 *   1. 置信度展示：分级徽标（高/中/低）+ 分值 + 因子明细（权重/取值/理由），
 *      证据引用列表可核对（kind/ref/digest）。
 *   2. 三态定性按钮：误报 / 复现 / 需开发修复。已定性后点另一态即改判，
 *      「撤销定性」回到待定性。理由与操作者**必填**，缺一不发请求。
 *   3. 审计历史：逐条显示 时间/操作者/动作/from→to/理由/证据引用。
 *   4. 它**不做**的事：不渲染任何「修改期望值」入口，不发送任何期望值/断言/
 *      源码类字段（黑名单见 server/ai/diagnosis.mjs 的 EXPECTED_WRITE_FIELDS），
 *      不直接写文件。定性只走 /api/ai/diagnosis/verdict 与 /revoke。
 *
 * 端口口径：一律经 lib/api.ts 的 api()（Bridge 默认端口 ATS_PORT），
 * 组件内不出现端口字面量。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';

/** 三态定性（与 server/ai/diagnosis.mjs 的 DIAGNOSIS_VERDICTS 同一闭集）。 */
export const VERDICTS = [
  { value: 'false-positive', label: '误报' },
  { value: 'reproducible', label: '复现' },
  { value: 'needs-dev-fix', label: '需开发修复' },
] as const;
export type VerdictValue = (typeof VERDICTS)[number]['value'];

const LEVEL_LABEL: Record<string, string> = { high: '高', medium: '中', low: '低' };
const STATE_LABEL: Record<string, string> = {
  pending: '待定性',
  'false-positive': '误报',
  reproducible: '复现',
  'needs-dev-fix': '需开发修复',
};
const ACTION_LABEL: Record<string, string> = { classify: '定性', reclassify: '改判', revoke: '撤销' };

type EvidenceRef = { kind: string; ref: string; digest: string | null; detail: string };
type Factor = { name: string; weight: number; value: number; reason: string };
type Finding = {
  caseKey: string; title: string; file: string; line: number | null;
  category: string; confidence: number; basis: string; failureKind: string; error: string;
  evidenceRefs: EvidenceRef[];
  confidenceAssessment: { score: number; level: string; factors: Factor[]; basis: string };
  verdict: string; lastVerdictAt: string | null; lastOperator: string | null;
};
type DiagnosisReport = {
  contract: string; runId: string; baselineRunId: string | null;
  findings: Finding[];
  summary: { total: number; byLevel: Record<string, number>; byVerdict: Record<string, number> };
};
type AuditEntry = {
  seq: number; id: string; at: string; runId: string; caseKey: string;
  action: string; from: string; to: string; operator: string; reason: string; evidenceRefs: EvidenceRef[];
};

export default function DiagnosisPanel({ runId, baselineRunId, operator }: {
  runId: string; baselineRunId?: string; operator?: string;
}) {
  const [report, setReport] = useState<DiagnosisReport | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [who, setWho] = useState(operator ?? '');
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const r = await api<DiagnosisReport>('/api/ai/diagnosis', 'POST', { runId, baselineRunId });
      setReport(r);
      const a = await api<{ entries: AuditEntry[] }>(`/api/ai/diagnosis/audit?runId=${encodeURIComponent(runId)}`);
      setAudit(a.entries);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [runId, baselineRunId]);

  useEffect(() => { void reload(); }, [reload]);

  /**
   * 一次定性/改判。理由与操作者必填；证据引用复用该结论自带的可核对引用
   * （kind/ref/digest），不构造新证据。组件**不发送**任何期望值字段。
   */
  const setVerdict = useCallback(async (finding: Finding, verdict: VerdictValue) => {
    const reason = (reasons[finding.caseKey] ?? '').trim();
    if (!who.trim() || !reason) { setError('定性与改判必须填写操作者与理由'); return; }
    setBusy(true); setError('');
    try {
      await api('/api/ai/diagnosis/verdict', 'POST', {
        runId, baselineRunId, caseKey: finding.caseKey, verdict,
        operator: who.trim(), reason, evidenceRefs: finding.evidenceRefs,
      });
      setReasons((m) => ({ ...m, [finding.caseKey]: '' }));
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [runId, baselineRunId, who, reasons, reload]);

  /** 撤销定性：回到待定性，旧条目留在审计历史里。 */
  const revoke = useCallback(async (finding: Finding) => {
    const reason = (reasons[finding.caseKey] ?? '').trim();
    if (!who.trim() || !reason) { setError('撤销必须填写操作者与理由'); return; }
    setBusy(true); setError('');
    try {
      await api('/api/ai/diagnosis/revoke', 'POST', {
        runId, baselineRunId, caseKey: finding.caseKey,
        operator: who.trim(), reason, evidenceRefs: finding.evidenceRefs,
      });
      setReasons((m) => ({ ...m, [finding.caseKey]: '' }));
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, [runId, baselineRunId, who, reasons, reload]);

  return (
    <section className="diagnosis-panel" aria-label="诊断工作台">
      <header style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }}>诊断工作台</h3>
        <label>
          操作者{' '}
          <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="必填：谁在定性" aria-label="操作者" />
        </label>
        <button onClick={() => void reload()} disabled={busy}>重新诊断</button>
        {report && (
          <span>
            共 {report.summary.total} 条结论 ｜ 置信度 高 {report.summary.byLevel.high} / 中 {report.summary.byLevel.medium} / 低 {report.summary.byLevel.low}
          </span>
        )}
      </header>
      {error && <p role="alert" style={{ color: '#b00020' }}>{error}</p>}
      {busy && <p>加载中…</p>}
      {report && report.findings.length === 0 && <p>这次运行没有失败用例，无需定性。</p>}
      {report?.findings.map((f) => {
        const a = f.confidenceAssessment;
        const reason = reasons[f.caseKey] ?? '';
        const canAct = who.trim().length > 0 && reason.trim().length > 0 && !busy;
        return (
          <article key={f.caseKey} style={{ border: '1px solid #ccc', borderRadius: 6, padding: 12, marginTop: 12 }}>
            <h4 style={{ margin: '0 0 4px' }}>{f.title || '(未命名用例)'}</h4>
            <p style={{ margin: '0 0 4px', fontSize: 12, opacity: 0.8 }}>
              {f.file}{f.line != null ? `:${f.line}` : ''} ｜ 归因：{f.category} ｜ 失败种类：{f.failureKind}
            </p>
            <p style={{ margin: '0 0 4px' }}>
              置信度{' '}
              <strong data-level={a.level} aria-label={`置信度${LEVEL_LABEL[a.level] ?? a.level}`}>
                {LEVEL_LABEL[a.level] ?? a.level}（{a.score.toFixed(4)}）
              </strong>{' '}
              ｜ 当前定性：<strong>{STATE_LABEL[f.verdict] ?? f.verdict}</strong>
              {f.lastOperator ? `（${f.lastOperator} 于 ${f.lastVerdictAt}）` : ''}
            </p>
            <details>
              <summary>置信度因子与证据引用（可核对）</summary>
              <ul style={{ fontSize: 12 }}>
                {a.factors.map((factor) => (
                  <li key={factor.name}>
                    {factor.name}：权重 {factor.weight} × 取值 {factor.value.toFixed(4)} —— {factor.reason}
                  </li>
                ))}
              </ul>
              <ul style={{ fontSize: 12 }}>
                {f.evidenceRefs.map((ref, i) => (
                  <li key={`${ref.kind}-${ref.ref}-${i}`}>
                    [{ref.kind}] {ref.ref}{ref.digest ? `（sha256 ${ref.digest.slice(0, 12)}…）` : ''} —— {ref.detail}
                  </li>
                ))}
              </ul>
              <p style={{ fontSize: 12 }}>{f.basis}</p>
            </details>
            <label style={{ display: 'block', marginTop: 8 }}>
              理由（必填）{' '}
              <textarea
                value={reason}
                onChange={(e) => setReasons((m) => ({ ...m, [f.caseKey]: e.target.value }))}
                placeholder="为什么这样定性？引用你核对过的证据"
                aria-label={`定性理由：${f.title}`}
                rows={2}
                style={{ width: '100%' }}
              />
            </label>
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              {VERDICTS.map((v) => (
                <button
                  key={v.value}
                  onClick={() => void setVerdict(f, v.value)}
                  disabled={!canAct || f.verdict === v.value}
                  aria-pressed={f.verdict === v.value}
                  title={f.verdict === 'pending' ? `标为${v.label}` : `改判为${v.label}`}
                >
                  {v.label}
                </button>
              ))}
              <button onClick={() => void revoke(f)} disabled={!canAct || f.verdict === 'pending'}>
                撤销定性
              </button>
            </div>
          </article>
        );
      })}
      <section aria-label="审计历史" style={{ marginTop: 16 }}>
        <h4 style={{ margin: '0 0 4px' }}>审计历史（只增不删，撤销/改判都留痕）</h4>
        {audit.length === 0 && <p style={{ fontSize: 12, opacity: 0.8 }}>还没有定性记录。</p>}
        <ol style={{ fontSize: 12 }}>
          {audit.map((entry) => (
            <li key={entry.id}>
              {entry.at} ｜ {entry.operator} ｜ {ACTION_LABEL[entry.action] ?? entry.action}：
              {STATE_LABEL[entry.from] ?? entry.from} → {STATE_LABEL[entry.to] ?? entry.to}
              ｜ 用例 {entry.caseKey} ｜ 理由：{entry.reason}
              ｜ 证据 {entry.evidenceRefs.map((r) => `[${r.kind}] ${r.ref}`).join('、')}
            </li>
          ))}
        </ol>
      </section>
    </section>
  );
}