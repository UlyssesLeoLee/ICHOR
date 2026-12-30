# Technical Design: `server/discovery/playwright-list.mjs`

Source: `server/discovery/playwright-list.mjs`

Source-SHA256: `0013ee6d93f0d350d10224d59c69545f951fc1e62e1eabc0a5bbcc89d3eb112b`

Design authority: docs/19-ATS202-AUTHORITATIVE-DISCOVERY.md; docs/23-ATS203-DYNAMIC-INDEX.md

## Responsibility

Run the project's own `playwright test --list --reporter=json` in a sealed environment, parse the JSON report into normalised cases, and distinguish `OK` / `PLAYWRIGHT_NOT_INSTALLED` / `PLAYWRIGHT_LIST_FAILED` / `PLAYWRIGHT_LIST_TIMEOUT`.

## Compatibility Note

Playwright 1.64 reported a distinct `spec.id` per project matrix row; Playwright 1.65 reports one shared `spec.id` per logical case and identifies projects via each test row's `projectId`/`projectName`. `parseListReport` qualifies the shared id with the project name when multiple distinct project names share a single spec id, preserving the ATS-203 contract of distinct per-project `specIds` without altering 1.64-shaped reports.
