# Technical Design: `server/remote-runner/sync.mjs`

Source: `server/remote-runner/sync.mjs`
Source-SHA256: `ed1334bd4d7b2cbae390a94afd777a352a31423e504c9d33d0c19ec501f2a958`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
ATS-510 本地优先元数据同步、离线队列与三方冲突解决（ai-local-first-sync/v1），Git 脚本正文不双写。

## Verification
tests/ats509-s3-sync.test.mjs; tools/ats510-probes/sync-conflict.mjs
