# 51-ATS605-CAPABILITY-MATRIX.md ｜ 移动端能力矩阵与环境依赖声明设计书

- 任务：ATS-605（W3 波次1 泳道F，P1，3 人日，UT/IT）
- 前置：ATS-603（Android Runner 已交付）；W2 探针输入 `docs/evidence/ATS-605/PROBE.md`
- 口径来源：`docs/25-MOBILE-APP-TESTING.md` §7（环境与能力声明）、NFR-013（未验证必须写原因与复现方法）
- 交付物：`server/adapters/mobile-capability.mjs` + `tests/ats605-*.test.mjs` + 本设计书

## 1. 问题

W2 探针（`tools/ats605-probes/probe-environment.mjs`）已经实测出本机四类执行目标
全部「未验证」，但结论是一份**人读的 Markdown**。平台侧没有一个**机读**的能力矩阵：

1. 调用方（Bridge / 未来的调度器）无法用代码问「android-emulator 现在能不能跑」；
2. 「未验证」的原因与复现步骤没有结构化字段，无法被校验；
3. 没有一条机器可执行的诚实性规则——把 unverified 改成 verified 不会有任何东西变红。

本任务把探针结论**形式化为模块**：声明（每个目标的能力清单与环境依赖）+
实测（环境探测函数）+ 校验（诚实性规则）。**不实施任何执行能力**：矩阵回答的是
「环境依赖是否在位」，不是「Runner 能跑通」——后者永远需要 ATS-603 的 IT 重跑证明。

## 2. 目标词汇（五个，闭集）

| target id | 对应 ATS-601 kind | 说明 |
|---|---|---|
| `android-emulator` | `local-emulator` | 本机 Android 模拟器 |
| `android-real` | `local-device` | ADB 连接的 Android 真机 |
| `ios-sim` | （无实现，OUT） | iOS 模拟器，需 macOS/Xcode |
| `ios-real` | （无实现，OUT） | iOS 真机，另有 docs/25 §8.4 四条硬前提 |
| `remote-farm` | `remote-farm` | 远端设备农场（ATS-502 未部署） |

W2 探针把 iOS 模拟器/真机合并为一行；本模块拆成两个目标，因为二者的环境依赖
不同（真机多出签名/devicectl/CoreDevice 隧道三条硬前提），诚实声明必须逐项区分。

## 3. 数据结构

```js
// 能力矩阵（buildCapabilityMatrix 的输出）
{
  version: 1,
  basis: 'measured-probe',            // 永远来自实测探测，不接受手工声明
  targets: [{
    target: 'android-emulator',
    targetKind: 'local-emulator',     // ATS-601 的 kind；iOS 为 null（无契约实现）
    capabilities: [{ name: 'app.launch', declared: true }, ...],
    // 能力词汇复用 mobile-target.mjs 的 MOBILE_CAPABILITIES，不另造词
    dependencies: [{
      id: 'android-sdk', description: '...', required: true,
      present: false,                 // 实测结果，不是猜测
      evidence: 'ANDROID_HOME 未设置且候选目录均无 platform-tools',
    }, ...],
    status: 'unverified',             // 'verified' | 'unverified'，闭集
    reason: '缺 android-sdk、adb、...（逐项）',
    reproduction: ['1) ...', '2) ...'],   // 未验证必有复现步骤
  }, ...],
}
```

### 3.1 状态判定规则（唯一规则）

`status === 'verified'` 当且仅当该目标**全部 required 依赖的 `present` 均为 true**
（即实测在位）。任何一个依赖缺失或无法实测 → `unverified`，且 `reason` 逐项点名
缺失依赖、`reproduction` 非空。verified 的含义是**环境在位**，矩阵同时携带
`executionProven: false` 字段声明「执行能力未由本模块证明」。

不可实测的依赖（如 iOS 真机的 Apple team ID 签名、远端农场的「ATS-502 已部署」）
一律 `present: false` 并写明「无法在本机只读实测」——**不臆断为在位**。

