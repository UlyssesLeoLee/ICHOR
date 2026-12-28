# Test Design: `server/ai/adversarial-st/handler.mjs`

Source: `server/ai/adversarial-st/handler.mjs`
Source-SHA256: `78a7364aa6df12d81e94f1d6c221abaa931084c693b6aa3339cbda5308c3da4d`
Design authority: `docs/70-ATS417-ADVERSARIAL-ST.md` §2.4

## Test Strategy

真实 HTTP 路由测试（freePort()）：contract/scenarios/evaluate 200、release 恒 403
`ADVERSARIAL_ST_RELEASE_FORBIDDEN`、非本族 false、400/404/405/500 脱敏与 1MB body 上限；
负控 M8/M9 临时副本注入放行与绝对路径回显。

## Verification

tests/ats417-adversarial.test.mjs; tests/ats417-mutation.test.mjs

## Change Notes

设计先行登记（ATS-417 泳道 B）。实现后补齐 `Source-SHA256`。
