/**
 * ATS-405 unit tests: the Generator (TestIntent -> Playwright draft proposal).
 *
 * Zero dependencies (node --test). All writes go to temp directories; the
 * repository tree is never touched. The deterministic path is the default;
 * injected providers exercise the same assemble/validate path.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

import { createPlanner, digestOfTestIntent } from '../server/ai/planner.mjs';
import {
  createGenerator, createLocalGeneratorProvider, renderPlaywrightDraft,
  validateDraft, executeDraft, writeDraft, readProvenanceFromCode,
  describeGeneratorContract, assembleDraft,
  GENERATOR_CONTRACT_VERSION, GENERATOR_TEMPLATE_VERSION, GENERATOR_PROMPT_VERSION,
  GENERATOR_PROMPT, DRAFT_EXECUTION_GUARD, LOCAL_GENERATOR_PROVIDER_ID,
} from '../server/ai/generator.mjs';

const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/** canonicalJson -- same recipe as the module, so a reader can recompute. */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

const REQUIREMENTS = [
  { requirementId: 'REQ-1', text: '用户登录后可以修改昵称。昵称长度最多 20 个字符。昵称不得为空。' },
];

const NOW = () => 1700000000000;

async function fixture({ requirements = REQUIREMENTS, provider } = {}) {
  const { intent } = await createPlanner().plan({ requirements });
  const generator = createGenerator({ provider, now: NOW });
  const result = await generator.generate({ intent, requirements });
  return { intent, ...result };
}

function tmpDir(prefix = 'ats405-ut-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('UT-GEN-001: generate yields a structured draft proposal with the hard executable=false flag', async () => {
  const { draft } = await fixture();
  assert.equal(draft.contract, GENERATOR_CONTRACT_VERSION);
  assert.match(draft.id, /^gd_[0-9a-f]{24}$/);
  assert.match(draft.fileName, /^ti_[0-9a-f]{24}\.spec\.mjs\.draft$/);
  assert.equal(draft.executable, false);
  assert.ok(draft.code.includes("await import('@playwright/test')"));
  assert.ok(draft.code.includes(DRAFT_EXECUTION_GUARD));
  assert.ok(Object.isFrozen(draft));
});

test('UT-GEN-002: the mapping is deterministic (same intent + provider, same code/id/provenance)', async () => {
  const a = await fixture();
  const b = await fixture();
  assert.equal(a.draft.code, b.draft.code);
  assert.equal(a.draft.id, b.draft.id);
  assert.equal(a.draft.fileName, b.draft.fileName);
  assert.deepEqual(a.draft.provenance, b.draft.provenance);
});

test('UT-GEN-003: the draft id is derived from the input, not from the clock', async () => {
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  const g1 = createGenerator({ now: () => 1 });
  const g2 = createGenerator({ now: () => 999999999 });
  const d1 = (await g1.generate({ intent, requirements: REQUIREMENTS })).draft;
  const d2 = (await g2.generate({ intent, requirements: REQUIREMENTS })).draft;
  assert.equal(d1.id, d2.id);
  assert.equal(d1.code, d2.code);
  assert.notEqual(d1.provenance.generatedAt, d2.provenance.generatedAt);
});

