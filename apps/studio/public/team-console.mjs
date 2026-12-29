/**
 * ATS-513 ｜ 团队工作区、Runner 在线状态与审计页面（ai-team-console/v1）
 *
 * 纯渲染核心 + 注入 API 的浏览器引导：角色权限与 server/control-plane/rbac.mjs
 * 的 MATRIX 对齐（由 tests/ats513-team-console.test.mjs 断言一致性）；
 * 所有服务端字段经 HTML 转义；按角色隐藏/禁用操作按钮。
 */

export const ROLE_ACTIONS = Object.freeze({
  Viewer: ['project:read', 'job:read', 'evidence:read', 'node:read', 'audit:read'],
  Editor: ['project:read', 'job:read', 'evidence:read', 'node:read', 'audit:read', 'project:create', 'project:update', 'evidence:export', 'secret:read_ref'],
  Executor: ['project:read', 'job:read', 'evidence:read', 'node:read', 'audit:read', 'project:create', 'project:update', 'evidence:export', 'secret:read_ref', 'job:dispatch', 'job:cancel', 'job:result', 'run:execute'],
  Admin: ['project:read', 'job:read', 'evidence:read', 'node:read', 'audit:read', 'project:create', 'project:update', 'evidence:export', 'secret:read_ref', 'job:dispatch', 'job:cancel', 'job:result', 'run:execute', 'node:bind', 'secret:write', 'policy:update', 'plugin:install'],
});

export function allowedActions(role) {
  return new Set(ROLE_ACTIONS[role] || []);
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

const rows = (items, columns, emptyText) => {
  if (!items || !items.length) return `<p class="empty">${escapeHtml(emptyText)}</p>`;
  return `<table><thead><tr>${columns.map(([, label]) => `<th>${escapeHtml(label)}</th>`).join('')}</tr></thead><tbody>${
    items.map((item) => `<tr>${columns.map(([key]) => `<td>${escapeHtml(item[key] ?? '—')}</td>`).join('')}</tr>`).join('')
  }</tbody></table>`;
};

export function renderTeamConsole({ role = 'Viewer', tenantId = '—', projects = [], nodes = [], jobs = [], audit = [], chainVerified = null } = {}) {
  const grants = allowedActions(role);
  const btn = (label, action, id) => grants.has(action)
    ? `<button data-action="${escapeHtml(action)}" data-id="${escapeHtml(id || '')}">${escapeHtml(label)}</button>`
    : `<button data-action="${escapeHtml(action)}" disabled title="requires ${escapeHtml(action)}">${escapeHtml(label)}</button>`;
  const nodeRows = nodes.map((n) => ({ ...n, status: n.status === 'online' ? '● online' : '○ offline' }));
  const auditRows = audit.slice(-50).reverse().map((e) => ({
    seq: e.seq ?? '—',
    at: e.at ?? '—',
    actor: e.actor ?? '—',
    action: e.action ?? e.code ?? '—',
    outcome: e.outcome ?? '—',
    digest: String(e.digest || '—').slice(0, 12),
  }));
  return `
    <section id="workspace" data-role="${escapeHtml(role)}">
      <h2>Team Workspace</h2>
      <p class="chip">tenant: ${escapeHtml(tenantId)}</p>
      ${rows(projects, [['displayName', 'Project'], ['projectUid', 'UID'], ['createdAt', 'Created']], 'No projects visible to this tenant.')}
      <div class="actions">
        ${btn('Create project', 'project:create')}
        ${btn('Dispatch job', 'job:dispatch')}
        ${btn('Export evidence', 'evidence:export')}
        ${btn('Manage nodes', 'node:bind')}
      </div>
    </section>
    <section id="runners">
      <h2>Runner Status</h2>
      ${rows(nodeRows, [['nodeId', 'Node'], ['platform', 'Platform'], ['status', 'Status'], ['tenantId', 'Tenant'], ['lastSeenAt', 'Last Seen']], 'No enrolled runner nodes.')}
      <div class="actions">${btn('Heartbeat refresh', 'node:read')}</div>
    </section>
    <section id="queue">
      <h2>Task Queue</h2>
      ${rows(jobs, [['jobId', 'Job'], ['state', 'State'], ['gitSha', 'Commit'], ['createdAt', 'Created']], 'No jobs in queue.')}
      <div class="actions">${btn('Cancel job', 'job:cancel')}</div>
    </section>
    <section id="audit">
      <h2>Audit History</h2>
      <p class="chip" id="chain-status">chain: ${chainVerified?.ok === true ? `verified (${chainVerified.count})` : 'unverified'}</p>
      ${rows(auditRows, [['seq', '#'], ['at', 'Time'], ['actor', 'Actor'], ['action', 'Action'], ['outcome', 'Outcome'], ['digest', 'Digest']], 'No audit events.')}
    </section>`;
}

/** Browser bootstrap: API base is injected by query (?api=) or window.ATS_CP_API. */
export async function initTeamConsole({ apiBase, fetchImpl = globalThis.fetch } = {}) {
  const params = new URLSearchParams(globalThis.location?.search || '');
  const base = apiBase || params.get('api') || globalThis.ATS_CP_API || '/cp/v1';
  const headers = {};
  if (params.get('session')) headers['X-ATS-Session'] = params.get('session');
  const get = async (path) => {
    const r = await fetchImpl(`${base}${path}`, { headers, cache: 'no-store' });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  };
  const safe = async (path, fallback) => { try { return await get(path); } catch { return fallback; } };
  const [session, projectData, auditData, nodeData] = await Promise.all([
    get('/session'),
    safe('/projects', { projects: [] }),
    safe('/audit', { events: [], chainVerified: null }),
    safe('/remote/nodes', { nodes: [] }),
  ]);
  const model = {
    role: session.role || 'Viewer',
    tenantId: session.tenantId || '—',
    projects: projectData.projects || [],
    nodes: nodeData.nodes || [],
    jobs: nodeData.jobs || [],
    audit: auditData.events || [],
    chainVerified: auditData.chainVerified ?? null,
  };
  const app = globalThis.document?.getElementById('app');
  if (app) app.innerHTML = renderTeamConsole(model);
  const setChip = (id, text) => {
    const el = globalThis.document?.getElementById(id);
    if (el) el.textContent = text;
  };
  setChip('role-chip', `role: ${model.role}`);
  setChip('tenant-chip', `tenant: ${model.tenantId}`);
  setChip('chain-chip', `audit: ${model.chainVerified?.ok ? 'verified' : 'unverified'}`);
  return model;
}

if (typeof globalThis.document !== 'undefined' && globalThis.location?.pathname?.endsWith('team.html')) {
  initTeamConsole().catch((e) => {
    const el = document.getElementById('error');
    if (el) { el.style.display = 'block'; el.textContent = String(e.message || e); }
  });
}
