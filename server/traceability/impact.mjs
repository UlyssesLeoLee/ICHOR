/**
 * ATS-309 -- INCREMENTAL RELATION VALIDATION and CHANGE IMPACT ASSESSMENT.
 *
 * WHAT THIS PROBLEM IS
 * ---------------------
 * ATS-307 built the traceability graph (Requirement -> Design -> TestCase
 * -> Script -> Run -> Evidence) and ATS-308 imported the design materials
 * READ-ONLY. Neither answers the two questions a change asks:
 *
 *   1. DID THIS CHANGE BREAK THE GRAPH? Deleting a TestCase node leaves
 *      the `covers` edges that named it dangling; a hand-written edge can
 *      introduce a cycle or a duplicate. A full REBUILD would silently
 *      repair all of that (the builder dedupes and only links what
 *      exists), so the defect would never be reported. The validation
 *      therefore runs on the CHANGED DATA, not on a rebuilt graph.
 *
 *   2. WHICH TESTS MUST BE RE-REVIEWED? When a requirement's content
 *      changes (its RTM row's title / status / design anchors / test
 *      list -- the `contentHash`), the impacted set is what the edges
 *      reach: the test cases, their scripts, their runs, their evidence.
 *      Each impacted test case is marked `review-required` -- a STATUS
 *      FIELD in the answer. Nothing is written: not the graph, not the
 *      state, not the test code. Clearing the mark is a human review
 *      action and belongs to a different ticket.
 *
 * THE RULES THIS MODULE FOLLOWS
 * ------------------------------
 *   * NOTHING IS SILENTLY REPAIRED. `remove-node` does not cascade-delete
 *     the edges (the dangling edge is exactly what the validation must
 *     catch); `add-edge` to a missing node still creates the edge, so the
 *     validation reports it. A tool that repairs silently is a tool that
 *     lies (the ATS-308 discipline).
 *   * THE IMPACT SET IS WALKED, NOT GUESSED. The `covers` edge carries
 *     the RTM row's requirement binding (ATS-307), so a SHARED design
 *     anchor never pulls another requirement's tests into the set.
 *   * "UNCHANGED" IS AN ANSWER. When the caller's content hash equals the
 *     node's, the answer is `changed:false` with an EMPTY impact set --
 *     no change, no re-review.
 *   * EVERY FUNCTION IS PURE except the handler's graph read. The same
 *     inputs always produce the same answer.
 */
import {
  EDGE_TYPE, NODE_KIND, PROVENANCE, TRACEABILITY_GRAPH_VERSION,
  edgeUid, makeEdge, makeNode, nodeUid,
} from './model.mjs';
import { buildGraph, findCycles } from './builder.mjs';
import { indexGraph } from './query.mjs';

/**
 * The change operations. A CLOSED vocabulary: an unknown op is a coded
 * refusal, never a silent no-op.
 */
export const CHANGE_OP = Object.freeze({
  ADD_NODE: 'add-node',
  REMOVE_NODE: 'remove-node',
  UPDATE_NODE: 'update-node',
  ADD_EDGE: 'add-edge',
  REMOVE_EDGE: 'remove-edge',
});

/**
 * The kinds of problem the incremental validation reports. Each one is a
 * structural fact about the AFTER graph, with the ids involved.
 */
export const IMPACT_ISSUE = Object.freeze({
  /** An edge whose endpoint node is not in the graph. */
  DANGLING_REFERENCE: 'dangling-reference',
  /** A directed cycle. */
  CYCLE: 'cycle',
  /** The same (from, to, type) triple appears more than once. */
  DUPLICATE_EDGE: 'duplicate-edge',
  /** The graph schema version, or an edge's declared endpoint hash, does not match. */
  VERSION_MISMATCH: 'version-mismatch',
});

/**
 * The review status of an impacted test case. A STATUS, not a mutation:
 * the assessment never touches the test code or the catalogue.
 */
export const REVIEW_STATUS = Object.freeze({
  REVIEW_REQUIRED: 'review-required',
});

const KINDS = new Set(Object.values(NODE_KIND));
const EDGE_TYPES = new Set(Object.values(EDGE_TYPE));

/** A coded client error: the handler maps the code to 400, never the prose. */
function coded(code) {
  const e = new Error(code);
  e.code = code;
  return e;
}

