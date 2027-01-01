/**
 * ai-external-e2e-catalog/v1 -- PURE core for managing end-to-end test assets
 * that live OUTSIDE the ICHOR repository.
 *
 * Design rules (same honesty boundary as the rest of ICHOR):
 *   * Discovery is READ-ONLY. No file outside ICHOR is moved, renamed, edited
 *     or executed during registration; only metadata and SHA-256 digests are
 *     recorded.
 *   * Worktrees, copies, review temporaries and historical snapshots are
 *     classified and excluded from the primary catalog, never silently lost.
 *   * Imported TMS cases are `draft` metadata with `executionStatus=NOT_EXECUTED`,
 *     `readOnly=true`, `evidenceEligible=false`. Registration is NOT test
 *     execution, NOT a PASS verdict, and NOT a named human sign-off.
 *   * Deterministic: no wall-clock values inside generated digests.
 */
import { createHash } from 'node:crypto';

export const EXTERNAL_E2E_CONTRACT = 'ai-external-e2e-catalog/v1';
export const CATALOG_VERSION = 1;
export const FRAMEWORKS = Object.freeze([
  'playwright', 'cypress', 'wdio', 'pytest', 'rust-cargo', 'shell', 'bdd', 'other-e2e',
]);
export const COPY_KINDS = Object.freeze(['primary', 'worktree', 'copy', 'snapshot']);
export const EXECUTABLE_EXT = Object.freeze([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rs', '.sh', '.ps1', '.feature', '.go', '.java',
]);

export function sha256(data) {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

export function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}

function normPath(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
}

export function baseName(p) {
  const parts = normPath(p).split('/');
  return parts[parts.length - 1] || '';
}

/** Stable project UID derived from the canonical absolute root. */
export function externalProjectUid(root) {
  const canonical = normPath(root).toLowerCase();
  if (!canonical || canonical.length < 3) fail('EXT_E2E_INVALID_PATH', 'project root is required');
  return `extproj_${sha256(canonical).slice(0, 20)}`;
}

/** Stable case UID derived from project root + relative file path. */
export function externalCaseUid(root, relPath) {
  const key = `${normPath(root).toLowerCase()}|${normPath(relPath)}`;
  return `ext_e2e_${sha256(key).slice(0, 20)}`;
}

/** Classify duplicate/worktree/copy/snapshot directories deterministically. */
export function classifyCopyKind(root) {
  const p = normPath(root);
  const parts = p.split('/');
  const leaf = parts[parts.length - 1].toLowerCase();
  if (/[_-]wt$/.test(leaf) || p.includes('/.claude/worktrees/') || p.includes('/worktrees/')) return 'worktree';
  if (/(副本|[-_]copy|[-_]backup|\bcopy\d+\b)/i.test(leaf)) return 'copy';
  if (/(review[-_]?tmp|[-_]tmp$|^tmp\d*|\bpoc$|next[-_]poc|\/m\d+\/|\/chk\/w$|\/w\d+-)/i.test(p)) return 'snapshot';
  return 'primary';
}

const CONFIG_BY_FRAMEWORK = [
  ['playwright', /^playwright\.config\.[cm]?[jt]s$/],
  ['cypress', /^cypress\.config\.[cm]?[jt]s$/],
  ['wdio', /^wdio\.conf\.[cm]?[jt]s$/],
  ['pytest', /^(pytest\.ini|conftest\.py)$/],
];

export function frameworkFromConfig(name) {
  for (const [fw, rx] of CONFIG_BY_FRAMEWORK) if (rx.test(name)) return fw;
  return null;
}

/** Classify ONE executable E2E file, using the nearest framework config when present. */
export function frameworkForFile(relPath, { configs = [], hasCargoToml = false } = {}) {
  const rel = normPath(relPath);
  const leaf = baseName(rel);
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const cfgFor = (rx) => configs.some(c => rx.test(baseName(c)) && (normPath(c).includes('/') ? dir.startsWith(normPath(c).replace(/\/[^/]+$/, '')) : true));
  if (/\.(spec|e2e)\.[jt]sx?$/i.test(leaf)) {
    if (cfgFor(/^cypress\.config\.[cm]?[jt]s$/)) return 'cypress';
    if (cfgFor(/^wdio\.conf\.[cm]?[jt]s$/)) return 'wdio';
    return 'playwright';
  }
  if (/\.feature$/i.test(leaf)) return 'bdd';
  if (/\.py$/i.test(leaf)) return 'pytest';
  if (/\.rs$/i.test(leaf) && hasCargoToml) return 'rust-cargo';
  if (/\.(sh|ps1)$/i.test(leaf)) return 'shell';
  return hasCargoToml && /\.rs$/i.test(leaf) ? 'rust-cargo' : 'other-e2e';
}

