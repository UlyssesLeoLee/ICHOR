import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  EXTERNAL_E2E_CONTRACT, CATALOG_VERSION, FRAMEWORKS, COPY_KINDS,
  externalProjectUid, externalCaseUid, classifyCopyKind,
  isExecutableE2eFile, classifyFramework, frameworkForFile,
  commandTemplate, priorityOf, caseFields, toTmsCasesCsv,
  validateCatalog, catalogDigest, sha256,
} from '../server/external-e2e/catalog.mjs';
import { parseCasesCsv } from '../server/tms/model.mjs';
import { createExternalE2eHandler } from '../server/external-e2e/handler.mjs';
import {
  GITHUB_OWNERSHIP_CONTRACT, githubRepoKey, parseGitHubRemote,
  githubAllowlistDigest, validateGithubAllowlist, matchGithubOwnership,
} from '../server/external-e2e/ownership.mjs';

function sampleCatalog() {
  const root = 'F:/SampleProject';
  const rel = 'tests/e2e/checkout.spec.ts';
  return {
    contract: EXTERNAL_E2E_CONTRACT,
    version: CATALOG_VERSION,
    roots: ['F:/'],
    projects: [{
      uid: externalProjectUid(root),
      name: 'SampleProject',
      root,
      copyKind: 'primary',
      framework: 'playwright',
      markers: ['package.json'],
      configs: ['playwright.config.ts'],
      filesScanned: 12,
      nativePlaywrightRoot: true,
      e2eFiles: [{
        caseUid: externalCaseUid(root, rel),
        relPath: rel,
        framework: 'playwright',
        sha256: sha256('sample e2e source'),
        sizeBytes: 18,
        mtimeMs: 1700000000000,
        command: commandTemplate({ framework: 'playwright', root, relPath: rel, configs: ['playwright.config.ts'] }),
        priority: 'P1',
      }],
    }],
    excluded: [],
    containerRedirects: [],
    honestyBoundary: 'read-only',
  };
}

test('EEC-01: contract vocabulary is frozen and versioned', () => {
  assert.equal(EXTERNAL_E2E_CONTRACT, 'ai-external-e2e-catalog/v1');
  assert.equal(CATALOG_VERSION, 1);
  assert.ok(FRAMEWORKS.includes('playwright') && FRAMEWORKS.includes('pytest') && FRAMEWORKS.includes('rust-cargo'));
  assert.deepEqual([...COPY_KINDS], ['primary', 'worktree', 'copy', 'snapshot']);
});

test('EEC-02: project and case UIDs are stable and path-normalised', () => {
  assert.equal(externalProjectUid('F:\\SampleProject'), externalProjectUid('F:/SampleProject'));
  assert.equal(externalProjectUid('f:/sampleproject'), externalProjectUid('F:/SampleProject'));
  assert.notEqual(externalProjectUid('F:/A'), externalProjectUid('F:/B'));
  assert.equal(externalCaseUid('F:/A', 'tests/a.spec.ts'), externalCaseUid('F:/A', 'tests/a.spec.ts'));
  assert.notEqual(externalCaseUid('F:/A', 'tests/a.spec.ts'), externalCaseUid('F:/B', 'tests/a.spec.ts'));
  assert.match(externalProjectUid('F:/A'), /^extproj_[0-9a-f]{20}$/);
  assert.match(externalCaseUid('F:/A', 'tests/a.spec.ts'), /^ext_e2e_[0-9a-f]{20}$/);
});

test('EEC-03: duplicate / worktree / copy / snapshot classification', () => {
  assert.equal(classifyCopyKind('F:/XINGTIAN'), 'primary');
  assert.equal(classifyCopyKind('F:/XINGTIAN_wt'), 'worktree');
  assert.equal(classifyCopyKind('F:/ICHOR-wt'), 'worktree');
  assert.equal(classifyCopyKind('F:/.claude/worktrees/pithos/tests'), 'worktree');
  assert.equal(classifyCopyKind('F:/SecurityFabric - 副本'), 'copy');
  assert.equal(classifyCopyKind('F:/im1-review-tmp'), 'snapshot');
  assert.equal(classifyCopyKind('F:/pime-gate/m3/01_Source'), 'snapshot');
});

