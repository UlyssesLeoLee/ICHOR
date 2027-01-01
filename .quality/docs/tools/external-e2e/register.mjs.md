# Technical Design: `tools/external-e2e/register.mjs`

Source: `tools/external-e2e/register.mjs`
Source-SHA256: `36696b78da91f2360ae2a18a646eb19196556c85484e398f0a38c97b1b80875c`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
外部 E2E 目录册注册器：先备份平台状态，再经本地 Bridge API 分批导入 TMS draft 用例，不绕过 human-only 门禁与审计链。

## Verification
docs/evidence/EXTERNAL-E2E/registration.json; docs/evidence/EXTERNAL-E2E/registration.md