export function classifyFramework({ files = [], configs = [], hasCargoToml = false } = {}) {
  const counts = {};
  for (const c of configs) {
    const fw = frameworkFromConfig(baseName(c));
    if (fw) counts[fw] = (counts[fw] || 0) + 1;
  }
  if (counts.playwright) return 'playwright';
  if (counts.cypress) return 'cypress';
  if (counts.wdio) return 'wdio';
  if (files.some(f => /\.(spec|e2e)\.[jt]sx?$/i.test(f))) return 'playwright';
  if (files.some(f => /\.feature$/i.test(f))) return 'bdd';
  if (files.some(f => /\.rs$/i.test(f)) && hasCargoToml) return 'rust-cargo';
  if (files.some(f => /\.py$/i.test(f))) return 'pytest';
  if (files.some(f => /\.(sh|ps1)$/i.test(f))) return 'shell';
  return 'other-e2e';
}

const E2E_NAME = /(\.e2e\.|\.spec\.[jt]sx?$|\.feature$|_e2e\.|_e2e_test\.|^test_.*_e2e|^e2e_|^run[-_]e2e|^verify[-_]e2e)/i;
const E2E_SEGMENT = /(^|\/)(e2e|uat|acceptance|playwright|cypress|wdio)(\/|$)/i;
const ARTIFACT_SEGMENT = /(^|\/)(_output|artifacts|screenshots|tmp|test-results|playwright-report|coverage|logs?|dist|build|target)(\/|$)/i;
const HELPER_STEM = /^(lib|lib.*|run|run-.*|run_.*|seed|helpers?|common|utils?|setup|teardown|conftest|shared.*|bootstrap|fixtures?|config|index|main|cli|e2e_shared.*|invoke-e2e)$/i;

/** True only for candidate EXECUTABLE E2E test cases; excludes helpers, runners, screenshots and logs. */
export function isExecutableE2eFile(relPath) {
  const rel = normPath(relPath);
  if (!rel) return false;
  const leaf = baseName(rel);
  if (leaf.startsWith('_') || leaf.startsWith('.')) return false;
  if (/\.(d\.ts|config\.[cm]?[jt]s|json|md|png|jpe?g|gif|webp|log|err|txt|css|html|xml|zip|yaml|yml|csv)$/i.test(leaf)) return false;
  if (ARTIFACT_SEGMENT.test(rel)) return false;
  const dot = leaf.lastIndexOf('.');
  if (dot < 0) return false;
  const ext = leaf.slice(dot).toLowerCase();
  const stem = leaf.slice(0, dot);
  if (!EXECUTABLE_EXT.includes(ext)) return false;
  if (HELPER_STEM.test(stem)) return false;
  return E2E_NAME.test(leaf) || E2E_SEGMENT.test(rel);
}

