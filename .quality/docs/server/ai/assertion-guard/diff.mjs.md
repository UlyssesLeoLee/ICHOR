# Technical Design: `server/ai/assertion-guard/diff.mjs`

Source: `server/ai/assertion-guard/diff.mjs`
Source-SHA256: `37acac8a33edbbec2dd2a80737512a360cacf37532ac2d454fadbf5a554108ab`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §2–3`

## Responsibility

复算 ATS-407 `review.digest`，校验 `ai-diff-review/v1` 契约、安全相对路径白名单、hunk 行号与统计、证据引用来源与形态，投影 `+` 新增行与 `-` 删除行。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-mutation.test.mjs
