/**
 * ATS-302 / ai-wdio-tauri-adapter/v1 -- PURE core (only node:crypto).
 *
 * Validates WebdriverIO CLI / @wdio/tauri-service version compatibility,
 * builds a normalized Tauri capability config from injected host facts, and
 * classifies config/driver failures. Never silently passes a missing binary;
 * every write/config action requires a named human actor.
 */
import { createHash } from 'node:crypto';
import { FORBIDDEN_AUTO_ACTIONS } from '../engines/contract.mjs';

export const WDIO_TAURI_ADAPTER_CONTRACT = 'ai-wdio-tauri-adapter/v1';
export const SUPPORTED_WDIO_MAJOR = Object.freeze([9, 10]);
export const SUPPORTED_SERVICE_MAJOR = Object.freeze([2]);
export const FAILURE_KINDS = Object.freeze(['config', 'driver', 'binary', 'protocol', 'unknown']);

export function canonicalJson(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => canonicalJson(v) ?? 'null').join(',') + ']';
  return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort()
    .map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}
export function digestOf(value) {
  return createHash('sha256').update(canonicalJson(value) ?? 'null', 'utf8').digest('hex');
}
function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}
function obj(v, name) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('WDIO_INVALID_INPUT', `${name} must be an object`);
  return v;
}
function str(v, name, { max = 2000, required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) fail('WDIO_INVALID_INPUT', `${name} is required`);
    return '';
  }
  if (typeof v !== 'string') fail('WDIO_INVALID_INPUT', `${name} must be a string`);
  if (v.length > max) fail('WDIO_INVALID_INPUT', `${name} exceeds ${max} chars`);
  return v;
}
export function requireHuman(input) {
  const o = obj(input, 'input');
  const actor = str(o.actor, 'actor', { max: 160 });
  if (/^(agent|bot|ai|auto)[-_]/i.test(actor) || actor.toLowerCase() === 'auto') {
    fail('WDIO_HUMAN_ONLY_REQUIRED', 'a named human actor is required');
  }
  for (const key of FORBIDDEN_AUTO_ACTIONS) {
    if (o[key] === true || o[key] === 'auto' || o[key] === 'forced') {
      fail('WDIO_HUMAN_ONLY_REQUIRED', `${key} is forbidden`);
    }
  }
  return actor;
}
export function semverMajor(version) {
  const m = String(version || '').trim().match(/^(\d+)\.\d+\.\d+/);
  return m ? Number(m[1]) : null;
}

export function checkCompatibility({ cliVersion, serviceVersion, pluginVersion } = {}) {
  const cliMajor = semverMajor(cliVersion);
  const serviceMajor = semverMajor(serviceVersion);
  const pluginMajor = pluginVersion === undefined || pluginVersion === null ? null : semverMajor(pluginVersion);
  const compatible = SUPPORTED_WDIO_MAJOR.includes(cliMajor)
    && SUPPORTED_SERVICE_MAJOR.includes(serviceMajor)
    && (pluginMajor === null || SUPPORTED_SERVICE_MAJOR.includes(pluginMajor));
  const body = {
    contract: WDIO_TAURI_ADAPTER_CONTRACT,
    cliVersion: str(cliVersion, 'cliVersion', { max: 60 }),
    serviceVersion: str(serviceVersion, 'serviceVersion', { max: 60 }),
    pluginVersion: pluginVersion ? str(pluginVersion, 'pluginVersion', { max: 60 }) : '',
    cliMajor, serviceMajor,
    compatible,
    reason: compatible ? 'supported' : 'unsupported-version-combination',
  };
  return { ...body, digest: digestOf(body) };
}

export function buildTauriConfig(input) {
  const o = obj(input, 'config');
  const actor = requireHuman(o);
  const application = str(o.application, 'application', { max: 1000 });
  if (/^[A-Za-z]:[\\/]/.test(application) && o.allowAbsoluteApplicationPath !== true) {
    fail('WDIO_INVALID_INPUT', 'application must be relative or injected explicitly with allowAbsoluteApplicationPath');
  }
  const body = {
    contract: WDIO_TAURI_ADAPTER_CONTRACT,
    runner: 'local',
    specs: ['examples/wdio-tauri/specs/**/*.spec.mjs'],
    services: ['@wdio/tauri-service'],
    capabilities: [{ browserName: 'tauri', 'tauri:options': { application } }],
    logLevel: 'warn',
    specFileRetries: 0,
    waitforTimeout: 10000,
    connectionRetryTimeout: 30000,
    connectionRetryCount: 1,
    humanActor: actor,
    autoPassOnMissingDriver: false,
  };
  return { ...body, digest: digestOf(body) };
}

export function classifyRunnerFailure(output = '') {
  const text = String(output || '').toLowerCase();
  if (/could not find|no such file|enoent|application.*not found|binary/i.test(text)) return 'binary';
  if (/tauri.driver|msedgedriver|webdriver|session not created|econnrefused|driver/i.test(text)) return 'driver';
  if (/error.*config|invalid option|unknown service|missing.*service|capability|couldn't find plugin|find plugin .*runner/i.test(text)) return 'config';
  if (/protocol|jsonwire|w3c|status code/i.test(text)) return 'protocol';
  return 'unknown';
}

export function describeWdioAdapter() {
  return Object.freeze({
    contract: WDIO_TAURI_ADAPTER_CONTRACT,
    supportedWdioMajor: SUPPORTED_WDIO_MAJOR,
    supportedServiceMajor: SUPPORTED_SERVICE_MAJOR,
    failureKinds: FAILURE_KINDS,
    autoPassOnMissingDriver: false,
  });
}
