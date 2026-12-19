/**
 * ATS-110 -- unit tests of the session-hardening helpers in server/core.mjs.
 *
 *   UT-110-01..04  portFallbackPolicy truth table (docs/53 §3.1);
 *   UT-110-05..08  handshake write/read/remove round trip, corrupt/missing
 *                  tolerance, atomic write (no tmp leftover), shape check.
 *
 * Port discipline: no port literal. Ports are freePort() values or small
 * synthetic integers that are never bound.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { portFallbackPolicy, handshakePath, writeHandshake, readHandshake, removeHandshake } from '../server/core.mjs';
import { freePort } from './helpers/free-port.mjs';

const root = path.resolve(import.meta.dirname, '..');
const scratch = path.join(root, '.ats110-scratch');
fs.mkdirSync(scratch, { recursive: true });
const dir = fs.mkdtempSync(path.join(scratch, 'ut-'));

test('UT-110-01: explicit ATS_PORT_FALLBACK=random wins over any ATS_PORT', async () => {
  const port = await freePort();
  assert.equal(portFallbackPolicy({ ATS_PORT_FALLBACK: 'random', ATS_PORT: String(port) }), 'random');
  assert.equal(portFallbackPolicy({ ATS_PORT_FALLBACK: 'random' }), 'random');
});

test('UT-110-02: explicit ATS_PORT_FALLBACK=off wins over any ATS_PORT', async () => {
  const port = await freePort();
  assert.equal(portFallbackPolicy({ ATS_PORT_FALLBACK: 'off', ATS_PORT: String(port) }), 'off');
  assert.equal(portFallbackPolicy({ ATS_PORT_FALLBACK: 'off' }), 'off');
});

test('UT-110-03: an EXPLICIT ATS_PORT with no fallback flag is strict (ATS-105 contract)', async () => {
  const port = await freePort();
  assert.equal(portFallbackPolicy({ ATS_PORT: String(port) }), 'off');
});

test('UT-110-04: the DEFAULT port (no ATS_PORT) falls back; unknown flag values are not guesses', async () => {
  assert.equal(portFallbackPolicy({}), 'random');
  // An unknown value is neither 'random' nor 'off': it must not silently
  // enable the fallback. The explicit-port rule still applies.
  assert.equal(portFallbackPolicy({ ATS_PORT_FALLBACK: 'yes' }), 'random'); // no ATS_PORT -> default rule
  const port = await freePort();
  assert.equal(portFallbackPolicy({ ATS_PORT_FALLBACK: 'yes', ATS_PORT: String(port) }), 'off');
});

const record = (port) => ({
  schema: 1, pid: process.pid, port, host: '127.0.0.1',
  url: `http://127.0.0.1:${port}`, startedAt: new Date().toISOString(),
  requestedPort: port, fallback: null,
});

test('UT-110-05: the handshake round-trips through write/read and removeHandshake deletes it', async () => {
  const port = await freePort();
  const file = path.join(dir, 'roundtrip.json');
  writeHandshake(record(port), file);
  const back = readHandshake(file);
  assert.equal(back.port, port);
  assert.equal(back.pid, process.pid);
  assert.equal(back.fallback, null);
  removeHandshake(file);
  assert.equal(readHandshake(file), null);
  // Removing a missing file is a no-op, never a throw.
  removeHandshake(file);
});

test('UT-110-06: a missing or corrupt handshake reads as null, never throws', () => {
  assert.equal(readHandshake(path.join(dir, 'does-not-exist.json')), null);
  const corrupt = path.join(dir, 'corrupt.json');
  fs.writeFileSync(corrupt, '{not json', 'utf8');
  assert.equal(readHandshake(corrupt), null);
  const empty = path.join(dir, 'empty.json');
  fs.writeFileSync(empty, '', 'utf8');
  assert.equal(readHandshake(empty), null);
});

test('UT-110-07: the write is atomic -- no tmp file is left behind', async () => {
  const port = await freePort();
  const file = path.join(dir, 'atomic.json');
  writeHandshake(record(port), file);
  const leftovers = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));
  assert.deepEqual(leftovers, [], 'a completed write must not leave a tmp file');
  assert.ok(fs.existsSync(file));
});

test('UT-110-08: the shape check refuses wrong records (schema/port/pid/host/fallback)', async () => {
  const port = await freePort();
  const bad = [
    { ...record(port), schema: 2 },
    { ...record(port), port: -1 },
    { ...record(port), port: 70000 },
    { ...record(port), port: 'not-a-number' },
    { ...record(port), pid: 0 },
    { ...record(port), host: '' },
    { ...record(port), startedAt: null },
    { ...record(port), fallback: { reason: 'port-conflict' } }, // no requestedPort
    { ...record(port), fallback: 'port-conflict' },
  ];
  for (const [i, r] of bad.entries()) {
    const file = path.join(dir, `bad-${i}.json`);
    fs.writeFileSync(file, JSON.stringify(r), 'utf8');
    assert.equal(readHandshake(file), null, `bad record #${i} must be refused`);
  }
  // A well-formed fallback record IS accepted.
  const ok = path.join(dir, 'fallback.json');
  fs.writeFileSync(ok, JSON.stringify({ ...record(port), fallback: { requestedPort: port, reason: 'port-conflict' } }), 'utf8');
  assert.equal(readHandshake(ok).fallback.requestedPort, port);
});

test('UT-110-09: handshakePath lives in the data directory next to the lock', () => {
  const p = handshakePath(dir);
  assert.equal(p, path.join(dir, 'bridge-handshake.json'));
});

test.after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});