/** Canonical JSON: object keys sorted, so field order never changes a hash. */
function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
}

/* ------------------------------------------------------------------ */
/* Applying a change list                                              */
/* ------------------------------------------------------------------ */

/**
 * Applies a change list to a graph and returns the NEW graph. The input
 * graph is never modified (nodes and edges are copied).
 *
 * `chains` is carried over unchanged -- it is the builder's derived view
 * and is NOT recomputed here; the impact assessment walks nodes/edges
 * only, so a stale `chains` cannot mislead it. `checks` is set to `null`:
 * the builder's checks describe the graph AS BUILT, and re-quoting them
 * over changed data would be a false claim. Run `validateIncrement()`
 * for the checks that hold on the changed graph.
 *
 * @param {object} graph the graph to change (not modified)
 * @param {object[]} changes the operations (see CHANGE_OP)
 */
export function applyChanges(graph, changes) {
  if (!Array.isArray(changes)) throw coded('IMPACT_CHANGES_REQUIRED');
  const nodes = graph.nodes.map((n) => ({ ...n }));
  const edges = graph.edges.map((e) => ({ ...e }));
  const byUid = new Map(nodes.map((n) => [n.uid, n]));

  const resolve = (ref, what) => {
    if (!ref || typeof ref.kind !== 'string' || typeof ref.key !== 'string') {
      throw coded(`IMPACT_${what}_REQUIRED`);
    }
    if (!KINDS.has(ref.kind)) throw coded('IMPACT_UNKNOWN_KIND');
    return nodeUid(ref.kind, String(ref.key));
  };

  for (const change of changes) {
    const op = change?.op;
    switch (op) {
      case CHANGE_OP.ADD_NODE: {
        const uid = resolve(change, 'NODE');
        if (byUid.has(uid)) throw coded('IMPACT_NODE_EXISTS');
        const node = makeNode(change.kind, change.key, change.data ?? {});
        nodes.push(node);
        byUid.set(uid, node);
        break;
      }
      case CHANGE_OP.REMOVE_NODE: {
        const uid = resolve(change, 'NODE');
        const at = nodes.findIndex((n) => n.uid === uid);
        if (at < 0) throw coded('IMPACT_NODE_NOT_FOUND');
        // NO cascade: the edges that named this node stay, and the
        // validation reports them as dangling references.
        nodes.splice(at, 1);
        byUid.delete(uid);
        break;
      }
      case CHANGE_OP.UPDATE_NODE: {
        const uid = resolve(change, 'NODE');
        const node = byUid.get(uid);
        if (!node) throw coded('IMPACT_NODE_NOT_FOUND');
        const { kind: _k, uid: _u, key: _key, ...data } = change.data ?? {};
        Object.assign(node, data);
        break;
      }
      case CHANGE_OP.ADD_EDGE: {
        if (!EDGE_TYPES.has(change.type)) throw coded('IMPACT_UNKNOWN_EDGE_TYPE');
        const fromUid = resolve(change.from, 'EDGE_FROM');
        const toUid = resolve(change.to, 'EDGE_TO');
        // NO dedupe and NO existence check: a duplicate or a dangling
        // edge is a fact the validation must be able to report.
        const edge = {
          uid: edgeUid(fromUid, toUid, change.type),
          from: fromUid,
          to: toUid,
          type: change.type,
          provenance: change.provenance ?? PROVENANCE.CATALOG,
          ...(change.data ?? {}),
        };
        edges.push(edge);
        break;
      }
      case CHANGE_OP.REMOVE_EDGE: {
        if (!EDGE_TYPES.has(change.type)) throw coded('IMPACT_UNKNOWN_EDGE_TYPE');
        const fromUid = resolve(change.from, 'EDGE_FROM');
        const toUid = resolve(change.to, 'EDGE_TO');
        const before = edges.length;
        for (let i = edges.length - 1; i >= 0; i--) {
          const e = edges[i];
          if (e.from === fromUid && e.to === toUid && e.type === change.type) edges.splice(i, 1);
        }
        if (edges.length === before) throw coded('IMPACT_EDGE_NOT_FOUND');
        break;
      }
      default:
        throw coded('IMPACT_UNKNOWN_OP');
    }
  }

  return { ...graph, nodes, edges, checks: null };
}

