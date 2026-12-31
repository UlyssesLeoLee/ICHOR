/**
 * ATS-TMS desktop frontend (Tauri 2).
 *
 * The desktop shell loads this page from `tauri://localhost` with ZERO npm
 * runtime dependencies and ZERO Tauri frontend API calls (the control-plane
 * boundary: the shell hosts only the local Bridge). Rust reads the handshake
 * file and publishes the ACTUAL bound port as plain global
 * `window.__ATS_BRIDGE_PORT__`, so port-conflict fallbacks work. The same
 * page also runs in a plain browser preview with `?bridgePort=<actual>`.
 *
 * Every write is attributed to a human `actor`; no forbidden auto-action is
 * ever sent.
 */
import { createComicStage } from './assets/comic-3d.mjs';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const queryPort = Number(new URLSearchParams(location.search).get('bridgePort')) || 0;

let bridgePort = queryPort;
let token = '';
let state = null;
let contract = null;
let projects = [];
let currentTab = 'cases';
let comicStage = null;

function actor() { return ($('#actor')?.value || '').trim(); }
function base() {
  if (bridgePort) return `http://127.0.0.1:${bridgePort}`;
  return location.protocol.startsWith('http') ? '' : '';
}
function toast(s) { const e = $('#toast'); e.textContent = String(s); e.classList.remove('hide'); clearTimeout(e._t); e._t = setTimeout(() => e.classList.add('hide'), 6000); }
async function api(path, method = 'GET', body) {
  if (!token) {
    const r = await fetch(base() + '/api/session', { signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error('无法连接本地 Bridge，请检查桌面壳启动诊断');
    token = (await r.json()).token;
  }
  const r = await fetch(base() + path, {
    method,
    headers: { 'X-ATS-Token': token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
async function download(path, filename) {
  if (!token) await api('/api/health');
  const r = await fetch(base() + path, { headers: { 'X-ATS-Token': token } });
  if (!r.ok) throw new Error('导出失败');
  const blob = await r.blob(), url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url);
}
function mutate(body = {}) { return { ...body, actor: actor() }; }

/* 3D comic stage: real Three.js panels driven by the active plan/cases. */
try {
  comicStage = createComicStage($('#comic-stage'), {
    onSelect: (step, i) => { $('#hero-caption').textContent = `${step.kind} · LINE ${step.line} · ${step.code.slice(0, 90)}`; },
  });
} catch (e) { console.warn('3D stage unavailable:', e); }
function feedStage(steps) {
  $('#hero-caption').textContent = steps.length
    ? `${steps.length} 个分镜步骤 · 点击 3D 卡片聚焦 · 拖拽旋转视角`
    : '本地优先测试管理中心 · 用例 / 计划 / 结果摄入 / 缺陷 / 发布就绪度';
  comicStage?.setNodes(steps.length ? steps : [
    { kind: 'NAVIGATE', line: 1, code: "await page.goto('/')" },
    { kind: 'INPUT', line: 2, code: "await page.fill('#q','ats')" },
    { kind: 'CLICK', line: 3, code: "await page.click('#submit')" },
    { kind: 'ASSERT', line: 4, code: "await expect(page).toHaveTitle('OK')" },
  ]);
}

/* ------------------------------------------------------------------ */
async function waitForBridgePort() {
  if (bridgePort) return bridgePort;
  if (window.__ATS_BRIDGE_PORT__) { bridgePort = Number(window.__ATS_BRIDGE_PORT__); return bridgePort; }
  // Browser preview uses a same-origin proxy; only the Tauri shell injects
  // the actual handshake port (Tauri 2 serves it on tauri.localhost), so do
  // not block plain HTTP on that global.
  if (location.protocol !== 'tauri:' && location.hostname !== 'tauri.localhost') return 0;
  for (let i = 0; i < 160; i++) {
    const injected = Number(window.__ATS_BRIDGE_PORT__) || 0;
    if (injected) { bridgePort = injected; return bridgePort; }
    await new Promise(r => setTimeout(r, 50));
  }
  return 0;
}
async function refreshDesktop() {
  const port = await waitForBridgePort();
  if (port && port !== bridgePort) { bridgePort = port; token = ''; }
  // Tauri 2 serves the embedded frontend on http://tauri.localhost/ on
  // Windows, while older/custom loads use the tauri: scheme.
  const inShell = location.protocol === 'tauri:' || location.hostname === 'tauri.localhost';
  let health = null, audit = null;
  try { health = await api('/api/health'); audit = await api('/api/tms/audit'); } catch {}
  $('#bridge-tag').textContent = health?.ok ? `Bridge :${bridgePort || '同源'} · OK` : 'Bridge 未就绪';
  $('#rail-port').textContent = bridgePort ? `PORT ${bridgePort}` : (inShell ? 'WAIT' : 'PREVIEW');
  const status = {
    contract: 'ai-test-tms/v1',
    shell: inShell ? 'Tauri 2（只托管本地 Bridge，不使用 Tauri 前端 API）' : '浏览器预览',
    bridgePort: bridgePort || null,
    health,
    tmsAudit: audit ? { ok: audit.check?.ok, entries: audit.entries?.length } : null,
    localFirst: true,
    humanOnlyMutations: true,
  };
  $('#desktop-status').innerHTML = `<pre class="logs">${esc(JSON.stringify(status, null, 2))}</pre>`;
}
async function refresh(quiet = false) {
  try {
    const activeProject = $('#project')?.dataset.active || $('#project')?.value || '';
    const statePath = '/api/tms/state' + (activeProject ? '?projectId=' + encodeURIComponent(activeProject) : '');
    const [s, c, p] = await Promise.all([api(statePath), api('/api/tms/contract'), api('/api/projects')]);
    state = s; contract = c; projects = p.projects;
    $('#project').innerHTML = '<option value="">选择已注册项目</option>' + projects.map(x => `<option value="${esc(x.id)}">${esc(x.name)} · ${esc(x.git.branch)}</option>`).join('');
    if (activeProject && projects.some(x => x.id === activeProject)) $('#project').value = activeProject;
    $('#m-cases').textContent = state.cases.length;
    $('#m-plans').textContent = state.plans.length;
    $('#m-results').textContent = state.results.length;
    $('#m-defects').textContent = state.defects.filter(d => d.status !== 'closed' && d.status !== 'wontfix').length;
    $('#m-ready').textContent = state.analytics.readiness.score;
    $('#m-ready-band').textContent = `${state.analytics.readiness.band} · 覆盖 ${state.analytics.readiness.components.coverage}`;
    renderCases(); renderPlans(); renderIngestSummary(); renderDefects(); renderReports(); renderAnalytics();
    const steps = (state.cases[0]?.steps || []).map((x, i) => ({ kind: x.action.toLowerCase().includes('goto') ? 'NAVIGATE' : 'ASSERT', line: i + 1, code: x.action }));
    feedStage(steps);
    if (!quiet) toast('本地 TMS 状态已刷新');
  } catch (e) { toast(e.message); }
}

/* ------------------------------------------------------------------ */
function renderCases() {
  const q = ($('#case-filter')?.value || '').toLowerCase();
  const rows = state.cases.filter(c => !c.archived && (!q || [c.uid, c.title, c.suite, ...(c.tags || []), ...(c.refs || [])].join(' ').toLowerCase().includes(q)));
  $('#case-list').innerHTML = rows.length ? `<table><thead><tr><th>UID / 标题</th><th>套件</th><th>优先级</th><th>类型</th><th>评审</th><th>标签 / 引用</th><th>自定义字段</th><th>操作</th></tr></thead><tbody>${rows.map(c => `<tr>
    <td><b>${esc(c.title)}</b><br><small class="muted">${esc(c.uid)}${c.file ? ' · ' + esc(c.file) : ''} · v${c.version || 1}</small></td>
    <td>${esc(c.suite)}</td><td><span class="badge">${esc(c.priority)}</span></td><td>${esc(c.type)}</td>
    <td><span class="badge ${esc(c.reviewStatus)}">${esc(c.reviewStatus)}</span></td>
    <td>${(c.tags || []).map(t => '#' + esc(t)).join(' ') || '—'}<br><small class="muted">${(c.refs || []).join(', ') || ''}</small></td>
    <td><code>${esc(JSON.stringify(c.customFields || {}))}</code></td>
    <td><button class="btn" data-case-edit="${esc(c.uid)}">编辑</button> <button class="btn danger" data-case-archive="${esc(c.uid)}">归档</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">尚无用例元数据。点击「从 Git 项目同步用例」导入现有 Playwright 测试资产，或用 CSV 导入。</p>';
  document.querySelectorAll('[data-case-edit]').forEach(b => b.onclick = () => openCaseEditor(state.cases.find(c => c.uid === b.dataset.caseEdit)));
  document.querySelectorAll('[data-case-archive]').forEach(b => b.onclick = async () => {
    try { await api(`/api/tms/cases/${encodeURIComponent(b.dataset.caseArchive)}/archive`, 'POST', mutate()); await refresh(true); toast('用例已归档（审计链已追加）'); } catch (e) { toast(e.message); }
  });
}
function openCaseEditor(c) {
  const box = $('#case-editor');
  box.classList.remove('hide');
  box.innerHTML = `<h3>编辑用例元数据 · ${esc(c.uid)}</h3><div class="form">
    <div class="row2"><label>标题<input id="ce-title" value="${esc(c.title)}"></label><label>套件<input id="ce-suite" value="${esc(c.suite)}"></label><label>优先级<select id="ce-priority">${['P0','P1','P2','P3'].map(p => `<option ${c.priority === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label><label>类型<select id="ce-type">${['automated','manual','exploratory','bdd'].map(t => `<option ${c.type === t ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
    <div class="row2"><label>标签（分号分隔）<input id="ce-tags" value="${esc((c.tags || []).join(';'))}"></label><label>需求引用（分号分隔）<input id="ce-refs" value="${esc((c.refs || []).join(';'))}"></label><label>评审状态<select id="ce-review">${['draft','in-review','approved','rejected'].map(r => `<option ${c.reviewStatus === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label><label>审阅人（approved 必填）<input id="ce-reviewer" value="${esc(c.reviewer || '')}"></label></div>
    <label>前置条件<textarea id="ce-pre">${esc(c.preconditions || '')}</textarea></label>
    <label>步骤（每行 action|expected）<textarea id="ce-steps">${esc((c.steps || []).map(s => s.action + '|' + s.expected).join('\n'))}</textarea></label>
    <label>自定义字段 JSON<input id="ce-custom" value="${esc(JSON.stringify(c.customFields || {}))}"></label>
    <div class="toolbar"><button class="btn primary" id="ce-save">保存元数据（人工）</button><button class="btn" id="ce-cancel">取消</button></div></div>`;
  $('#ce-cancel').onclick = () => box.classList.add('hide');
  $('#ce-save').onclick = async () => {
    try {
      const steps = $('#ce-steps').value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const [action, expected = ''] = l.split('|'); return { action: action.trim(), expected: expected.trim() }; });
      await api('/api/tms/cases', 'POST', mutate({
        uid: c.uid, title: $('#ce-title').value, suite: $('#ce-suite').value,
        priority: $('#ce-priority').value, type: $('#ce-type').value,
        tags: $('#ce-tags').value.split(';').map(s => s.trim()).filter(Boolean),
        refs: $('#ce-refs').value.split(';').map(s => s.trim()).filter(Boolean),
        reviewStatus: $('#ce-review').value, reviewer: $('#ce-reviewer').value,
        preconditions: $('#ce-pre').value, steps,
        customFields: JSON.parse($('#ce-custom').value || '{}'),
      }));
      box.classList.add('hide'); await refresh(true); toast('用例元数据已保存');
    } catch (e) { toast(e.message); }
  };
}

function renderPlans() {
  $('#plan-cases').innerHTML = state.cases.filter(c => !c.archived).map(c =>
    `<label><input type="checkbox" class="plan-case" value="${esc(c.uid)}"> ${esc(c.uid)} · ${esc(c.title)}</label>`).join('') || '<span class="muted">先同步用例</span>';
  $('#plan-list').innerHTML = state.plans.length ? `<table><thead><tr><th>计划</th><th>里程碑 / 环境 / 构建</th><th>用例数</th><th>状态</th><th>操作</th></tr></thead><tbody>${state.plans.map(p => `<tr>
    <td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.id)} · ${esc(p.createdBy)}</small></td>
    <td>${esc(p.milestone || '—')} / ${esc(p.environment)} / ${esc(p.build || '—')}</td>
    <td>${p.caseUids.length}</td><td><span class="badge ${p.status === 'closed' ? 'skipped' : 'passed'}">${esc(p.status)}</span></td>
    <td>${p.status === 'active' ? `<button class="btn" data-plan-close="${esc(p.id)}">关闭</button> <button class="btn primary" data-plan-run="${esc(p.id)}">▶ 执行</button>` : '—'} <button class="btn" data-plan-results="${esc(p.id)}">结果</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">尚无计划。</p>';
  document.querySelectorAll('[data-plan-close]').forEach(b => b.onclick = async () => {
    try { await api(`/api/tms/plans/${encodeURIComponent(b.dataset.planClose)}/close`, 'POST', mutate()); await refresh(true); toast('计划已关闭'); } catch (e) { toast(e.message); }
  });
  document.querySelectorAll('[data-plan-run]').forEach(b => b.onclick = async () => {
    const p = state.plans.find(x => x.id === b.dataset.planRun);
    const project = $('#project').value;
    if (!project) return toast('请先在顶部选择一个已注册项目');
    try {
      const r = await api(`/api/projects/${encodeURIComponent(project)}/run`, 'POST', { selection: p.caseUids });
      toast(`已提交运行 ${r.run.id}（${p.caseUids.length} 条用例）；运行完成后可用 JUnit 报告摄入结果`);
    } catch (e) { toast(e.message); }
  });
  document.querySelectorAll('[data-plan-results]').forEach(b => b.onclick = () => showResults(b.dataset.planResults));
}
function showResults(planId) {
  const rs = state.results.filter(r => r.planId === planId);
  const p = state.plans.find(x => x.id === planId);
  $('#result-list').innerHTML = `<h3>结果 · ${esc(p?.name || planId)}</h3>${p && p.status === 'active' ? `<div class="form"><div class="row2"><select id="rr-uid">${p.caseUids.map(u => `<option value="${esc(u)}">${esc(u)}</option>`).join('')}</select><select id="rr-status">${['passed','failed','blocked','skipped','retest','untested'].map(s => `<option>${s}</option>`).join('')}</select></div><input id="rr-comment" placeholder="备注 / 失败原因"><button class="btn primary" id="rr-save">＋ 记录人工结果</button></div>` : ''}
    ${rs.length ? `<table><thead><tr><th>用例</th><th>状态</th><th>来源</th><th>裁定</th><th>备注</th><th>操作者</th></tr></thead><tbody>${rs.map(r => `<tr><td>${esc(r.uid)}</td><td><span class="badge ${esc(r.status)}">${esc(r.status)}</span></td><td>${esc(r.source)}</td><td>${esc(r.verdict || '—')}</td><td>${esc(r.comment || r.error || '')}</td><td>${esc(r.recordedBy)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">该计划暂无结果。</p>'}`;
  const save = $('#rr-save');
  if (save) save.onclick = async () => {
    try {
      await api(`/api/tms/plans/${encodeURIComponent(planId)}/results`, 'POST', mutate({
        uid: $('#rr-uid').value, status: $('#rr-status').value, comment: $('#rr-comment').value, source: 'manual',
      }));
      await refresh(true); showResults(planId); toast('人工结果已记录');
    } catch (e) { toast(e.message); }
  };
}
function renderIngestSummary() {
  const c = contract?.benchmark || {};
  $('#import-report').textContent = state?.auditCheck?.ok
    ? `审计链 ${state.auditCheck.count} 条，复演通过。支持格式：${(contract?.vocabulary?.importFormat || []).join(' / ')}。对标覆盖：${Object.keys(c).join('、')}。`
    : '审计链异常，请检查 tms/state.json';
}
function renderDefects() {
  $('#defect-list').innerHTML = state.defects.length ? `<table><thead><tr><th>缺陷</th><th>严重度/优先级</th><th>裁定</th><th>状态</th><th>关联用例</th><th>外部引用</th></tr></thead><tbody>${state.defects.map(d => `<tr><td><b>${esc(d.title)}</b><br><small class="muted">${esc(d.id)} · ${esc(d.createdBy)}</small></td><td><span class="badge ${esc(d.severity)}">${esc(d.severity)}</span> ${esc(d.priority)}</td><td>${esc(d.verdict)}</td><td><select data-def-status="${esc(d.id)}">${['open','triaged','fixed','verified','closed','wontfix'].map(s => `<option ${d.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></td><td>${(d.linkedUids || []).join(', ') || '—'}</td><td>${esc(d.externalRef || '—')}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">尚无缺陷记录。</p>';
  document.querySelectorAll('[data-def-status]').forEach(s => s.onchange = async () => {
    try { await api(`/api/tms/defects/${encodeURIComponent(s.dataset.defStatus)}`, 'PUT', mutate({ status: s.value })); await refresh(true); toast('缺陷状态已更新'); } catch (e) { toast(e.message); }
  });
  const m = state.analytics.matrix;
  $('#matrix').innerHTML = `<p class="muted">需求 ${m.summary.requirements} · 覆盖 ${m.summary.covered} · 缺口 ${m.summary.gaps} · 覆盖率 ${(m.summary.coverageRate * 100).toFixed(1)}%</p>` + (m.rows.length ? `<table><thead><tr><th>需求</th><th>用例</th><th>结果</th><th>缺陷</th><th>覆盖</th><th>执行</th></tr></thead><tbody>${m.rows.map(r => `<tr><td>${esc(r.requirement)} ${esc(r.title)}</td><td>${r.caseUids.length}</td><td>${r.resultCount}</td><td>${r.defectIds.length}</td><td><span class="badge ${r.coverage === 'covered' ? 'passed' : 'gap'}">${r.coverage}</span></td><td>${esc(r.execution)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">在项目 <code>.aitest/requirements.json</code> 中维护需求后，此处自动生成追溯矩阵。</p>');
  $('#audit').innerHTML = `<p class="muted">复演：${state.auditCheck.ok ? '一致' : '不一致'} · ${state.auditCheck.count} 条</p>` + state.audit.slice(-20).reverse().map(a => `<div>${a.seq} · ${esc(a.action)} · ${esc(a.actor)} · ${esc(a.target)} <code>${esc(a.auditDigest.slice(0, 12))}</code></div>`).join('');
}
function renderReports() {
  const r = state.analytics.readiness;
  $('#readiness-box').innerHTML = `<h3>发布就绪度 · <span class="badge ${r.band}">${r.band}</span></h3><p><b>${r.score}</b> = 覆盖 ${r.components.coverage} × 0.40 + 执行 ${r.components.executionProgress} × 0.35 + 缺陷风险 ${r.components.defectRisk} × 0.25</p><p class="muted">用例 ${r.components.cases} · 已执行 ${r.components.executed} · 失败 ${r.components.failedCases.length} · 未关闭缺陷 ${r.components.openDefects}（critical ${r.components.criticalDefects}）</p>`;
  const t = state.analytics.trend;
  $('#trend').innerHTML = t.points.length ? `<table><thead><tr><th>计划</th><th>总数</th><th>通过</th><th>失败</th><th>跳过</th><th>通过率</th></tr></thead><tbody>${t.points.map(p => `<tr><td>${esc(p.key)}</td><td>${p.total}</td><td>${p.passed}</td><td>${p.failed}</td><td>${p.skipped}</td><td>${(p.passRate * 100).toFixed(1)}%</td></tr>`).join('')}</tbody></table>` : '<p class="muted">摄入结果后生成趋势。</p>';
  const b = contract?.benchmark || {};
  $('#benchmark').innerHTML = `<table><thead><tr><th>竞品能力维度</th><th>本桌面端实现</th></tr></thead><tbody>${Object.entries(b).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v.join(', '))}</td></tr>`).join('')}</tbody></table>`;
  if (token) fetch(base() + '/api/tms/export?format=markdown', { headers: { 'X-ATS-Token': token } })
    .then(r => r.ok ? r.text() : Promise.reject(new Error('export failed')))
    .then(text => { $('#report-preview').textContent = text; }).catch(() => {});
}

/* Competitor-derived analytics: launch compare, flaky, gaps, risk queue, rerun. */
function planOptions(selected) {
  return state.plans.map((p, i) =>
    `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)} (${esc(p.status)} · ${p.caseUids.length} 例 · #${i + 1})</option>`).join('');
}
async function renderAnalytics() {
  const plans = state.plans;
  for (const id of ['#cmp-from', '#cmp-to', '#rerun-anchor']) {
    const el = $(id), prev = el?.value;
    if (!el || !plans.length) { if (el) el.innerHTML = ''; continue; }
    el.innerHTML = planOptions(prev && plans.some(p => p.id === prev) ? prev : plans[0].id);
  }
  if (plans.length > 1 && $('#cmp-to') && $('#cmp-from').value === $('#cmp-to').value) {
    $('#cmp-to').value = plans[plans.length - 1].id;
  }
  const pid = $('#project')?.value || '';
  const gapsPath = '/api/tms/gaps' + (pid ? '?projectId=' + encodeURIComponent(pid) : '');
  try {
    const [st, g, p] = await Promise.all([
      api('/api/tms/stability'), api(gapsPath), api('/api/tms/prioritize'),
    ]);
    const flaky = st.cases.filter(c => c.flaky);
    $('#flaky-box').innerHTML = flaky.length
      ? `<p class="muted">flaky = true · ${flaky.length} / ${st.summary.total} 例</p><table><thead><tr><th>用例</th><th>标记</th><th>变化次数</th><th>重试失败率</th><th>理由</th></tr></thead><tbody>${flaky.map(c => `<tr><td>${esc(c.uid)}</td><td>${c.marks.map(m => `<span class="badge">${esc(m)}</span>`).join(' ')}</td><td>${c.statusChanges}</td><td>${c.retryFailureRate}</td><td>${esc(c.reasons.join('; '))}</td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">当前历史结果中未检测到不稳定用例（Allure 状态变化 ≥2 或重试失败率超阈值）。</p>';
    $('#gaps-box').innerHTML = g.gaps.length
      ? `<p class="muted">缺口 ${g.summary.gapCount} · 覆盖 ${g.summary.covered}/${g.summary.requirements} · 已审覆盖 ${g.summary.approvedCovered}</p><table><thead><tr><th>类型</th><th>级别</th><th>对象</th><th>说明与建议</th></tr></thead><tbody>${g.gaps.map(x => `<tr><td>${esc(x.kind)}</td><td><span class="badge ${x.severity === 'critical' ? 'failed' : 'blocked'}">${esc(x.severity)}</span></td><td>${esc(x.target)}</td><td>${esc(x.detail)}<br><small class="muted">${esc(x.suggestion)}</small></td></tr>`).join('')}</tbody></table>`
      : (g.summary.requirements ? '<p class="muted">当前项目需求覆盖无缺口。</p>' : '<p class="muted">尚未选择项目或登记需求，无法计算需求覆盖缺口。</p>');
    $('#priority-box').innerHTML = p.items.length
      ? `<table><thead><tr><th>#</th><th>用例</th><th>等级</th><th>分数</th><th>可解释因子</th></tr></thead><tbody>${p.items.slice(0, 40).map(i => `<tr><td>${i.rank}</td><td>${esc(i.uid)} ${esc(i.title)}</td><td><span class="badge ${i.tier === 'Very High' ? 'failed' : ''}">${esc(i.tier)}</span>${i.overridden ? ' <small>人工覆写</small>' : ''}</td><td>${i.score}</td><td>${esc(i.reasons.map(r => `${r.factor}+${r.weight}`).join(' · '))}</td></tr>`).join('')}</tbody></table>`
      : '<p class="muted">摄入用例后生成优先队列。</p>';
  } catch (e) { toast('分析数据刷新失败：' + e.message); }
}

/* ------------------------------------------------------------------ */
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
  currentTab = b.dataset.tab;
  document.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('active', x === b));
  ['cases','plans','ingest','defects','reports','analytics','desktop'].forEach(t => $('#tab-' + t).classList.toggle('hide', t !== currentTab));
  if (currentTab === 'desktop') refreshDesktop();
  if (currentTab === 'analytics') renderAnalytics();
});
$('#actor').onchange = () => { try { localStorage.setItem('ats.tms.actor', actor()); } catch {} };
try { const saved = localStorage.getItem('ats.tms.actor'); if (saved) $('#actor').value = saved; } catch {}

$('#pick-folder').onclick = () => { $('#path').focus(); toast('请粘贴本地 Playwright 项目绝对路径（桌面壳不调用原生目录 API）'); };
$('#open-data').onclick = () => { document.querySelector('[data-tab="desktop"]')?.click(); toast('本地数据由 Bridge 在 ATS_DATA_DIR 下托管，不向前端回显绝对路径'); };
$('#recheck-bridge').onclick = async () => { token = ''; await refreshDesktop(); await refresh(true); };
$('#add-project').onclick = async () => {
  try { const r = await api('/api/projects', 'POST', { path: $('#path').value }); $('#path').value = ''; await refresh(true); $('#project').value = r.project.id; toast('项目已注册：' + r.project.name); }
  catch (e) { toast(e.message); }
};
$('#project').onchange = () => {
  $('#project').dataset.active = $('#project').value;
  if (currentTab === 'analytics') renderAnalytics();
};
$('#case-filter').oninput = renderCases;
$('#sync-cases').onclick = async () => {
  const pid = $('#project').value;
  if (!pid) return toast('请先在顶部选择或注册一个 Playwright 项目');
  try {
    const cat = await api(`/api/projects/${encodeURIComponent(pid)}/tests`);
    let n = 0;
    for (const t of cat.tests) {
      await api('/api/tms/cases', 'POST', mutate({
        uid: t.uid, title: t.title, file: t.file, tags: t.tags || [],
        refs: (t.tags || []).filter(x => /^REQ/i.test(x)),
        suite: (t.file || '默认套件').split(/[\\/]/).slice(0, -1).join('/') || '根目录',
      }));
      n++;
    }
    await refresh(true); toast(`已从 Git 项目同步 ${n} 条用例元数据`);
  } catch (e) { toast(e.message); }
};
$('#export-csv').onclick = () => download('/api/tms/export?format=cases-csv', 'ats-cases.csv').catch(e => toast(e.message));
$('#create-plan').onclick = async () => {
  const caseUids = [...document.querySelectorAll('.plan-case:checked')].map(x => x.value);
  if (!caseUids.length) return toast('请至少选择一条用例');
  try {
    await api('/api/tms/plans', 'POST', mutate({
      name: $('#plan-name').value, milestone: $('#plan-milestone').value,
      environment: $('#plan-env').value, build: $('#plan-build').value, caseUids,
    }));
    await refresh(true); toast('计划已创建（人工）');
  } catch (e) { toast(e.message); }
};
$('#import-file').onchange = async (e) => {
  const f = e.target.files?.[0]; if (!f) return;
  $('#import-content').value = await f.text();
  if (/\.csv$/i.test(f.name)) $('#import-format').value = 'cases-csv';
  else if (/\.xml$/i.test(f.name) || /<testsuite/.test($('#import-content').value)) $('#import-format').value = 'junit';
};
$('#do-import').onclick = async () => {
  try {
    const r = await api('/api/tms/import', 'POST', mutate({ format: $('#import-format').value, content: $('#import-content').value }));
    await refresh(true);
    $('#import-report').innerHTML = `<b>摄入完成</b> · ${esc(JSON.stringify(r.parsed || { imported: r.imported, errors: r.errors }))}`;
    toast('导入完成，审计链已追加');
  } catch (e) { toast(e.message); }
};
document.querySelectorAll('[data-export]').forEach(b => b.onclick = () => download('/api/tms/export?format=' + encodeURIComponent(b.dataset.export), 'ats-export.' + b.dataset.export).catch(e => toast(e.message)));
$('#do-compare').onclick = async () => {
  const from = $('#cmp-from').value, to = $('#cmp-to').value;
  if (!from || !to) return toast('请先创建至少两个计划');
  try {
    const q = new URLSearchParams({ from, to, changesOnly: $('#cmp-changes').checked ? '1' : '0' });
    const r = await api('/api/tms/compare?' + q.toString());
    $('#cmp-result').innerHTML = `<p><b>回归 ${r.summary.regressed}</b> · 新增 ${r.summary.new}（失败 ${r.summary.newFailed}） · 修复 ${r.summary.fixed} · 遗留失败 ${r.summary.stillFailed} · 状态变化合计 ${r.summary.changedTotal}</p>` +
      (r.rows.length ? `<table><thead><tr><th>用例</th><th>基线</th><th>当前</th><th>变化</th></tr></thead><tbody>${r.rows.map(x => `<tr><td>${esc(x.uid)} ${esc(x.title)}</td><td>${esc(x.fromStatus)}</td><td>${esc(x.toStatus)}</td><td><span class="badge ${x.transition === 'regressed' || x.transition === 'new' ? 'failed' : ''}">${esc(x.transition)}</span></td></tr>`).join('')}</tbody></table>` : '<p class="muted">两次运行无状态变化。</p>');
    toast('回归差异已复算');
  } catch (e) { toast(e.message); }
};
$('#do-rerun').onclick = async () => {
  const anchor = $('#rerun-anchor').value;
  if (!anchor) return toast('请选择一个 anchor 计划');
  try {
    const r = await api(`/api/tms/plans/${encodeURIComponent(anchor)}/rerun`, 'POST',
      mutate({ mode: $('#rerun-mode').value, rerunGroup: $('#rerun-group').value }));
    await refresh(true);
    toast(`已创建人工重跑计划：${r.plan.caseUids.length} 例（跳过 ${r.rerun.excludedCount} 例）`);
  } catch (e) { toast(e.message); }
};
$('#create-defect').onclick = async () => {
  try {
    await api('/api/tms/defects', 'POST', mutate({
      title: $('#def-title').value, severity: $('#def-severity').value, priority: $('#def-priority').value,
      verdict: $('#def-verdict').value, externalRef: $('#def-ref').value, description: $('#def-desc').value,
      linkedUids: $('#def-linked').value.split(',').map(s => s.trim()).filter(Boolean),
    }));
    await refresh(true); toast('缺陷已登记（人工裁定）');
  } catch (e) { toast(e.message); }
};

(async () => {
  // The Rust shell injects window.__ATS_BRIDGE_PORT__ asynchronously after
  // the handshake appears, then dispatches 'ats-bridge-port'. Reacting to it
  // makes cold start converge immediately rather than waiting for the manual
  // "重新检测 Bridge" button or the 5s polling tick.
  window.addEventListener('ats-bridge-port', async () => {
    const injected = Number(window.__ATS_BRIDGE_PORT__) || 0;
    if (injected && injected !== bridgePort) { bridgePort = injected; token = ''; }
    await refreshDesktop();
    await refresh(true);
  });
  await waitForBridgePort();
  await refreshDesktop();
  await refresh(true);
  // Keep the Bridge status fresh on every tab: the Rust shell injects the
  // handshake port asynchronously, and a cold-start race must not leave the
  // status badge stale until the user opens the desktop tab or clicks recheck.
  setInterval(() => { refreshDesktop(); }, 5000);
})();
