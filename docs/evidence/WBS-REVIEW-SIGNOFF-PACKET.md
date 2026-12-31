# 74 项待审核逐项复核与签字包

- 契约：`ai-wbs-review-packet/v1` · 实测 HEAD：`1cecbcf8` · WBS blob SHA-256：`a489e4a9d8a1e0d538cab8fcde82cf7a083ac03ea3be2b4fb336886459920fce`
- 待审核：0 项（按阶段：）
- 签字纪律：逐项具名人工签字/显式风险豁免，或项目所有者在会话内显式授权（OWNER-SESSION-AUTHORIZATION，原文与 SHA-256 独立入账本）后方可改状态；禁止无凭证批量翻转与代填姓名。

## 需授权环境或显式风险豁免的外部检查
- ST-013 物理断网（非回环硬阻断仿真已 PASS，物理适配器/线缆断开需授权物理环境）
- ST-014 同 LAN 他机（本机非回环地址已 PASS，第二台物理主机需授权环境）
- ST-020 macOS/Linux 实机（已由 GitHub Actions ubuntu-latest / macos-latest / macos-15-intel 实测 PASS）
- ATS-415 Linux Docker 隔离（已由 GitHub Actions ubuntu-latest 真实 Docker 守护进程与容器执行实测 PASS）
- Windows npipe Docker 守护进程 / wsl.exe（本机不可达/被安全策略阻断，需授权物理宿主）
- 真实外部 IdP / S3 / GitHub 生产 Runner / 生产多租户
- Windows Authenticode 与 macOS/Linux 签名证书
- 试点用户 UAT 与最终出厂评审签字

## 逐项签字表（签字栏留空，本工具不代签、不改状态）

| WBS | 阶段 | 人日 | 复核入口 | 证据文件数 | 关键阻断 | 复核人签字 | 复核结论 | 豁免编号 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |

## 显式风险豁免模板（需责任人与 QA 负责人署名）

- 豁免范围（WBS ID / ST ID / 平台）：
- 未验证事实与风险等级：
- 补偿控制（本地实测证据、上线后监控与回退方案）：
- 有效期与复测条件：
- 责任人签字 / 日期：
- QA 负责人签字 / 日期：

## 项目所有者会话内授权模板（无实名签字路径时）

```text
授权主体: 项目所有者
授权范围: ALL-BLOCKED
授权声明: 本人作为项目所有者授权按风险豁免关闭上述关键阻断并接受未验证外部环境的剩余风险
授权时间: <真实时间戳>
会话标识: <真实会话 ID>
```

归档后执行 `python tools/human_signoff_oneclick.py --authorization <授权文本> --commit`；
授权以 `OWNER-SESSION-AUTHORIZATION` 角色身份记入 `docs/evidence/WBS-OWNER-AUTHORIZATION-AUDIT.jsonl`，不冒充实名人工签字。

本包仅汇总真实证据与留空签字栏，不宣称任何待审核项已通过或已签字。
