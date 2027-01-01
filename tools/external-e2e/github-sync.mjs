#!/usr/bin/env node
/**
 * Capture the authenticated GitHub account's accessible repository allowlist.
 *
 * This is the AUTHORITATIVE ownership source for external E2E catalog
 * intersection. Uses `gh api` (already authenticated locally); writes ONLY
 * inside ICHOR and stores public metadata (full_name), never tokens.
 *
 * Usage:
 *   node tools/external-e2e/github-sync.mjs
 *   node tools/external-e2e/github-sync.mjs --check
 *   node tools/external-e2e/github-sync.mjs --out=docs/evidence/EXTERNAL-E2E/github-repos.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  GITHUB_OWNERSHIP_CONTRACT, githubAllowlistDigest, validateGithubAllowlist,
} from '../../server/external-e2e/ownership.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const DEFAULT_OUT = 'docs/evidence/EXTERNAL-E2E/github-repos.json';
const API = '/user/repos?per_page=100&affiliation=owner,collaborator,organization_member';

function flagsOf(argv) {
  const out = {};
  for (const a of argv) {
    const m = a.match(/^--([a-z-]+)(?:=(.*))?$/);
    if (m) out[m[1]] = m[2] ?? true;
  }
  return out;
}

function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function capture() {
  const account = gh(['api', 'user', '--jq', '.login']);
  const raw = gh(['api', '--paginate', API, '--jq', '.[].full_name']);
  const repos = [...new Set(raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean))].sort();
  const doc = {
    contract: GITHUB_OWNERSHIP_CONTRACT,
    sourceEndpoint: API,
    sourceCommand: `gh api --paginate "${API}" --jq '.[].full_name'`,
    account,
    repos,
  };
  doc.digest = githubAllowlistDigest(doc);
  validateGithubAllowlist(doc);
  return doc;
}

function main() {
  const f = flagsOf(process.argv.slice(2));
  const out = path.resolve(ROOT, String(f.out || DEFAULT_OUT));
  const live = capture();
  const check = f.check === true;
  if (check) {
    if (!fs.existsSync(out)) {
      console.error(`[github-sync] CHECK FAILED: missing ${path.relative(ROOT, out)}`);
      process.exitCode = 1;
      return;
    }
    const stored = JSON.parse(fs.readFileSync(out, 'utf8'));
    const ok = stored.digest === live.digest && stored.account === live.account;
    console.log(`[github-sync] CHECK ${ok ? 'OK' : 'DRIFT'} account=${live.account} repos=${live.repos.length} stored=${stored.repos.length}`);
    if (!ok) process.exitCode = 1;
    return;
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(live, null, 2) + '\n', 'utf8');
  console.log(`[github-sync] account=${live.account} repos=${live.repos.length} digest=${live.digest.slice(0, 12)} out=${path.relative(ROOT, out).split(path.sep).join('/')}`);
}

main();