test('EEC-04: artifact, helper and non-E2E file exclusion', () => {
  const keep = [
    'tests/e2e/checkout.spec.ts',
    'tests/atlas/test_atlas_mcp_e2e.py',
    'crates/memory-server/tests/server_e2e.rs',
    'tools/e2e_admin_smoke.sh',
    'features/login.feature',
    'tools/commerce-e2e/uat/journeys/journey-guest-browse.mjs',
  ];
  for (const p of keep) assert.equal(isExecutableE2eFile(p), true, p);
  const drop = [
    'docs/e2e/result.json', 'docs/e2e/report.md', 'docs/e2e/01.png',
    'docs/e2e/run.log', 'tests/e2e/_output/shot.png', 'tests/e2e/lib.mjs',
    'tests/e2e/run.mjs', 'tests/e2e/seed.py', 'tests/e2e/conftest.py',
    'tools/e2e_shared_metrics_staging.py', 'tests/e2e/Invoke-E2E.ps1',
    'tests/e2e/tsconfig.e2e.json', 'tests/e2e/.hidden.spec.ts',
  ];
  for (const p of drop) assert.equal(isExecutableE2eFile(p), false, p);
});

test('EEC-05: project framework classification prefers explicit configs', () => {
  assert.equal(classifyFramework({ files: ['a.spec.ts'], configs: ['playwright.config.ts'] }), 'playwright');
  assert.equal(classifyFramework({ files: ['a.spec.js'], configs: ['cypress.config.js'] }), 'cypress');
  assert.equal(classifyFramework({ files: ['a.test.js'], configs: ['wdio.conf.js'] }), 'wdio');
  assert.equal(classifyFramework({ files: ['test_a_e2e.py'], configs: ['pytest.ini'] }), 'pytest');
  assert.equal(classifyFramework({ files: ['tests/server_e2e.rs'], hasCargoToml: true }), 'rust-cargo');
});

test('EEC-06: per-file framework classification handles mixed-language projects', () => {
  const opts = { configs: ['playwright.config.ts', 'apps/desktop/e2e/core/playwright.config.ts'], hasCargoToml: true };
  assert.equal(frameworkForFile('apps/desktop/e2e/core/flow.spec.ts', opts), 'playwright');
  assert.equal(frameworkForFile('tests/agent/test_iron_proxy_e2e.py', opts), 'pytest');
  assert.equal(frameworkForFile('crates/memory-server/tests/server_e2e.rs', opts), 'rust-cargo');
  assert.equal(frameworkForFile('tools/e2e_admin_smoke.sh', opts), 'shell');
  assert.equal(frameworkForFile('features/login.feature', opts), 'bdd');
  assert.equal(frameworkForFile('tools/commerce-e2e/uat/journeys/journey.mjs', opts), 'other-e2e');
});

test('EEC-07: command templates are deterministic and never executed here', () => {
  const o = { root: 'F:/Sample', relPath: 'tests/e2e/checkout.spec.ts', configs: ['playwright.config.ts'] };
  assert.equal(commandTemplate({ ...o, framework: 'playwright' }), 'cd "F:/Sample" && npx playwright test "tests/e2e/checkout.spec.ts" --config="playwright.config.ts"');
  assert.equal(commandTemplate({ ...o, framework: 'pytest' }), 'cd "F:/Sample" && pytest "tests/e2e/checkout.spec.ts"');
  assert.equal(commandTemplate({ ...o, framework: 'rust-cargo', relPath: 'crates/x/tests/server_e2e.rs' }), 'cd "F:/Sample" && cargo test --test "server_e2e"');
  assert.equal(commandTemplate({ ...o, framework: 'shell', relPath: 'tools/e2e.sh' }), 'cd "F:/Sample" && bash "tools/e2e.sh"');
  assert.equal(commandTemplate({ ...o, framework: 'bdd', relPath: 'features/a.feature', configs: ['cucumber.js'] }), 'cd "F:/Sample" && npx cucumber-js "features/a.feature"');
});

