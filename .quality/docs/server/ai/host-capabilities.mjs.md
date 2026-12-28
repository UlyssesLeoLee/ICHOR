# Technical Design: `server/ai/host-capabilities.mjs`

Source: `server/ai/host-capabilities.mjs`
Source-SHA256: `1a380602313b61eae7af9e9a6322b3cf11cbab56db367547a3aca98fe5c35110`
Design authority: `docs/70-ATS415-ISOLATION-POLICY.md`

## Responsibility

ATS-415 只读宿主能力探测（server/ 自包含，不越界导入 tools/；不启动 Docker、不调用 wsl.exe）；不进入 `server/ai/isolation/` 纯内存核心扫描面。

## Verification

tests/ats415-isolation-it.test.mjs; tests/ats211-mutation.test.mjs; tests/w8-integration-routes.test.mjs
