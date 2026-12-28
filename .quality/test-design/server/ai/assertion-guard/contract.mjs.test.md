# Test Design: `server/ai/assertion-guard/contract.mjs`

Source: `server/ai/assertion-guard/contract.mjs`
Source-SHA256: `a706e5419074590f6c8de0691b7d7e704a53c498bc25c2e70c71caa08f54504b`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md §4`

## Test Strategy

`node --test` 校验契约常量、错误码集合、`canonicalJson`/`sha256Hex`/`deepFreeze`、安全路径白名单与证据引用形态拒绝；`describeAssertionGuardContract()` 不含绝对路径或密钥。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-mutation.test.mjs