### 3.2 环境探测函数（实测，不臆断）

`probeMobileEnvironment(opts)` 只做只读检查，与 W2 探针同口径：

- Android：`ANDROID_HOME`/`ANDROID_SDK_ROOT`、PATH 上的 `adb`/`emulator`/
  `avdmanager`/`sdkmanager`（`where`/`which`）、候选 SDK 目录的 `platform-tools`、
  `~/.android/avd` 下的 AVD、`adb devices -l` 的 `device` 行（真机连接）。
- iOS：`process.platform === 'darwin'` + `xcrun`/`simctl` 存在性；
  `xcrun simctl list devices available` 仅在 macOS 上尝试。
- 远端农场：`ATS_CP_*` 环境变量、仓库根农场配置文件存在性；「已部署」不可只读实测。

所有输入可注入（`env`/`platform`/`homedir`/`which`/`exists`/`root`），UT 用注入
模拟「环境在位」与「环境缺失」两种世界；**默认参数就是本机实测**。探测不安装、
不启动模拟器、不写仓库树。

### 3.3 诚实性校验（负控的落点）

`validateCapabilityMatrix(matrix)` 返回 `{ ok, violations }`，规则闭集：

| code | 触发条件 |
|---|---|
| `TARGET_MISSING` | 五个目标缺任何一个 |
| `DEPENDENCIES_UNDECLARED` | 某目标依赖声明缺失/为空 |
| `VERIFIED_WITHOUT_EVIDENCE` | status=verified 但任一 required 依赖 present≠true |
| `UNVERIFIED_WITHOUT_REASON` | status=unverified 但 reason 或 reproduction 为空 |
| `STATUS_INVALID` | status 不在闭集内 |
| `CAPABILITY_UNKNOWN` | 能力名不在 MOBILE_CAPABILITIES 词汇内 |

负控（必须变红）：把本机矩阵的任一 unverified 改成 verified →
`VERIFIED_WITHOUT_EVIDENCE`；删掉任一目标的依赖声明 → `DEPENDENCIES_UNDECLARED`。

## 4. 导出面

- `MOBILE_EXECUTION_TARGETS` / `TARGET_DEPENDENCY_DECLARATIONS` / `TARGET_CAPABILITY_DECLARATIONS` / `REPRODUCTION_STEPS`（环境依赖声明导出）
- `probeMobileEnvironment(opts?)` → 实测探测结果
- `buildCapabilityMatrix(probe?)` → 机读矩阵（默认现测本机）
- `validateCapabilityMatrix(matrix)` → 诚实性校验
- `environmentDeclaration(matrix?)` → 面向调用方的声明摘要（逐目标 status/reason/reproduction）

不触碰 `server/evidence/**`、不触碰非 mobile 适配器；只读引用
`mobile-target.mjs` 的 `MOBILE_CAPABILITIES`/`TARGET_KIND` 词汇。

## 5. 测试设计（tests/ats605-*）

- UT（`ats605-capability.test.mjs`）：矩阵完整性（5 目标、能力/依赖/状态/原因/复现
  逐项在位）；注入「全在位」环境 → 对应目标 verified 且校验通过；注入「全缺失」→
  全部 unverified；声明与实测一致（dependencies 的 id 集合与探测字段一一对应）。
- IT（`ats605-environment.test.mjs`）：默认参数实测本机 → 与 W2 探针结论一致
  （本机 win32 无 SDK/ADB/AVD、无 iOS、无农场 → 全部 unverified）；矩阵通过诚实性
  校验；`executionProven` 恒为 false。
- 负控（`ats605-negative.test.mjs`）：§3.3 六条规则逐条构造违例，断言校验变红；
  未变异矩阵必须全绿。

## 6. 状态口径

605 的验收本身就是「写明能力 + 未验证声明」：诚实声明即满足验收，不需要真机。
全部 UT/IT/负控实测通过 → 建议「已完成」。矩阵中各执行目标在本机为 unverified
是**交付内容的一部分**，不是交付缺陷。