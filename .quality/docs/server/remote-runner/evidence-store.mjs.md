# Technical Design: `server/remote-runner/evidence-store.mjs`

Source: `server/remote-runner/evidence-store.mjs`
Source-SHA256: `0d1f7b47afd32446db42c712bbe154380bc2903dca2f7c9b9d2343a4fe22c4cf`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-509 S3 兼容分段证据后端、断点续传、SHA-256 复算、租户签名 URL 与生命周期（ai-evidence-s3/v1）。

## Verification
tests/ats509-s3-sync.test.mjs; tools/ats509-probes/s3-evidence.mjs