/* ------------------------------------------------------------------ */
/* The delta                                                           */
/* ------------------------------------------------------------------ */

/**
 * The difference between two graphs, by uid. `modified` means the same
 * uid with different canonical content -- never a position change.
 *
 * Edges are compared by MULTIPLICITY, not only by uid: a duplicate edge
 * has the SAME uid as the edge it duplicates (the uid is a function of
 * the triple), so a uid-set diff would call the duplication "no change".
 * A uid whose count grew is an added edge; a uid whose count shrank is a
 * removed one.
 */
export function diffGraphs(before, after) {
  const bn = new Map(before.nodes.map((n) => [n.uid, n]));
  const an = new Map(after.nodes.map((n) => [n.uid, n]));
  const countOf = (edges) => {
    const m = new Map();
    for (const e of edges) m.set(e.uid, (m.get(e.uid) ?? 0) + 1);
    return m;
  };
  const be = countOf(before.edges);
  const ae = countOf(after.edges);
  const addedNodes = [];
  const removedNodes = [];
  const modifiedNodes = [];
  for (const [uid, n] of an) {
    if (!bn.has(uid)) addedNodes.push(uid);
    else if (canonical(bn.get(uid)) !== canonical(n)) modifiedNodes.push(uid);
  }
  for (const uid of bn.keys()) if (!an.has(uid)) removedNodes.push(uid);
  const addedEdges = [];
  const removedEdges = [];
  for (const [uid, count] of ae) if (count > (be.get(uid) ?? 0)) addedEdges.push(uid);
  for (const [uid, count] of be) if (count > (ae.get(uid) ?? 0)) removedEdges.push(uid);
  return {
    addedNodes: addedNodes.sort(),
    removedNodes: removedNodes.sort(),
    modifiedNodes: modifiedNodes.sort(),
    addedEdges: addedEdges.sort(),
    removedEdges: removedEdges.sort(),
  };
}

/* ------------------------------------------------------------------ */
/* The incremental validation                                          */
/* ------------------------------------------------------------------ */

/**
 * Validates the AFTER graph and reports every structural problem, with
 * the delta that produced it.
 *
 * The checks run on the WHOLE after graph, not only on the changed part:
 * a pre-existing defect is still a defect. Each issue carries
 * `introduced` -- whether this delta touched the ids involved -- so a
 * reader can tell "this change broke it" from "it was already broken".
 * `ok` answers for ALL issues, not only the introduced ones.
 *
 * @param {object} before the graph before the change
 * @param {object} after the graph after the change
 * @returns {{ok:boolean, issues:object[], delta:object, summary:object}}
 */
