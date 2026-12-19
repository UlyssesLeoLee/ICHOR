# ATS-605 移动端环境矩阵探针（W2.4.3）

- 分支：`agent/w2/probes`｜探针锚点：`49c96a0`
- 采集：`bash tools/probes-w24/collect-evidence.sh`｜日志：`01-probe-environment.log`（头部带 commit/node/platform）
- 脚本：`tools/ats605-probes/probe-environment.mjs`（幂等，只读环境检查；不安装、不启动模拟器、不写仓库树）
- 口径：只承诺探针，不承诺实施；不翻转任何 WBS 状态。**无 iOS 环境，本探针不声明任何通过。**

## 结论总览

**本机（win32 x64，Windows_NT 10.0.26300，node v22.23.4）四类执行目标全部「未验证」，逐项原因与复现步骤如下。** 能力矩阵格式参照 `docs/25-MOBILE-APP-TESTING.md` §7。

| 目标 | 本机可测？ | 声明 |
|---|---|---|
| Android 模拟器 | 否（缺 SDK/ADB/AVD） | 未验证：原因+复现步骤见下 §1 |
| Android 真机 | 否（无 ADB 连接） | 未验证：同 §1 |
| iOS 模拟器/真机 | 否（本机 win32，无 macOS/Xcode） | 未验证：缺 macOS/Xcode，见 §2；不得声明通过 |
| 远端设备农场 | 否（无配置、ATS-502 未部署） | 未验证：见 §3 |

## 1. Android SDK / ADB / AVD —— 未验证

实测（日志 §1）：`ANDROID_HOME`/`ANDROID_SDK_ROOT` 均未设置；`adb`/`emulator`/`avdmanager`/`sdkmanager` 均不在 PATH；候选 SDK 目录（`%LOCALAPPDATA%/Android/Sdk`、`C:/Android/Sdk`、`D:/Android/Sdk` 等）均无 `platform-tools`；`~/.android/avd` 不存在。

注意：`docs/evidence/ATS-603/00-provenance.log` 的真实模拟器实测来自**另一台机器**（SDK 位于 `C:\Users\seiko\...`），不构成本机能力。

**复现步骤**：
1. 安装 Android SDK 并设置 `ANDROID_HOME`；
2. `sdkmanager` 安装 `platform-tools` 与 `emulator`；
3. `avdmanager create avd -n Pixel_6_API_35 -k "system-images;android-35;google_apis;x86_64"`；
4. `emulator -avd Pixel_6_API_35` 启动后 `adb devices` 确认 `device` 状态；
5. 重跑本探针与 ATS-603 的 IT。

## 2. iOS / macOS / Xcode —— 未验证

实测（日志 §2）：`process.platform = win32`；`xcrun`/`simctl` 不在 PATH。iOS 工具链只存在于 macOS，本机必然不可用。

**复现步骤**：
1. 在 macOS 主机安装 Xcode 与命令行工具；
2. `xcrun simctl list devices available` 确认可用模拟器；
3. 真机路径按 `docs/25` §8.4 的四条硬前提准备（Apple team ID 签名、devicectl 安装 runner、CoreDevice 隧道、宿主到设备端口可达）；
4. 在该主机重跑本探针。在此之前任何 iOS「通过」声明都不成立（NFR-013）。

## 3. 远端设备农场 —— 未验证

实测（日志 §3）：`ATS_CP_*` 环境变量均未设置；仓库根无 `.env`/农场配置文件；契约层（`server/adapters/mobile-target.mjs` 的 `remote-farm` kind 与租约规则，ATS-601）存在，但 ATS-502 远程执行面未部署，无农场端点或已登记会话可实测。

**复现步骤**：
1. 部署 ATS-502 远程 Runner/控制面并配置 `ATS_CP_HOST`/`ATS_CP_PORT` 与 TLS；
2. 登记一个 `remote-farm` 目标与会话（含租约到期时间）；
3. 重跑本探针并执行租约内/过期会话的拒绝路径测试。

## 附加观察（非判据）

Maestro CLI 不在 PATH，`D:/AI-Tools/Maestro` 不存在——ATS-606 历史证据中的 Maestro 2.12.1 参照物也不在本机。

## 对 W3 的建议

- **被环境阻断**：ATS-605 的能力矩阵「实测」部分需先具备 Android SDK/AVD（或 macOS 主机、或农场配置）；当前只能交付本「全未验证」矩阵。
- 可进入实施的部分：环境声明/能力矩阵的**代码与文档骨架**（按 docs/25 §7 口径把「未验证+原因+复现步骤」结构化），不依赖设备；但任何执行能力的「通过」声明都被环境阻断。