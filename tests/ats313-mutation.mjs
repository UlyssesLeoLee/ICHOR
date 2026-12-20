#!/usr/bin/env node
/**
 * ATS-313 -- injected-defect negative controls (red/green in pairs).
 *
 *   node tests/ats313-mutation.mjs
 *
 * A test that cannot fail is not evidence. This probe first runs the
 * UNMUTATED model/view tests (they must be GREEN), then injects one defect
 * at a time into a COPY of the model or the view and requires the NAMED
 * assertion to go RED. Nothing in the real tree is edited: every mutation
 * is applied to a scratch copy.
 *
 * MODEL mutations are caught by tests/ats313-ia.test.mjs.
 * VIEW mutations are caught by tests/ats313-view.test.mjs through the
 * ATS313_VIEW_PATH override (the test reads the copy instead of page.tsx).
 *
 * Prints `PASS/FAIL <id>` per mutation and `RESULT: <passed>/<total>`;
 * exits 0 only when the green run passed AND every mutation was caught by
 * its named test.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL = 'apps/studio/app/components/workbench-ia.mjs';
const BASE_MODEL = 'apps/studio/lib/workbench-state.mjs';
const IA_TEST = 'tests/ats313-ia.test.mjs';
const VIEW = 'apps/studio/app/page.tsx';
const VIEW_TEST = 'tests/ats313-view.test.mjs';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ats313-mut-'));
let passed = 0;
let total = 0;
const check = (id, ok, detail = '') => {
  total++;
  if (ok) passed++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail ? ` -- ${detail}` : ''}`);
};

function run(args, env = {}) {
  const r = spawnSync(process.execPath, args, {
    cwd: ROOT,
    env: {...process.env, ...env},
    encoding: 'utf8',
  });
  return {code: r.status === null ? -1 : r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}`};
}

function freshModelTree() {
  const dir = fs.mkdtempSync(path.join(scratch, 'model-'));
  for (const rel of ['apps/studio/app/components', 'apps/studio/lib', 'tests']) {
    fs.mkdirSync(path.join(dir, rel), {recursive: true});
  }
  fs.copyFileSync(path.join(ROOT, MODEL), path.join(dir, MODEL));
  fs.copyFileSync(path.join(ROOT, BASE_MODEL), path.join(dir, BASE_MODEL));
  fs.copyFileSync(path.join(ROOT, IA_TEST), path.join(dir, IA_TEST));
  return dir;
}

function applyMutation(file, find, replace) {
  const before = fs.readFileSync(file, 'utf8');
  if (!before.includes(find)) throw new Error(`mutation did not apply to ${file}: ${find.slice(0, 80)}`);
  fs.writeFileSync(file, before.replace(find, replace), 'utf8');
}

function redForModel(id, expectedTitle, find, replace) {
  const dir = freshModelTree();
  const target = path.join(dir, MODEL);
  applyMutation(target, find, replace);
  const r = run(['--test', path.join(dir, IA_TEST)]);
  const caught = r.code !== 0 && r.out.includes('not ok') && r.out.includes(expectedTitle);
  check(id, caught, caught ? `exit=${r.code}` : `exit=${r.code}; expected ${expectedTitle} to fail`);
}

const SEARCH_LINE = '     <div className="search workbench-search" role="search" data-region="search" data-search-state={caseFilter.query?\'active\':\'idle\'}><Search size={15}/><input ref={searchRef} placeholder="查找用例名 / 文件 / 标签 · 工作台搜索" aria-label="查找用例名、文件或标签" value={caseFilter.query} onChange={e=>setCaseFilter(f=>({...f,query:e.target.value}))}/></div>';

function redForView(id, expectedTitle, find, replace) {
  const dir = fs.mkdtempSync(path.join(scratch, 'view-'));
  const target = path.join(dir, 'page.tsx');
  fs.copyFileSync(path.join(ROOT, VIEW), target);
  applyMutation(target, find, replace);
  const r = run(['--test', VIEW_TEST], {ATS313_VIEW_PATH: target});
  const caught = r.code !== 0 && r.out.includes('not ok') && r.out.includes(expectedTitle);
  check(id, caught, caught ? `exit=${r.code}` : `exit=${r.code}; expected ${expectedTitle} to fail`);
}

/* --- the green baseline ------------------------------------------------ */
const green = run(['--test', IA_TEST, VIEW_TEST]);
check('GREEN unmutated model + view tests', green.code === 0, `exit=${green.code}`);
if (green.code !== 0) {
  console.log(green.out.slice(0, 4000));
  console.log('RESULT: 0/1 -- refusing to count mutations on a red baseline');
  process.exit(1);
}

/* --- model mutations --------------------------------------------------- */
redForModel('M1 two sections share a visible label',
  'UT-313-01', "label: '边界与配置',", "label: '质量与证据',");
redForModel('M2 navigation filter ignores the query',
  'UT-313-02',
  '  return haystacks.some((h) => typeof h === \'string\' && h.toLowerCase().includes(q));',
  '  return true;');
redForModel('M3 workbench filter copies total into matched',
  'UT-313-03',
  'return {query: normalizeQuery(query), total: list.length, matched: items.length, items};',
  'return {query: normalizeQuery(query), total: list.length, matched: list.length, items};');
redForModel('M4 no-match steals the ATS-111 empty word',
  'UT-313-04', "'no-match': '没有匹配的条目',", "'no-match': '暂无内容',");
redForModel('M5 loading no longer outranks the search annotation',
  'UT-313-05',
  "const outranked = ['loading', 'error', 'cancelled', 'no-project', 'empty'];",
  "const outranked = ['error', 'cancelled', 'no-project', 'empty'];");
redForModel('M6 hidden regions still become focus stops',
  'UT-313-06',
  'return FOCUS_ORDER.filter((region) => visible[region] !== false);',
  'return FOCUS_ORDER.filter(() => true);');
redForModel('M7 a destination loses its empty-state fallback',
  'UT-313-07',
  "security: Object.freeze({region: 'content', emptyHint: '尚未选择项目；导入项目后查看凭据引用。'}),",
  "security: Object.freeze({region: 'content', emptyHint: ''}),");
redForModel('M8 switching tab drops the context keys',
  'UT-313-07',
  'return {...contextSnapshot(snapshot), tab};',
  'return {tab};');

/* --- view mutations ---------------------------------------------------- */
redForView('V1 the search is moved back into the catalog conditional',
  'VT-313-01c', SEARCH_LINE, `{tab==='catalog'&&${SEARCH_LINE}}`);
redForView('V2 the search annotation claims an ATS-111 data-state',
  'VT-313-01d',
  'data-search-state={searchResult?.token} role="status"',
  'data-state={searchResult?.token} role="status"');
redForView('V3 a context key is no longer a top-level state in the view',
  'VT-313-01g',
  '[draft,setDraft]=useState(\'\')',
  '[draftText,setDraftText]=useState(\'\')');
redForView("V4 a failure row goes back to a synthetic 'f'+i key",
  'VT-313-01f',
  'key:`${f.file}:${f.line??\'\'}:${f.title}#${i}`',
  "key:'f'+i");

console.log(`RESULT: ${passed}/${total}`);
process.exit(passed === total ? 0 : 1);
