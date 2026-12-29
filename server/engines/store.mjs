/**
 * ATS-304 / ai-engine-evidence/v1 -- local-first persistence injected into
 * the HTTP handler. Lives inside server/ so the desktop Bridge stays
 * self-contained (ATS-211 M3a copies the whole server/ tree).
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalizeRun, normalizeAttempt, runIdOf, digestOf } from './model.mjs';
import { ENGINE_CONTRACT_VERSION } from './contract.mjs';

const EMPTY = () => ({ contract: ENGINE_CONTRACT_VERSION, runs: [], attempts: [] });

export function createEngineStore(dataDir) {
  const dir = path.join(String(dataDir), 'engines');
  const file = path.join(dir, 'state.json');
  fs.mkdirSync(dir, { recursive: true });
  function load() {
    if (!fs.existsSync(file)) return EMPTY();
    const state = { ...EMPTY(), ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    return state;
  }
  function write(state) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, file);
  }
  function addRun(input) {
    const state = load();
    const prev = state.runs.find(r => r.id === runIdOf(input));
    const run = normalizeRun(prev ? { ...input, status: input.status ?? prev.status } : input);
    const i = state.runs.findIndex(r => r.id === run.id);
    if (i >= 0) state.runs[i] = { ...state.runs[i], ...run, attempts: state.runs[i].attempts };
    else state.runs.push(run);
    write(state);
    return state.runs.find(r => r.id === run.id);
  }
  function addAttempt(runId, input) {
    const state = load();
    const run = state.runs.find(r => r.id === runId);
    if (!run) throw Object.assign(new Error(`unknown run ${runId}`), { code: 'ENGINE_UNKNOWN_RUN' });
    const attempt = normalizeAttempt(run, input);
    state.attempts.push(attempt);
    run.attempts.push(attempt.id);
    run.status = attempt.status === 'failed' ? 'failed' : (run.status === 'running' ? 'passed' : run.status);
    run.digest = digestOf({ ...run, digest: undefined, attempts: undefined });
    write(state);
    return attempt;
  }
  function snapshot() { return load(); }
  return { dir, load, snapshot, addRun, addAttempt };
}
