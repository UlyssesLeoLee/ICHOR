# 项目自身全量自动测试执行报告（分片合流）

- Contract: `ai-test-self-suite/v1` · HEAD: `ff4628ba`
- 清单: `manifest.json`（215 项自动测试资产）、`cases.csv`
- 执行方式: `node tools/self-test/run.mjs --shard=K/16` 分 16 个独立 shell 调用执行，`tools/self-test/merge-shards.mjs` 合流；每个 shell 调用仅产生少量删除，严格位于宿主单轮预算内，不绕过保护。
- 结果: **3264** 个断言级用例 · 通过 **3253** · 失败 **0** · 跳过 **11**
- JUnit: `self-test.junit.xml` · 分诊明细: `triage.json` · 原始日志: `run-log.txt` · 分片: `shards/`

## TMS 摄入

- alternate-port TMS (:60567): HTTP 200 {"suites":1,"cases":3264,"passed":3253,"failed":0,"skipped":11,"flaky":0}
- main Bridge TMS (discovered handshake port): skipped (fetch failed)

## 失败归类

- 无失败项。
