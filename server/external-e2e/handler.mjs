/**
 * ai-external-e2e-catalog/v1 -- READ-ONLY Bridge HTTP handler.
 *
 * Mounted as a self-dispatching handler alongside the TMS handler. Never reads
 * for execution, edits, moves or runs any file in an external project; serves
 * only the verified ICHOR-side catalog metadata.
 *
 * Foreign paths return false so the Bridge fallback still runs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { EXTERNAL_E2E_CONTRACT, catalogDigest } from './catalog.mjs';
import { GITHUB_OWNERSHIP_CONTRACT, githubAllowlistDigest } from './ownership.mjs';

function respond(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(obj));
  return true;
}

export function createExternalE2eHandler({ root }) {
  const dir = path.join(String(root), 'docs', 'evidence', 'EXTERNAL-E2E');
  const catalogFile = path.join(dir, 'discovery.json');
  return async function externalE2eHandler(req, res) {
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    if (p !== '/api/external-e2e/catalog' && p !== '/api/external-e2e/cases') return false;
    if (req.method !== 'GET') return respond(res, 405, { error: 'EXTERNAL_E2E_READONLY' });
    if (!fs.existsSync(catalogFile)) return respond(res, 404, { error: 'EXTERNAL_E2E_CATALOG_NOT_FOUND' });
    let catalog;
    try { catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8')); }
    catch { return respond(res, 409, { error: 'EXTERNAL_E2E_CATALOG_UNREADABLE' }); }
    if (catalog.contract !== EXTERNAL_E2E_CONTRACT || catalog.digest !== catalogDigest(catalog)) {
      return respond(res, 409, { error: 'EXTERNAL_E2E_CATALOG_DIGEST_MISMATCH' });
    }
    // When a GitHub ownership allowlist is bound, verify the stored allowlist
    // digest so no catalog can claim ownership without the authoritative list.
    if (catalog.githubAllowlist) {
      const wl = catalog.githubAllowlist;
      if (wl.contract !== GITHUB_OWNERSHIP_CONTRACT
          || typeof wl.path !== 'string' || wl.path.includes('..')
          || !/^[0-9a-f]{64}$/.test(String(wl.digest || ''))) {
        return respond(res, 409, { error: 'EXTERNAL_E2E_ALLOWLIST_MISMATCH' });
      }
      const allowFile = path.join(String(root), wl.path);
      let stored;
      try { stored = JSON.parse(fs.readFileSync(allowFile, 'utf8')); }
      catch { return respond(res, 409, { error: 'EXTERNAL_E2E_ALLOWLIST_MISSING' }); }
      if (stored.contract !== GITHUB_OWNERSHIP_CONTRACT
          || stored.digest !== wl.digest || githubAllowlistDigest(stored) !== wl.digest
          || stored.account !== wl.account || stored.repos?.length !== wl.repoCount) {
        return respond(res, 409, { error: 'EXTERNAL_E2E_ALLOWLIST_MISMATCH' });
      }
    }
    if (p === '/api/external-e2e/catalog') {
      return respond(res, 200, {
        contract: catalog.contract, digest: catalog.digest, roots: catalog.roots,
        githubAllowlist: catalog.githubAllowlist ?? null,
        projects: catalog.projects.map(x => ({
          uid: x.uid, name: x.name, root: x.root, copyKind: x.copyKind,
          githubRepo: x.githubRepo ?? null, githubUrl: x.githubUrl ?? null,
          framework: x.framework, e2eCount: x.e2eFiles.length,
          nativePlaywrightRoot: x.nativePlaywrightRoot, redirectedFrom: x.redirectedFrom ?? null,
        })),
        excludedCount: catalog.excluded.length,
        containerRedirects: catalog.containerRedirects ?? [],
        honestyBoundary: catalog.honestyBoundary,
      });
    }
    const uid = u.searchParams.get('project');
    const projects = uid ? catalog.projects.filter(x => x.uid === uid) : catalog.projects;
    return respond(res, 200, {
      contract: catalog.contract, digest: catalog.digest,
      githubAllowlist: catalog.githubAllowlist ?? null,
      cases: projects.flatMap(x => x.e2eFiles.map(f => ({
        ...f, projectUid: x.uid, projectName: x.name, projectRoot: x.root,
        githubRepo: x.githubRepo ?? null,
      }))),
    });
  };
}
