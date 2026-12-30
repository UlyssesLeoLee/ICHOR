/**
 * ATS-310 -- static structure assertions on the lineage graph UI.
 *
 * The repository has no node_modules and this lane has no browser, so
 * the React Flow component cannot be compiled or driven here (recorded
 * as a boundary in docs/evidence/ATS-310/README.md). What CAN be asserted
 * without a browser is the STRUCTURE the acceptance depends on -- in the
 * style of the ATS-211/ATS-411 guards: the React Flow wiring, the click
 * linkage, the isolation banner, the filters, the read-only data path
 * and the port discipline.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const src = fs.readFileSync(path.join(root, 'apps', 'studio', 'app', 'components', 'GraphView.tsx'), 'utf8')
  .replace(/\r\n/g, '\n');

test('UI-310-01: the component is a client component delivered as an export (the integrator wires it)', () => {
  assert.ok(src.startsWith("'use client';"), 'the first line is the client directive');
  assert.ok(src.includes('export default function GraphView('), 'the default export is the component');
  assert.ok(src.includes('onRequirementSelect?: (key: string) => void;'), 'the linkage callback is an optional prop');
});

test('UI-310-02: the renderer is React Flow v12 with its own stylesheet (not globals.css)', () => {
  assert.ok(src.includes("import { ReactFlow, Background, Controls } from '@xyflow/react';"));
  assert.ok(src.includes("import '@xyflow/react/dist/style.css';"), 'the library stylesheet is imported');
  assert.equal(/import\s+['"][^'"]*globals\.css/.test(src), false, 'globals.css is never imported');
  assert.ok(src.includes('<ReactFlow'), 'the flow is rendered');
  assert.ok(src.includes('nodes={flow.nodes}') && src.includes('edges={flow.edges}'));
});

test('UI-310-03: the data path is the EXISTING read-only endpoint, through the shared api()', () => {
  assert.ok(src.includes("import { api } from '../../lib/api';"));
  assert.ok(src.includes("api<TraceabilitySummary>('/api/traceability')"), 'the summary is fetched');
  assert.ok(src.includes('api<RequirementTrace>(`/api/traceability?requirement=${encodeURIComponent(key)}`)'),
    'every requirement is walked down through the existing endpoint');
  assert.ok(src.includes('summary.checks?.requirementIndex'), 'the enumeration is the additive checks field');
  assert.ok(src.includes('Bridge 摘要缺少 requirementIndex 列表'), 'an old Bridge is reported, not guessed around');
});

test('UI-310-04: the projection is the measured pure module, not logic re-invented in the TSX', () => {
  assert.ok(src.includes("import { buildLineage, isolatedNodes, selectionDetail, toFlowElements, LINEAGE_KINDS } from './lineage-graph.mjs';"));
  assert.ok(src.includes('setLineage(buildLineage(traces))'));
  assert.ok(src.includes('toFlowElements(lineage, { kinds, status, selected })'));
  // The TSX never builds nodes/edges itself.
  assert.equal(/source:\s*['"]trc_/.test(src), false);
});

test('UI-310-05: clicking a Requirement selects it, shows the side panel and notifies the integrator', () => {
  assert.ok(src.includes('onNodeClick={onNodeClick}'));
  assert.ok(src.includes("if (node.data.kind !== 'requirement') return;"), 'only Requirement nodes select');
  assert.ok(src.includes('setSelected(key);'));
  assert.ok(src.includes('onRequirementSelect?.(key);'), 'the integrator callback fires');
  assert.ok(src.includes('data-region="graph-side-panel"'));
  assert.ok(/detail\.cases(?:\s+as\s+[^\n]*?)?\.map\(/.test(src), 'the panel lists the cases');
  assert.ok(/c\.evidence(?:\s+as\s+[^\n]*?)?\.map\(/.test(src), 'the panel lists the Evidence');
  assert.ok(src.includes('无 Evidence。'), 'a case without evidence says so');
});

test('UI-310-06: the isolation banner is explicit and computed on the FULL graph', () => {
  assert.ok(src.includes('data-region="graph-isolated-banner"'));
  assert.ok(src.includes('孤立节点（无边）：{isolated.length} 个'));
  assert.ok(src.includes('isolatedNodes(lineage)'), 'isolation reads the full lineage, not the filtered flow');
  assert.ok(src.includes('筛选不会把它们从本提示中洗掉'), 'the banner states the filter cannot wash it out');
  assert.ok(src.includes('⚠ 孤立节点（无边）'), 'the side panel badges an isolated selection too');
});

test('UI-310-07: the filters exist -- kind checkboxes and a status select over the real statuses', () => {
  assert.ok(src.includes('data-region="graph-kind-filter"'));
  assert.ok(src.includes('data-region="graph-status-filter"'));
  assert.ok(src.includes('type="checkbox"'));
  assert.ok(src.includes('onChange={() => toggleKind(kind)}'));
  assert.ok(/new Set\(lineage\.nodes\.map\(/.test(src),
    'the status options are the statuses the data actually has');
  assert.ok(src.includes('<option value="all">全部</option>'));
});

test('UI-310-08: the component is READ-ONLY -- every request is a GET through api()', () => {
  assert.equal(/'POST'|'PUT'|'DELETE'|'PATCH'/.test(src), false, 'no write method appears anywhere');
  assert.equal(/fetch\(/.test(src), false, 'no raw fetch bypassing the shared api()');
});

test('UI-310-09: the port discipline -- no port literal, no page.tsx dependency', () => {
  assert.equal(/:\d{4}\b/.test(src), false, 'no port literal in the component');
  assert.equal(src.includes("from './page'"), false);
  assert.ok(src.includes('样式全部内联') || src.includes('其余内联'), 'the boundary is documented in the header');
});