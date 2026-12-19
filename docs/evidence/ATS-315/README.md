# ATS-315 证跡 / Evidence

> **任务**：ATS-315 ｜ 受控图形步骤改动 → Diff → 编译校验（图形编辑最小闭环）
> **交付物**：`server/edit/writeback.mjs`（反写器 + 可接线 handler）+ `server/edit/ast-subset.mjs` 的区间扩展
> **设计书**：`docs/59-ATS315-CONTROLLED-WRITEBACK.md`
> **采集入口**：`bash tools/ats315-probes/collect-evidence.sh`

---

## 1. 每一份日志是什么

每一份日志都是**命令的输出**，不是命令的描述；头部写明它描述的是
**哪一棵树**（commit / node / platform / 命令）。没有树的数字是没有意义
的数字。

| 日志 | 内容 | 判定 |
|---|---|---|
| `01-node-test-ats315-ut.log` | 反写 UT：渲染静态规则、四种 patch、白名单/锚点/独占行拒绝、注释三道闸、CRLF/缩进保真、往返、四道校验各自可拒 | `tests 42 / pass 42 / fail 0` |
| `02-node-test-ats315-it.log` | 模块级 handler 挂**真实 HTTP** 的全链 IT：patch→diff→审查→确认→原子应用，及全部拒绝路径（无 token/假 token/复用/过期/换文件/换项目/陈旧/外部改动/白名单外/路径规则） | `tests 16 / pass 16 / fail 0` |
| `03-node-test-ats315-mutation.log` | **变异负控**：9 种变异逐条被抓住（见 §2） | `tests 9 / pass 9 / fail 0` |
| `04-node-test-ats314-regression.log` | ATS-314 **只读回归**（UT+变异+真实 Bridge IT）：区间扩展不得改变判定器行为 | `tests 66 / pass 66 / fail 0` |
| `05-ats301-gate.log` | ATS-301 门禁（WBS helper / ADR 引用 / 端口审计） | `RESULT: OK` |
| `06-wbs-copy-verify.log` | WBS 更新器**副本**自验：两遍字节一致（IDEMPOTENT）、与 218/605 任意顺序共存（ORDER-INDEPENDENT）、总览派生一致、openpyxl 只读加载 | `RESULT: OK` |
| `07-doc-consistency.log` | 本 README 所引数字与已提交日志的**照合** | `RESULT: OK` |

不产校验和日志（集成者集中重算 CHECKSUMS）。真实 `docs/WBS.xlsx` 在本
任务中**未被写入**：更新器只对临时副本运行，真实工作簿由集成者的轮次写。

## 2. 变异负控守着什么

检查不红的检查什么都证明不了。变异施加在 writeback.mjs 的**临时副本**
上（读源码后先做 CRLF→LF 归一化再做锚点替换；副本的两个相对 import 重写
指向真实 core/ast-subset，只有反写器被变异），真模块必须拒绝同样输入。

| 变异 | 破坏的是什么 | 必须变红的性质 |
|---|---|---|
| M1 | 白名单闸失效 | 白名单外（计算参数）步骤被反写 |
| M2 | 拼接丢注释 | 注释丢失；且真模块往返闸拒收该产物 |
| M3 | 往返保真闸被绕过 | 未声明字节变动被放行 |
| M4 | propose 直接写盘 | **未经确认写盘** |
| M5 | token 先消费被去掉 | 复用 token 不再被审查闸拒绝 |
| M6 | 过期检查被去掉 | 过期 token 被应用 |
| M7 | 编译校验被绕过 | 新引入语法错误被放行 |
| M8 | 锚点完整性闸被绕过 | 只读步骤被删仍放行 |
| M9 | 对照 | 真模块拒绝以上全部行为 |

## 3. 边界（如实记录，不冒充）

- **`server/index.mjs` 未改**（泳道独占）。`createWritebackHandler` 已按
  `(req,res)=>Promise<boolean>` 风格导出，由**集成者**按 docs/59 §7 挂在
  `/api/` 会话 token 闸之后。IT 是模块级 handler 的真实 HTTP 全链；
  **挂载后的 Bridge 进程路由未实测**。
- **浏览器 ST 未验证**：本任务无 UI 改动（画布接线属集成者/前端泳道），
  未起真实浏览器。
- **编译校验的诚实边界**：Bridge 无 TS 编译器（与 ATS-314 同一事实）。
  `node --check` 对 before/after 各跑一次：新引入的解析失败必拒；before
  本身含 TS 专有语法时记 `nodeCheck:'not-applicable'`，由往返/结构/锚点
  三道闸承担，不冒充编译通过。
- **不支持的操作**（结构化拒绝，非静默跳过）：分组（`test.step`）整体
  删除/移动；断言/分组的插入；跨嵌套层级的移动；非独占行语句的删除。
- 提案 token 在内存 Map（不落盘、不进 URL、不进日志），进程重启即失效
  ——与 ATS-210 同一语义。

## 4. 复现

```bash
bash tools/ats315-probes/collect-evidence.sh
# 可选：ATS_PYTHON_OPENPYXL=<带 openpyxl 的解释器> 追加只读加载校验
```

单项复跑：`node --test tests/ats315-writeback.test.mjs`（UT）、
`tests/ats315-writeback-it.test.mjs`（IT）、
`tests/ats315-writeback-mutation.test.mjs`（负控）。只跑定向测试与
ats314-* 回归，不跑全量 npm test。