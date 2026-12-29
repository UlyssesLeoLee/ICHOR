# Technical Design: `server/remote-runner/ci-adapter.mjs`

Source: `server/remote-runner/ci-adapter.mjs`
Source-SHA256: `5ec1b24fa1b0ccdd07805f6f6d6cdcdc69f13301a36a590e091fe890365b82a4`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-505 GitHub Actions 派发与 HMAC webhook 幂等状态回填（ai-ci-adapter/v1）。

## Verification
tests/ats505-ci-adapter.test.mjs; tools/ats505-probes/ci-backfill.mjs