export function commandTemplate({ framework, root, relPath, configs = [] }) {
  const r = normPath(root);
  const rel = normPath(relPath);
  const cd = `cd "${r}" && `;
  switch (framework) {
    case 'playwright': {
      const cfg = configs.find(c => /^playwright\.config\.[cm]?[jt]s$/.test(baseName(c)));
      const cfgDir = cfg ? normPath(cfg).replace(/\/[^/]+$/, '') : '';
      const fromRoot = cfgDir && cfgDir !== '.' ? normPath(rel).replace(new RegExp('^' + escapeRe(cfgDir) + '/'), '') : rel;
      return `${cd}npx playwright test "${fromRoot}"${cfg ? ` --config="${cfg}"` : ''}`;
    }
    case 'cypress':
      return `${cd}npx cypress run --spec "${rel}"`;
    case 'wdio': {
      const cfg = configs.find(c => /^wdio\.conf\.[cm]?[jt]s$/.test(baseName(c)));
      return `${cd}npx wdio run "${cfg || 'wdio.conf.js'}" --spec "${rel}"`;
    }
    case 'pytest':
      return `${cd}pytest "${rel}"`;
    case 'rust-cargo': {
      const stem = baseName(rel).replace(/\.rs$/, '');
      return `${cd}cargo test --test "${stem}"`;
    }
    case 'shell':
      return rel.endsWith('.ps1') ? `powershell -NoProfile -File "${r}/${rel}"` : `${cd}bash "${rel}"`;
    case 'bdd':
      return configs.some(c => /cucumber/i.test(c)) ? `${cd}npx cucumber-js "${rel}"` : `${cd}behave "${rel}"`;
    default:
      return `${cd}<configure runner for "${rel}">`;
  }
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export function priorityOf({ framework, relPath }) {
  const s = `${framework}|${relPath}`.toLowerCase();
  if (/(?:^|[^a-z0-9])(p0|critical|smoke|health|login|auth|security|uat|core)(?:$|[^a-z0-9])/.test(s)) return 'P0';
  if (framework === 'playwright' || framework === 'cypress' || framework === 'wdio') return 'P1';
  return 'P2';
}

export function caseFields({ project, file, sha256: digest }) {
  return {
    externalProjectUid: project.uid,
    externalProjectName: project.name.slice(0, 120),
    externalRoot: normPath(project.root).slice(0, 380),
    externalRelPath: normPath(file.relPath).slice(0, 380),
    externalSha256: digest,
    framework: file.framework,
    commandTemplate: file.command.slice(0, 380),
    copyKind: project.copyKind,
    sizeBytes: file.sizeBytes,
    registerContract: EXTERNAL_E2E_CONTRACT,
    executionStatus: 'NOT_EXECUTED',
    readOnly: true,
    evidenceEligible: false,
    realNameSignatures: 0,
  };
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export const TMS_CSV_HEADER = Object.freeze([
  'ID', 'Title', 'Section', 'Type', 'Priority', 'Severity', 'Tags', 'Refs',
  'Preconditions', 'Steps', 'Expected Result', 'Custom Fields', 'Review Status',
]);

export function toTmsCasesCsv(catalog) {
  validateCatalog(catalog);
  const rows = [TMS_CSV_HEADER];
  for (const project of catalog.projects) {
    for (const file of project.e2eFiles) {
      rows.push([
        file.caseUid,
        `${project.name} :: ${file.relPath}`,
        `外部E2E / ${project.name} / ${file.framework}`,
        'automated',
        priorityOf({ framework: file.framework, relPath: file.relPath }),
        'major',
        ['external-e2e', file.framework, project.copyKind].join(';'),
        ['EXTERNAL-E2E', project.name].join(';'),
        `外部只读项目 ${project.root}；未执行外部代码；执行前需人工信任并在平台内发起运行`,
        file.command,
        '平台内执行后按真实 JUnit / 运行证据摄入结果；登记本身不产生 PASS 结论',
        JSON.stringify(caseFields({ project, file, sha256: file.sha256 })),
        'draft',
      ]);
    }
  }
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function validateCatalog(catalog) {
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
    fail('EXT_E2E_INVALID_CATALOG', 'catalog must be an object');
  }
  if (catalog.contract !== EXTERNAL_E2E_CONTRACT) fail('EXT_E2E_INVALID_CONTRACT', 'unexpected contract');
  if (!Array.isArray(catalog.projects)) fail('EXT_E2E_INVALID_CATALOG', 'projects must be an array');
  const seenProjects = new Set(), seenCases = new Set();
  let total = 0;
  for (const p of catalog.projects) {
    if (!p || typeof p.root !== 'string' || !p.root) fail('EXT_E2E_INVALID_CATALOG', 'project root required');
    if (p.copyKind !== 'primary') continue;
    const uid = externalProjectUid(p.root);
    if (p.uid !== uid) fail('EXT_E2E_UID_MISMATCH', 'project uid mismatch');
    if (seenProjects.has(uid)) fail('EXT_E2E_DUPLICATE_PROJECT', `duplicate project ${uid}`);
    seenProjects.add(uid);
    if (!Array.isArray(p.e2eFiles)) fail('EXT_E2E_INVALID_CATALOG', 'e2eFiles must be an array');
    for (const f of p.e2eFiles) {
      if (!f || !f.relPath || !/^[0-9a-f]{64}$/.test(f.sha256 || '')) {
        fail('EXT_E2E_INVALID_FILE', 'e2e file requires relPath and sha256');
      }
      if (!FRAMEWORKS.includes(f.framework)) fail('EXT_E2E_INVALID_FRAMEWORK', 'unknown framework');
      if (!isExecutableE2eFile(f.relPath)) fail('EXT_E2E_ARTIFACT', `non-executable artifact: ${f.relPath}`);
      if (!f.caseUid || f.caseUid !== externalCaseUid(p.root, f.relPath)) {
        fail('EXT_E2E_UID_MISMATCH', 'case uid mismatch');
      }
      if (seenCases.has(f.caseUid)) fail('EXT_E2E_DUPLICATE_CASE', 'duplicate case uid');
      seenCases.add(f.caseUid);
      total++;
    }
  }
  return { primaryProjects: seenProjects.size, cases: total };
}

export function catalogDigest(catalog) {
  validateCatalog(catalog);
  return sha256(JSON.stringify({
    contract: catalog.contract,
    version: catalog.version,
    githubAllowlistDigest: catalog.githubAllowlist?.digest ?? null,
    projects: catalog.projects.map(p => ({
      uid: p.uid, root: p.root, copyKind: p.copyKind,
      githubRepo: p.githubRepo ?? null,
      files: p.e2eFiles.map(f => [f.caseUid, f.relPath, f.sha256, f.framework]),
    })),
  }));
}