test('UT-GEN-004: every step/boundary/negative case becomes a placeholder test', async () => {
  const { intent, draft } = await fixture();
  const expected = intent.steps.length + intent.boundaries.length + intent.negativeCases.length;
  const testCalls = draft.code.match(/^  test\(/gm) ?? [];
  assert.equal(testCalls.length, expected);
  const fixmes = draft.code.match(/test\.fixme\(true/g) ?? [];
  assert.equal(fixmes.length, expected, 'every test body is a fixme placeholder, nothing implements assertions');
  for (const s of intent.steps) assert.ok(draft.code.includes(JSON.stringify(`步骤 ${s.order}: ${s.intent}`)));
  for (const b of intent.boundaries) assert.ok(draft.code.includes(JSON.stringify(`边界: ${b.condition}`)));
  for (const n of intent.negativeCases) assert.ok(draft.code.includes(JSON.stringify(`负向: ${n.scenario}`)));
});

test('UT-GEN-005: intent text with quotes/backslashes is escaped, never breaks the code', async () => {
  const requirements = [{ requirementId: 'REQ-Q', text: '标题包含"引号"与\\反斜杠。' }];
  const { draft } = await fixture({ requirements });
  assert.ok(draft.code.includes(JSON.stringify('标题包含"引号"与\\反斜杠')));
  // The raw unescaped title must NOT appear as-is inside a test( name.
  assert.ok(!draft.code.includes('test(\'标题包含"引号"'));
});

test('UT-GEN-006: evidence refs (requirementId + quote + sha256) survive as comments', async () => {
  const { intent, draft } = await fixture();
  const ref = intent.steps[0].evidenceRefs[0];
  assert.ok(draft.code.includes(`// 证据 ${ref.requirementId}: ${ref.quote} (sha256 ${ref.sha256})`));
  assert.equal(ref.sha256, sha(ref.quote));
});

test('UT-GEN-007: provenance.intentId/intentDigest bind to the source TestIntent', async () => {
  const { intent, draft } = await fixture();
  assert.equal(draft.provenance.intentId, intent.id);
  assert.equal(draft.provenance.intentDigest, digestOfTestIntent(intent));
  assert.equal(draft.fileName, `${intent.id}.spec.mjs.draft`);
});

test('UT-GEN-008: provenance.inputSha256 is recomputable from intent substance + requirements', async () => {
  const { intent, draft } = await fixture();
  const { createdAt, ...substance } = intent;
  const recomputed = sha(canonicalJson({ intent: substance, requirements: REQUIREMENTS }));
  assert.equal(draft.provenance.inputSha256, recomputed);
});

test('UT-GEN-009: provenance carries the versioned prompt and its recomputable sha256', async () => {
  const { draft } = await fixture();
  assert.equal(draft.provenance.templateVersion, GENERATOR_TEMPLATE_VERSION);
  assert.equal(draft.provenance.promptVersion, GENERATOR_PROMPT_VERSION);
  assert.equal(draft.provenance.promptSha256, sha(GENERATOR_PROMPT));
});

test('UT-GEN-010: the deterministic path is honestly marked deterministic (no model claimed)', async () => {
  const { draft, provider } = await fixture();
  assert.equal(provider, LOCAL_GENERATOR_PROVIDER_ID);
  assert.deepEqual(draft.provenance.provider, { id: LOCAL_GENERATOR_PROVIDER_ID, kind: 'deterministic', model: null });
});

test('UT-GEN-011: an injected provider is marked model and its describe().model is recorded', async () => {
  const body = renderPlaywrightDraft((await createPlanner().plan({ requirements: REQUIREMENTS })).intent);
  const injected = {
    id: 'injected-model',
    describe: () => ({ model: 'gpt-test' }),
    async complete() { return { text: body }; },
  };
  const { draft } = await fixture({ provider: injected });
  assert.deepEqual(draft.provenance.provider, { id: 'injected-model', kind: 'model', model: 'gpt-test' });
});

test('UT-GEN-012: an executable intent is refused before any generation (planner gate reused)', async () => {
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  const tampered = { ...structuredClone(intent), executable: true };
  await assert.rejects(() => createGenerator().generate({ intent: tampered, requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_INTENT_NOT_EXECUTABLE');
});

test('UT-GEN-013: an intent with stripped evidence is refused (no silent repair)', async () => {
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  const tampered = structuredClone(intent);
  tampered.steps[0].evidenceRefs = [];
  await assert.rejects(() => createGenerator().generate({ intent: tampered, requirements: REQUIREMENTS }),
    (e) => e.code === 'PLANNER_EVIDENCE_REQUIRED');
});

test('UT-GEN-014: a draft without provenance is refused', async () => {
  const { draft } = await fixture();
  const tampered = structuredClone(draft);
  delete tampered.provenance;
  assert.throws(() => validateDraft(tampered), (e) => e.code === 'GENERATOR_PROVENANCE_REQUIRED');
});

test('UT-GEN-015: a draft with a missing provenance field is refused', async () => {
  const { draft } = await fixture();
  const tampered = structuredClone(draft);
  delete tampered.provenance.promptVersion;
  assert.throws(() => validateDraft(tampered),
    (e) => e.code === 'GENERATOR_PROVENANCE_REQUIRED' && e.details.key === 'promptVersion');
});

test('UT-GEN-016: a tampered inputSha256 / promptSha256 is refused', async () => {
  const { draft } = await fixture();
  const badHex = structuredClone(draft);
  badHex.provenance.inputSha256 = 'not-a-hash';
  assert.throws(() => validateDraft(badHex), (e) => e.code === 'GENERATOR_PROVENANCE_INVALID');
  const badPrompt = structuredClone(draft);
  badPrompt.provenance.promptSha256 = '0'.repeat(64);
  assert.throws(() => validateDraft(badPrompt), (e) => e.code === 'GENERATOR_PROVENANCE_INVALID');
});

test('UT-GEN-017: a draft claiming executable=true is refused', async () => {
  const { draft } = await fixture();
  const tampered = structuredClone(draft);
  tampered.executable = true;
  assert.throws(() => validateDraft(tampered), (e) => e.code === 'GENERATOR_DRAFT_NOT_EXECUTABLE');
});

test('UT-GEN-018: fileNames outside the whitelist are refused (no arbitrary-path writes)', async () => {
  const { draft } = await fixture();
  for (const fileName of ['core.mjs', '../evil.spec.mjs.draft', 'a.spec.mjs', 'ti_x.spec.mjs', `${draft.provenance.intentId}.spec.mjs`]) {
    const tampered = structuredClone(draft);
    tampered.fileName = fileName;
    assert.throws(() => validateDraft(tampered), (e) => e.code === 'GENERATOR_TARGET_INVALID', fileName);
  }
});

test('UT-GEN-019: code without the execution guard or the provenance header is refused', async () => {
  const { draft } = await fixture();
  const noGuard = structuredClone(draft);
  noGuard.code = noGuard.code.replace(DRAFT_EXECUTION_GUARD + '\n', '');
  assert.throws(() => validateDraft(noGuard), (e) => e.code === 'GENERATOR_OUTPUT_INVALID');
  const noHeader = structuredClone(draft);
  noHeader.code = noHeader.code.split('\n').filter((l) => !l.startsWith('// provenance: ')).join('\n');
  assert.throws(() => validateDraft(noHeader), (e) => e.code === 'GENERATOR_OUTPUT_INVALID');
});

test('UT-GEN-020: executeDraft always refuses, whatever it is given', async () => {
  const { draft } = await fixture();
  assert.throws(() => executeDraft(draft), (e) => e.code === 'GENERATOR_DRAFT_NOT_EXECUTABLE');
  assert.throws(() => executeDraft(null), (e) => e.code === 'GENERATOR_DRAFT_NOT_EXECUTABLE');
  assert.throws(() => executeDraft({ id: 'forged' }), (e) => e.code === 'GENERATOR_DRAFT_NOT_EXECUTABLE');
});

test('UT-GEN-021: writeDraft creates exactly one new file and the provenance round-trips', async () => {
  const { draft } = await fixture();
  const dir = path.join(tmpDir(), 'candidates'); // does not exist yet
  const written = writeDraft(draft, { candidateDir: dir });
  assert.equal(written.fileName, draft.fileName);
  assert.equal(written.sha256, sha(draft.code));
  assert.equal(fs.readFileSync(written.path, 'utf8'), draft.code);
  assert.deepEqual(fs.readdirSync(dir), [draft.fileName]);
  const { generatedAt, ...reproducible } = draft.provenance;
  assert.deepEqual(readProvenanceFromCode(fs.readFileSync(written.path, 'utf8')), reproducible);
  fs.rmSync(path.dirname(dir), { recursive: true, force: true });
});

test('UT-GEN-022: an existing target is refused and its bytes never change', async () => {
  const { draft } = await fixture();
  const dir = tmpDir();
  const target = path.join(dir, draft.fileName);
  const userBytes = '// 用户已有的代码，绝不可被覆盖\n';
  fs.writeFileSync(target, userBytes);
  assert.throws(() => writeDraft(draft, { candidateDir: dir }),
    (e) => e.code === 'GENERATOR_TARGET_EXISTS' && e.details.fileName === draft.fileName);
  assert.equal(fs.readFileSync(target, 'utf8'), userBytes);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-GEN-023: refusal, not renaming -- a second propose of the same intent fails explicitly', async () => {
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  const dir = tmpDir();
  const generator = createGenerator({ now: NOW });
  await generator.propose({ intent, requirements: REQUIREMENTS, candidateDir: dir });
  await assert.rejects(() => generator.propose({ intent, requirements: REQUIREMENTS, candidateDir: dir }),
    (e) => e.code === 'GENERATOR_TARGET_EXISTS');
  assert.equal(fs.readdirSync(dir).length, 1, 'no shadow copies');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('UT-GEN-024: an explicit candidate directory is required', async () => {
  const { draft } = await fixture();
  assert.throws(() => writeDraft(draft, {}), (e) => e.code === 'GENERATOR_CANDIDATE_DIR_REQUIRED');
  assert.throws(() => writeDraft(draft, { candidateDir: '  ' }), (e) => e.code === 'GENERATOR_CANDIDATE_DIR_REQUIRED');
});

test('UT-GEN-025: an empty or non-string provider output is a structured failure', async () => {
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  for (const text of ['', '   ', 42, null]) {
    const provider = { id: 'bad-provider', async complete() { return { text }; } };
    await assert.rejects(() => createGenerator({ provider }).generate({ intent, requirements: REQUIREMENTS }),
      (e) => e.code === 'GENERATOR_OUTPUT_INVALID');
  }
});

test('UT-GEN-026: a different intent yields a different inputSha256 and draft id', async () => {
  const a = await fixture();
  const b = await fixture({ requirements: [{ requirementId: 'REQ-2', text: '另一个需求。' }] });
  assert.notEqual(a.draft.provenance.inputSha256, b.draft.provenance.inputSha256);
  assert.notEqual(a.draft.id, b.draft.id);
});

test('UT-GEN-027: the local provider refuses a request without a test-intent input', async () => {
  const provider = createLocalGeneratorProvider();
  await assert.rejects(() => provider.complete({ role: 'generator', outputKind: 'playwright-draft', instructions: 'x', inputs: [] }),
    (e) => e.code === 'GENERATOR_REQUEST_INVALID');
});

test('UT-GEN-028: assembleDraft refuses a body when the provider info is missing', async () => {
  const { intent } = await createPlanner().plan({ requirements: REQUIREMENTS });
  assert.throws(() => assembleDraft('', { intent, requirements: REQUIREMENTS, provider: createLocalGeneratorProvider() }),
    (e) => e.code === 'GENERATOR_OUTPUT_INVALID');
});

test('UT-GEN-029: only the local provider may be marked deterministic', async () => {
  const { draft } = await fixture();
  const forged = structuredClone(draft);
  forged.provenance.provider = { id: 'some-remote-model', kind: 'deterministic', model: null };
  assert.throws(() => validateDraft(forged), (e) => e.code === 'GENERATOR_PROVENANCE_INVALID');
});

test('UT-GEN-030: the contract description is complete and carries no secrets/paths', async () => {
  const contract = describeGeneratorContract();
  assert.equal(contract.contract, GENERATOR_CONTRACT_VERSION);
  assert.equal(contract.promptSha256, sha(GENERATOR_PROMPT));
  assert.ok(contract.errorCodes.includes('GENERATOR_TARGET_EXISTS'));
  assert.ok(contract.executionPolicy.includes('ATS-408'));
  const serialized = JSON.stringify(contract);
  assert.ok(!/[A-Za-z]:\\/.test(serialized), 'no absolute local paths');
  assert.ok(!/apiKey|secret|token/i.test(serialized));
});