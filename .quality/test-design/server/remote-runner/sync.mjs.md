# Test Strategy: `server/remote-runner/sync.mjs`

Source: `server/remote-runner/sync.mjs`
Source-SHA256: `ed1334bd4d7b2cbae390a94afd777a352a31423e504c9d33d0c19ec501f2a958`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
脚本正文拒绝、离线重放、分歧冲突显式报 SYNC_CONFLICT、人工署名与确认令牌解决。

## Verification
tests/ats509-s3-sync.test.mjs; tools/ats510-probes/sync-conflict.mjs