export function validateIncrement(before, after) {
  const delta = diffGraphs(before, after);
  const nodes = new Map(after.nodes.map((n) => [n.uid, n]));
  const edges = new Map();
  for (const e of after.edges) edges.set(e.uid, e);

  // The uids this delta touched: an issue involving one of them was
  // INTRODUCED (or at least re-touched) by this change.
  const touched = new Set([
    ...delta.addedNodes, ...delta.removedNodes, ...delta.modifiedNodes,
    ...delta.addedEdges, ...delta.removedEdges,
  ]);
  for (const uid of [...delta.addedEdges, ...delta.removedEdges]) {
    const e = edges.get(uid) ?? before.edges.find((x) => x.uid === uid);
    if (e) { touched.add(e.from); touched.add(e.to); }
  }

  const issues = [];

  /* --- dangling references ------------------------------------------ */
  for (const e of after.edges) {
    if (!nodes.has(e.from) || !nodes.has(e.to)) {
      const missing = [e.from, e.to].filter((u) => !nodes.has(u));
      issues.push({
        kind: IMPACT_ISSUE.DANGLING_REFERENCE,
        edge: e.uid,
        from: e.from,
        to: e.to,
        type: e.type,
        missing,
        introduced: touched.has(e.uid) || missing.some((u) => touched.has(u)),
        detail: `the edge ${e.uid} (${e.type}) names a node the graph does not have`,
      });
    }
  }

  /* --- duplicate edges ---------------------------------------------- */
  const byTriple = new Map();
  for (const e of after.edges) {
    const key = `${e.from}\u0000${e.to}\u0000${e.type}`;
    if (!byTriple.has(key)) byTriple.set(key, []);
    byTriple.get(key).push(e);
  }
  for (const group of byTriple.values()) {
    if (group.length > 1) {
      issues.push({
        kind: IMPACT_ISSUE.DUPLICATE_EDGE,
        from: group[0].from,
        to: group[0].to,
        type: group[0].type,
        edges: group.map((e) => e.uid),
        count: group.length,
        introduced: group.some((e) => touched.has(e.uid)),
        detail: `the edge (${group[0].type}) between the same nodes appears ${group.length} times`,
      });
    }
  }

  /* --- cycles --------------------------------------------------------- */
  const cycles = findCycles(nodes, edges);
  for (const cycle of cycles) {
    issues.push({
      kind: IMPACT_ISSUE.CYCLE,
      nodes: cycle,
      introduced: cycle.some((u) => touched.has(u)),
      detail: cycle.join(' -> '),
    });
  }

  /* --- version mismatches --------------------------------------------- */
  if (after.version !== TRACEABILITY_GRAPH_VERSION) {
    issues.push({
      kind: IMPACT_ISSUE.VERSION_MISMATCH,
      scope: 'graph',
      expected: TRACEABILITY_GRAPH_VERSION,
      actual: after.version ?? null,
      introduced: before.version !== after.version,
      detail: `the graph schema version is ${after.version}, this module reads version ${TRACEABILITY_GRAPH_VERSION}`,
    });
  }
  for (const e of after.edges) {
    for (const [hashField, endpoint] of [['fromHash', e.from], ['toHash', e.to]]) {
      if (typeof e[hashField] !== 'string' || !e[hashField]) continue;
      const node = nodes.get(endpoint);
      if (!node) continue; // already reported as a dangling reference
      const actual = node.contentHash ?? null;
      if (actual !== e[hashField]) {
        issues.push({
          kind: IMPACT_ISSUE.VERSION_MISMATCH,
          scope: 'edge-endpoint',
          edge: e.uid,
          endpoint,
          field: hashField,
          declared: e[hashField],
          expected: actual,
          introduced: touched.has(e.uid) || touched.has(endpoint),
          detail: actual === null
            ? `the edge declares ${hashField} but the endpoint carries no content hash`
            : `the edge declares ${hashField} ${e[hashField].slice(0, 12)}... but the endpoint's content is ${actual.slice(0, 12)}...`,
        });
      }
    }
  }

  issues.sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1
    : (a.edge ?? a.detail ?? '') < (b.edge ?? b.detail ?? '') ? -1 : 1));
  const byKind = {};
  for (const i of issues) byKind[i.kind] = (byKind[i.kind] ?? 0) + 1;
  return {
    ok: issues.length === 0,
    issues,
    delta,
    summary: {
      issues: issues.length,
      introduced: issues.filter((i) => i.introduced).length,
      byKind,
    },
  };
}

/* ------------------------------------------------------------------ */
/* The impact assessment                                               */
/* ------------------------------------------------------------------ */

const requirementNodeOf = (view, key) =>
  [...view.nodes.values()].find((n) => n.kind === NODE_KIND.REQUIREMENT && n.key === key) ?? null;

/**
 * The edges of ONE requirement's chain, walked forward. The `covers`
 * edge's requirement binding is the precision: a shared design anchor
 * never over-reaches into another RTM row. An unbound `covers` edge (the
 * RTM's ghost test) counts only when the design belongs to this
 * requirement alone.
 */
