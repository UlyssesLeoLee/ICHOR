/**
 * ATS-211 -- static structure assertions on the recovery UI.
 *
 * The repository has no node_modules and this machine has no next CLI, so
 * the Next page cannot be built or driven in a browser here (recorded as a
 * boundary in docs/evidence/ATS-211/README.md). What CAN be asserted without
 * a browser is the STRUCTURE the acceptance depends on -- in the style of
 * the ATS-210/ATS-112 guards: the persistence wiring, the three distinct
 * conflict actions, the backup-before-discard order, the keyboard priority,
 * and that the ONLY source PUT carries the review token.
 *
 * The mutation probes (tests/ats211-mutation.test.mjs) re-run these same
 * predicates against mutated copies: each removal must turn them red.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const page = fs.readFileSync(path.join(root, 'apps', 'studio', 'app', 'page.tsx'), 'utf8');
const css = fs.readFileSync(path.join(root, 'apps', 'studio', 'app', 'globals.css'), 'utf8');

/** The body of one named function, up to the next top-level declaration. */
function fnBody(text, name) {
  const start = text.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} must exist`);
  const rest = text.slice(start);
  const end = rest.search(/\n (?:async )?function |\n const |\n\/\//);
  return end > 0 ? rest.slice(0, end) : rest;
}

test('UI-211-01: the draft is persisted on change and cleared when it equals the server content', () => {
  assert.ok(page.includes('persistDraft(window.localStorage,active,selected.file,draft,source.hash);'),
    'the persistence effect must write the draft per project+file');
  assert.ok(page.includes('if(draft===source.content){clearDraft(window.localStorage,active,selected.file);return;}'),
    'a saved/reloaded draft must clear the persisted record');
  assert.ok(page.includes('},[active,selected,source,draft]);'),
    'the persistence effect must depend on the draft itself');
});

test('UI-211-02: opening a file restores a differing persisted draft and says so', () => {
  const body = fnBody(page, 'openFile');
  assert.ok(body.includes('readDraft(window.localStorage,active,test.file)'));
  assert.ok(body.includes('restoredDraft(s.content,s.hash,persisted)'));
  assert.ok(body.includes('if(r.restored)notify('), 'the restore must be announced, not silent');
});

test('UI-211-03: the conflict dialog offers three DISTINCT labelled actions', () => {
  assert.ok(page.includes('data-region="conflict-overlay"'));
  assert.ok(page.includes('data-region="conflict-compare"'));
  assert.ok(page.includes('data-region="conflict-reload"'));
  assert.ok(page.includes('data-region="conflict-cancel"'));
  assert.ok(page.includes('保留草稿并比对') && page.includes('重载服务端') && page.includes('取消'));
  assert.ok(page.includes('role="dialog" aria-modal="true" aria-labelledby="conflict-title"'));
});

test('UI-211-04: entering the conflict state never touches the draft (no silent overwrite)', () => {
  const body = fnBody(page, 'enterConflict');
  assert.equal(body.includes('setDraft('), false, 'enterConflict must not replace the draft');
  assert.ok(body.includes('setConflict({file,serverContent:s.content,serverHash:s.hash})'));
  // Both conflict entry points route here instead of overwriting.
  assert.ok(page.includes("if((e as Error).message==='STALE_EDIT_CONFLICT'){void enterConflict(selected.file);return;}"));
  assert.ok(page.includes("if((e as Error).message==='STALE_EDIT_CONFLICT'){void enterConflict(file);return;}"));
});

test('UI-211-05: the reload is a two-step explicit confirmation', () => {
  // The choose-view button only SWITCHES to the confirmation view.
  assert.ok(page.includes('data-region="conflict-reload" onClick={()=>setConflictView(\'reload\')}'));
  // Only the confirmation view\'s button performs the reload.
  assert.ok(page.includes('data-region="conflict-reload-confirm" onClick={()=>confirmReloadServer()}'));
  assert.ok(page.includes('data-region="conflict-reload-warning"'));
  const occurrences = page.split('confirmReloadServer()').length - 1;
  assert.equal(occurrences, 2, 'confirmReloadServer is defined once and called from the confirm button once');
});

test('UI-211-06: the draft is BACKED UP before the reload discards it, and the reload can be undone', () => {
  const body = fnBody(page, 'confirmReloadServer');
  const backupAt = body.indexOf('backupDraft(window.localStorage');
  const discardAt = body.indexOf('setDraft(conflict.serverContent)');
  assert.ok(backupAt >= 0, 'the reload must back the draft up');
  assert.ok(discardAt >= 0, 'the reload adopts the server content');
  assert.ok(backupAt < discardAt, 'backup BEFORE discard -- the order is load-bearing');
  assert.ok(body.includes('clearDraft(window.localStorage,active,conflict.file)'));
  assert.ok(page.includes('data-region="reload-undo"'));
  const undo = fnBody(page, 'undoReload');
  assert.ok(undo.includes('setDraft(reloadBackup.content)'));
  assert.ok(undo.includes('persistDraft(window.localStorage'));
  assert.ok(undo.includes('clearBackup(window.localStorage'));
  // The undo affordance is restored from localStorage after a refresh.
  assert.ok(page.includes('readBackup(window.localStorage,active,selected.file)'));
});

test('UI-211-07: Escape cancels the conflict dialog from every view and never confirms the reload', () => {
  const cancelBranch = page.slice(page.indexOf("if(command==='cancel'){"), page.indexOf("if(command==='focus-search'){"));
  const conflictAt = cancelBranch.indexOf('if(conflict){cancelConflict();e.preventDefault();return;}');
  const reviewAt = cancelBranch.indexOf('if(review){setReview(null);e.preventDefault();return;}');
  assert.ok(conflictAt >= 0, 'Escape must cancel the conflict dialog');
  assert.ok(reviewAt > conflictAt, 'the conflict dialog is the innermost modal (before review)');
  const cancel = fnBody(page, 'cancelConflict');
  assert.equal(cancel.includes('confirmReloadServer'), false, 'Escape must never confirm the destructive reload');
  assert.equal(cancel.includes('setDraft('), false, 'cancelling keeps the draft');
});

test('UI-211-08: Enter and the other commands are consumed by the conflict modal', () => {
  const submitBranch = page.slice(page.indexOf("if(command==='submit'){"));
  assert.ok(submitBranch.includes('if(conflict){e.preventDefault();return;}'),
    'Enter must not re-enter save() behind the conflict dialog');
  assert.ok(page.includes('if(dialog||conflict){e.preventDefault();return;}'), 'Ctrl+P is consumed');
  assert.ok(page.includes('if(dialog||conflict)return;'), 'Ctrl+Enter is consumed');
  assert.ok(page.includes('[dialog,conflict,review,'), 'the handler re-binds when the conflict state changes');
});

test('UI-211-09: the recovery save goes through the SAME review gate -- one PUT, with the token', () => {
  const puts = page.match(/'PUT'/g) ?? [];
  assert.equal(puts.length, 1, 'exactly one source PUT in the page: confirmSave');
  const putCall = page.slice(page.indexOf("'PUT'") - 200, page.indexOf("'PUT'") + 200);
  assert.ok(putCall.includes('confirmToken:review.token'), 'the PUT carries the review token');
  const compare = fnBody(page, 'compareDraft');
  assert.ok(compare.includes('baseHash:conflict.serverHash'), 'the comparison reviews against the CURRENT server hash');
  assert.ok(compare.includes('/source/review'), 'the diff is computed by the server');
  assert.ok(page.includes('data-region="conflict-compare-save" disabled={!review} onClick={()=>void confirmSave()}'),
    'the compare-view save reuses confirmSave and needs the reviewed token first');
  assert.ok(page.includes('data-region="conflict-diff"'), 'the server diff is displayed');
});

test('UI-211-10: the conflict modal has a focus trap and a non-destructive initial focus', () => {
  assert.ok(page.includes('document.querySelector(\'[data-region="conflict-overlay"] .modal\')'),
    'a capture-phase Tab trap scoped to the conflict overlay');
  assert.ok(page.includes('data-region="conflict-cancel" autoFocus'), 'choose view: initial focus on the safe cancel');
  assert.ok(page.includes('autoFocus data-region="conflict-reload-cancel"'), 'reload view: initial focus on the safe return');
  // The standalone review overlay is suppressed while the conflict dialog
  // renders the diff inside itself -- two modals never stack.
  assert.ok(page.includes('{review&&!conflict&&<div className="overlay" data-region="review-overlay"'));
});

test('UI-211-11: the helper block is present and marked for the UT reader', () => {
  assert.ok(page.includes('// ATS-211-DRAFT-HELPERS-BEGIN'));
  assert.ok(page.includes('// ATS-211-DRAFT-HELPERS-END'));
});

test('UI-211-12: the styles exist and the warning is not colour-only', () => {
  assert.ok(css.includes('.conflict-modal'));
  assert.ok(css.includes('.conflict-choices'));
  assert.ok(css.includes('.conflict-warning'));
  assert.ok(page.includes('草稿会先存入本地备份'), 'the warning carries its own words');
});