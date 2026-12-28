# Test Design: `server/ai/assertion-guard/contract.mjs`

Source: `server/ai/assertion-guard/contract.mjs`
Source-SHA256: `c2156bdbcf0e874e9ede4d618b2aa93f8fd248940b186755f4dfcda461714e86`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §4`

## Test Strategy

`node --test` 校验契约常量、错误码集合、`canonicalJson`/`sha256Hex`/`deepFreeze`、安全路径白名单与证据引用形态拒绝；`describeAssertionGuardContract()` 不含绝对路径或密钥。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-mutation.test.mjs