function chainOf(view, reqNode) {
  const designEdges = (view.out.get(reqNode.uid) ?? []).filter((e) => e.type === EDGE_TYPE.DESIGNS);
  const designs = designEdges.map((e) => view.nodes.get(e.to)).filter(Boolean);
  const coversEdges = [];
  for (const d of designs) {
    const parents = (view.inc.get(d.uid) ?? []).filter((e) => e.type === EDGE_TYPE.DESIGNS);
    const soleOwner = parents.length === 1 && parents[0].from === reqNode.uid;
    for (const e of (view.out.get(d.uid) ?? []).filter((x) => x.type === EDGE_TYPE.COVERS)) {
      if (e.requirement ? e.requirement === reqNode.uid : soleOwner) coversEdges.push(e);
    }
  }
  const cases = [];
  const seen = new Set();
  for (const e of coversEdges) {
    if (seen.has(e.to)) continue;
    seen.add(e.to);
    const node = view.nodes.get(e.to);
    if (node) cases.push(node);
  }
  const edgeUids = new Set([
    ...designEdges.map((e) => e.uid),
    ...coversEdges.map((e) => e.uid),
  ]);
  const nodeUids = new Set([reqNode.uid, ...designs.map((d) => d.uid), ...cases.map((c) => c.uid)]);
  for (const c of cases) {
    for (const e of (view.out.get(c.uid) ?? [])) {
      if (e.type === EDGE_TYPE.IMPLEMENTS || e.type === EDGE_TYPE.ATTEMPTED) {
        edgeUids.add(e.uid);
        nodeUids.add(e.to);
        if (e.type === EDGE_TYPE.ATTEMPTED) {
          for (const a of (view.out.get(e.to) ?? []).filter((x) => x.type === EDGE_TYPE.ARCHIVED)) {
            edgeUids.add(a.uid);
            nodeUids.add(a.to);
          }
        }
      }
    }
  }
  return { designs, cases, edgeUids, nodeUids };
}

/**
 * The impact of ONE requirement's change, walked along the edges.
 *
 * `hash` is the content hash the CALLER holds. Equal to the node's ->
 * `changed:false`, empty set. Absent -> conservatively treated as
 * changed. Different -> changed.
 *
 * Every impacted test case carries `reviewStatus:'review-required'` and
 * the reasons. Scripts, runs and evidence are listed (they are impacted
 * too) but the MARK is on the test cases: the re-review's object is the
 * test. Nothing is written anywhere.
 *
 * @param {object} view the indexed graph
 * @param {{requirement:string, hash?:string, reason?:string}} selector
 */
export function assessImpact(view, { requirement, hash = undefined, reason = undefined }) {
  const empty = {
    requirement,
    testcases: [], scripts: [], runs: [], evidence: [], notes: [],
    summary: { testcases: 0, scripts: 0, runs: 0, evidence: 0, reviewRequired: 0 },
  };
  const reqNode = requirementNodeOf(view, requirement);
  if (!reqNode) {
    return {
      found: false,
      changed: null,
      reason: `the traceability graph has no requirement ${requirement}`,
      ...empty,
    };
  }

  let changed;
  let why;
  if (hash === undefined || hash === null) {
    changed = true;
    why = 'content-hash-not-provided';
  } else if (hash === reqNode.contentHash) {
    changed = false;
    why = 'content-unchanged';
  } else {
    changed = true;
    why = 'content-changed';
  }
  if (reason) why = reason;

  const base = {
    found: true,
    requirement,
    requirementUid: reqNode.uid,
    contentHash: reqNode.contentHash ?? null,
    changed,
    reason: why,
  };
  if (!changed) return { ...base, ...empty };

  const { designs, cases } = chainOf(view, reqNode);
  const scripts = new Map();
  const runs = new Map();
  const evidence = new Map();
  const notes = [];
  const testcases = [];
  for (const c of cases) {
    const impl = (view.out.get(c.uid) ?? []).filter((e) => e.type === EDGE_TYPE.IMPLEMENTS);
    const att = (view.out.get(c.uid) ?? []).filter((e) => e.type === EDGE_TYPE.ATTEMPTED);
    for (const e of impl) {
      const n = view.nodes.get(e.to);
      if (n) scripts.set(n.uid, { uid: n.uid, file: n.key, present: n.present !== false });
    }
    for (const e of att) {
      const n = view.nodes.get(e.to);
      if (!n) continue;
      runs.set(n.uid, { uid: n.uid, key: n.key, status: n.status ?? null, gitCommit: n.gitCommit ?? null });
      for (const a of (view.out.get(n.uid) ?? []).filter((x) => x.type === EDGE_TYPE.ARCHIVED)) {
        const ev = view.nodes.get(a.to);
        if (ev) evidence.set(ev.uid, { uid: ev.uid, file: ev.file ?? ev.key, sha256: ev.sha256 ?? null });
      }
    }
    if (!impl.length) notes.push(`the testcase ${c.key} has no script -- the chain is broken at the script hop`);
    if (!att.length) notes.push(`the testcase ${c.key} was never executed -- the chain is broken at the run hop`);
    testcases.push({
      uid: c.uid,
      key: c.key,
      title: c.title ?? null,
      level: c.level ?? null,
      present: c.present !== false,
      reviewStatus: REVIEW_STATUS.REVIEW_REQUIRED,
      reasons: [why],
    });
  }
  if (!designs.length) notes.push('the requirement names no design anchor');
  if (!cases.length) notes.push('the requirement has no linked test case');

  const byKey = (a, b) => (a.key ?? a.file ?? '') < (b.key ?? b.file ?? '') ? -1 : 1;
  const scriptList = [...scripts.values()].sort(byKey);
  const runList = [...runs.values()].sort(byKey);
  const evidenceList = [...evidence.values()].sort(byKey);
  testcases.sort(byKey);
  return {
    ...base,
    testcases,
    scripts: scriptList,
    runs: runList,
    evidence: evidenceList,
    notes,
    summary: {
      testcases: testcases.length,
      scripts: scriptList.length,
      runs: runList.length,
      evidence: evidenceList.length,
      reviewRequired: testcases.length,
    },
  };
}

