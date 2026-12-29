# Test Design: `tools/update_wbs_ats316.py`

Source: `tools/update_wbs_ats316.py`
Source-SHA256: `312b5abf0f1de353ec22c57bf3f2d81b9fb9c2b79c3fa7ff27e4bc4ab20ed85a`
Design authority: docs/74-DEV-WBS-2026-12-W12.md §1–§2

## Test Strategy

确定性摘要可复算、负控（篡改/过期/重放/绝对路径/禁用动作/AI 身份）、token 闸门与幂等/顺序无关校验。

## Verification

docs/WBS.xlsx
