#!/usr/bin/env node
/**
 * ai-test-mock-audit/v1 — audit the unified mock framework, its 10 boundary
 * contracts, test reuse and .quality dual registrations.
 *
 *   node tools/mock-framework-probe.mjs                 -> full audit + evidence
 *   node tools/mock-framework-probe.mjs --file=<path>   -> single-asset check
 *
 * The probe is deterministic (no wall-clock timestamps in evidence) so its
 * output can be committed and verified by CHECKSUMS.sha256. Mock contracts
 * describe synthetic UT/IT inputs only; they never attest ST or real external
 * environment behaviour.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const MOCKS_DIR = path.join(ROOT, 'tests', 'mocks');
const EVIDENCE = path.join(ROOT, 'docs', 'evidence', 'MOCK-FRAMEWORK');
const CONTRACT = 'ai-test-mock-audit/v1';
const FRAMEWORK_CONTRACT = 'ai-test-mock-framework/v1';

async function inspectAsset(file) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  if (!rel.startsWith('tests/mocks/') || !rel.endsWith('.mjs') || !fs.existsSync(file)) {
    throw new Error(`invalid mock asset path: ${rel}`);
  }
  const mod = await import(pathToFileURL(file).href);
  const exportsList = Object.keys(mod).sort();
  if (exportsList.length === 0) throw new Error(`${rel} exports no symbols`);
  if (mod.MOCK_FRAMEWORK_CONTRACT !== undefined && mod.MOCK_FRAMEWORK_CONTRACT !== FRAMEWORK_CONTRACT) {
    throw new Error(`${rel} declares a different framework contract`);
  }
  return { rel, exports: exportsList.length, contract: mod.MOCK_FRAMEWORK_CONTRACT ?? null };
}

async function main() {
  const fileArg = (process.argv.find((a) => a.startsWith('--file=')) || '').slice('--file='.length);
  const files = fs.readdirSync(MOCKS_DIR).filter((f) => f.endsWith('.mjs')).sort();
  const assets = [];
  for (const f of fileArg ? [path.basename(fileArg)] : files) {
    assets.push(await inspectAsset(path.join(MOCKS_DIR, f)));
  }
  if (fileArg) {
    console.log(`MOCK-CONTRACT OK ${assets[0].rel} exports=${assets[0].exports}`);
    return 0;
  }

  const { MOCK_FRAMEWORK_CONTRACT, MOCK_BOUNDARIES, validateMockContract, examplePayload, FAULT_CATALOG } =
    await import(pathToFileURL(path.join(MOCKS_DIR, 'index.mjs')).href);
  const errors = [];
  if (MOCK_FRAMEWORK_CONTRACT !== FRAMEWORK_CONTRACT) errors.push('framework_contract_mismatch');
  const boundaries = Object.keys(MOCK_BOUNDARIES).sort();
  const contractChecks = [];
  for (const b of boundaries) {
    const positive = validateMockContract(b, examplePayload(b));
    const negative = [
      validateMockContract(b, null).ok === false,
      validateMockContract(b, {}).ok === false,
      validateMockContract('__unknown__', {}).errors.includes('unknown_boundary'),
    ].every(Boolean);
    const ok = positive.ok && negative;
    if (!ok) errors.push(`contract_check_failed:${b}`);
    contractChecks.push({ boundary: b, positive: positive.ok, negativeControls: negative, ok });
  }
  if (FAULT_CATALOG.length < 8 || !FAULT_CATALOG.every((c) => c.startsWith('MOCK_'))) {
    errors.push('fault_catalog_invalid');
  }

  const testFiles = fs.readdirSync(path.join(ROOT, 'tests')).filter((f) => f.endsWith('.test.mjs')).sort();
  const reuse = testFiles.filter((f) => /from ['"]\.\/mocks\//.test(
    fs.readFileSync(path.join(ROOT, 'tests', f), 'utf8')));
  if (reuse.length < 2) errors.push('insufficient_mock_framework_reuse');

  const specs = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'quality-specs.json'), 'utf8'));
  const registered = new Set(specs.map((s) => s.source));
  const requiredAssets = [...files.map((f) => `tests/mocks/${f}`),
    'tests/mock-framework.test.mjs', 'tests/mock-boundary-integration.test.mjs',
    'tools/mock-framework-probe.mjs'];
  const missingRegistrations = requiredAssets.filter((r) => !registered.has(r));
  if (missingRegistrations.length) errors.push(`quality_registrations_missing:${missingRegistrations.join(',')}`);

  const docPath = path.join(ROOT, 'docs', '84-MOCK-TEST-FRAMEWORK.md');
  const docOk = fs.existsSync(docPath) && fs.readFileSync(docPath, 'utf8').includes(FRAMEWORK_CONTRACT);
  if (!docOk) errors.push('framework_doc_missing');

  const out = {
    contract: CONTRACT,
    frameworkContract: FRAMEWORK_CONTRACT,
    assets,
    boundaries,
    contractChecks,
    faultCatalog: [...FAULT_CATALOG],
    reuse: {
      testFiles: testFiles.length,
      frameworkConsumers: reuse.length,
      files: reuse,
      honestBoundary: '复用率按真实 import 统计；旧测试仍保留其自有 stub，未虚报为统一框架消费。',
    },
    qualityRegistrations: { required: requiredAssets.length, missing: missingRegistrations },
    documentation: docOk ? 'docs/84-MOCK-TEST-FRAMEWORK.md' : null,
    stBoundary: 'Mock 契约与合成夹具仅用于 UT/IT 负控，不构成 ST 真实环境或真实浏览器证据。',
    errors,
    verdict: errors.length ? 'FAIL' : 'PASS',
  };
  fs.mkdirSync(EVIDENCE, { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE, 'mock-audit.json'), JSON.stringify(out, null, 2) + '\n');
  fs.writeFileSync(path.join(EVIDENCE, 'mock-audit.md'), [
    '# Mock 框架审计（ai-test-mock-audit/v1）',
    '',
    `- 契约：\`${FRAMEWORK_CONTRACT}\` · 判定：**${out.verdict}**`,
    `- 资产：${assets.length} 个 \`tests/mocks/*.mjs\`；边界契约：${boundaries.length} 项（正控+负控全通过：${contractChecks.every((c) => c.ok)}）`,
    `- 标准故障：${FAULT_CATALOG.length} 类；统一框架复用：${reuse.length}/${testFiles.length} 个测试文件`,
    `- 质量双登记：${requiredAssets.length - missingRegistrations.length}/${requiredAssets.length}；文档：${out.documentation || '缺失'}`,
    '',
    '## 诚实边界',
    '',
    `- ${out.stBoundary}`,
    `- ${out.reuse.honestBoundary}`,
    '',
  ].join('\n'));
  console.log(`mock-framework-probe: assets=${assets.length} boundaries=${boundaries.length} faults=${FAULT_CATALOG.length} reuse=${reuse.length}/${testFiles.length} registrations=${requiredAssets.length - missingRegistrations.length}/${requiredAssets.length} verdict=${out.verdict}`);
  if (errors.length) {
    console.log('MISMATCH: ' + errors.join('; '));
    return 1;
  }
  console.log('RESULT: OK -- unified mock framework contracts, reuse and registrations pass.');
  return 0;
}

const code = await main();
process.exit(code);