/**
 * The impact of a CHANGE SET on one requirement.
 *
 * The change is classified by fact:
 *   requirement-added / requirement-removed / content-changed /
 *   links-changed / content-and-links-changed / unchanged.
 *
 * A REMOVED requirement is assessed on the BEFORE graph: the tests it
 * used to reach are exactly the ones that most need re-review. The
 * answer also carries the incremental validation of the same change, so
 * one call answers both questions the ticket asks.
 *
 * @param {{before:object, after:object, requirement:string, hash?:string}} args
 */
export function assessChanges({ before, after, requirement, hash = undefined }) {
  const beforeView = indexGraph(before);
  const afterView = indexGraph(after);
  const bn = requirementNodeOf(beforeView, requirement);
  const an = requirementNodeOf(afterView, requirement);
  if (!bn && !an) {
    return {
      found: false,
      changed: null,
      reason: `neither graph has the requirement ${requirement}`,
      requirement,
      testcases: [], scripts: [], runs: [], evidence: [], notes: [],
      summary: { testcases: 0, scripts: 0, runs: 0, evidence: 0, reviewRequired: 0 },
      validation: validateIncrement(before, after),
    };
  }
  const validation = validateIncrement(before, after);
  const delta = validation.delta;

  if (bn && !an) {
    return { ...assessImpact(beforeView, { requirement, reason: 'requirement-removed' }), validation };
  }
  if (!bn && an) {
    return { ...assessImpact(afterView, { requirement, reason: 'requirement-added' }), validation };
  }

  const contentChanged = hash !== undefined && hash !== null
    ? hash !== an.contentHash
    : bn.contentHash !== an.contentHash;
  const chainBefore = chainOf(beforeView, bn);
  const chainAfter = chainOf(afterView, an);
  const changedEdge = [...delta.addedEdges, ...delta.removedEdges]
    .some((uid) => chainBefore.edgeUids.has(uid) || chainAfter.edgeUids.has(uid));
  const removedChainNode = delta.removedNodes
    .some((uid) => chainBefore.nodeUids.has(uid) || chainAfter.nodeUids.has(uid));
  const linksChanged = changedEdge || removedChainNode;

  if (!contentChanged && !linksChanged) {
    // Neither the content nor the links moved: no re-review. The empty
    // set is built explicitly so a node without a content hash cannot
    // fall into the "hash not provided" branch and be marked anyway.
    return {
      found: true,
      requirement,
      requirementUid: an.uid,
      contentHash: an.contentHash ?? null,
      changed: false,
      reason: 'unchanged',
      testcases: [], scripts: [], runs: [], evidence: [], notes: [],
      summary: { testcases: 0, scripts: 0, runs: 0, evidence: 0, reviewRequired: 0 },
      validation,
    };
  }
  const reason = contentChanged && linksChanged ? 'content-and-links-changed'
    : contentChanged ? 'content-changed' : 'links-changed';
  return { ...assessImpact(afterView, { requirement, reason }), validation };
}

/* ------------------------------------------------------------------ */
/* The HTTP handler                                                    */
/* ------------------------------------------------------------------ */

