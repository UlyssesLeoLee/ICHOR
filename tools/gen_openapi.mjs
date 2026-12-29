/**
 * ATS-511 / ai-api-contract/v1 -- generate OpenAPI 3.1 and event JSON Schema.
 *
 * Contract versions and event vocabulary are imported from the live modules so
 * the generated artifacts cannot silently drift from the implementation.
 * No network calls; no hardcoded host or port.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describeApiContract, AI_API_CONTRACT_VERSION, EVENT_TYPES } from '../server/api-contract.mjs';
import { ENGINE_CONTRACT_VERSION } from '../server/engines/contract.mjs';
import { TMS_CONTRACT_VERSION } from '../server/tms/contract.mjs';
import { DIFF_REVIEW_CONTRACT_VERSION } from '../server/ai/diff-review/contract.mjs';
import { APPROVAL_LOOP_CONTRACT_VERSION } from '../server/ai/approval/contract.mjs';
import { QUALITY_GATE_CONTRACT_VERSION } from '../server/ai/quality-gate/contract.mjs';
import { ASSERTION_GUARD_CONTRACT_VERSION } from '../server/ai/assertion-guard/contract.mjs';
import { ISOLATION_POLICY_CONTRACT_VERSION } from '../server/ai/isolation/contract.mjs';
import { ADVERSARIAL_ST_CONTRACT_VERSION } from '../server/ai/adversarial-st/contract.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const API_DIR = path.join(ROOT, 'docs', 'api');

const jsonRef = (name) => ({ $ref: `#/components/schemas/${name}` });
const ok = (description, schema) => ({
  description,
  content: { 'application/json': { schema } },
});
const humanBody = (description, extra = {}) => ({
  required: true,
  description,
  content: { 'application/json': { schema: { type: 'object', ...extra } } },
});

const ROUTES = [
  // --- health / session (outside token gate for health only) ---
  ['/api/health', 'get', 'Bridge health and runtime mode', 'Health', false],
  ['/api/session', 'get', 'Issue the local session token', 'Session', false],
  // --- ai-test-tms/v1 ---
  ['/api/tms/contract', 'get', 'TMS contract vocabulary', 'Contract', true],
  ['/api/tms/state', 'get', 'Full local TMS state', 'TmsState', true],
  ['/api/tms/audit', 'get', 'Hash-chained TMS audit trail', 'Audit', true],
  ['/api/tms/matrix', 'get', 'Requirement-to-case traceability matrix', 'Matrix', true],
  ['/api/tms/readiness', 'get', 'Release readiness score and gaps', 'Readiness', true],
  ['/api/tms/trend', 'get', 'Execution trend over recorded results', 'Trend', true],
  ['/api/tms/export', 'get', 'Export TMS data (format=junit|csv|markdown)', 'Export', true],
  ['/api/tms/import', 'post', 'Import JUnit XML or CSV results (human actor required)', 'Import', true],
  ['/api/tms/cases', 'post', 'Create a test case (human actor required)', 'HumanWrite', true],
  ['/api/tms/cases/{uid}', 'put', 'Update a test case (human actor required)', 'HumanWrite', true],
  ['/api/tms/cases/{uid}/archive', 'post', 'Archive a test case (human actor required)', 'HumanWrite', true],
  ['/api/tms/plans', 'post', 'Create an execution plan (human actor required)', 'HumanWrite', true],
  ['/api/tms/plans/{id}/close', 'post', 'Close an execution plan (human actor required)', 'HumanWrite', true],
  ['/api/tms/plans/{id}/results', 'post', 'Record plan results (human actor required)', 'HumanWrite', true],
  ['/api/tms/defects', 'post', 'Adjudicate a defect (human actor required)', 'HumanWrite', true],
  ['/api/tms/defects/{id}', 'put', 'Update a defect (human actor required)', 'HumanWrite', true],
  // --- ai-engine-evidence/v1 ---
  ['/api/engines/contract', 'get', 'Dual-engine evidence contract', 'Contract', true],
  ['/api/engines/runs', 'get', 'List Playwright/WDIO runs', 'EngineRuns', true],
  ['/api/engines/runs', 'post', 'Create a normalized run (human actor required)', 'EngineWrite', true],
  ['/api/engines/runs/{id}', 'get', 'Read one run with integrity status', 'EngineRun', true],
  ['/api/engines/runs/{id}/attempts', 'post', 'Record attempt and native evidence (human actor required)', 'EngineWrite', true],
  ['/api/engines/query', 'get', 'Unified projection across engines (filter by engine/status/caseUid/runId)', 'EngineQuery', true],
  // --- five (plus one) W7/W8 contract surfaces ---
  ['/api/diff-review/contract', 'get', `W7/W8 contract: ${DIFF_REVIEW_CONTRACT_VERSION}`, 'Contract', true],
  ['/api/approval-loop/contract', 'get', `W7/W8 contract: ${APPROVAL_LOOP_CONTRACT_VERSION}`, 'Contract', true],
  ['/api/quality-gate/contract', 'get', `W7/W8 contract: ${QUALITY_GATE_CONTRACT_VERSION}`, 'Contract', true],
  ['/api/assertion-guard/contract', 'get', `W7/W8 contract: ${ASSERTION_GUARD_CONTRACT_VERSION}`, 'Contract', true],
  ['/api/isolation/contract', 'get', `W7/W8 contract: ${ISOLATION_POLICY_CONTRACT_VERSION}`, 'Contract', true],
  ['/api/adversarial-st/contract', 'get', `W7/W8 contract: ${ADVERSARIAL_ST_CONTRACT_VERSION}`, 'Contract', true],
];

const FORBIDDEN = ['autoCommit', 'autoMerge', 'autoApprove', 'autoRelease', 'release', 'bypass', 'forcePass'];

export function buildOpenApi() {
  const paths = {};
  for (const [p, method, summary, tag, gated] of ROUTES) {
    const op = {
      tags: [tag],
      summary,
      operationId: `${method}_${p.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`,
      responses: {
        200: ok('Success', jsonRef('Envelope')),
        201: ok('Created', jsonRef('Envelope')),
        400: ok('Invalid input', jsonRef('Error')),
        401: ok('Missing or invalid X-ATS-Token', jsonRef('Error')),
        403: ok('Human-only action refused', jsonRef('Error')),
        404: ok('Not found', jsonRef('Error')),
      },
    };
    if (gated) op.security = [{ AtsSessionToken: [] }];
    if (['post', 'put'].includes(method)) {
      op.requestBody = humanBody(
        `Human actor required; forbidden fields: ${FORBIDDEN.join(', ')}`,
        { required: ['actor'], properties: { actor: { type: 'string', minLength: 1 } } },
      );
    }
    if (p.includes('{')) {
      op.parameters = [...p.matchAll(/\{([^}]+)\}/g)].map(m => ({
        name: m[1], in: 'path', required: true, schema: { type: 'string' },
      }));
    }
    if (p === '/api/tms/export') {
      op.parameters = [{ name: 'format', in: 'query', schema: { type: 'string', enum: ['junit', 'csv', 'markdown'] } }];
    }
    if (p === '/api/engines/query') {
      op.parameters = ['engine', 'status', 'caseUid', 'runId'].map(name => ({
        name, in: 'query', schema: { type: 'string' },
      }));
    }
    (paths[p] ??= {})[method] = op;
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'AI Test Studio Local Bridge API',
      version: '0.1.0',
      summary: 'Local-first test management and dual-engine evidence API',
      description: `Generated from live contract modules. Contracts: ${[AI_API_CONTRACT_VERSION, TMS_CONTRACT_VERSION, ENGINE_CONTRACT_VERSION].join(', ')}. All mutations require an explicit human actor; autoCommit/autoMerge/autoApprove/autoRelease/release/bypass/forcePass are always refused. No remote tenant delivery is verified.`,
    },
    servers: [{ url: '/' }],
    security: [{ AtsSessionToken: [] }],
    paths,
    components: {
      securitySchemes: {
        AtsSessionToken: {
          type: 'apiKey', in: 'header', name: 'X-ATS-Token',
          description: 'Issued by GET /api/session; /api/health is the only unauthenticated /api route.',
        },
      },
      schemas: {
        Envelope: { type: 'object', additionalProperties: true },
        Error: {
          type: 'object', required: ['error'],
          properties: { error: { type: 'string' }, detail: { type: 'string' } },
        },
        Contract: { type: 'object', required: ['contract'], properties: { contract: { type: 'string' } } },
        TmsState: { type: 'object', properties: { contract: { const: TMS_CONTRACT_VERSION } } },
        Audit: { type: 'object', properties: { contract: { const: TMS_CONTRACT_VERSION }, ok: { type: 'boolean' } } },
        Matrix: { type: 'object', properties: { contract: { const: TMS_CONTRACT_VERSION } } },
        Readiness: { type: 'object', properties: { contract: { const: TMS_CONTRACT_VERSION } } },
        Trend: { type: 'object', properties: { contract: { const: TMS_CONTRACT_VERSION } } },
        Export: { type: 'object', properties: { contract: { const: TMS_CONTRACT_VERSION } } },
        Import: { type: 'object', properties: { contract: { const: TMS_CONTRACT_VERSION } } },
        HumanWrite: { type: 'object', required: ['actor'], properties: { actor: { type: 'string' } } },
        EngineRuns: { type: 'object', properties: { contract: { const: ENGINE_CONTRACT_VERSION } } },
        EngineRun: { type: 'object', properties: { contract: { const: ENGINE_CONTRACT_VERSION }, integrity: { type: 'boolean' } } },
        EngineWrite: {
          type: 'object', required: ['actor'],
          properties: {
            actor: { type: 'string' },
            engine: { enum: ['playwright', 'wdio'] },
            engineNative: { type: 'object' },
          },
        },
        EngineQuery: { type: 'object', properties: { contract: { const: ENGINE_CONTRACT_VERSION }, digest: { type: 'string' } } },
      },
    },
    'x-ats-contract': describeApiContract(),
  };
}

export function buildEventsSchema() {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'https://ai-test-studio.local/schemas/ai-api-contract/v1/events.schema.json',
    title: 'AI Test Studio Event Envelope',
    type: 'object',
    required: ['contract', 'eventId', 'type', 'actor', 'timestamp', 'data', 'digest'],
    additionalProperties: false,
    properties: {
      contract: { const: AI_API_CONTRACT_VERSION },
      eventId: { type: 'string', minLength: 1, maxLength: 200 },
      type: { enum: [...EVENT_TYPES] },
      actor: {
        type: 'string', minLength: 1, maxLength: 160,
        description: 'Named human actor; agent-*, bot-*, ai-* and auto are forbidden.',
        not: { pattern: '^(?i)(agent|bot|ai|auto)[-_]|^auto$' },
      },
      timestamp: { type: 'string', format: 'date-time', maxLength: 60 },
      data: {
        type: 'object',
        description: 'Event payload. Forbidden auto-action keys cannot be true/auto/forced.',
        not: {
          anyOf: FORBIDDEN.map(key => ({ required: [key] })),
        },
      },
      digest: { type: 'string', pattern: '^[0-9a-f]{64}$' },
    },
    'x-ats-webhook': {
      signatureHeader: 'X-ATS-Signature',
      signatureFormat: 'sha256=<64 lowercase hex>',
      algorithm: 'HMAC-SHA256 over `${timestamp}.${nonce}.${canonicalJson(event)}`',
      toleranceMs: 300000,
      replayProtection: 'single-use nonce checked via injected store',
      deliveryVerified: false,
    },
  };
}

function main() {
  fs.mkdirSync(API_DIR, { recursive: true });
  const spec = buildOpenApi();
  const schema = buildEventsSchema();
  const openapiPath = path.join(API_DIR, 'openapi.json');
  const eventsPath = path.join(API_DIR, 'events.schema.json');
  fs.writeFileSync(openapiPath, JSON.stringify(spec, null, 2) + '\n', 'utf8');
  fs.writeFileSync(eventsPath, JSON.stringify(schema, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    contract: AI_API_CONTRACT_VERSION,
    openApi: 'docs/api/openapi.json',
    paths: Object.keys(spec.paths).length,
    operations: Object.values(spec.paths).reduce((n, p) => n + Object.keys(p).length, 0),
    eventsSchema: 'docs/api/events.schema.json',
    eventTypes: EVENT_TYPES.length,
    openApiSha256: createHash('sha256').update(fs.readFileSync(openapiPath), 'utf8').digest('hex'),
    eventsSha256: createHash('sha256').update(fs.readFileSync(eventsPath), 'utf8').digest('hex'),
  }, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
