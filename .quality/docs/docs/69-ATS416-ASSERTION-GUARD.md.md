# Technical Design: `docs/69-ATS416-ASSERTION-GUARD.md`

Source: `docs/69-ATS416-ASSERTION-GUARD.md`
Source-SHA256: `563a6181e1b9df90a1523bb569ce7016a0a8b344bea9d78bfc1c1c76e6609a85`
Design authority: `docs/69-ATS416-ASSERTION-GUARD.md`

## Responsibility

ATS-416 断言守卫设计契约（ai-assertion-guard/v1）：基于 ATS-407 review 的只读断言弱化检测、等待/超时策略变更识别、高风险审查标记、证据引用与 digest 绑定，以及禁止 AI 自动提交/自动合并。

## Verification

tests/ats416-assertion-guard.test.mjs; tests/ats416-assertion-guard-it.test.mjs; tests/ats416-mutation.test.mjs; docs/evidence/ATS-416/
