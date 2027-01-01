# Technical Design: `tools/external-e2e/discover.mjs`

Source: `tools/external-e2e/discover.mjs`
Source-SHA256: `0830968174f0fe19defaf0f0dbd40532d4803bdec1bef24b792317875d96a523`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Responsibility
本机外部项目 E2E 只读发现器：扫描根可配置、容器重定向、副本/工作树/快照排除、产物与 helper 过滤，输出目录册与 TMS 用例 CSV。

## Verification
docs/evidence/EXTERNAL-E2E/discovery.json; docs/evidence/EXTERNAL-E2E/discovery.md; docs/evidence/EXTERNAL-E2E/cases.csv
