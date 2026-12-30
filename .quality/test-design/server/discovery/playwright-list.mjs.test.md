# Test Design: `server/discovery/playwright-list.mjs`

Source: `server/discovery/playwright-list.mjs`

Source-SHA256: `0000000000000000000000000000000000000000000000000000000000000000`

## Test Strategy

`node --test tests/discovery.test.mjs` (unit parsing, including 1.65 shared-specId matrix) plus real-CLI HTTP integration `tests/ats203-index-api.test.mjs` and `tests/ats214-batch-run-api.test.mjs`.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | 1.64-shaped matrix with distinct `spec.id` per project row | two distinct specIds preserved unchanged | `tests/discovery.test.mjs::UT-ATS202-005` |
| TC-002 | 1.65-shaped matrix with one shared `spec.id` and two `projectName` rows | `${id}@desktop`, `${id}@mobile` — two distinct specIds | `tests/discovery.test.mjs::UT-ATS202-005b` |
| TC-003 | Real Playwright 1.65 CLI symmetric project matrix over HTTP | `authoritative.outcome=OK`, version matches installed fixture, 2 distinct specIds per case | `tests/ats203-index-api.test.mjs::ST-ATS203-004` |