test('EEC-08: priority reflects critical-path tokens', () => {
  assert.equal(priorityOf({ framework: 'pytest', relPath: 'tests/e2e/login_smoke.py' }), 'P0');
  assert.equal(priorityOf({ framework: 'playwright', relPath: 'tests/e2e/checkout.spec.ts' }), 'P1');
  assert.equal(priorityOf({ framework: 'shell', relPath: 'tools/e2e_admin_smoke.sh' }), 'P0');
  assert.equal(priorityOf({ framework: 'shell', relPath: 'tools/e2e_admin_in_cluster.sh' }), 'P2');
});

test('EEC-09: TMS cases-csv round-trip preserves read-only honesty fields', () => {
  const c = sampleCatalog();
  const csv = toTmsCasesCsv(c);
  const parsed = parseCasesCsv(csv, { actor: 'local-human' });
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.cases.length, 1);
  const rec = parsed.cases[0];
  assert.equal(rec.uid, c.projects[0].e2eFiles[0].caseUid);
  assert.equal(rec.reviewStatus, 'draft');
  assert.equal(rec.updatedBy, 'local-human');
  assert.equal(rec.customFields.executionStatus, 'NOT_EXECUTED');
  assert.equal(rec.customFields.readOnly, true);
  assert.equal(rec.customFields.evidenceEligible, false);
  assert.equal(rec.customFields.realNameSignatures, 0);
  assert.equal(rec.customFields.externalSha256, c.projects[0].e2eFiles[0].sha256);
  assert.equal(rec.customFields.framework, 'playwright');
  assert.match(rec.steps[0].action, /^cd "F:\/SampleProject" && npx playwright test/);
});

test('EEC-10: catalog validation rejects drift, duplicates and artifacts', () => {
  const c = sampleCatalog();
  assert.deepEqual(validateCatalog(c), { primaryProjects: 1, cases: 1 });
  assert.equal(catalogDigest(c), catalogDigest(sampleCatalog()));
  const bad = (mutate) => { const d = sampleCatalog(); mutate(d); return d; };
  assert.throws(() => validateCatalog(bad(d => { d.contract = 'wrong'; })), /unexpected contract/);
  assert.throws(() => validateCatalog(bad(d => { d.projects[0].uid = 'extproj_wrong'; })), /project uid mismatch/);
  assert.throws(() => validateCatalog(bad(d => { d.projects.push({ ...d.projects[0] }); })), /duplicate project/);
  assert.throws(() => validateCatalog(bad(d => { d.projects[0].e2eFiles.push({ ...d.projects[0].e2eFiles[0] }); })), /duplicate case/);
  assert.throws(() => validateCatalog(bad(d => { d.projects[0].e2eFiles[0].sha256 = 'x'; })), /sha256/);
  assert.throws(() => validateCatalog(bad(d => { d.projects[0].e2eFiles[0].relPath = 'docs/e2e/report.png'; })), /non-executable artifact/);
  assert.throws(() => validateCatalog(bad(d => { d.projects[0].e2eFiles[0].framework = 'unknown'; })), /unknown framework/);
  const changed = bad(d => { d.projects[0].e2eFiles[0].sha256 = sha256('changed'); });
  assert.notEqual(catalogDigest(changed), catalogDigest(c));
});

