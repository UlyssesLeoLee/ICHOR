'use client';
/**
 * ATS-310 ｜ React Flow 血缘图组件（GraphView）
 *
 * 验收标准（WBS 原文）：「图谱视图；点击 Requirement 显示关联用例与
 * Evidence；支持孤立节点提示」。
 *
 * 本组件以**导出交付，集成者接线**（泳道独占，不改 page.tsx/globals.css）：
 *   <GraphView onRequirementSelect={(key) => ...} />
 *
 * 数据来自 /api/traceability 既有端点（只读）：
 *   1. GET /api/traceability → checks.requirementIndex（ATS-310 在
 *      builder.mjs 的加法扩展，摘要路由原样转发 checks）；
 *   2. 逐需求 GET /api/traceability?requirement=KEY → 链下钻；
 *   3. 纯变换 buildLineage()（./lineage-graph.mjs，零依赖、node --test
 *      直接实测）投影成 Requirement→TestCase→Evidence 图。
 *
 * 它做四件事：
 *   1. React Flow（@xyflow/react v12）渲染三类节点与两类边，确定性布局。
 *   2. 点击 Requirement 节点 → 侧栏显示该需求的关联用例与 Evidence，
 *      并经 onRequirementSelect 回调通知集成者（与页面其它面板联动）。
 *   3. 孤立节点（无边）**显式提示**：顶部横幅计数 + 键列表 + 节点
 *      「⚠ 孤立」徽标。孤立判定在完整图上、先于筛选——筛选洗不掉它。
 *   4. 筛选：按类型（需求/用例/证据复选）与状态（coverage/declaredStatus
 *      并集下拉）；边只在两端都保留时保留。
 *
 * 它**不做**的事：只读（全部请求 GET），不写任何状态；不 import
 * globals.css（库样式 @xyflow/react/dist/style.css 除外，其余内联）。
 * 端口口径：一律经 lib/api.ts 的 api()（Bridge 默认端口 ATS_PORT），
 * 组件内不出现端口字面量。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ReactFlow, Background, Controls } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { api } from '../../lib/api';
import { buildLineage, isolatedNodes, selectionDetail, toFlowElements, LINEAGE_KINDS } from './lineage-graph.mjs';

type RequirementIndexEntry = { key: string; uid: string; coverage: string; complete: boolean; gaps: number };
type TraceabilitySummary = { chains: number; checks: { requirementIndex?: RequirementIndexEntry[] } };
type CaseEvidence = { uid: string; file: string; sha256: string | null; subKind: string };
type CaseDetail = {
  testcase: string; level: string | null; declaredStatus: string | null; present: boolean;
  evidence: CaseEvidence[];
};
type RequirementTrace = {
  found: boolean; requirement: string; requirementUid?: string; coverage: string | null;
  complete: boolean; chain: { kind: string; nodes: { uid: string; key: string }[] }[];
  cases: CaseDetail[];
};
type Lineage = ReturnType<typeof buildLineage>;

const KIND_LABEL: Record<string, string> = { requirement: '需求', testcase: '用例', evidence: '证据' };

export default function GraphView({ onRequirementSelect }: {
  onRequirementSelect?: (key: string) => void;
}) {
  const [lineage, setLineage] = useState<Lineage | null>(null);
  const [kinds, setKinds] = useState<string[]>([...LINEAGE_KINDS]);
  const [status, setStatus] = useState('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    setBusy(true); setError('');
    try {
      const summary = await api<TraceabilitySummary>('/api/traceability');
      const index = summary.checks?.requirementIndex;
      if (!Array.isArray(index)) {
        // 旧 Bridge 没有枚举扩展：显式说出来，不猜键、不轮询 FR-001..N。
        throw new Error('Bridge 摘要缺少 requirementIndex 列表（需 ATS-310 扩展后的 /api/traceability）');
      }
      const traces = await Promise.all(index.map(({ key }) =>
        api<RequirementTrace>(`/api/traceability?requirement=${encodeURIComponent(key)}`)));
      setLineage(buildLineage(traces));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const flow = useMemo(
    () => (lineage ? toFlowElements(lineage, { kinds, status, selected }) : { nodes: [], edges: [] }),
    [lineage, kinds, status, selected],
  );
  const isolated = useMemo(() => (lineage ? isolatedNodes(lineage) : []), [lineage]);
  const detail = useMemo(
    () => (lineage && selected ? selectionDetail(lineage, selected) : null),
    [lineage, selected],
  );
  const statuses = useMemo(
    () => (lineage ? [...new Set(lineage.nodes.map((n) => String((n as { status?: string }).status ?? '')))].sort() : []),
    [lineage],
  );

  /** 点击 Requirement 节点：侧栏联动 + 通知集成者。其它类型不选中。 */
  const onNodeClick = useCallback((_event: unknown, node: { data: Record<string, unknown> }) => {
    if (node.data.kind !== 'requirement') return;
    const key = String(node.data.key);
    setSelected(key);
    onRequirementSelect?.(key);
  }, [onRequirementSelect]);

  const toggleKind = (kind: string) => {
    setKinds((ks) => (ks.includes(kind) ? ks.filter((k) => k !== kind) : [...ks, kind]));
  };

  return (
    <section className="graph-view" aria-label="血缘图谱视图">
      <header style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }}>血缘图谱（Requirement → TestCase → Evidence）</h3>
        <button onClick={() => void reload()} disabled={busy}>刷新</button>
        {lineage && (
          <span style={{ fontSize: 12, opacity: 0.8 }}>
            {lineage.nodes.length} 节点 / {lineage.edges.length} 边
          </span>
        )}
      </header>
      {error && <p role="alert" style={{ color: '#b00020' }}>{error}</p>}
      {busy && <p>加载中…</p>}
      {lineage && isolated.length > 0 && (
        <p data-region="graph-isolated-banner" role="status" style={{ color: '#b00020' }}>
          孤立节点（无边）：{isolated.length} 个——
          {isolated.map((n: { key: string }) => n.key).join('、')}
          。它们没有任何关联边，筛选不会把它们从本提示中洗掉。
        </p>
      )}
      <p data-region="graph-kind-filter" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        {LINEAGE_KINDS.map((kind: string) => (
          <label key={kind}>
            <input
              type="checkbox"
              checked={kinds.includes(kind)}
              onChange={() => toggleKind(kind)}
              aria-label={`按类型筛选：${KIND_LABEL[kind]}`}
            />
            {KIND_LABEL[kind]}
          </label>
        ))}
        <label data-region="graph-status-filter">
          状态{' '}
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="按状态筛选">
            <option value="all">全部</option>
            {statuses.map((s: string) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
      </p>
      <div style={{ display: 'flex', gap: 12, alignItems: 'stretch' }}>
        <div style={{ flex: 1, height: 560, border: '1px solid #ccc', borderRadius: 6 }}>
          <ReactFlow
            nodes={flow.nodes}
            edges={flow.edges}
            onNodeClick={onNodeClick}
            fitView
            minZoom={0.1}
            proOptions={{ hideAttribution: true }}
          >
            <Background />
            <Controls />
          </ReactFlow>
        </div>
        <aside data-region="graph-side-panel" style={{ width: 320, overflow: 'auto', maxHeight: 560, border: '1px solid #ccc', borderRadius: 6, padding: 12 }}>
          {!detail && <p style={{ fontSize: 12, opacity: 0.8 }}>点击一个 Requirement 节点，这里显示它的关联用例与 Evidence。</p>}
          {detail && !detail.found && <p>图中没有需求 {detail.requirement}。</p>}
          {detail && detail.found && (
            <>
              <h4 style={{ margin: '0 0 4px' }}>{detail.requirement}</h4>
              <p style={{ fontSize: 12, margin: '0 0 8px' }}>
                覆盖状态：{detail.coverage ?? '未知'} ｜ 证据 {detail.evidenceCount} 份
                {detail.isolated ? ' ｜ ⚠ 孤立节点（无边）' : ''}
              </p>
              {detail.cases.length === 0 && <p style={{ fontSize: 12 }}>该需求没有关联用例。</p>}
              <ul style={{ fontSize: 12, paddingLeft: 16, margin: 0 }}>
                {(detail.cases as { testcase: string; level?: string; declaredStatus?: string; evidence: { file: string; sha256?: string }[] }[]).map((c) => (
                  <li key={c.testcase} style={{ marginBottom: 8 }}>
                    <strong>{c.testcase}</strong>（{c.level ?? '?'} ｜ {c.declaredStatus ?? '未知'}）
                    {c.evidence.length === 0 ? (
                      <div style={{ opacity: 0.7 }}>无 Evidence。</div>
                    ) : (
                      <ul style={{ paddingLeft: 16 }}>
                        {(c.evidence as { file: string; sha256?: string }[]).map((ev) => (
                          <li key={`${c.testcase}:${ev.file}`}>
                            {ev.file}
                            {ev.sha256 ? `（sha256 ${ev.sha256.slice(0, 12)}…）` : ''}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}