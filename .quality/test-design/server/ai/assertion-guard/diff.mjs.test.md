# Test Design: `server/ai/assertion-guard/diff.mjs`

Source: `server/ai/assertion-guard/diff.mjs`
Source-SHA256: `37acac8a33edbbec2dd2a80737512a360cacf37532ac2d454fadbf5a554108ab`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §4`

## Test Strategy

合法 ATS-407 review 投影与摘要复算；篡改摘要、错误契约、越界路径、hunk 截断/统计篡改、证据引用绝对路径与伪造来源均抛结构化错误；M9/M13 注入负控红绿成对。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-mutation.test.mjs
