/**
 * ATS-310 -- the LINEAGE GRAPH transform: trace answers -> nodes/edges.
 *
 * THE GRAPH IS A PROJECTION OF THE DATA, NOT A SECOND COPY OF IT.
 * ----------------------------------------------------------------
 * The server's `/api/traceability?requirement=KEY` answer already carries
 * every fact the lineage view needs: the requirement, its test cases, and
 * the evidence joined to each case THROUGH the runs that executed it.
 * This module only PROJECTS those answers onto the three kinds the
 * acceptance criterion names -- Requirement -> TestCase -> Evidence --
 * and computes the view facts (isolation, filters, selection, layout).
 *
 * It is deliberately ZERO-DEPENDENCY: no React, no @xyflow, no node:fs.
 * `node --test` loads it directly, so every rule below is measured, not
 * just asserted about a TSX file that cannot be compiled in this lane.
 * `GraphView.tsx` is the renderer; this module is the truth it renders.
 *
 * THE RULES
 * ---------
 *   * Nodes and edges are DEDUPLICATED by uid: a case shared by two
 *     requirements is ONE node with two `covers` edges; a transcript that
 *     verified several cases is ONE evidence node.
 *   * A `found:false` trace is SKIPPED, never invented into a node.
 *   * ISOLATION IS A FACT OF THE FULL GRAPH: a node with no incident edge
 *     is isolated, and the answer is computed BEFORE any filter -- a
 *     filter must not be able to wash an isolated node out of the report.
 *   * An edge survives a filter only when BOTH endpoints survive: the
 *     filtered view never shows a dangling edge.
 *   * The layout is DETERMINISTIC: columns by kind, rows by sorted key.
 *     The same data produces the same picture, so two sessions can be
 *     compared by eye.
 */

/** The three kinds of the acceptance criterion, in chain order. */
export const LINEAGE_KINDS = Object.freeze(['requirement', 'testcase', 'evidence']);

/** The column of each kind in the deterministic layout. */
export const KIND_X = Object.freeze({ requirement: 0, testcase: 360, evidence: 720 });

/** The row pitch of the deterministic layout. */
export const ROW_PITCH = 80;

/**
 * Projects trace answers (`traceRequirement()` over HTTP) onto the
 * three-kind lineage graph.
 *
 * @param {object[]} traces the `?requirement=KEY` answers
 * @returns {{nodes:object[], edges:object[], traces:Map<string,object>}}
 */
export function buildLineage(traces) {
  const nodes = new Map();
  const edges = new Map();
  const kept = new Map();

  const addNode = (id, kind, key, status, data = {}) => {
    if (!nodes.has(id)) nodes.set(id, { id, kind, key, status, ...data });
    return nodes.get(id);
  };
  const addEdge = (source, target, kind) => {
    const id = `${source}->${target}:${kind}`;
    if (!edges.has(id)) edges.set(id, { id, source, target, kind });
    return edges.get(id);
  };

  for (const t of traces ?? []) {
    if (!t || t.found === false) continue; // a missing chain is not a node
    kept.set(t.requirement, t);
    const reqId = t.requirementUid ?? `requirement:${t.requirement}`;
    addNode(reqId, 'requirement', t.requirement, t.coverage ?? 'unknown', {
      title: t.requirement,
      complete: t.complete === true,
    });

    // The case uids come from the chain's testcase hop (the case detail
    // itself is keyed by the catalogue id).
    const caseHop = (t.chain ?? []).find((h) => h.kind === 'testcase');
    const uidByKey = new Map((caseHop?.nodes ?? []).map((n) => [n.key, n.uid]));

    for (const c of t.cases ?? []) {
      const caseId = uidByKey.get(c.testcase) ?? `testcase:${c.testcase}`;
      addNode(caseId, 'testcase', c.testcase, c.declaredStatus ?? 'UNKNOWN', {
        level: c.level ?? null,
        present: c.present !== false,
      });
      addEdge(reqId, caseId, 'covers');
      for (const ev of c.evidence ?? []) {
        addNode(ev.uid, 'evidence', ev.file ?? ev.uid, 'archived', {
          sha256: ev.sha256 ?? null,
          subKind: ev.subKind ?? 'artifact',
        });
        addEdge(caseId, ev.uid, 'verified-by');
      }
    }
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()], traces: kept };
}

/**
 * The ISOLATED nodes: degree zero on the FULL graph. A requirement with
 * no test case is the typical fact; the answer names the nodes so the UI
 * can say so explicitly instead of letting the layout hide them.
 */
