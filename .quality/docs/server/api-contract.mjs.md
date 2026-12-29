# Technical Design: `server/api-contract.mjs`

Source: `server/api-contract.mjs`
Source-SHA256: `4cea9da86925f7899798f9abe2f8bec97b94bf28c2eacac9561e0c29e1a252a7`
Design authority: docs/00-INDEX.md; docs/74-DEV-WBS-2026-12-W12.md

## Responsibility

ATS-511 纯核心事件信封与 Webhook HMAC-SHA256 验签/过期/重放防护。

## Verification

tests/ats511-api-contract.test.mjs
