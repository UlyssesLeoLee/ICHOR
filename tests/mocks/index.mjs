/**
 * ai-test-mock-framework/v1 — unified mock, fault and fixture entry point.
 *
 * Use this module in UT/IT to replace ad-hoc per-file stubs. Mock results are
 * synthetic by definition: never submit them as ST or external-environment
 * evidence (see docs/31-REAL-BROWSER-FIXTURE.md and docs/84-MOCK-TEST-FRAMEWORK.md).
 */
export { MOCK_FRAMEWORK_CONTRACT, MOCK_CONTRACT_VERSION, MOCK_BOUNDARIES,
  validateMockContract, assertMockContract, examplePayload } from './contract.mjs';
export { FAULT_CATALOG, faults, applyFault, MockFaultError } from './faults.mjs';
export { createMockClock, createMockFetch, createMockStore, createMockAdapter,
  createMockProvider, MockRegistry, MockExpectationError, withMocks } from './factory.mjs';
export { FIXTURE_BOUNDARY, createTempWorkspace, createProjectFixture,
  createEvidenceFixture, withFixture } from './fixtures.mjs';
