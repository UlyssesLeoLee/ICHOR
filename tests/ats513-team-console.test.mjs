// ATS-513: team console role gating, HTML escaping and RBAC matrix parity.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROLE_ACTIONS, allowedActions, escapeHtml, renderTeamConsole } from '../apps/studio/public/team-console.mjs';
import { MATRIX, ROLES } from '../server/control-plane/rbac.mjs';

test('ATS-513-01: client role matrix equals server RBAC matrix', () => {
  assert.deepEqual(Object.keys(ROLE_ACTIONS).sort(), [...ROLES].sort());
  for (const role of ROLES) {
    assert.deepEqual([...allowedActions(role)].sort(), [...MATRIX[role]].sort(), role);
  }
});

test('ATS-513-02: role-gated buttons hide or disable forbidden actions', () => {
  const viewer = renderTeamConsole({ role: 'Viewer', tenantId: 'ten_a', projects: [{ displayName: 'Alpha', projectUid: 'prj_1', createdAt: 't0' }] });
  assert.match(viewer, /data-role="Viewer"/);
  assert.match(viewer, /data-action="project:create" disabled/);
  assert.doesNotMatch(viewer, /data-action="project:create" data-id/);
  const admin = renderTeamConsole({ role: 'Admin', tenantId: 'ten_a', projects: [] });
  assert.match(admin, /data-action="project:create" data-id/);
  assert.match(admin, /data-action="node:bind" data-id/);
});

test('ATS-513-03: untrusted server data is escaped and audit chain status is shown', () => {
  const html = renderTeamConsole({
    role: 'Admin', tenantId: 'ten_a',
    projects: [{ displayName: '<img src=x onerror=alert(1)>', projectUid: 'prj_1', createdAt: 't0' }],
    nodes: [{ nodeId: 'nod_1', platform: 'win32', status: 'online', tenantId: 'ten_a', lastSeenAt: 't0' }],
    audit: [{ seq: 1, at: 't0', actor: 'alice@corp', action: 'project:create', outcome: 'allowed', digest: 'abcdef1234567890' }],
    chainVerified: { ok: true, count: 1 },
  });
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /chain: verified \(1\)/);
  assert.match(html, /● online/);
  assert.equal(escapeHtml(`</script><script>`), '&lt;/script&gt;&lt;script&gt;');
});

test('ATS-513-04: portable UI assets exist and contain no Tauri-only API', () => {
  const base = path.resolve(import.meta.dirname, '..', 'apps', 'studio', 'public');
  const html = fs.readFileSync(path.join(base, 'team.html'), 'utf8');
  const mjs = fs.readFileSync(path.join(base, 'team-console.mjs'), 'utf8');
  assert.match(html, /team-console\.mjs/);
  assert.doesNotMatch(html + mjs, /@tauri-apps|__TAURI__/);
});