const CLIENT_CODES = new Set([
  'INVALID_REQUEST_BODY',
  'REQUIREMENT_REQUIRED',
  'IMPACT_CHANGES_REQUIRED',
  'IMPACT_BODY_TOO_LARGE',
  'IMPACT_UNKNOWN_OP',
  'IMPACT_UNKNOWN_KIND',
  'IMPACT_UNKNOWN_EDGE_TYPE',
  'IMPACT_NODE_EXISTS',
  'IMPACT_NODE_NOT_FOUND',
  'IMPACT_EDGE_NOT_FOUND',
  'IMPACT_NODE_REQUIRED',
  'IMPACT_EDGE_FROM_REQUIRED',
  'IMPACT_EDGE_TO_REQUIRED',
]);

const BODY_LIMIT = 1024 * 1024;

/**
 * Creates the impact API handler, in the style of the Bridge's existing
 * routes. `server/index.mjs` is NOT modified by this ticket: the
 * integrator mounts the handler AFTER the `/api/` session-token gate:
 *
 *   const impact = createImpactHandler({ store, root: ROOT });
 *   // inside the try block, before the existing routes:
 *   if (await impact(req, res)) return;
 *
 * The handler answers three routes and returns `true` when it handled
 * the request (the response is already written), `false` otherwise:
 *
 *   GET  /api/impact?requirement=FR-015[&hash=<sha>]  one requirement's impact
 *   POST /api/impact/validate   {changes:[...]}       the incremental validation
 *   POST /api/impact/assess     {requirement, changes?, hash?}
 *
 * Errors are CODED (never prose), and an unexpected internal failure is
 * reported as `IMPACT_INTERNAL_ERROR` with NO internal message and NO
 * absolute path -- the redaction rule of the Bridge.
 *
 * @param {{store?:{runs?:object[]}, root:string}} options
 * @returns {(req:object, res:object)=>Promise<boolean>}
 */
export function createImpactHandler({ store = null, root } = {}) {
  if (!root) throw new TypeError('root is required');
  const respond = (res, status, obj) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(JSON.stringify(obj));
  };
  const err = (res, status, code) => respond(res, status, { error: code });

  const readBody = (req) => new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(coded('IMPACT_BODY_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(coded('INVALID_REQUEST_BODY')); }
    });
    req.on('error', () => reject(coded('INVALID_REQUEST_BODY')));
  });

  const liveGraph = () => buildGraph({ root, runs: store?.runs ?? [] });

  return async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== '/api/impact' && !p.startsWith('/api/impact/')) return false;
    try {
      if (p === '/api/impact') {
        if (req.method !== 'GET') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        const requirement = u.searchParams.get('requirement');
        if (!requirement) { err(res, 400, 'REQUIREMENT_REQUIRED'); return true; }
        const view = indexGraph(liveGraph());
        const hash = u.searchParams.get('hash') ?? undefined;
        respond(res, 200, assessImpact(view, { requirement, hash }));
        return true;
      }
      if (p === '/api/impact/validate') {
        if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        const body = await readBody(req);
        if (!Array.isArray(body.changes)) { err(res, 400, 'IMPACT_CHANGES_REQUIRED'); return true; }
        const before = liveGraph();
        const after = applyChanges(before, body.changes);
        respond(res, 200, validateIncrement(before, after));
        return true;
      }
      if (p === '/api/impact/assess') {
        if (req.method !== 'POST') { err(res, 405, 'METHOD_NOT_ALLOWED'); return true; }
        const body = await readBody(req);
        if (typeof body.requirement !== 'string' || !body.requirement) {
          err(res, 400, 'REQUIREMENT_REQUIRED');
          return true;
        }
        if (body.changes !== undefined && !Array.isArray(body.changes)) {
          err(res, 400, 'IMPACT_CHANGES_REQUIRED');
          return true;
        }
        const before = liveGraph();
        const after = body.changes ? applyChanges(before, body.changes) : before;
        respond(res, 200, assessChanges({
          before, after,
          requirement: body.requirement,
          hash: typeof body.hash === 'string' ? body.hash : undefined,
        }));
        return true;
      }
      err(res, 404, 'NOT_FOUND');
      return true;
    } catch (e) {
      const code = e?.code || e?.message || '';
      if (CLIENT_CODES.has(code)) { err(res, 400, code); return true; }
      // Redaction: an unexpected failure never echoes the internal
      // message (it may carry an absolute path or a stack fragment).
      err(res, 500, 'IMPACT_INTERNAL_ERROR');
      return true;
    }
  };
}