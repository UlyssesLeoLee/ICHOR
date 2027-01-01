/**
 * ai-external-e2e-github-ownership/v1 -- PURE ownership intersection core.
 *
 * The owner's GitHub repository list (captured via authenticated `gh api`) is
 * the authoritative allowlist. A local project enters the external E2E catalog
 * ONLY when its `git remote get-url origin` resolves to a github.com
 * `owner/repo` present in that allowlist.
 *
 * Design rules:
 *   * Read-only: no network, no subprocess, no file mutation here.
 *   * Case-insensitive repo matching for GitHub, preserving canonical casing
 *     from the allowlist (e.g. local `MNEMOSYNE` -> `UlyssesLeoLee/mnemosyne`).
 *   * Foreign remotes (e.g. NousResearch/hermes-agent) and non-git directories
 *     never match; they are reported as excluded, not silently accepted.
 *   * Deterministic digest over contract + account + sorted unique repo keys,
 *     with no wall-clock or credential fields.
 */
import { sha256, fail } from './catalog.mjs';

export const GITHUB_OWNERSHIP_CONTRACT = 'ai-external-e2e-github-ownership/v1';

const SEGMENT = /^[A-Za-z0-9_.-]+$/;

export function githubRepoKey(fullName) {
  const s = String(fullName ?? '').trim().replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  const parts = s.split('/');
  if (parts.length !== 2 || !parts.every(p => SEGMENT.test(p) && p !== '.' && p !== '..')) return null;
  return `${parts[0].toLowerCase()}/${parts[1].toLowerCase()}`;
}

/** Parse a github.com origin URL into canonical owner/repo parts, or null. */
export function parseGitHubRemote(url) {
  const s = String(url ?? '').trim();
  if (!s || /\s/.test(s)) return null;
  let rest = null;
  const sshScp = s.match(/^git@github\.com:([^/]+\/[^/]+?)(?:\.git)?\/?$/i);
  if (sshScp) rest = sshScp[1];
  if (!rest) {
    try {
      const u = new URL(s);
      if (u.hostname.toLowerCase() !== 'github.com') return null;
      if (!/^(https?|ssh|git):$/.test(u.protocol)) return null;
      const parts = u.pathname.replace(/^\/+|\/+$/g, '').split('/');
      if (parts.length !== 2) return null;
      rest = `${parts[0]}/${parts[1].replace(/\.git$/i, '')}`;
    } catch { return null; }
  }
  const key = githubRepoKey(rest);
  if (!key) return null;
  const [owner, repo] = key.split('/');
  return { owner, repo, fullName: `${owner}/${repo}` };
}

export function githubAllowlistDigest(doc) {
  const repos = [...new Set((doc?.repos || []).map(githubRepoKey).filter(Boolean))].sort();
  return sha256(JSON.stringify({
    contract: GITHUB_OWNERSHIP_CONTRACT,
    account: String(doc?.account ?? '').toLowerCase(),
    repos,
  }));
}

/** Validate the captured allowlist; returns { account, repoCount, keys, canonicalByKey, digest }. */
export function validateGithubAllowlist(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    fail('EXT_E2E_INVALID_ALLOWLIST', 'allowlist must be an object');
  }
  if (doc.contract !== GITHUB_OWNERSHIP_CONTRACT) {
    fail('EXT_E2E_INVALID_ALLOWLIST_CONTRACT', 'unexpected allowlist contract');
  }
  if (typeof doc.account !== 'string' || !/^[A-Za-z0-9_-]+$/.test(doc.account)) {
    fail('EXT_E2E_INVALID_ALLOWLIST', 'account is required');
  }
  if (!Array.isArray(doc.repos) || doc.repos.length === 0) {
    fail('EXT_E2E_INVALID_ALLOWLIST', 'repos must be a non-empty array');
  }
  const keys = new Set(), canonicalByKey = new Map();
  for (const r of doc.repos) {
    if (typeof r !== 'string') fail('EXT_E2E_INVALID_ALLOWLIST', 'repo must be a string');
    const key = githubRepoKey(r);
    if (!key) fail('EXT_E2E_INVALID_ALLOWLIST', `invalid repo: ${r}`);
    if (keys.has(key)) fail('EXT_E2E_DUPLICATE_GITHUB_REPO', `duplicate repo ${key}`);
    keys.add(key);
    canonicalByKey.set(key, r.trim().replace(/^\/+|\/+$/g, ''));
  }
  const asList = doc.repos.map(r => r.trim().replace(/^\/+|\/+$/g, ''));
  if (JSON.stringify(asList) !== JSON.stringify([...asList].sort())) {
    fail('EXT_E2E_ALLOWLIST_UNSORTED', 'repos must be sorted unique canonical full_name values');
  }
  const digest = githubAllowlistDigest(doc);
  if (doc.digest !== digest) fail('EXT_E2E_ALLOWLIST_DIGEST_MISMATCH', 'allowlist digest mismatch');
  return { account: doc.account, repoCount: keys.size, keys, canonicalByKey, digest };
}

/** Check an origin URL against a validated allowlist. */
export function matchGithubOwnership(remoteUrl, allowlist) {
  const parsed = parseGitHubRemote(remoteUrl);
  if (!parsed) return { matched: false, remoteKey: null, githubRepo: null, githubUrl: null };
  const info = validateGithubAllowlist(allowlist);
  const key = parsed.fullName.toLowerCase();
  const matched = info.keys.has(key);
  const canonical = matched ? info.canonicalByKey.get(key) : null;
  return {
    matched,
    remoteKey: key,
    githubRepo: canonical,
    githubUrl: canonical ? `https://github.com/${canonical}` : null,
  };
}
