/**
 * ATS-113 -- component-logic / structure assertions on the confirmation UI.
 *
 * This tree has no Playwright module/CLI (tools/ats113-probes/st-browser.mjs
 * records the blocked browser ST honestly). What CAN be asserted without a
 * browser is the STRUCTURE the acceptance depends on, in the style of the
 * ATS-211 UI guards: the dialog, the server-owned risk rendering, the
 * all-acknowledged-before-confirm rule, the zero-run cancel, the
 * persist-before-run order, the keyboard priority, and the intact mounts.
 *
 * The mutation probes (tests/ats113-mutation.test.mjs) re-run these same
 * predicates against mutated copies: each removal must turn them red.
 *
 * CRLF discipline: the checkout is CRLF, the blob LF -- the source is
 * normalised before any anchor is matched.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const norm = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const page = norm(path.join(root, 'apps', 'studio', 'app', 'page.tsx'));
const css = norm(path.join(root, 'apps', 'studio', 'app', 'globals.css'));

/** The body of one named function, up to the next top-level declaration. */
function fnBody(text, name) {
  const start = text.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} must exist`);
  const rest = text.slice(start);
  const end = rest.search(/\n (?:async )?function |\n const |\n\/\//);
  return end > 0 ? rest.slice(0, end) : rest;
}

test('UI-113-01: the confirmation dialog is a real modal with distinct regions', () => {
  assert.ok(page.includes('data-region="trust-overlay"'));
  assert.ok(page.includes('className="modal trust-modal" role="dialog" aria-modal="true" aria-labelledby="trust-title"'));
  assert.ok(page.includes('data-region="trust-risk" data-risk={r.id}'));
  assert.ok(page.includes('data-region="trust-cancel"'));
  assert.ok(page.includes('data-region="trust-confirm"'));
  assert.ok(page.includes('确认信任此仓库后再运行'));
});

test('UI-113-02: the risks are the SERVER vocabulary, not hardcoded page text', () => {
  assert.ok(page.includes('trustPrompt.risks.map(r=>'), 'the dialog renders the risks the server reported');
  assert.ok(page.includes('<b>{r.title}</b><small>{r.detail}</small>'));
  assert.ok(page.includes('risks:t.risks??[]'), 'the risks come from GET /trust');
  // The page must not carry its own copy of the risk wording.
  assert.equal(page.includes('Node 子进程不是沙箱'), false);
  assert.equal(page.includes('Cookie、令牌、个人信息'), false);
});

test('UI-113-03: confirm stays disabled until EVERY risk is acknowledged', () => {
  assert.ok(page.includes('disabled={trustBusy||trustAck.length<trustPrompt.risks.length}'),
    'the confirm button must be disabled while any risk is unacknowledged');
  assert.ok(page.includes('if(!trustPrompt||trustAck.length<trustPrompt.risks.length)return;'),
    'confirmTrust itself must refuse a partial acknowledgement');
});

test('UI-113-04: cancel / Escape / overlay-click issue NO run request', () => {
  const body = fnBody(page, 'cancelTrust');
  assert.equal(body.includes('api('), false, 'cancelTrust must not call the API');
  assert.equal(body.includes('/run'), false, 'cancelTrust must not touch the run endpoint');
  assert.ok(body.includes('setTrustPrompt(null);setTrustAck([]);'));
  assert.ok(page.includes('data-region="trust-overlay" onClick={()=>cancelTrust()}'));
  assert.ok(page.includes('data-region="trust-cancel" onClick={()=>cancelTrust()}'));
});

test('UI-113-05: confirm persists the acknowledgement BEFORE the run resumes', () => {
  const body = fnBody(page, 'confirmTrust');
  const postAt = body.indexOf("await api(`/api/projects/${trustPrompt.projectId}/trust`,'POST',{trust:'trusted',acknowledge:trustAck});");
  const runAt = body.indexOf('pending();');
  assert.ok(postAt >= 0, 'confirmTrust must POST /trust with the acknowledgement');
  assert.ok(runAt > postAt, 'the pending run may resume only AFTER the confirmation is persisted');
  assert.ok(body.includes('setTrustConfirmed(m=>({...m,[trustPrompt.projectId]:true}));'));
});

test('UI-113-06: BOTH run entry points pass the trust gate', () => {
  const execute = fnBody(page, 'execute');
  assert.ok(execute.includes('gateTrust('), 'execute() must pass the gate');
  const runSelection = fnBody(page, 'runSelection');
  assert.ok(runSelection.includes('gateTrust('), 'runSelection() must pass the gate');
  // The gate opens the dialog with the pending action when unconfirmed.
  const gate = fnBody(page, 'gateTrust');
  assert.ok(gate.includes('setTrustPrompt({projectId:active,risks:t.risks??[],pending});return false;'));
  assert.ok(gate.includes('if(t.confirmation){setTrustConfirmed(m=>({...m,[active]:true}));return true;}'));
});

test('UI-113-07: Escape cancels the trust dialog first; modal keys do not leak', () => {
  const cancelAt = page.indexOf("if(trustPrompt){cancelTrust();e.preventDefault();return;}");
  const conflictAt = page.indexOf('if(conflict){cancelConflict();e.preventDefault();return;}');
  assert.ok(cancelAt >= 0 && conflictAt > cancelAt, 'the trust dialog is the innermost modal');
  assert.ok(page.includes('if(trustPrompt)return;'), 'Ctrl+Enter must not run behind the trust dialog');
  assert.ok(page.includes('if(trustPrompt){e.preventDefault();return;}'), 'Ctrl+P must not leak behind the trust dialog');
  assert.ok(page.includes(',trustPrompt,cancelTrust]);'), 'the handler re-binds when the trust state changes');
});

test('UI-113-08: the existing mounts and the stylesheet are intact', () => {
  assert.ok(page.includes('<DiagnosisPanel runId={currentRun.id}/>'));
  assert.ok(page.includes('<CoverageMatrix />'));
  assert.ok(page.includes('<GraphView />'));
  assert.ok(css.includes('.trust-modal{max-width:560px}'));
  assert.ok(css.includes('.trust-risk{display:flex'));
  assert.ok(css.includes('.trust-risk input{'));
});