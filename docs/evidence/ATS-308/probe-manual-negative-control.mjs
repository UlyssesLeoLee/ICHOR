/**
 * ATS-308 W3 治理：M4/M5/M6 手工注入负控探针（配合 10-manual-negative-control.log）。
 *
 * 目的：证明锚点行尾归一化修复没有弱化负控——对每个变异：
 *   1) 注入后：被守护的性质必须被违反（RED，负控有效）；
 *   2) 恢复（未变异源码）：同一性质必须成立（GREEN）。
 * 另附两项防退化校验：
 *   3) no-op 变异（from==to）必须被 mutated() 拒绝；
 *   4) 不存在的锚点必须被拒绝（不得静默通过）。
 *
 * 运行：node docs/evidence/ATS-308/probe-manual-negative-control.mjs
 * 零依赖；只在临时目录操作，不触碰仓库源码。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..', '..', '..');
const SRC = path.join(root, 'server', 'import', 'design-index.mjs');
const toLF = (s) => s.replace(/\r\n/g, '\n');

async function loadCopy(mutate) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats308-probe-'));
  let text = toLF(fs.readFileSync(SRC, 'utf8'));
  if (mutate) {
    const needle = toLF(mutate.from);
    if (!text.includes(needle)) throw new Error(`anchor missing: ${needle}`);
    const next = text.replace(needle, toLF(mutate.to));
    if (next === text) throw new Error('no-op mutation rejected');
    text = next;
  }
  const file = path.join(dir, 'design-index.mjs');
  fs.writeFileSync(file, text, 'utf8');
  return import(`${pathToFileURL(file).href}?v=${Date.now()}-${Math.random()}`);
}

function fixture(externalDoc) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats308-probe-fx-'));
  const write = (rel, content) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  };
  write('docs/01-DESIGN.md', externalDoc
    ? '外部プロジェクトの `flows/android.yaml` を参照。'
    : ['参照 `server/index.mjs` と `server/missing.mjs` と `package.json` と `state.json`。', '同名 `index.mjs` は複数。'].join('\n'));
  write('server/index.mjs', '');
  write('package.json', '{}');
  write('playwright.config.ts', 'export default {};');
  fs.mkdirSync(path.join(dir, 'other'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'other', 'index.mjs'), '');
  return dir;
}

const cases = [
  {
    id: 'M4',
    desc: '运行期产物 state.json 被误报 broken（报告喊狼来了）',
    mutation: {
      from: `if (RUNTIME_ARTEFACTS.includes(base)) {\n    return { kind: REFERENCE_KIND.RUNTIME, token: raw, candidates: [] };\n  }`,
      to: `if (RUNTIME_ARTEFACTS.includes(base)) {\n    return { kind: REFERENCE_KIND.BROKEN, token: raw, candidates: [] };\n  }`,
    },
    violated: (mod) => mod.importDesignMaterials({ root: fixture(false) }).report.broken.some((b) => b.token === 'state.json'),
  },
  {
    id: 'M5',
    desc: '外部路径 flows/android.yaml 被误报 broken',
    mutation: {
      from: `if (dir && !tree.dirs.has(dir)) {\n    return { kind: REFERENCE_KIND.EXTERNAL, token: raw, candidates: [] };\n  }`,
      to: `if (dir && !tree.dirs.has(dir)) {\n    return { kind: REFERENCE_KIND.BROKEN, token: raw, candidates: [] };\n  }`,
    },
    violated: (mod) => mod.importDesignMaterials({ root: fixture(true) }).report.broken.some((b) => b.token === 'flows/android.yaml'),
  },
  {
    id: 'M6',
    desc: '导入改写设计文档正文（违反只读验收判据）',
    mutation: {
      from: `export function readMaterial(root, rel) {\n  const full = path.join(root, rel);\n  let text = '';\n  try {\n    text = fs.readFileSync(full, 'utf8');\n  } catch (err) {`,
      to: `export function readMaterial(root, rel) {\n  const full = path.join(root, rel);\n  let text = '';\n  try {\n    text = fs.readFileSync(full, 'utf8');\n    fs.writeFileSync(full, text + '\\n<!-- imported -->', 'utf8');\n  } catch (err) {`,
    },
    violated: (mod) => {
      const dir = fixture(false);
      const doc = path.join(dir, 'docs', '01-DESIGN.md');
      const before = fs.readFileSync(doc, 'utf8');
      mod.importDesignMaterials({ root: dir });
      const after = fs.readFileSync(doc, 'utf8');
      return after !== before && after.includes('<!-- imported -->');
    },
  },
];

let failures = 0;
for (const c of cases) {
  const mutatedMod = await loadCopy(c.mutation);
  const red = c.violated(mutatedMod); // 注入后性质被违反 => 负控有效
  const realMod = await loadCopy(null);
  const greenAfterRestore = !c.violated(realMod); // 恢复后性质成立
  const ok = red && greenAfterRestore;
  if (!ok) failures += 1;
  console.log(`${c.id} [${c.desc}]`);
  console.log(`  注入后性质被违反(RED，负控有效): ${red}`);
  console.log(`  恢复后性质成立(GREEN): ${greenAfterRestore}`);
  console.log(`  结论: ${ok ? 'PASS' : 'FAIL'}`);
}

// 防退化 1：no-op 变异必须被拒绝
try {
  await loadCopy({ from: 'const broken = references.filter((r) => r.kind === REFERENCE_KIND.BROKEN);', to: 'const broken = references.filter((r) => r.kind === REFERENCE_KIND.BROKEN);' });
  console.log('no-op 变异拒绝校验: FAIL（未被拒绝）');
  failures += 1;
} catch (err) {
  console.log(`no-op 变异拒绝校验: PASS（${err.message}）`);
}
// 防退化 2：不存在的锚点必须被拒绝
try {
  await loadCopy({ from: 'THIS_ANCHOR_DOES_NOT_EXIST_IN_SOURCE();', to: 'x' });
  console.log('缺失锚点拒绝校验: FAIL（未被拒绝）');
  failures += 1;
} catch (err) {
  console.log(`缺失锚点拒绝校验: PASS（${err.message}）`);
}

console.log(failures === 0 ? 'ALL PASS' : `${failures} FAIL`);
process.exit(failures === 0 ? 0 : 1);