test('EEC-11: case fields never embed external file body and never claim sign-off', () => {
  const c = sampleCatalog();
  const fields = caseFields({ project: c.projects[0], file: c.projects[0].e2eFiles[0], sha256: 'a'.repeat(64) });
  assert.equal(fields.externalSha256, 'a'.repeat(64));
  assert.equal(fields.realNameSignatures, 0);
  assert.equal(fields.readOnly, true);
  assert.equal(fields.evidenceEligible, false);
  assert.equal(fields.executionStatus, 'NOT_EXECUTED');
  assert.equal(Object.keys(fields).length, 14);
  for (const v of Object.values(fields)) assert.ok(typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean');
});

function fakeRes() {
  return { status: 0, body: null, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
}

test('EEC-12: read-only handler rejects foreign paths, writes and missing catalog', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ichor-ext-e2e-'));
  try {
    const handler = createExternalE2eHandler({ root: dir });
    const foreign = await handler({ method: 'GET', url: '/api/health' }, fakeRes());
    assert.equal(foreign, false);
    const post = fakeRes();
    assert.equal(await handler({ method: 'POST', url: '/api/external-e2e/catalog' }, post), true);
    assert.equal(post.status, 405);
    assert.equal(post.body.error, 'EXTERNAL_E2E_READONLY');
    const missing = fakeRes();
    assert.equal(await handler({ method: 'GET', url: '/api/external-e2e/catalog' }, missing), true);
    assert.equal(missing.status, 404);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('EEC-13: read-only handler serves verified catalog and rejects digest drift', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ichor-ext-e2e-'));
  try {
    const out = path.join(dir, 'docs', 'evidence', 'EXTERNAL-E2E');
    fs.mkdirSync(out, { recursive: true });
    const c = sampleCatalog();
    c.digest = catalogDigest(c);
    const cf = path.join(out, 'discovery.json');
    fs.writeFileSync(cf, JSON.stringify(c), 'utf8');
    const handler = createExternalE2eHandler({ root: dir });
    const overview = fakeRes();
    assert.equal(await handler({ method: 'GET', url: '/api/external-e2e/catalog' }, overview), true);
    assert.equal(overview.status, 200);
    assert.equal(overview.body.projects.length, 1);
    assert.equal(overview.body.projects[0].e2eCount, 1);
    const cases = fakeRes();
    assert.equal(await handler({ method: 'GET', url: `/api/external-e2e/cases?project=${c.projects[0].uid}` }, cases), true);
    assert.equal(cases.status, 200);
    assert.equal(cases.body.cases.length, 1);
    assert.equal(cases.body.cases[0].projectName, 'SampleProject');
    const other = fakeRes();
    await handler({ method: 'GET', url: '/api/external-e2e/cases?project=extproj_missing' }, other);
    assert.equal(other.body.cases.length, 0);
    c.digest = '0'.repeat(64);
    fs.writeFileSync(cf, JSON.stringify(c), 'utf8');
    const bad = fakeRes();
    assert.equal(await handler({ method: 'GET', url: '/api/external-e2e/catalog' }, bad), true);
    assert.equal(bad.status, 409);
    assert.equal(bad.body.error, 'EXTERNAL_E2E_CATALOG_DIGEST_MISMATCH');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

function sampleAllowlist() {
  const doc = {
    contract: GITHUB_OWNERSHIP_CONTRACT,
    account: 'UlyssesLeoLee',
    repos: [
      'SayAtelier/DOKIPON', 'UlyssesLeoLee/AAD', 'UlyssesLeoLee/ICHOR',
      'UlyssesLeoLee/PITHOS', 'UlyssesLeoLee/mnemosyne',
    ],
  };
  doc.digest = githubAllowlistDigest(doc);
  return doc;
}

test('EEC-14: GitHub origin parser is strict about host and shape', () => {
  assert.equal(githubRepoKey('UlyssesLeoLee/IM1.0.git'), 'ulyssesleolee/im1.0');
  assert.equal(githubRepoKey('SayAtelier/DOKIPON'), 'sayatelier/dokipon');
  assert.equal(githubRepoKey('a/b/c'), null);
  assert.equal(githubRepoKey('../secret'), null);
  const o = parseGitHubRemote('https://github.com/UlyssesLeoLee/AAD.git');
  assert.deepEqual(o, { owner: 'ulyssesleolee', repo: 'aad', fullName: 'ulyssesleolee/aad' });
  assert.equal(parseGitHubRemote('git@github.com:UlyssesLeoLee/IM1.0.git').fullName, 'ulyssesleolee/im1.0');
  assert.equal(parseGitHubRemote('ssh://git@github.com/UlyssesLeoLee/PITHOS.git').fullName, 'ulyssesleolee/pithos');
  assert.equal(parseGitHubRemote('https://github.com/NousResearch/hermes-agent.git').fullName, 'nousresearch/hermes-agent');
  assert.equal(parseGitHubRemote('https://gitlab.com/UlyssesLeoLee/AAD.git'), null);
  assert.equal(parseGitHubRemote('F:/local-only-project'), null);
  assert.equal(parseGitHubRemote(null), null);
});

test('EEC-15: allowlist validation enforces contract, sorting and digest', () => {
  const a = sampleAllowlist();
  const info = validateGithubAllowlist(a);
  assert.equal(info.account, 'UlyssesLeoLee');
  assert.equal(info.repoCount, 5);
  assert.equal(info.digest, a.digest);
  assert.equal(githubAllowlistDigest(a), a.digest);
  const bad = (mutate) => { const d = sampleAllowlist(); mutate(d); return d; };
  assert.throws(() => validateGithubAllowlist(bad(d => { d.contract = 'wrong'; })), /allowlist contract/);
  assert.throws(() => validateGithubAllowlist(bad(d => { d.repos.push('UlyssesLeoLee/AAD'); })), /duplicate repo|sorted/);
  assert.throws(() => validateGithubAllowlist(bad(d => { d.repos.reverse(); })), /sorted/);
  assert.throws(() => validateGithubAllowlist(bad(d => { d.digest = '0'.repeat(64); })), /digest mismatch/);
  assert.throws(() => validateGithubAllowlist(bad(d => { d.repos = []; })), /non-empty/);
});

test('EEC-16: ownership intersection accepts case-insensitive owner repos and rejects foreign/non-git', () => {
  const a = sampleAllowlist();
  const own = matchGithubOwnership('https://github.com/UlyssesLeoLee/mnemosyne.git', a);
  assert.equal(own.matched, true);
  assert.equal(own.githubRepo, 'UlyssesLeoLee/mnemosyne');
  assert.equal(own.githubUrl, 'https://github.com/UlyssesLeoLee/mnemosyne');
  const org = matchGithubOwnership('https://github.com/SayAtelier/DOKIPON.git', a);
  assert.equal(org.matched, true);
  assert.equal(org.githubRepo, 'SayAtelier/DOKIPON');
  const foreign = matchGithubOwnership('https://github.com/NousResearch/hermes-agent.git', a);
  assert.equal(foreign.matched, false);
  assert.equal(foreign.remoteKey, 'nousresearch/hermes-agent');
  assert.equal(foreign.githubRepo, null);
  assert.equal(matchGithubOwnership(null, a).matched, false);
  assert.equal(matchGithubOwnership('F:/StarBackend', a).matched, false);
});

test('EEC-17: read-only handler validates bound GitHub allowlist and rejects tampering', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ichor-ext-e2e-'));
  try {
    const out = path.join(dir, 'docs', 'evidence', 'EXTERNAL-E2E');
    fs.mkdirSync(out, { recursive: true });
    const allow = sampleAllowlist();
    fs.writeFileSync(path.join(out, 'github-repos.json'), JSON.stringify(allow), 'utf8');
    const c = sampleCatalog();
    c.projects[0].githubRepo = 'UlyssesLeoLee/AAD';
    c.githubAllowlist = {
      contract: GITHUB_OWNERSHIP_CONTRACT,
      path: 'docs/evidence/EXTERNAL-E2E/github-repos.json',
      account: allow.account, repoCount: allow.repos.length, digest: allow.digest,
    };
    c.digest = catalogDigest(c);
    const cf = path.join(out, 'discovery.json');
    fs.writeFileSync(cf, JSON.stringify(c), 'utf8');
    const handler = createExternalE2eHandler({ root: dir });
    const ok = fakeRes();
    assert.equal(await handler({ method: 'GET', url: '/api/external-e2e/catalog' }, ok), true);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.githubAllowlist.account, 'UlyssesLeoLee');
    assert.equal(ok.body.projects[0].githubRepo, 'UlyssesLeoLee/AAD');
    c.githubAllowlist.digest = '1'.repeat(64);
    c.digest = catalogDigest(c);
    fs.writeFileSync(cf, JSON.stringify(c), 'utf8');
    const bad = fakeRes();
    assert.equal(await handler({ method: 'GET', url: '/api/external-e2e/catalog' }, bad), true);
    assert.equal(bad.status, 409);
    assert.equal(bad.body.error, 'EXTERNAL_E2E_ALLOWLIST_MISMATCH');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