export function isolatedNodes(lineage) {
  const linked = new Set();
  for (const e of lineage.edges) {
    linked.add(e.source);
    linked.add(e.target);
  }
  return lineage.nodes.filter((n) => !linked.has(n.id));
}

/**
 * The filter: keep nodes whose kind is in `kinds` AND whose status matches
 * (`'all'` matches every status). An edge survives only when BOTH ends
 * survive -- the filtered view has no dangling edge.
 *
 * @param {object} lineage the full graph
 * @param {{kinds?:string[], status?:string}} filters
 */
export function applyFilters(lineage, { kinds = LINEAGE_KINDS, status = 'all' } = {}) {
  const kindSet = new Set(kinds);
  const keptNodes = lineage.nodes.filter((n) => {
    const kindOk = kindSet.has(n.kind);
    const statusOk = status === 'all' || n.status === status;
    return kindOk && statusOk;
  });
  const keptIds = new Set(keptNodes.map((n) => n.id));
  const keptEdges = lineage.edges.filter((e) => keptIds.has(e.source) && keptIds.has(e.target));
  return { nodes: keptNodes, edges: keptEdges };
}

/**
 * The SELECTION detail of one requirement: its cases and their evidence,
 * from the trace the graph was built from. This is what the side panel
 * renders when a Requirement node is clicked.
 */
export function selectionDetail(lineage, requirementKey) {
  const t = lineage.traces.get(requirementKey);
  if (!t) {
    return { found: false, requirement: requirementKey, cases: [], evidenceCount: 0, isolated: false };
  }
  const cases = (t.cases ?? []).map((c) => ({
    testcase: c.testcase,
    level: c.level ?? null,
    declaredStatus: c.declaredStatus ?? null,
    present: c.present !== false,
    evidence: (c.evidence ?? []).map((ev) => ({ file: ev.file, sha256: ev.sha256 ?? null, subKind: ev.subKind ?? 'artifact' })),
  }));
  const evidenceCount = cases.reduce((n, c) => n + c.evidence.length, 0);
  const isolated = isolatedNodes(lineage).some((n) => n.kind === 'requirement' && n.key === requirementKey);
  return {
    found: true,
    requirement: requirementKey,
    coverage: t.coverage ?? null,
    cases,
    evidenceCount,
    isolated,
  };
}

/**
 * The React Flow elements: filtered nodes with the deterministic layout,
 * the isolation badge (computed on the FULL graph), and the selection
 * highlight. Pure data -- the component hands it to <ReactFlow> as is.
 *
 * @param {object} lineage the full graph
 * @param {{kinds?:string[], status?:string, selected?:string|null}} view
 */
export function toFlowElements(lineage, { kinds = LINEAGE_KINDS, status = 'all', selected = null } = {}) {
  const isolatedIds = new Set(isolatedNodes(lineage).map((n) => n.id));
  const { nodes, edges } = applyFilters(lineage, { kinds, status });

  const byKind = new Map(LINEAGE_KINDS.map((k) => [k, []]));
  for (const n of nodes) byKind.get(n.kind)?.push(n);
  const flowNodes = [];
  for (const kind of LINEAGE_KINDS) {
    const column = [...(byKind.get(kind) ?? [])].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    column.forEach((n, i) => {
      const isIsolated = isolatedIds.has(n.id);
      const isSelected = selected !== null && n.kind === 'requirement' && n.key === selected;
      flowNodes.push({
        id: n.id,
        type: 'default',
        position: { x: KIND_X[kind], y: i * ROW_PITCH },
        sourcePosition: 'right',
        targetPosition: 'left',
        data: {
          label: `${isIsolated ? '⚠ 孤立 ' : ''}${n.key}`,
          kind: n.kind,
          key: n.key,
          status: n.status,
          isolated: isIsolated,
        },
        style: {
          border: isSelected ? '2px solid #0969da' : isIsolated ? '2px dashed #b00020' : '1px solid #8c959f',
          background: isSelected ? '#ddf4ff' : '#ffffff',
          borderRadius: 6,
          padding: 6,
          fontSize: 12,
          width: 300,
        },
      });
    });
  }

  const selectedNode = flowNodes.find((n) => n.data.kind === 'requirement' && n.data.key === selected);
  const flowEdges = edges.map((e) => {
    const touchesSelection = selectedNode && (e.source === selectedNode.id || e.target === selectedNode.id);
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.kind,
      style: { stroke: touchesSelection ? '#0969da' : '#8c959f', strokeWidth: touchesSelection ? 2 : 1 },
    };
  });

  return { nodes: flowNodes, edges: flowEdges };
}