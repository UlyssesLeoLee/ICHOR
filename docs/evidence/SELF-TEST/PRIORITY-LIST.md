# 全量自测 3310 Case 优先级清单

- 源码 HEAD：`738d0e7e`（与 16 分片自测、JUnit、triage 一致）
- 总量：**3310**（`pass=3299` / `failed=0` / `skipped=11`）
- 全量逐条排序清单：[`priority-list.csv`](./priority-list.csv)（3310 行，rank 1–3310）
- 本清单**仅重排与标注**，不新增、不删除、不改写任何测试 case 或其 verdict。

## 输入溯源（SHA-256）

| 文件 | SHA-256 |
|---|---|
| `manifest.json` | `36472eec2e6d692bd1d96e5a99b671597739428542ee4a0f4e3fa54c287f3922` |
| `triage.json` | `cbfed259caceb5e84b7c967415a8022cdc4065b2bb547c3309efeb909253127b` |
| `self-test.junit.xml` | `fd7b3347c86b4ffe89cde23dd404d9aaf0a672a7353a641f354d76a606b36b48` |

## 优先级判定规则（确定性，先命中先归类）

| 执行优先级 | 条数 | 判定规则 | 用途 |
|---|---:|---|---|
| **P0** | 532 | 3 项门禁 + 7 项生成式自检 `SELF-*` + 命中关键安全/写回/审计/注册/隔离/升级不变量关键词的 case | 发布阻塞门：最先跑、失败即阻断 |
| **P1** | 470 | 源清单 `priority=P1` 的其余 `bridge-it` / `mutation` / `rust` case | 端到端与变异检测回归 |
| **P2** | 2297 | 源清单 `priority=P2` 的其余 `unit` / `ui` / `mock` case | 单元与契约回归 |
| **P3** | 11 | `verdict=skipped`（Android 物理真机未接入） | 环境阻塞，保留源清单 P1 不计入可执行集 |

源清单优先级字段（`P1/P2`）在 CSV 中以 `inventoryPriority` 原样保留，可与执行优先级 `priority` 对照。

## P0 子分组与类别分布

| 子分组 | 条数 |
|---|---:|
| P0-1 门禁与生成式自检 | 10 |
| P0-2 安全与访问控制 | 193 |
| P0-3 写回与审计完整性 | 203 |
| P0-4 节点注册与抗重放 | 14 |
| P0-5 隔离、离线与升级回滚 | 112 |

| 优先级 | bridge-it | mutation | rust | gate | unit | ui | mock | passed | skipped |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| P0 | 69 | 31 | 0 | 3 | 429 | 0 | 0 | 532 | 0 |
| P1 | 280 | 188 | 2 | 0 | 0 | 0 | 0 | 470 | 0 |
| P2 | 0 | 0 | 0 | 0 | 2263 | 29 | 5 | 2297 | 0 |
| P3 | 11 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 11 |

## P0 全量明细（发布阻塞门）

| rank | 子分组 | 文件 | Case |
|---:|---|---|---|
| 1 | P0-1 门禁与生成式自检 | `gate-ats301` | gate-ats301 :: gate-ats301 (tools/ats301-probes/check-ats301-gate.sh) |
| 2 | P0-1 门禁与生成式自检 | `gate-dep-manifest` | gate-dep-manifest :: gate-dep-manifest (tools/gen_dep_manifest.mjs --check) |
| 3 | P0-1 门禁与生成式自检 | `gate-desktop-build` | gate-desktop-build :: desktop frontend idempotent assembly |
| 4 | P0-1 门禁与生成式自检 | `tests/project-self-test-suite.test.mjs` | project-self-test-suite.test.mjs :: SELF-01: generated inventory covers every automated test script |
| 5 | P0-1 门禁与生成式自检 | `tests/project-self-test-suite.test.mjs` | project-self-test-suite.test.mjs :: SELF-02: dedicated alternate-port Bridge boots with the full contract surface |
| 6 | P0-1 门禁与生成式自检 | `tests/project-self-test-suite.test.mjs` | project-self-test-suite.test.mjs :: SELF-03: ATS-301 baseline gate and dependency manifest pass |
| 7 | P0-1 门禁与生成式自检 | `tests/project-self-test-suite.test.mjs` | project-self-test-suite.test.mjs :: SELF-04: desktop frontend assembly is idempotent |
| 8 | P0-1 门禁与生成式自检 | `tests/project-self-test-suite.test.mjs` | project-self-test-suite.test.mjs :: SELF-05: CHECKSUMS.sha256 matches the HEAD tree with zero drift |
| 9 | P0-1 门禁与生成式自检 | `tests/project-self-test-suite.test.mjs` | project-self-test-suite.test.mjs :: SELF-06: .quality file registrations have zero Source-SHA256 drift |
| 10 | P0-1 门禁与生成式自检 | `tests/project-self-test-suite.test.mjs` | project-self-test-suite.test.mjs :: SELF-07: Rust handshake parser standalone unit tests pass |
| 11 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIE-003: a configuration carrying a plaintext secret is refused |
| 12 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIE-004: a credential reference is accepted |
| 13 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIE-005: a malformed credential reference is refused |
| 14 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIE-006: the authorization header may not be set by the configuration |
| 15 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIE-017: the secret goes into the authentication header only |
| 16 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIF-004: an auth failure stops the chain immediately |
| 17 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIP-003: a credential reference without a resolver is a configuration error |
| 18 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIP-004: a credential store failure is AI_CREDENTIAL_UNAVAILABLE, not a provider error |
| 19 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIP-005: a credential failure is NOT retryable |
| 20 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIP-006: the provider description carries no secret |
| 21 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIS-001: the service requires a credential store, a consent store and a project lookup |
| 22 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIS-005: the secret is read from the credential store with the ai-provider purpose |
| 23 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIS-009: the adapter description states the policies and carries no secret |
| 24 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIT-002: the request goes to the protocol endpoint with the secret in the header |
| 25 | P0-2 安全与访问控制 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIT-004: a 401 is classified as an auth failure |
| 26 | P0-2 安全与访问控制 | `tests/ai-api.test.mjs` | ai-api.test.mjs :: IT-AIE-004: a provider configuration with a plaintext secret is refused |
| 27 | P0-2 安全与访问控制 | `tests/ai-api.test.mjs` | ai-api.test.mjs :: IT-AIE-004B: a secret in a HEADER is refused and never stored |
| 28 | P0-2 安全与访问控制 | `tests/ai-api.test.mjs` | ai-api.test.mjs :: IT-AIE-005: the configured providers carry no secret |
| 29 | P0-2 安全与访问控制 | `tests/ats203-index-api.test.mjs` | ats203-index-api.test.mjs :: ST-ATS203-002: a trusted project gets the authoritative index, and the rendered cases come through |
| 30 | P0-2 安全与访问控制 | `tests/ats203-index-it.test.mjs` | ats203-index-it.test.mjs :: IT-ATS203-001: the authoritative index sees the rendered cases, and the static index says it cannot decide |
| 31 | P0-2 安全与访问控制 | `tests/ats203-index-it.test.mjs` | ats203-index-it.test.mjs :: IT-ATS203-004: the same title in two files is two cases in the authoritative index |
| 32 | P0-2 安全与访问控制 | `tests/ats214-batch-run-api.test.mjs` | ats214-batch-run-api.test.mjs :: IT-ATS214-002: the AUTHORITATIVE index carries the CLI's own tags |
| 33 | P0-2 安全与访问控制 | `tests/ats218-backup.test.mjs` | ats218-backup.test.mjs :: UT-BKP-218-07: a plaintext-bearing credential index refuses the backup without leaking the value |
| 34 | P0-2 安全与访问控制 | `tests/ats218-cli.test.mjs` | ats218-cli.test.mjs :: IT-CLI-218-04: a plaintext credential index refuses the backup; the value never reaches the log |
| 35 | P0-2 安全与访问控制 | `tests/ats302-wdio-adapter.test.mjs` | ats302-wdio-adapter.test.mjs :: UT-302-03: failure surface classification and human-only negative controls |
| 36 | P0-2 安全与访问控制 | `tests/ats304-adapter.test.mjs` | ats304-adapter.test.mjs :: UT-304-02: human-only guard refuses AI identities and auto actions |
| 37 | P0-2 安全与访问控制 | `tests/ats405-generator.test.mjs` | ats405-generator.test.mjs :: UT-GEN-030: the contract description is complete and carries no secrets/paths |
| 38 | P0-2 安全与访问控制 | `tests/ats406-mutation.test.mjs` | ats406-mutation.test.mjs :: M13: without authorised-root containment, a registered worktree outside the root is deleted (must be red) |
| 39 | P0-2 安全与访问控制 | `tests/ats406-worktree.test.mjs` | ats406-worktree.test.mjs :: UT-16 cleanup boundaries: repo root/authorised root/outside/unregistered/ancestor/.git dir/link are NOT_MANAGED |
| 40 | P0-2 安全与访问控制 | `tests/ats407-review.test.mjs` | ats407-review.test.mjs :: UT-16 contract description and error code list contain no absolute path or secret |
| 41 | P0-2 安全与访问控制 | `tests/ats408-approval.test.mjs` | ats408-approval.test.mjs :: UT-06 full legal chain, event digests, replay and human-only handoff |
| 42 | P0-2 安全与访问控制 | `tests/ats408-approval.test.mjs` | ats408-approval.test.mjs :: UT-09 reject and revoke are human-only and revoke works from any non-terminal state |
| 43 | P0-2 安全与访问控制 | `tests/ats408-mutation.test.mjs` | ats408-mutation.test.mjs :: M2 human-only approval gate disabled -> AI actor approves (must be red) |
| 44 | P0-2 安全与访问控制 | `tests/ats408-view-mutation.test.mjs` | ats408-view-mutation.test.mjs :: M3 putting merge in the action whitelist turns human-only gate red |
| 45 | P0-2 安全与访问控制 | `tests/ats408-view-mutation.test.mjs` | ats408-view-mutation.test.mjs :: M5 making the banner mergeable turns human-only banner red |
| 46 | P0-2 安全与访问控制 | `tests/ats408-view.test.mjs` | ats408-view.test.mjs :: UT-408-V04 allowedActions: human-only gate and no automatic landing action |
| 47 | P0-2 安全与访问控制 | `tests/ats408-view.test.mjs` | ats408-view.test.mjs :: UT-408-V06 banner is always human-only with mergePerformed false |
| 48 | P0-2 安全与访问控制 | `tests/ats413-bridge-it.test.mjs` | ats413-bridge-it.test.mjs :: IT-413-005: no consent -> 403; injection text and secrets never enter the audit trail |
| 49 | P0-2 安全与访问控制 | `tests/ats413-guard.test.mjs` | ats413-guard.test.mjs :: UT-413-G07: audit records carry descriptors only -- injection text and secrets never enter |
| 50 | P0-2 安全与访问控制 | `tests/ats413-guard.test.mjs` | ats413-guard.test.mjs :: UT-413-R03: assigned secrets are redacted |
| 51 | P0-2 安全与访问控制 | `tests/ats414-budget-it.test.mjs` | ats414-budget-it.test.mjs :: IT-BG-005: a resolved secret never appears in the audit log |
| 52 | P0-2 安全与访问控制 | `tests/ats414-budget-mutation.test.mjs` | ats414-budget-mutation.test.mjs :: M3: with a pass-through instead of the whitelist, the secret lands in the log (must be red) |
| 53 | P0-2 安全与访问控制 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-309: the contract publishes the policies without secrets or paths |
| 54 | P0-2 安全与访问控制 | `tests/ats503-enrollment.test.mjs` | ats503-enrollment.test.mjs :: ATS-503-05: dual-signed credential rotation preserves tenant and retires old key |
| 55 | P0-2 安全与访问控制 | `tests/ats507-oidc-rbac.test.mjs` | ats507-oidc-rbac.test.mjs :: OIDC-01: JWS verification accepts valid RS256/ES256 and rejects spoofing |
| 56 | P0-2 安全与访问控制 | `tests/ats507-oidc-rbac.test.mjs` | ats507-oidc-rbac.test.mjs :: OIDC-02: session issue/resolve/expire/revoke with human actor |
| 57 | P0-2 安全与访问控制 | `tests/ats507-oidc-rbac.test.mjs` | ats507-oidc-rbac.test.mjs :: OIDC-HTTP-01: real loopback IdP -> OIDC session -> RBAC -> audit -> logout |
| 58 | P0-2 安全与访问控制 | `tests/ats507-oidc-rbac.test.mjs` | ats507-oidc-rbac.test.mjs :: RBAC-01: default-deny matrix across four roles and audit hash chain |
| 59 | P0-2 安全与访问控制 | `tests/ats511-api-contract.test.mjs` | ats511-api-contract.test.mjs :: UT-511-03: tampered payload, wrong secret and malformed signature are refused |
| 60 | P0-2 安全与访问控制 | `tests/ats513-team-console.test.mjs` | ats513-team-console.test.mjs :: ATS-513-01: client role matrix equals server RBAC matrix |
| 61 | P0-2 安全与访问控制 | `tests/control-plane-it.test.mjs` | control-plane-it.test.mjs :: IT-CP-002: the local session token is not a control-plane credential |
| 62 | P0-2 安全与访问控制 | `tests/control-plane-it.test.mjs` | control-plane-it.test.mjs :: IT-CP-003: the control-plane token is not a local Bridge credential |
| 63 | P0-2 安全与访问控制 | `tests/control-plane-it.test.mjs` | control-plane-it.test.mjs :: IT-CP-008: the local session token in a request body is refused as an inline secret |
| 64 | P0-2 安全与访问控制 | `tests/control-plane.test.mjs` | control-plane.test.mjs :: UT-CP-005: path, repository-address and credential field names are classified |
| 65 | P0-2 安全与访问控制 | `tests/control-plane.test.mjs` | control-plane.test.mjs :: UT-CP-010: authenticators map requests to a tenant or an audit-only reason |
| 66 | P0-2 安全与访问控制 | `tests/control-plane.test.mjs` | control-plane.test.mjs :: UT-CP-014: HTTPS uses TLS 1.3 minimum; plain HTTP listens and reports the auth mode without tokens |
| 67 | P0-2 安全与访问控制 | `tests/control-plane.test.mjs` | control-plane.test.mjs :: UT-CP-016: the local Bridge credential is refused on every route, with or without a valid Bearer |
| 68 | P0-2 安全与访问控制 | `tests/control-plane.test.mjs` | control-plane.test.mjs :: UT-CP-020: authentication failures share one code; the reason only reaches the audit trail |
| 69 | P0-2 安全与访问控制 | `tests/control-plane.test.mjs` | control-plane.test.mjs :: UT-CP-025: invalid display names, unknown fields, paths and credentials in the body are refused |
| 70 | P0-2 安全与访问控制 | `tests/credential-redaction-api.test.mjs` | credential-redaction-api.test.mjs :: ATS213-REDACT-IT-001: a failing assertion does NOT put the injected secret on disk |
| 71 | P0-2 安全与访问控制 | `tests/credential-redaction-api.test.mjs` | credential-redaction-api.test.mjs :: ATS213-REDACT-IT-CLEANUP: stop the bridge and remove the fixture |
| 72 | P0-2 安全与访问控制 | `tests/credential-redaction-api.test.mjs` | credential-redaction-api.test.mjs :: ATS213-REDACT-IT-SETUP: start the bridge |
| 73 | P0-2 安全与访问控制 | `tests/credential-reference-api.test.mjs` | credential-reference-api.test.mjs :: ATS213-REF-IT-001: a credential-shaped name with a REFERENCE is accepted by the profile |
| 74 | P0-2 安全与访问控制 | `tests/credential-reference-api.test.mjs` | credential-reference-api.test.mjs :: ATS213-REF-IT-002: a reference that cannot be resolved REFUSES the run |
| 75 | P0-2 安全与访问控制 | `tests/credential-reference-api.test.mjs` | credential-reference-api.test.mjs :: ATS213-REF-IT-003: the run record carries the NAME of a referenced variable, never its value |
| 76 | P0-2 安全与访问控制 | `tests/credential-reference-api.test.mjs` | credential-reference-api.test.mjs :: ATS213-REF-IT-CLEANUP: stop the bridge and remove the fixture |
| 77 | P0-2 安全与访问控制 | `tests/credential-reference-api.test.mjs` | credential-reference-api.test.mjs :: ATS213-REF-IT-SETUP: start the bridge |
| 78 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-001: statusAll() never reads a PLAINTEXT out of the store |
| 79 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-002: status() never reads a PLAINTEXT out of the store |
| 80 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-003: the PLAINTEXT still comes out when it is really needed |
| 81 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-004: an unresolved reference never becomes "[object Object]" |
| 82 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-005: a refused variable is REPORTED, not swallowed |
| 83 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-006: the shorthand reference is refused the same way |
| 84 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-007: an ordinary value still reaches the runner |
| 85 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-008: the secret is replaced by a FIXED mask |
| 86 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-009: the redaction works ACROSS two chunks |
| 87 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-010: the redaction works across THREE chunks |
| 88 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-011: the boundary never lets a secret straddle it |
| 89 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-012: a JSON-escaped secret is redacted too |
| 90 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-013: the text files of a run folder are rewritten |
| 91 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-014: the embedded ZIP of the HTML report is rebuilt |
| 92 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-015: the ZIP files of a run folder are rewritten |
| 93 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-016: a BINARY member is left alone and reported |
| 94 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-017: a credential reference is resolved at ONE place only |
| 95 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-018: EVERY run path goes through the choke point |
| 96 | P0-2 安全与访问控制 | `tests/credential-reference-boundaries.test.mjs` | credential-reference-boundaries.test.mjs :: ATS213-R3-UT-019: the run NEVER falls back to the profile's own variables |
| 97 | P0-2 安全与访问控制 | `tests/credential-status-api.test.mjs` | credential-status-api.test.mjs :: ATS213-IT-001: the status endpoint requires a session token |
| 98 | P0-2 安全与访问控制 | `tests/credential-status-api.test.mjs` | credential-status-api.test.mjs :: ATS213-IT-002: the status list is exposed and every entry has exactly one status |
| 99 | P0-2 安全与访问控制 | `tests/credential-status-api.test.mjs` | credential-status-api.test.mjs :: ATS213-IT-003: the contract announces the status vocabulary |
| 100 | P0-2 安全与访问控制 | `tests/credential-status-api.test.mjs` | credential-status-api.test.mjs :: ATS213-IT-004: the status of an unknown credential id is refused with 404 |
| 101 | P0-2 安全与访问控制 | `tests/credential-status-api.test.mjs` | credential-status-api.test.mjs :: ATS213-IT-005: a malformed request body does not echo its content |
| 102 | P0-2 安全与访问控制 | `tests/credential-status-api.test.mjs` | credential-status-api.test.mjs :: ATS213-IT-006: a credential put keeps the status list consistent |
| 103 | P0-2 安全与访问控制 | `tests/credential-status-api.test.mjs` | credential-status-api.test.mjs :: ATS213-IT-007: a secret never reaches the platform data directory |
| 104 | P0-2 安全与访问控制 | `tests/credential-status-api.test.mjs` | credential-status-api.test.mjs :: ATS213-IT-CLEANUP: stop the bridge and remove the fixture |
| 105 | P0-2 安全与访问控制 | `tests/credential-status-api.test.mjs` | credential-status-api.test.mjs :: ATS213-IT-SETUP: start the bridge |
| 106 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-001: the status vocabulary is a closed set of three values |
| 107 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-002: a stored credential reads back as `configured` |
| 108 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-003: the status carries no secret and no fragment of one |
| 109 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-004: a reference whose store entry vanished reads back as `not-configured` |
| 110 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-005: an unreadable store reads back as `unavailable`, not as `not-configured` |
| 111 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-006: an unavailable backend reads back as `unavailable` with its own reason |
| 112 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-007: a store that answers with nothing is `unavailable`, not `configured` |
| 113 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-008: the status of an unknown id is refused, not guessed |
| 114 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-009: statusAll gives every reference exactly one status |
| 115 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-010: one broken reference does not break the whole list |
| 116 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-011: the status surface is part of the contract description |
| 117 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-012: the reason mapping keeps "entry missing" apart from "read failed" |
| 118 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-013: a reference deleted WHILE the list is walked does not break the list |
| 119 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-014: a malformed reference gets its own status, not a broken list |
| 120 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-015: the store health is MEASURED, not predicted from the files |
| 121 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-016: a store that answers reports itself healthy |
| 122 | P0-2 安全与访问控制 | `tests/credential-status.test.mjs` | credential-status.test.mjs :: ATS213-UT-017: a store that cannot be reached at all reports unavailable |
| 123 | P0-2 安全与访问控制 | `tests/discovery-api.test.mjs` | discovery-api.test.mjs :: IT-ATS202-API-004: forcing the authoritative index on an untrusted project is refused |
| 124 | P0-2 安全与访问控制 | `tests/discovery-async.test.mjs` | discovery-async.test.mjs :: ATS202-ASYNC-010: the async discovery of a TRUSTED project is authoritative |
| 125 | P0-2 安全与访问控制 | `tests/discovery-it.test.mjs` | discovery-it.test.mjs :: IT-ATS202-002: a DYNAMIC case is in the authoritative index and not in the static one |
| 126 | P0-2 安全与访问控制 | `tests/discovery-it.test.mjs` | discovery-it.test.mjs :: IT-ATS202-003: the trusted project gets the authoritative index |
| 127 | P0-2 安全与访问控制 | `tests/env-api.test.mjs` | env-api.test.mjs :: IT-ENV-005: a credential-shaped name is REFUSED even when the whitelist allows it |
| 128 | P0-2 安全与访问控制 | `tests/env-api.test.mjs` | env-api.test.mjs :: IT-ENV-006: a whitelist that authorises a credential is REFUSED |
| 129 | P0-2 安全与访问控制 | `tests/env.test.mjs` | env.test.mjs :: UT-ENV-012: a credential-shaped name is refused even when the whitelist permits it |
| 130 | P0-2 安全与访问控制 | `tests/env.test.mjs` | env.test.mjs :: UT-ENV-013: the credential check is case-insensitive |
| 131 | P0-2 安全与访问控制 | `tests/env.test.mjs` | env.test.mjs :: UT-ENV-015: a whitelist cannot authorise a credential-shaped name |
| 132 | P0-2 安全与访问控制 | `tests/env.test.mjs` | env.test.mjs :: UT-ENV-055: a whitelist that authorises a credential is refused |
| 133 | P0-2 安全与访问控制 | `tests/mock-boundary-integration.test.mjs` | mock-boundary-integration.test.mjs :: MBI-02: mock JWKS fetch + contract guard drive real OIDC signature verification |
| 134 | P0-2 安全与访问控制 | `tests/plugins-api.test.mjs` | plugins-api.test.mjs :: IT-PLG-005: a manifest requesting a forbidden permission is a 400 with the code |
| 135 | P0-2 安全与访问控制 | `tests/plugins-api.test.mjs` | plugins-api.test.mjs :: IT-PLG-006: a manifest requesting an unknown permission is a 400 with the code |
| 136 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-005: a forbidden permission is rejected whatever the tier is |
| 137 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-006: a permission outside the vocabulary is rejected |
| 138 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-007: a duplicate permission is rejected |
| 139 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-011: the effective permission set is the declared set intersected with the tier |
| 140 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-012: a permission above the tier is denied, not granted |
| 141 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-014: a forbidden permission is reported as forbidden, not as above-tier |
| 142 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-015: an unknown permission is reported as unknown |
| 143 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-016: every tier grants a subset of the permission vocabulary |
| 144 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-017: no tier grants a forbidden permission |
| 145 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-018: an operation is authorised only when its permission is granted |
| 146 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-019: an unknown operation is not authorised |
| 147 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-020: describe needs no permission |
| 148 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-043: every SDK operation names a permission that exists in the vocabulary |
| 149 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-047: a plugin cannot read outside the scope even with the permission |
| 150 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-051: a forbidden permission never appears in a granted set |
| 151 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-067: an operation named after a prototype member is not authorised |
| 152 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-069: authorizePluginCall refuses an unknown operation with its own code |
| 153 | P0-2 安全与访问控制 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-073: readRequirements without the permission is refused and audited |
| 154 | P0-2 安全与访问控制 | `tests/scheduler.test.mjs` | scheduler.test.mjs :: IT-SCHED-005b: dispatch without the control-plane credential is 401 |
| 155 | P0-2 安全与访问控制 | `tests/scheduler.test.mjs` | scheduler.test.mjs :: IT-SCHED-025: releasing a node without the control-plane credential is 401 |
| 156 | P0-2 安全与访问控制 | `tests/scheduler.test.mjs` | scheduler.test.mjs :: IT-SCHED-026: binding a node without the control-plane credential is 401 |
| 157 | P0-2 安全与访问控制 | `tests/scheduler.test.mjs` | scheduler.test.mjs :: IT-SCHED-027: cancelling a job without the control-plane credential is 401 |
| 158 | P0-2 安全与访问控制 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-SEC-003: the credential list exposes references only |
| 159 | P0-2 安全与访问控制 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-SEC-004: a secret never reaches the platform state files |
| 160 | P0-2 安全与访问控制 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-SEC-005: a duplicate credential name is refused |
| 161 | P0-2 安全与访问控制 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-SEC-006: an invalid credential name is refused |
| 162 | P0-2 安全与访问控制 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-SEC-025: concurrent credential writes keep the index and the vault consistent |
| 163 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-001: put stores the secret in the vault and only a reference in the index |
| 164 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-002: three concurrent puts of the same name -> one wins, no orphan in the vault |
| 165 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-003: three concurrent puts of different names keep every reference |
| 166 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-004: concurrent remove + put serialise and stay consistent |
| 167 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-005: remove clears a reference whose vault entry is already gone |
| 168 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-006: remove keeps the reference when the vault fails for another reason |
| 169 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-007: a vault write failure is a declared code (never undefined) and leaves no reference |
| 170 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-008: when the index cannot be written the just-written secret is removed again |
| 171 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-009: input validation |
| 172 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-010: resolve needs the matching purpose and a readable vault |
| 173 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-011: an unavailable vault refuses; there is no plaintext fallback |
| 174 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-012: a backend without an available() probe counts as available |
| 175 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-013: normalizeCredentialError maps everything into the declared vocabulary |
| 176 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-014: the index: missing file is empty, corrupt or malformed is refused, save round-trips |
| 177 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-015: describeCredentialStore names the provider and the codes, never a secret |
| 178 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-016: the Windows backend passes the secret over stdin, never argv |
| 179 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-017: the Windows backend retries a code-less helper failure once, never a coded one |
| 180 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-018: the macOS backend drives `security` with the secret on stdin |
| 181 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-019: the Linux backend drives `secret-tool` with the secret on stdin |
| 182 | P0-2 安全与访问控制 | `tests/security-credentials.test.mjs` | security-credentials.test.mjs :: UT-CRD-020: backend selection follows the host and never yields a plaintext backend |
| 183 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-AUD-008: the audit description lists the events and never a secret |
| 184 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-004: the secret can be read back byte-exactly |
| 185 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-005: an unknown credential id is CREDENTIAL_NOT_FOUND |
| 186 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-006: an invalid name, secret or purpose is rejected |
| 187 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-007: a duplicate credential name is refused |
| 188 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-008: an unavailable credential store refuses instead of falling back |
| 189 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-009: no backend at all means CREDENTIAL_STORE_UNAVAILABLE |
| 190 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-010: removing a credential clears both the vault and the index |
| 191 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-013: the store description names the provider and never a secret |
| 192 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-014: the credential index path lives under the data directory |
| 193 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-016: the credential store contract version is fixed |
| 194 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-017: a credential is stored in the credential store, not on disk |
| 195 | P0-2 安全与访问控制 | `tests/security.test.mjs` | security.test.mjs :: UT-SEC-018: the reference exposes a fingerprint but never the secret |
| 196 | P0-2 安全与访问控制 | `tests/tms-competitor.test.mjs` | tms-competitor.test.mjs :: TMS-C05: buildRerunPlan honors anchor results, modes and human-only actor |
| 197 | P0-2 安全与访问控制 | `tests/tms-competitor.test.mjs` | tms-competitor.test.mjs :: TMS-C06: local MCP JSON-RPC is read-only and refuses mutating tools |
| 198 | P0-2 安全与访问控制 | `tests/tms-it.test.mjs` | tms-it.test.mjs :: IT-TMS-13: local MCP endpoint is read-only and refuses mutating tools |
| 199 | P0-2 安全与访问控制 | `tests/triage-api.test.mjs` | triage-api.test.mjs :: the triage contract endpoint leaks neither a secret nor a local path |
| 200 | P0-2 安全与访问控制 | `tests/triage-api.test.mjs` | triage-api.test.mjs :: the triage report carries no absolute path and no secret |
| 201 | P0-2 安全与访问控制 | `tests/w6-integration-routes.test.mjs` | w6-integration-routes.test.mjs :: IT-W6-02: contract is wired and states the human-only policy |
| 202 | P0-2 安全与访问控制 | `tests/w7-integration-routes.test.mjs` | w7-integration-routes.test.mjs :: IT-W7-02: both contracts are wired and declare human-only / no-auto-merge |
| 203 | P0-2 安全与访问控制 | `tests/w8-integration-routes.test.mjs` | w8-integration-routes.test.mjs :: IT-W8-02: both contracts are wired and declare human-only enforcement |
| 204 | P0-3 写回与审计完整性 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: R2-P7: a missing audit store is VISIBLE, not silently swallowed |
| 205 | P0-3 写回与审计完整性 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: R2-S4B: the audit trail names exactly what left the machine |
| 206 | P0-3 写回与审计完整性 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: R3-Q1: the instructions reach the provider AND land in the audit trail |
| 207 | P0-3 写回与审计完整性 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: R3-Q1b: different instructions produce different audit digests |
| 208 | P0-3 写回与审计完整性 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIS-003: a denied egress is audited |
| 209 | P0-3 写回与审计完整性 | `tests/ai-api.test.mjs` | ai-api.test.mjs :: IT-AIE-008: the refusal is audited |
| 210 | P0-3 写回与审计完整性 | `tests/ai-api.test.mjs` | ai-api.test.mjs :: IT-AIE-025: the instructions reach the provider AND are audited |
| 211 | P0-3 写回与审计完整性 | `tests/ats218-backup.test.mjs` | ats218-backup.test.mjs :: UT-BKP-218-03: hard links are broken -- a live tamper cannot reach the backup |
| 212 | P0-3 写回与审计完整性 | `tests/ats218-backup.test.mjs` | ats218-backup.test.mjs :: UT-BKP-218-19: a cleaned run backs up and restores as usable (cleaned, not tampered) |
| 213 | P0-3 写回与审计完整性 | `tests/ats218-bridge.test.mjs` | ats218-bridge.test.mjs :: IT-BRG-218-05: a second real Bridge serves the restored records, attachments and audit trail |
| 214 | P0-3 写回与审计完整性 | `tests/ats218-bridge.test.mjs` | ats218-bridge.test.mjs :: IT-BRG-218-07: retention cleaning on the restored directory keeps the metadata and the audit trail |
| 215 | P0-3 写回与审计完整性 | `tests/ats218-cli.test.mjs` | ats218-cli.test.mjs :: IT-CLI-218-13: verify names a tampered store blob (exit 1) |
| 216 | P0-3 写回与审计完整性 | `tests/ats218-retention.test.mjs` | ats218-retention.test.mjs :: UT-RET-218-05: verifyStoreIntegrity names a tampered blob with both digests |
| 217 | P0-3 写回与审计完整性 | `tests/ats218-retention.test.mjs` | ats218-retention.test.mjs :: UT-RET-218-07: cleaning plus index convergence leaves the run records and the audit trail byte-identical |
| 218 | P0-3 写回与审计完整性 | `tests/ats310-lineage-it.test.mjs` | ats310-lineage-it.test.mjs :: IT-ATS310-001: start the real bridge (isolated data dir, free port) |
| 219 | P0-3 写回与审计完整性 | `tests/ats310-lineage-it.test.mjs` | ats310-lineage-it.test.mjs :: IT-ATS310-002: the summary carries the requirementIndex -- one entry per chain, keys match |
| 220 | P0-3 写回与审计完整性 | `tests/ats310-lineage-it.test.mjs` | ats310-lineage-it.test.mjs :: IT-ATS310-003: walk every requirement down and project -- the graph is non-empty and complete |
| 221 | P0-3 写回与审计完整性 | `tests/ats310-lineage-it.test.mjs` | ats310-lineage-it.test.mjs :: IT-ATS310-004: the isolated requirements are EXACTLY the chains with no test case |
| 222 | P0-3 写回与审计完整性 | `tests/ats310-lineage-it.test.mjs` | ats310-lineage-it.test.mjs :: IT-ATS310-005: the selection detail of a verified requirement names real evidence files |
| 223 | P0-3 写回与审计完整性 | `tests/ats310-lineage-it.test.mjs` | ats310-lineage-it.test.mjs :: IT-ATS310-006: filters over the REAL graph never leave a dangling edge |
| 224 | P0-3 写回与审计完整性 | `tests/ats310-lineage-it.test.mjs` | ats310-lineage-it.test.mjs :: IT-ATS310-007: the projection is deterministic over the real payloads |
| 225 | P0-3 写回与审计完整性 | `tests/ats310-lineage-it.test.mjs` | ats310-lineage-it.test.mjs :: IT-ATS310-008: the bridge shuts down and the isolated data dir is removed |
| 226 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-001: the projection has exactly the three kinds and the two edge types |
| 227 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-002: a shared case and a shared evidence are ONE node each, with edges per chain |
| 228 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-003: a found:false trace is skipped, never invented into a node |
| 229 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-004: the requirement with no case is ISOLATED, and only it |
| 230 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-005: isolation is computed on the FULL graph -- a filter cannot wash it out |
| 231 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-006: the kind filter keeps only the chosen kinds and NO dangling edge |
| 232 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-007: the status filter matches requirement coverage AND case declaredStatus |
| 233 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-008: the selection detail names the cases AND their evidence |
| 234 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-009: the selection of the isolated requirement says it is isolated; an unknown one is found:false |
| 235 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-010: the layout is deterministic -- columns by kind, rows by sorted key |
| 236 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-011: the isolated node carries the badge in its label and a dashed border |
| 237 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-012: the selection highlights the requirement and its incident edges |
| 238 | P0-3 写回与审计完整性 | `tests/ats310-lineage.test.mjs` | ats310-lineage.test.mjs :: UT-ATS310-013: every flow edge has both endpoints among the flow nodes (no dangling render) |
| 239 | P0-3 写回与审计完整性 | `tests/ats310-mutation.test.mjs` | ats310-mutation.test.mjs :: M4: cutting the requirement->case edge breaks the lineage -- the guard goes red |
| 240 | P0-3 写回与审计完整性 | `tests/ats312-coverage-mutation.test.mjs` | ats312-coverage-mutation.test.mjs :: M4: short-circuiting the reconciliation lets tampered totals pass -- the guard goes RED |
| 241 | P0-3 写回与审计完整性 | `tests/ats312-coverage.test.mjs` | ats312-coverage.test.mjs :: UT-ATS312-005: a tampered TOTAL is named by the reconciliation, not swallowed |
| 242 | P0-3 写回与审计完整性 | `tests/ats312-coverage.test.mjs` | ats312-coverage.test.mjs :: UT-ATS312-006: a tampered BUCKET (failure relabelled as coverage) is named too |
| 243 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-000: start the module-level HTTP servers |
| 244 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-001: propose answers diff + token and touches NO byte of the tree |
| 245 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-002: confirm WITHOUT a token is refused and the file is unchanged |
| 246 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-003: a fabricated token is refused |
| 247 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-004: the full chain -- propose, confirm, the reviewed bytes land |
| 248 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-005: the token is single-use -- the second confirm is refused |
| 249 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-006: the token is bound to the FILE -- another file is refused, the token survives |
| 250 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-007: the token is bound to the PROJECT -- another project is refused |
| 251 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-008: an EXPIRED token is refused and nothing is written |
| 252 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-009: a stale baseHash at propose is 409 with the recovery serverHash |
| 253 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-010: an external edit between propose and confirm is 409; the token is spent |
| 254 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-011: a non-whitelisted target is a structured 400, not a silent skip |
| 255 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-012: the path rules are the source endpoint rules |
| 256 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-013: wrong method is 405; unrelated paths fall through (return false) |
| 257 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-014: remove + insert + move over HTTP keep comments and unknown code |
| 258 | P0-3 写回与审计完整性 | `tests/ats315-writeback-it.test.mjs` | ats315-writeback-it.test.mjs :: IT-ATS315-015: cleanup -- stop the servers and remove the fixture |
| 259 | P0-3 写回与审计完整性 | `tests/ats315-writeback-mutation.test.mjs` | ats315-writeback-mutation.test.mjs :: M1: without the whitelist gate, a read-only step is rewritten |
| 260 | P0-3 写回与审计完整性 | `tests/ats315-writeback-mutation.test.mjs` | ats315-writeback-mutation.test.mjs :: M2: a splice that drops comments loses them -- and the real fidelity gate refuses the output |
| 261 | P0-3 写回与审计完整性 | `tests/ats315-writeback-mutation.test.mjs` | ats315-writeback-mutation.test.mjs :: M3: without the round-trip gate, an undeclared byte change passes |
| 262 | P0-3 写回与审计完整性 | `tests/ats315-writeback-mutation.test.mjs` | ats315-writeback-mutation.test.mjs :: M4: a propose that writes directly changes the disk WITHOUT review |
| 263 | P0-3 写回与审计完整性 | `tests/ats315-writeback-mutation.test.mjs` | ats315-writeback-mutation.test.mjs :: M5: without consume-before-write, token reuse is no longer refused by the review gate |
| 264 | P0-3 写回与审计完整性 | `tests/ats315-writeback-mutation.test.mjs` | ats315-writeback-mutation.test.mjs :: M6: without the expiry check, an expired token applies |
| 265 | P0-3 写回与审计完整性 | `tests/ats315-writeback-mutation.test.mjs` | ats315-writeback-mutation.test.mjs :: M7: without the compile gate, a NEW syntax error passes |
| 266 | P0-3 写回与审计完整性 | `tests/ats315-writeback-mutation.test.mjs` | ats315-writeback-mutation.test.mjs :: M8: without the anchor gate, a lost read-only step passes |
| 267 | P0-3 写回与审计完整性 | `tests/ats315-writeback-mutation.test.mjs` | ats315-writeback-mutation.test.mjs :: M9: the control -- the real module refuses every mutated behaviour |
| 268 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-001: the op vocabulary is closed and the version is declared |
| 269 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-002: static JSON values render to text the detector accepts |
| 270 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-003: non-static values are refused, not coerced |
| 271 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-004: the comment scanner is string and template aware |
| 272 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-010: update replaces only the argument range; the rest is verbatim |
| 273 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-011: update can change a locator argument and an action argument together |
| 274 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-012: the expected side of an assertion is editable; the actual is NOT |
| 275 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-013: a slot the whitelist does not declare static is not editable |
| 276 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-014: a read-only step may not be updated -- the refusal carries the reason |
| 277 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-015: a computed-argument step is read-only and may not be updated |
| 278 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-016: an argument range holding a comment may not be replaced |
| 279 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-017: anchors are exact -- missing, mismatched api, malformed |
| 280 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-018: unknown ops and empty/malformed patch lists are refused |
| 281 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-019: an unlexable source is refused as such |
| 282 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-020: remove deletes the isolated line; neighbours are verbatim |
| 283 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-021: a line with a trailing comment may not be removed |
| 284 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-022: a statement embedded in an expression may not be removed |
| 285 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-023: a comment inside the statement may not be dropped by remove |
| 286 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-024: a group may not be removed (body-level analysis is out of scope) |
| 287 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-025: a read-only step may not be removed |
| 288 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-030: insert adds a whitelisted line with the anchor indent and eol |
| 289 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-031: insert renders a locator action from a static spec |
| 290 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-032: insert refuses unknown APIs, non-static kinds and wrong arity |
| 291 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-033: insert at EOF without a final newline adds one cleanly |
| 292 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-034: the rendered line is judged by the detector itself |
| 293 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-040: move relocates the line verbatim; comments elsewhere stay put |
| 294 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-041: a move across nesting levels is refused |
| 295 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-042: a read-only step may not be moved; nor after itself |
| 296 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-050: a CRLF file keeps its CRLF bytes through update/remove/insert |
| 297 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-051: tab indentation is copied, not normalised |
| 298 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-052: overlapping edits are a structured refusal, never a silent merge |
| 299 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-053: two updates on different arguments of one step compose |
| 300 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-060: a NEW Node parse failure is refused (SYNTAX_CHECK_FAILED) |
| 301 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-061: a TS-only source is honestly not-applicable for the Node check |
| 302 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-062: a plain-JS rewrite reports nodeCheck pass |
| 303 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-063: an undeclared byte change fails the fidelity gate |
| 304 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-064: losing a read-only step fails the anchor gate |
| 305 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-065: changing a case title fails the anchor gate |
| 306 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-066: unbalanced brackets fail the structure gate |
| 307 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-070: the proposal carries hashes, diff, checks and the applied summary |
| 308 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-071: a no-op move produces changed:false and an empty diff |
| 309 | P0-3 写回与审计完整性 | `tests/ats315-writeback.test.mjs` | ats315-writeback.test.mjs :: UT-ATS315-072: every patch applies or the WHOLE proposal is refused |
| 310 | P0-3 写回与审计完整性 | `tests/ats404-planner-mutation.test.mjs` | ats404-planner-mutation.test.mjs :: M4: without the digest check, a tampered quote digest is accepted (must be red) |
| 311 | P0-3 写回与审计完整性 | `tests/ats404-planner.test.mjs` | ats404-planner.test.mjs :: UT-PL-106: a tampered digest is refused (the digest must recompute) |
| 312 | P0-3 写回与审计完整性 | `tests/ats404-planner.test.mjs` | ats404-planner.test.mjs :: UT-PL-206: the handoff re-validates the intent (a tampered intent cannot be handed off) |
| 313 | P0-3 写回与审计完整性 | `tests/ats405-generator.test.mjs` | ats405-generator.test.mjs :: UT-GEN-016: a tampered inputSha256 / promptSha256 is refused |
| 314 | P0-3 写回与审计完整性 | `tests/ats407-mutation.test.mjs` | ats407-mutation.test.mjs :: M3 stats consistency gate disabled -> tampered stats are accepted (must be red) |
| 315 | P0-3 写回与审计完整性 | `tests/ats407-review.test.mjs` | ats407-review.test.mjs :: UT-12 tampered reported stats are rejected while actual rows define review.stats |
| 316 | P0-3 写回与审计完整性 | `tests/ats408-approval.test.mjs` | ats408-approval.test.mjs :: UT-07 replayEvents rejects tampered payload, chain, seq, digest, transition and truncation |
| 317 | P0-3 写回与审计完整性 | `tests/ats408-mutation.test.mjs` | ats408-mutation.test.mjs :: M6 replay does not advance/verify state -> tampered replay returns stale state (must be red) |
| 318 | P0-3 写回与审计完整性 | `tests/ats409-mutation.test.mjs` | ats409-mutation.test.mjs :: M7 replay does not cover state -> tampered failed outcome accepted downstream (must be red) |
| 319 | P0-3 写回与审计完整性 | `tests/ats409-quality-gate.test.mjs` | ats409-quality-gate.test.mjs :: UT-12 replayChecks detects chain, digest, order and state tampering |
| 320 | P0-3 写回与审计完整性 | `tests/ats411-diagnosis-it.test.mjs` | ats411-diagnosis-it.test.mjs :: an unreadable audit log surfaces as 503, not as an empty history |
| 321 | P0-3 写回与审计完整性 | `tests/ats411-diagnosis-it.test.mjs` | ats411-diagnosis-it.test.mjs :: the full chain: classify -> audit query -> state, over real HTTP with a real JSONL log |
| 322 | P0-3 写回与审计完整性 | `tests/ats411-mutation.test.mjs` | ats411-mutation.test.mjs :: M2: without the audit append, a verdict is reported while the log stays empty |
| 323 | P0-3 写回与审计完整性 | `tests/ats411-panel.test.mjs` | ats411-panel.test.mjs :: NEGATIVE CONTROL: removing the audit history makes the checker fire |
| 324 | P0-3 写回与审计完整性 | `tests/ats411-verdict.test.mjs` | ats411-verdict.test.mjs :: a failed audit append leaves the state unchanged (no verdict without an audit trail) |
| 325 | P0-3 写回与审计完整性 | `tests/ats411-verdict.test.mjs` | ats411-verdict.test.mjs :: a workbench without an audit sink is refused at construction |
| 326 | P0-3 写回与审计完整性 | `tests/ats411-verdict.test.mjs` | ats411-verdict.test.mjs :: an unreadable audit log is an error, not an empty history |
| 327 | P0-3 写回与审计完整性 | `tests/ats411-verdict.test.mjs` | ats411-verdict.test.mjs :: classify: pending -> verdict, with operator / time / reason / evidence in the audit entry |
| 328 | P0-3 写回与审计完整性 | `tests/ats411-verdict.test.mjs` | ats411-verdict.test.mjs :: diagnose is a READ: it appends no audit entry and leaves every finding pending |
| 329 | P0-3 写回与审计完整性 | `tests/ats411-verdict.test.mjs` | ats411-verdict.test.mjs :: the audit query filters by run and case, and hands out copies |
| 330 | P0-3 写回与审计完整性 | `tests/ats412-evalset-it.test.mjs` | ats412-evalset-it.test.mjs :: handler rejects a tampered report POST and an unknown route, with no port literal |
| 331 | P0-3 写回与审计完整性 | `tests/ats412-evalset-it.test.mjs` | ats412-evalset-it.test.mjs :: reported runs are stable across two HTTP requests and leave no temp audit dirs |
| 332 | P0-3 写回与审计完整性 | `tests/ats412-evalset-mutation.test.mjs` | ats412-evalset-mutation.test.mjs :: M4: spreading extras into the audit entry makes the leakage case RED |
| 333 | P0-3 写回与审计完整性 | `tests/ats412-evalset.test.mjs` | ats412-evalset.test.mjs :: reconcileReport refuses tampering: verdict, expected, digest, missing case, summary |
| 334 | P0-3 写回与审计完整性 | `tests/ats413-bridge-it.test.mjs` | ats413-bridge-it.test.mjs :: IT-413-003: revocation is immediate -- the next check is 403 REVOKED and audited |
| 335 | P0-3 写回与审计完整性 | `tests/ats413-gate.test.mjs` | ats413-gate.test.mjs :: UT-413-S04: a forged snapshot (tampered state/scopeDigest/kinds) has no effect |
| 336 | P0-3 写回与审计完整性 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-001: a ledger without an audit file is refused (no unrecorded accounting) |
| 337 | P0-3 写回与审计完整性 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-100: reaching the per-run token limit halts the next call and is audited |
| 338 | P0-3 写回与审计完整性 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-202: a pre-aborted signal refuses the call and audits run.aborted |
| 339 | P0-3 写回与审计完整性 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-303: a new ledger replays the audit file (the account survives a restart) |
| 340 | P0-3 写回与审计完整性 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-304: a corrupt audit line is refused loudly |
| 341 | P0-3 写回与审计完整性 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-305: the audit file is append-only JSONL with a monotonic sequence |
| 342 | P0-3 写回与审计完整性 | `tests/ats416-assertion-guard.test.mjs` | ats416-assertion-guard.test.mjs :: UT-08 review digest binding and tamper rejection |
| 343 | P0-3 写回与审计完整性 | `tests/ats416-assertion-guard.test.mjs` | ats416-assertion-guard.test.mjs :: UT-09 illegal paths, truncated hunks and tampered stats are refused structurally |
| 344 | P0-3 写回与审计完整性 | `tests/ats416-mutation.test.mjs` | ats416-mutation.test.mjs :: M9 reviewDigest binding disabled -> tampered digest accepted (must be red) |
| 345 | P0-3 写回与审计完整性 | `tests/ats503-enrollment.test.mjs` | ats503-enrollment.test.mjs :: ATS-503-01: challenge enrollment binds Ed25519 key, tenant and human actor |
| 346 | P0-3 写回与审计完整性 | `tests/ats503-enrollment.test.mjs` | ats503-enrollment.test.mjs :: ATS-503-02: signed requests reject replay, tampering and timestamp skew |
| 347 | P0-3 写回与审计完整性 | `tests/ats511-api-contract.test.mjs` | ats511-api-contract.test.mjs :: UT-511-02: valid signed event verifies once and consumes the nonce |
| 348 | P0-3 写回与审计完整性 | `tests/ats513-team-console.test.mjs` | ats513-team-console.test.mjs :: ATS-513-03: untrusted server data is escaped and audit chain status is shown |
| 349 | P0-3 写回与审计完整性 | `tests/ats604-negative.test.mjs` | ats604-negative.test.mjs :: NEG-ATS604-003: a TAMPERED blob is detectable -- and the store refuses to reuse the poisoned bytes |
| 350 | P0-3 写回与审计完整性 | `tests/ats604-unified-it.test.mjs` | ats604-unified-it.test.mjs :: IT-ATS604-003: every archive verifies; tampering the mobile screenshot fails ONLY that run, by name |
| 351 | P0-3 写回与审计完整性 | `tests/control-plane.test.mjs` | control-plane.test.mjs :: UT-CP-009: unknown codes are programming errors; the audit reason never reaches the body |
| 352 | P0-3 写回与审计完整性 | `tests/control-plane.test.mjs` | control-plane.test.mjs :: UT-CP-027: an unexpected exception becomes REMOTE_INTERNAL without echoing its message; the audit trail is capped |
| 353 | P0-3 写回与审计完整性 | `tests/env-sqlite.test.mjs` | env-sqlite.test.mjs :: UT-SQL-ENV-006: the mirror REPORTS a tampered profile |
| 354 | P0-3 写回与审计完整性 | `tests/evidence-cli.test.mjs` | evidence-cli.test.mjs :: CLI-EVD-013: the verification reports a cleaned run as CLEANED, not as a tamper (E7) |
| 355 | P0-3 写回与审计完整性 | `tests/evidence-cli.test.mjs` | evidence-cli.test.mjs :: CLI-EVD-014: the verification still reports a real tamper |
| 356 | P0-3 写回与审计完整性 | `tests/evidence-it.test.mjs` | evidence-it.test.mjs :: IT-EVD-104: a file that is tampered with after the run is reported as changed |
| 357 | P0-3 写回与审计完整性 | `tests/evidence-it.test.mjs` | evidence-it.test.mjs :: IT-EVD-109: the verification after the cleaning reports the cleaned evidence, not a tamper |
| 358 | P0-3 写回与审计完整性 | `tests/evidence-it.test.mjs` | evidence-it.test.mjs :: IT-EVD-111: a file removed WITHOUT a cleaning record is still a tamper |
| 359 | P0-3 写回与审计完整性 | `tests/evidence.test.mjs` | evidence.test.mjs :: UT-EVD-041: a blob whose content was tampered with is not reused (E1) |
| 360 | P0-3 写回与审计完整性 | `tests/evidence.test.mjs` | evidence.test.mjs :: UT-EVD-046: evidence removed by the retention policy is not reported as a tamper (E7) |
| 361 | P0-3 写回与审计完整性 | `tests/evidence.test.mjs` | evidence.test.mjs :: UT-EVD-047: a file that vanishes WITHOUT a cleaning record is still a tamper (E7) |
| 362 | P0-3 写回与审计完整性 | `tests/mock-boundary-integration.test.mjs` | mock-boundary-integration.test.mjs :: MBI-01: mock clock + store drive real Ed25519 node enrollment, replay guard and offline reconciliation |
| 363 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-025: a DENIED call is audited |
| 364 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-026: the audit sequence is monotonic and matches the sink |
| 365 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-027: the plugin cannot choose its own audit sequence |
| 366 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-036: reporting an outcome is audited |
| 367 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-053: describe() is audited like every other SDK call |
| 368 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-054: an attempt to report an outcome without evidence is audited |
| 369 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-055: every refused read is audited -- bad runUid, unresolvable digest, bad status |
| 370 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-056: a host read that FAILS is audited too |
| 371 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-059: the audit trail records the proposal id and every evidence digest |
| 372 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-061-A: nested-only sha256 tampering with deep-copy host is rejected |
| 373 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-061-B: nested-only ref tampering with deep-copy host is rejected |
| 374 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-061-C: nested-only sha256 tampering with shallow-copy host is rejected |
| 375 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-061-D: nested-only ref tampering with by-ref host is rejected |
| 376 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-061: a TAMPERED proposal cannot be reviewed |
| 377 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-064: a project outside the host-granted list is refused and audited |
| 378 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-070: the audit sequence does not advance when the sink rejects the event |
| 379 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-071: a host that refuses the proposal record is audited and reported |
| 380 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-072: readRequirements returns the host answer and is audited |
| 381 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-074: readRunEvidence returns the host answer and is audited |
| 382 | P0-3 写回与审计完整性 | `tests/plugins.test.mjs` | plugins.test.mjs :: UT-PLG-075: readRunEvidence with a bad runUid is refused and audited |
| 383 | P0-3 写回与审计完整性 | `tests/quality-overview.test.mjs` | quality-overview.test.mjs :: ATS-216-UT-041 different failures do NOT share a signature |
| 384 | P0-3 写回与审计完整性 | `tests/quality-overview.test.mjs` | quality-overview.test.mjs :: ATS-216-UT-042 the signature is deterministic and never empty |
| 385 | P0-3 写回与审计完整性 | `tests/quality-overview.test.mjs` | quality-overview.test.mjs :: ATS-216-UT-042b the ANSI colour codes do not change the signature |
| 386 | P0-3 写回与审计完整性 | `tests/quality-overview.test.mjs` | quality-overview.test.mjs :: ATS-216-UT-043 only the first line of a multi-line error is the signature |
| 387 | P0-3 写回与审计完整性 | `tests/quality-overview.test.mjs` | quality-overview.test.mjs :: ATS-216-UT-044 the failure kind is derived from the signature, without a model |
| 388 | P0-3 写回与审计完整性 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-AUD-001: a refused egress leaves an audit record |
| 389 | P0-3 写回与审计完整性 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-AUD-002: a granted egress leaves an audit record too |
| 390 | P0-3 写回与审计完整性 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-AUD-003: the audit records never carry the content |
| 391 | P0-3 写回与审计完整性 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-AUD-004: the audit trail survives a bridge restart |
| 392 | P0-3 写回与审计完整性 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-SEC-021: with a VALID consent, every out-of-scope /check is refused AND audited |
| 393 | P0-3 写回与审计完整性 | `tests/security-api.test.mjs` | security-api.test.mjs :: IT-SEC-024: /check for an unknown project, or with no inputs, is refused and audited |
| 394 | P0-3 写回与审计完整性 | `tests/security.test.mjs` | security.test.mjs :: UT-AUD-001: the egress audit contract version is fixed |
| 395 | P0-3 写回与审计完整性 | `tests/security.test.mjs` | security.test.mjs :: UT-AUD-004: an audit record never carries the content |
| 396 | P0-3 写回与审计完整性 | `tests/security.test.mjs` | security.test.mjs :: UT-AUD-005: an unknown audit event is refused |
| 397 | P0-3 写回与审计完整性 | `tests/sqlite.test.mjs` | sqlite.test.mjs :: UT-SQL-045: the verification catches a tampered registry entry |
| 398 | P0-3 写回与审计完整性 | `tests/sqlite.test.mjs` | sqlite.test.mjs :: UT-SQL-048: the verification catches a tampered attempt |
| 399 | P0-3 写回与审计完整性 | `tests/tms-competitor.test.mjs` | tms-competitor.test.mjs :: TMS-C07: tampered audit chain and automated actors are refused by the pure core |
| 400 | P0-3 写回与审计完整性 | `tests/tms-core.test.mjs` | tms-core.test.mjs :: UT-TMS-06: audit chain is replayable and detects tampering |
| 401 | P0-3 写回与审计完整性 | `tests/tms-it.test.mjs` | tms-it.test.mjs :: IT-TMS-06: traceability, release readiness, trend and replayable audit chain |
| 402 | P0-3 写回与审计完整性 | `tests/tms-it.test.mjs` | tms-it.test.mjs :: IT-TMS-09: negative control -- tampered TMS audit chain is refused, not repaired |
| 403 | P0-3 写回与审计完整性 | `tests/tms-it.test.mjs` | tms-it.test.mjs :: IT-TMS-12: failed-only rerun creates a human-audited anchor plan |
| 404 | P0-3 写回与审计完整性 | `tests/triage.test.mjs` | triage.test.mjs :: a tampered evidence archive makes the integrity check fail |
| 405 | P0-3 写回与审计完整性 | `tests/w3-integration-routes.test.mjs` | w3-integration-routes.test.mjs :: IT-W3-10: writeback propose refuses an unknown project structurally |
| 406 | P0-3 写回与审计完整性 | `tests/w7-integration-routes.test.mjs` | w7-integration-routes.test.mjs :: IT-W7-06: tampered or swapped review is refused by the quality gate |
| 407 | P0-4 节点注册与抗重放 | `tests/ats408-mutation.test.mjs` | ats408-mutation.test.mjs :: M5 event chain link check disabled -> broken prevEventDigest passes replay (must be red) |
| 408 | P0-4 节点注册与抗重放 | `tests/ats411-verdict.test.mjs` | ats411-verdict.test.mjs :: the state is a REPLAY of the log: a second workbench over the same log sees the same state |
| 409 | P0-4 节点注册与抗重放 | `tests/ats414-budget-it.test.mjs` | ats414-budget-it.test.mjs :: IT-BG-003: the account survives a restart (replay) and the HTTP surface follows |
| 410 | P0-4 节点注册与抗重放 | `tests/ats503-enrollment.test.mjs` | ats503-enrollment.test.mjs :: ATS-503-03: heartbeat timeout reconciliation requeues jobs and revocation needs human actor |
| 411 | P0-4 节点注册与抗重放 | `tests/ats503-enrollment.test.mjs` | ats503-enrollment.test.mjs :: ATS-503-04: canonical signing input and body hash are deterministic |
| 412 | P0-4 节点注册与抗重放 | `tests/ats503-enrollment.test.mjs` | ats503-enrollment.test.mjs :: ATS-503-06: rotation rejects wrong tenant, forged new-key proof, and replayed challenge |
| 413 | P0-4 节点注册与抗重放 | `tests/ats509-s3-sync.test.mjs` | ats509-s3-sync.test.mjs :: ATS-510-01: script body is never synced; offline edits replay on reconnect |
| 414 | P0-4 节点注册与抗重放 | `tests/execution-model-it.test.mjs` | execution-model-it.test.mjs :: IT-EXE-003: the events of a run replay into its status, gap-free |
| 415 | P0-4 节点注册与抗重放 | `tests/execution-model-it.test.mjs` | execution-model-it.test.mjs :: IT-EXE-013: the replay reports the lost and the reused sequence numbers |
| 416 | P0-4 节点注册与抗重放 | `tests/execution-model.test.mjs` | execution-model.test.mjs :: UT-EXE-010: the events of a run replay into its terminal status |
| 417 | P0-4 节点注册与抗重放 | `tests/execution-model.test.mjs` | execution-model.test.mjs :: UT-EXE-012: the replay follows the SEQUENCE, not the order of the array |
| 418 | P0-4 节点注册与抗重放 | `tests/execution-model.test.mjs` | execution-model.test.mjs :: UT-EXE-031: the replay reports the lost and the reused sequence numbers |
| 419 | P0-4 节点注册与抗重放 | `tests/scheduler.test.mjs` | scheduler.test.mjs :: IT-SCHED-003: the same dispatch again is a 200 replay of the first job |
| 420 | P0-4 节点注册与抗重放 | `tests/w7-integration-routes.test.mjs` | w7-integration-routes.test.mjs :: IT-W7-08: force-pass on an existing gate is forbidden and checks replay |
| 421 | P0-5 隔离、离线与升级回滚 | `tests/agent-api.test.mjs` | agent-api.test.mjs :: IT-AGT-005: a request without a budget is rejected with 400 |
| 422 | P0-5 隔离、离线与升级回滚 | `tests/agent.test.mjs` | agent.test.mjs :: UT-AGT-006: budget must be present, integral and within platform limits |
| 423 | P0-5 隔离、离线与升级回滚 | `tests/agent.test.mjs` | agent.test.mjs :: UT-AGT-026: the adapter rejects provider output larger than the budget |
| 424 | P0-5 隔离、离线与升级回滚 | `tests/agent.test.mjs` | agent.test.mjs :: UT-AGT-040: the budget limits are enforced on every field |
| 425 | P0-5 隔离、离线与升级回滚 | `tests/agent.test.mjs` | agent.test.mjs :: UT-AGT-041: the adapter rejects input that exceeds the input byte budget |
| 426 | P0-5 隔离、离线与升级回滚 | `tests/agent.test.mjs` | agent.test.mjs :: UT-AGT-066: a provider that fails after the deadline is reported as a budget failure |
| 427 | P0-5 隔离、离线与升级回滚 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: R2-NB2: a plain http endpoint is refused unless it is loopback |
| 428 | P0-5 隔离、离线与升级回滚 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIS-007: the step budget is enforced |
| 429 | P0-5 隔离、离线与升级回滚 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIS-008: a non-positive step budget is refused |
| 430 | P0-5 隔离、离线与升级回滚 | `tests/ai-adapter.test.mjs` | ai-adapter.test.mjs :: UT-AIT-009: a request that outlives its budget is aborted and reported as a timeout |
| 431 | P0-5 隔离、离线与升级回滚 | `tests/ats108-mutation.test.mjs` | ats108-mutation.test.mjs :: M99: cleanup the mutation scratch (best effort; the sandbox may defer deletion) |
| 432 | P0-5 隔离、离线与升级回滚 | `tests/ats114-loopback-binding.test.mjs` | ats114-loopback-binding.test.mjs :: listenWithDiagnostics defaults to 127.0.0.1 and no server caller overrides host |
| 433 | P0-5 隔离、离线与升级回滚 | `tests/ats114-loopback-binding.test.mjs` | ats114-loopback-binding.test.mjs :: runtime Bridge accepts loopback and refuses all local non-loopback IPv4 addresses |
| 434 | P0-5 隔离、离线与升级回滚 | `tests/ats217-index-perf.test.mjs` | ats217-index-perf.test.mjs :: ST-ATS217-PERF-COLD: the first index answer carries 500 cases within the budget |
| 435 | P0-5 隔离、离线与升级回滚 | `tests/ats217-index-perf.test.mjs` | ats217-index-perf.test.mjs :: ST-ATS217-PERF-HOT: 10 repeats stay inside the budget (p50/p95/max recorded) |
| 436 | P0-5 隔离、离线与升级回滚 | `tests/ats218-backup.test.mjs` | ats218-backup.test.mjs :: UT-BKP-218-13: dry-run verifies and writes nothing; the isolated restore is usable |
| 437 | P0-5 隔离、离线与升级回滚 | `tests/ats218-bridge.test.mjs` | ats218-bridge.test.mjs :: IT-BRG-218-01: a real bridge produces a run with evidence in the isolated data directory |
| 438 | P0-5 隔离、离线与升级回滚 | `tests/ats218-bridge.test.mjs` | ats218-bridge.test.mjs :: IT-BRG-218-04: the restore to an isolated directory succeeds after a dry-run |
| 439 | P0-5 隔离、离线与升级回滚 | `tests/ats218-cli.test.mjs` | ats218-cli.test.mjs :: IT-CLI-218-06: the restore CLI reproduces the run records in an isolated directory |
| 440 | P0-5 隔离、离线与升级回滚 | `tests/ats219-mutation.test.mjs` | ats219-mutation.test.mjs :: N99: cleanup the mutation scratch (best effort; the sandbox may defer deletion) |
| 441 | P0-5 隔离、离线与升级回滚 | `tests/ats304-it.test.mjs` | ats304-it.test.mjs :: IT-304-TEARDOWN: stop isolated bridge |
| 442 | P0-5 隔离、离线与升级回滚 | `tests/ats310-graphview.test.mjs` | ats310-graphview.test.mjs :: UI-310-06: the isolation banner is explicit and computed on the FULL graph |
| 443 | P0-5 隔离、离线与升级回滚 | `tests/ats310-mutation.test.mjs` | ats310-mutation.test.mjs :: M1: blinding the isolation detection silences the isolated requirement -- the guard goes red |
| 444 | P0-5 隔离、离线与升级回滚 | `tests/ats404-planner-it.test.mjs` | ats404-planner-it.test.mjs :: IT-PL-001: the full chain over the loopback endpoint yields a validated TestIntent |
| 445 | P0-5 隔离、离线与升级回滚 | `tests/ats405-generator-it.test.mjs` | ats405-generator-it.test.mjs :: IT-GEN-001: the offline deterministic chain planner->generator->candidate write touches nothing else |
| 446 | P0-5 隔离、离线与升级回滚 | `tests/ats405-generator-it.test.mjs` | ats405-generator-it.test.mjs :: IT-GEN-002: the loopback endpoint chain yields a draft with honest model provenance |
| 447 | P0-5 隔离、离线与升级回滚 | `tests/ats406-worktree-it.test.mjs` | ats406-worktree-it.test.mjs :: IT-01 full chain: offline planner/generator -> worktree -> diff, source tree untouched |
| 448 | P0-5 隔离、离线与升级回滚 | `tests/ats406-worktree-it.test.mjs` | ats406-worktree-it.test.mjs :: IT-02 handler over real HTTP with freePort() and ATS_DATA_DIR isolation |
| 449 | P0-5 隔离、离线与升级回滚 | `tests/ats407-review-it.test.mjs` | ats407-review-it.test.mjs :: IT-02 real HTTP handler with freePort(), ATS_DATA_DIR isolation and no canary/absolute-path leak |
| 450 | P0-5 隔离、离线与升级回滚 | `tests/ats412-evalset-it.test.mjs` | ats412-evalset-it.test.mjs :: ATS_DATA_DIR-style isolation: the eval set writes nothing into the workspace |
| 451 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-it.test.mjs` | ats414-budget-it.test.mjs :: IT-BG-001: the full chain accounts the call and the HTTP query answers per AgentRun |
| 452 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-it.test.mjs` | ats414-budget-it.test.mjs :: IT-BG-002: reaching the limit halts execution -- the provider is never reached again |
| 453 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-it.test.mjs` | ats414-budget-it.test.mjs :: IT-BG-004: aborting mid-flight halts the wait over the real transport path |
| 454 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-it.test.mjs` | ats414-budget-it.test.mjs :: IT-BG-006: the runs listing and the contract are queryable over HTTP |
| 455 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-it.test.mjs` | ats414-budget-it.test.mjs :: IT-BG-007: unknown routes 404 and wrong methods 405 over HTTP |
| 456 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-it.test.mjs` | ats414-budget-it.test.mjs :: IT-BG-008: teardown |
| 457 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-mutation.test.mjs` | ats414-budget-mutation.test.mjs :: M1: without the gate, execution continues over the limit (must be red) |
| 458 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-mutation.test.mjs` | ats414-budget-mutation.test.mjs :: M2: without the AgentRun requirement, an anonymous account is accepted (must be red) |
| 459 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-mutation.test.mjs` | ats414-budget-mutation.test.mjs :: M4: without the abort check, a cancelled run still executes (must be red) |
| 460 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget-mutation.test.mjs` | ats414-budget-mutation.test.mjs :: M5: without the per-run filter, one run's query returns another run's calls (must be red) |
| 461 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-002: limits must be known keys with positive numbers |
| 462 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-003: a price entry needs both per-1K rates |
| 463 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-004: usage without an AgentRun dimension is refused (no anonymous account) |
| 464 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-005: usage needs a provider and non-negative integer token counts |
| 465 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-006: the entry is built from a whitelist -- caller extras never enter the log |
| 466 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-007: cost is estimated from the price table (provider/model, then model, then provider) |
| 467 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-008: without a price entry the cost is 0 and priced:false (no pretend billing) |
| 468 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-009: an explicit cost wins over the estimate |
| 469 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-010: the token estimate is deterministic ceil(chars/4) |
| 470 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-101: one run spending its budget does not halt another run |
| 471 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-102: the global token limit adds up across runs |
| 472 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-103: the per-run cost limit halts execution |
| 473 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-104: the global cost limit halts execution |
| 474 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-105: the budget codes join the existing classification (non-retryable, published statuses) |
| 475 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-200: executeWithBudget records estimated usage with provider/model/timestamp |
| 476 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-201: over the limit the provider is NEVER called (measured with a spy) |
| 477 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-203: aborting mid-flight halts the wait and records no success usage |
| 478 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-204: a provider failure keeps its own AI error code |
| 479 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-205: provider-reported usage wins over the estimate |
| 480 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-206: the call that reaches the limit succeeds; the NEXT call is halted |
| 481 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-300: queryRun returns calls, events, totals and byModel groups of ONE run |
| 482 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-301: an unknown run queries as zero, not as an error |
| 483 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-302: listRuns summarises every run |
| 484 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-306: the handlers expose contract, runs and one run; unknown paths 404, wrong method 405 |
| 485 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-307: handler errors map through the published status table |
| 486 | P0-5 隔离、离线与升级回滚 | `tests/ats414-budget.test.mjs` | ats414-budget.test.mjs :: UT-BG-308: the handlers need a real ledger |
| 487 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation-it.test.mjs` | ats415-isolation-it.test.mjs :: IT-01 real read-only host capability probe: non-trusted projects block |
| 488 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation-it.test.mjs` | ats415-isolation-it.test.mjs :: IT-02 injected isolated runner executes a real controlled command in os.tmpdir() |
| 489 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation-it.test.mjs` | ats415-isolation-it.test.mjs :: IT-03 real HTTP: default port (ATS_PORT), redacted responses and injected runner |
| 490 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation-it.test.mjs` | ats415-isolation-it.test.mjs :: IT-04 static guard: clean core passes, injected local exec turns DEFECT |
| 491 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation.test.mjs` | ats415-isolation.test.mjs :: UT-01 contract constants, frozen descriptor and barrel exports |
| 492 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation.test.mjs` | ats415-isolation.test.mjs :: UT-02 canonicalJson, SHA-256, path redaction and evidence validation |
| 493 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation.test.mjs` | ats415-isolation.test.mjs :: UT-03 classifyProjectTrust: trusted / untrusted / unknown and path-free reasons |
| 494 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation.test.mjs` | ats415-isolation.test.mjs :: UT-04 classifyProjectTrust downgrades on dirty tree / disallowed source / non-allowlisted remote |
| 495 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation.test.mjs` | ats415-isolation.test.mjs :: UT-05 planIsolation: allow-local only for trusted, block when isolation unverified |
| 496 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation.test.mjs` | ats415-isolation.test.mjs :: UT-06 planIsolation: verified docker/vm + explicit non-privileged read-only policy required |
| 497 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation.test.mjs` | ats415-isolation.test.mjs :: UT-07 executeWithIsolation: runner required, evidence required, outcome decides result |
| 498 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation.test.mjs` | ats415-isolation.test.mjs :: UT-08 bypass / forceLocal / runUntrustedLocally always throw BYPASS_FORBIDDEN |
| 499 | P0-5 隔离、离线与升级回滚 | `tests/ats415-isolation.test.mjs` | ats415-isolation.test.mjs :: UT-09 handler routes, forbidden bypass, structured errors and redaction |
| 500 | P0-5 隔离、离线与升级回滚 | `tests/ats504-isolation.test.mjs` | ats504-isolation.test.mjs :: ATS-504-01: only full lowercase 40-hex commit SHA is accepted |
| 501 | P0-5 隔离、离线与升级回滚 | `tests/ats504-isolation.test.mjs` | ats504-isolation.test.mjs :: ATS-504-02: job identifier rejects traversal and path separators |
| 502 | P0-5 隔离、离线与升级回滚 | `tests/ats504-isolation.test.mjs` | ats504-isolation.test.mjs :: ATS-504-03: containment checks reject parent, sibling and symlink escapes |
| 503 | P0-5 隔离、离线与升级回滚 | `tests/ats504-isolation.test.mjs` | ats504-isolation.test.mjs :: ATS-504-04: duration, output and CPU quotas are enforced |
| 504 | P0-5 隔离、离线与升级回滚 | `tests/ats509-s3-sync.test.mjs` | ats509-s3-sync.test.mjs :: ATS-510-02: divergent offline/remote edits surface SYNC_CONFLICT and need human token |
| 505 | P0-5 隔离、离线与升级回滚 | `tests/evidence-it.test.mjs` | evidence-it.test.mjs :: IT-EVD-101: the bridge starts against an isolated data directory |
| 506 | P0-5 隔离、离线与升级回滚 | `tests/evidence-workbench.test.mjs` | evidence-workbench.test.mjs :: UT-ATS215-011: an unlocated trace does not claim to be within the budget |
| 507 | P0-5 隔离、离线与升级回滚 | `tests/migrate-regressions.test.mjs` | migrate-regressions.test.mjs :: UT-MIG-REG-006: the rollback restores the state AND the run folders |
| 508 | P0-5 隔离、离线与升级回滚 | `tests/migrate-regressions.test.mjs` | migrate-regressions.test.mjs :: UT-MIG-REG-007: a rollback without a backup is refused |
| 509 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-033: the rollback command restores the original state |
| 510 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-034: the rollback renames the run folders back |
| 511 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-035: a rollback without a backup is refused |
| 512 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-071: the rollback command restores the file named by --state |
| 513 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-077: the rollback command is refused while a Bridge runs |
| 514 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-080: a rollback that would discard a run refuses and names it |
| 515 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-081: a rollback with --force discards the run on purpose |
| 516 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-087: the rollback restores the database as well |
| 517 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-089: the rollback of a state that was never migrated is refused |
| 518 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-099: the rollback reports a state file that cannot be restored |
| 519 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-100: the migrated runs are NOT reported as lost by a rollback |
| 520 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-101: the bridge filling in the events does not block a rollback |
| 521 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-102: a rollback still refuses when a run was added after the migration |
| 522 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-103: the second rollback restores the state of the SECOND apply |
| 523 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-104: a rollback archives the backup it has used |
| 524 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-105: a rollback that would lose a run refuses even without a marker |
| 525 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-106: a rollback that would lose nothing is not refused |
| 526 | P0-5 隔离、离线与升级回滚 | `tests/migrate-state.test.mjs` | migrate-state.test.mjs :: ATS-206-UT-109: the rollback holds the Bridge lock for every write |
| 527 | P0-5 隔离、离线与升级回滚 | `tests/mock-framework.test.mjs` | mock-framework.test.mjs :: MF-10: mock store supports snapshots and rollback transactions |
| 528 | P0-5 隔离、离线与升级回滚 | `tests/queue.test.mjs` | queue.test.mjs :: UT-QUEUE-045: the retry budget is finite |
| 529 | P0-5 隔离、离线与升级回滚 | `tests/runner.test.mjs` | runner.test.mjs :: IT-RUN-MOCK-SETUP: isolated fake CLI adapter |
| 530 | P0-5 隔离、离线与升级回滚 | `tests/tms-it.test.mjs` | tms-it.test.mjs :: IT-TMS-TEARDOWN: stop the isolated bridge |
| 531 | P0-5 隔离、离线与升级回滚 | `tests/w3-integration-routes.test.mjs` | w3-integration-routes.test.mjs :: IT-W3-06: budget contract and per-AgentRun queries are wired |
| 532 | P0-5 隔离、离线与升级回滚 | `tests/w8-integration-routes.test.mjs` | w8-integration-routes.test.mjs :: IT-W8-01: isolation and adversarial-st routes sit behind the session gate |

## P3 环境阻塞明细（11 条 skipped）

| rank | 文件 | Case | 源清单优先级 |
|---:|---|---|---|
| 3300 | `tests/android-bridge-it.test.mjs` | android-bridge-it.test.mjs :: IT-ATS603-030: the Bridge runs a mobile case on the device and reports it | P1 |
| 3301 | `tests/android-bridge-it.test.mjs` | android-bridge-it.test.mjs :: IT-ATS603-031: the capability matrix reports the android runner | P1 |
| 3302 | `tests/android-runner-it.test.mjs` | android-runner-it.test.mjs :: IT-ATS603-001: the device is attached and answers | P1 |
| 3303 | `tests/android-runner-it.test.mjs` | android-runner-it.test.mjs :: IT-ATS603-002: the driver PROVES the device capabilities by trying them | P1 |
| 3304 | `tests/android-runner-it.test.mjs` | android-runner-it.test.mjs :: IT-ATS603-010: launchApp brings the app to the foreground | P1 |
| 3305 | `tests/android-runner-it.test.mjs` | android-runner-it.test.mjs :: IT-ATS603-011: tapOn taps the element and the next screen appears | P1 |
| 3306 | `tests/android-runner-it.test.mjs` | android-runner-it.test.mjs :: IT-ATS603-012: assertVisible names the element when the assertion fails | P1 |
| 3307 | `tests/android-runner-it.test.mjs` | android-runner-it.test.mjs :: IT-ATS603-013: takeScreenshot writes a PNG of the screen | P1 |
| 3308 | `tests/android-runner-it.test.mjs` | android-runner-it.test.mjs :: IT-ATS603-020: a WHOLE Flow runs on the device and passes | P1 |
| 3309 | `tests/android-runner-it.test.mjs` | android-runner-it.test.mjs :: IT-ATS603-021: a Flow that names a missing element fails with the ELEMENT, not generically | P1 |
| 3310 | `tests/android-runner-it.test.mjs` | android-runner-it.test.mjs :: IT-ATS603-022: the runner REFUSES an app the project did not register | P1 |

## 按文件分层索引（224 项源清单全覆盖）

完整 3310 条逐条排序见 `priority-list.csv`；下表给出每个测试文件在各层的 case 数与执行顺序区间。

| 文件 | 类别 | 源P | total | P0 | P1 | P2 | P3 | rank 区间 |
|---|---|---|---:|---:|---:|---:|---:|---|
| `gate-ats301` | gate | P1 | 1 | 1 | 0 | 0 | 0 | 1–1 |
| `gate-dep-manifest` | gate | P1 | 1 | 1 | 0 | 0 | 0 | 2–2 |
| `gate-desktop-build` | gate | P1 | 1 | 1 | 0 | 0 | 0 | 3–3 |
| `mock-contract` | mock | P2 | 1 | 0 | 0 | 1 | 0 | 1003–1003 |
| `mock-factory` | mock | P2 | 1 | 0 | 0 | 1 | 0 | 1004–1004 |
| `mock-faults` | mock | P2 | 1 | 0 | 0 | 1 | 0 | 1005–1005 |
| `mock-fixtures` | mock | P2 | 1 | 0 | 0 | 1 | 0 | 1006–1006 |
| `mock-index` | mock | P2 | 1 | 0 | 0 | 1 | 0 | 1007–1007 |
| `src-tauri/tests/bridge_lifecycle.rs` | rust | P1 | 1 | 0 | 1 | 0 | 0 | 533–533 |
| `src-tauri/tests/handshake.rs` | rust | P1 | 1 | 0 | 1 | 0 | 0 | 534–534 |
| `tests/adapters-engines.test.mjs` | unit | P2 | 25 | 0 | 0 | 25 | 0 | 1008–1032 |
| `tests/adapters-it.test.mjs` | bridge-it | P1 | 15 | 0 | 15 | 0 | 0 | 535–549 |
| `tests/adapters.test.mjs` | unit | P2 | 22 | 0 | 0 | 22 | 0 | 1033–1054 |
| `tests/agent-api.test.mjs` | unit | P2 | 15 | 1 | 0 | 14 | 0 | 421–1068 |
| `tests/agent.test.mjs` | unit | P2 | 90 | 5 | 0 | 85 | 0 | 422–1153 |
| `tests/ai-adapter.test.mjs` | unit | P2 | 82 | 24 | 0 | 58 | 0 | 11–1211 |
| `tests/ai-api.test.mjs` | unit | P2 | 22 | 5 | 0 | 17 | 0 | 26–1228 |
| `tests/android-adapter.test.mjs` | unit | P2 | 12 | 0 | 0 | 12 | 0 | 1229–1240 |
| `tests/android-bridge-it.test.mjs` | bridge-it | P1 | 2 | 0 | 0 | 0 | 2 | 3300–3301 |
| `tests/android-runner-it.test.mjs` | bridge-it | P1 | 9 | 0 | 0 | 0 | 9 | 3302–3310 |
| `tests/android-runner.test.mjs` | unit | P2 | 31 | 0 | 0 | 31 | 0 | 1241–1271 |
| `tests/api.test.mjs` | unit | P2 | 18 | 0 | 0 | 18 | 0 | 1272–1289 |
| `tests/ats105-bridge-it.test.mjs` | bridge-it | P1 | 6 | 0 | 6 | 0 | 0 | 550–555 |
| `tests/ats105-mutation.test.mjs` | mutation | P1 | 5 | 0 | 5 | 0 | 0 | 556–560 |
| `tests/ats105-reap-it.test.mjs` | bridge-it | P1 | 3 | 0 | 3 | 0 | 0 | 561–563 |
| `tests/ats105-sidecar.test.mjs` | unit | P2 | 12 | 0 | 0 | 12 | 0 | 1290–1301 |
| `tests/ats107-real-browser-it.test.mjs` | bridge-it | P1 | 3 | 0 | 3 | 0 | 0 | 564–566 |
| `tests/ats108-bridge-it.test.mjs` | bridge-it | P1 | 7 | 0 | 7 | 0 | 0 | 567–573 |
| `tests/ats108-cancel.test.mjs` | unit | P2 | 13 | 0 | 0 | 13 | 0 | 1302–1314 |
| `tests/ats108-mutation.test.mjs` | mutation | P1 | 5 | 1 | 4 | 0 | 0 | 431–577 |
| `tests/ats108-recovery.test.mjs` | unit | P2 | 10 | 0 | 0 | 10 | 0 | 1315–1324 |
| `tests/ats108-tree-it.test.mjs` | bridge-it | P1 | 3 | 0 | 3 | 0 | 0 | 578–580 |
| `tests/ats110-bridge-it.test.mjs` | bridge-it | P1 | 10 | 0 | 10 | 0 | 0 | 581–590 |
| `tests/ats110-mutation.test.mjs` | mutation | P1 | 10 | 0 | 10 | 0 | 0 | 591–600 |
| `tests/ats110-session.test.mjs` | unit | P2 | 9 | 0 | 0 | 9 | 0 | 1325–1333 |
| `tests/ats112-api.test.mjs` | unit | P2 | 6 | 0 | 0 | 6 | 0 | 1334–1339 |
| `tests/ats112-errors.test.mjs` | unit | P2 | 6 | 0 | 0 | 6 | 0 | 1340–1345 |
| `tests/ats112-mutation.test.mjs` | mutation | P1 | 1 | 0 | 1 | 0 | 0 | 601–601 |
| `tests/ats113-bridge-it.test.mjs` | bridge-it | P1 | 9 | 0 | 9 | 0 | 0 | 602–610 |
| `tests/ats113-mutation.test.mjs` | mutation | P1 | 10 | 0 | 10 | 0 | 0 | 611–620 |
| `tests/ats113-trust.test.mjs` | unit | P2 | 8 | 0 | 0 | 8 | 0 | 1346–1353 |
| `tests/ats113-ui.test.mjs` | ui | P2 | 8 | 0 | 0 | 8 | 0 | 1354–1361 |
| `tests/ats114-loopback-binding.test.mjs` | unit | P2 | 2 | 2 | 0 | 0 | 0 | 432–433 |
| `tests/ats203-index-api.test.mjs` | unit | P2 | 8 | 1 | 0 | 7 | 0 | 29–1368 |
| `tests/ats203-index-it.test.mjs` | bridge-it | P1 | 9 | 2 | 7 | 0 | 0 | 30–627 |
| `tests/ats203-regression-dataset.test.mjs` | unit | P2 | 11 | 0 | 0 | 11 | 0 | 1369–1379 |
| `tests/ats210-api.test.mjs` | unit | P2 | 8 | 0 | 0 | 8 | 0 | 1380–1387 |
| `tests/ats210-diff.test.mjs` | unit | P2 | 7 | 0 | 0 | 7 | 0 | 1388–1394 |
| `tests/ats211-bridge-it.test.mjs` | bridge-it | P1 | 11 | 0 | 11 | 0 | 0 | 628–638 |
| `tests/ats211-core.test.mjs` | unit | P2 | 6 | 0 | 0 | 6 | 0 | 1395–1400 |
| `tests/ats211-draft.test.mjs` | unit | P2 | 10 | 0 | 0 | 10 | 0 | 1401–1410 |
| `tests/ats211-mutation.test.mjs` | mutation | P1 | 6 | 0 | 6 | 0 | 0 | 639–644 |
| `tests/ats211-st.test.mjs` | unit | P2 | 9 | 0 | 0 | 9 | 0 | 1411–1419 |
| `tests/ats211-ui.test.mjs` | ui | P2 | 12 | 0 | 0 | 12 | 0 | 1420–1431 |
| `tests/ats214-batch-context.test.mjs` | unit | P2 | 10 | 0 | 0 | 10 | 0 | 1432–1441 |
| `tests/ats214-batch-run-api.test.mjs` | unit | P2 | 11 | 1 | 0 | 10 | 0 | 32–1451 |
| `tests/ats214-case-search.test.mjs` | unit | P2 | 44 | 0 | 0 | 44 | 0 | 1452–1495 |
| `tests/ats217-concurrency.test.mjs` | unit | P2 | 3 | 0 | 0 | 3 | 0 | 1496–1498 |
| `tests/ats217-index-perf.test.mjs` | unit | P2 | 4 | 2 | 0 | 2 | 0 | 434–1500 |
| `tests/ats218-backup.test.mjs` | unit | P2 | 19 | 4 | 0 | 15 | 0 | 33–1515 |
| `tests/ats218-bridge.test.mjs` | unit | P2 | 9 | 4 | 0 | 5 | 0 | 213–1520 |
| `tests/ats218-cli.test.mjs` | unit | P2 | 15 | 3 | 0 | 12 | 0 | 34–1532 |
| `tests/ats218-retention.test.mjs` | unit | P2 | 8 | 2 | 0 | 6 | 0 | 216–1538 |
| `tests/ats219-mutation.test.mjs` | mutation | P1 | 4 | 1 | 3 | 0 | 0 | 440–647 |
| `tests/ats219-quality-gate.test.mjs` | unit | P2 | 9 | 0 | 0 | 9 | 0 | 1539–1547 |
| `tests/ats219-rtm.test.mjs` | unit | P2 | 3 | 0 | 0 | 3 | 0 | 1548–1550 |
| `tests/ats302-wdio-adapter.test.mjs` | unit | P2 | 3 | 1 | 0 | 2 | 0 | 35–1552 |
| `tests/ats304-adapter.test.mjs` | unit | P2 | 4 | 1 | 0 | 3 | 0 | 36–1555 |
| `tests/ats304-it.test.mjs` | bridge-it | P1 | 6 | 1 | 5 | 0 | 0 | 441–652 |
| `tests/ats305-state-machine.test.mjs` | unit | P2 | 4 | 0 | 0 | 4 | 0 | 1556–1559 |
| `tests/ats307-traceability-it.test.mjs` | bridge-it | P1 | 9 | 0 | 9 | 0 | 0 | 653–661 |
| `tests/ats307-traceability.test.mjs` | unit | P2 | 40 | 0 | 0 | 40 | 0 | 1560–1599 |
| `tests/ats308-import-it.test.mjs` | bridge-it | P1 | 9 | 0 | 9 | 0 | 0 | 662–670 |
| `tests/ats308-import-mutation.test.mjs` | mutation | P1 | 7 | 0 | 7 | 0 | 0 | 671–677 |
| `tests/ats308-import.test.mjs` | unit | P2 | 31 | 0 | 0 | 31 | 0 | 1600–1630 |
| `tests/ats309-impact-it.test.mjs` | bridge-it | P1 | 13 | 0 | 13 | 0 | 0 | 678–690 |
| `tests/ats309-impact-mutation.test.mjs` | mutation | P1 | 6 | 0 | 6 | 0 | 0 | 691–696 |
| `tests/ats309-impact.test.mjs` | unit | P2 | 32 | 0 | 0 | 32 | 0 | 1631–1662 |
| `tests/ats310-graphview.test.mjs` | unit | P2 | 9 | 1 | 0 | 8 | 0 | 442–1670 |
| `tests/ats310-lineage-it.test.mjs` | bridge-it | P1 | 8 | 8 | 0 | 0 | 0 | 218–225 |
| `tests/ats310-lineage.test.mjs` | unit | P2 | 13 | 13 | 0 | 0 | 0 | 226–238 |
| `tests/ats310-mutation.test.mjs` | mutation | P1 | 4 | 2 | 2 | 0 | 0 | 239–698 |
| `tests/ats311-trace-locator.test.mjs` | unit | P2 | 3 | 0 | 0 | 3 | 0 | 1671–1673 |
| `tests/ats312-coverage-it.test.mjs` | bridge-it | P1 | 10 | 0 | 10 | 0 | 0 | 699–708 |
| `tests/ats312-coverage-mutation.test.mjs` | mutation | P1 | 5 | 1 | 4 | 0 | 0 | 240–712 |
| `tests/ats312-coverage-ui.test.mjs` | ui | P2 | 9 | 0 | 0 | 9 | 0 | 1674–1682 |
| `tests/ats312-coverage.test.mjs` | unit | P2 | 19 | 2 | 0 | 17 | 0 | 241–1699 |
| `tests/ats313-ia.test.mjs` | unit | P2 | 7 | 0 | 0 | 7 | 0 | 1700–1706 |
| `tests/ats313-view.test.mjs` | unit | P2 | 7 | 0 | 0 | 7 | 0 | 1707–1713 |
| `tests/ats314-ast-subset-it.test.mjs` | bridge-it | P1 | 10 | 0 | 10 | 0 | 0 | 713–722 |
| `tests/ats314-ast-subset-mutation.test.mjs` | mutation | P1 | 8 | 0 | 8 | 0 | 0 | 723–730 |
| `tests/ats314-ast-subset.test.mjs` | unit | P2 | 48 | 0 | 0 | 48 | 0 | 1714–1761 |
| `tests/ats315-writeback-it.test.mjs` | bridge-it | P1 | 16 | 16 | 0 | 0 | 0 | 243–258 |
| `tests/ats315-writeback-mutation.test.mjs` | mutation | P1 | 9 | 9 | 0 | 0 | 0 | 259–267 |
| `tests/ats315-writeback.test.mjs` | unit | P2 | 42 | 42 | 0 | 0 | 0 | 268–309 |
| `tests/ats316-platform-matrix.test.mjs` | unit | P2 | 3 | 0 | 0 | 3 | 0 | 1762–1764 |
| `tests/ats317-fault-injection.test.mjs` | unit | P2 | 5 | 0 | 0 | 5 | 0 | 1765–1769 |
| `tests/ats404-planner-it.test.mjs` | bridge-it | P1 | 8 | 1 | 7 | 0 | 0 | 444–737 |
| `tests/ats404-planner-mutation.test.mjs` | mutation | P1 | 4 | 1 | 3 | 0 | 0 | 310–740 |
| `tests/ats404-planner.test.mjs` | unit | P2 | 32 | 2 | 0 | 30 | 0 | 311–1799 |
| `tests/ats405-generator-it.test.mjs` | bridge-it | P1 | 11 | 2 | 9 | 0 | 0 | 445–749 |
| `tests/ats405-generator-mutation.test.mjs` | mutation | P1 | 5 | 0 | 5 | 0 | 0 | 750–754 |
| `tests/ats405-generator.test.mjs` | unit | P2 | 30 | 2 | 0 | 28 | 0 | 37–1827 |
| `tests/ats406-mutation.test.mjs` | mutation | P1 | 15 | 1 | 14 | 0 | 0 | 38–768 |
| `tests/ats406-worktree-it.test.mjs` | bridge-it | P1 | 5 | 2 | 3 | 0 | 0 | 447–771 |
| `tests/ats406-worktree.test.mjs` | unit | P2 | 16 | 1 | 0 | 15 | 0 | 39–1842 |
| `tests/ats407-mutation.test.mjs` | mutation | P1 | 12 | 1 | 11 | 0 | 0 | 314–782 |
| `tests/ats407-review-it.test.mjs` | bridge-it | P1 | 4 | 1 | 3 | 0 | 0 | 449–785 |
| `tests/ats407-review.test.mjs` | unit | P2 | 16 | 2 | 0 | 14 | 0 | 40–1856 |
| `tests/ats407-view-mutation.test.mjs` | mutation | P1 | 11 | 0 | 11 | 0 | 0 | 786–796 |
| `tests/ats407-view.test.mjs` | unit | P2 | 10 | 0 | 0 | 10 | 0 | 1857–1866 |
| `tests/ats408-approval-it.test.mjs` | bridge-it | P1 | 4 | 0 | 4 | 0 | 0 | 797–800 |
| `tests/ats408-approval.test.mjs` | unit | P2 | 15 | 3 | 0 | 12 | 0 | 41–1878 |
| `tests/ats408-mutation.test.mjs` | mutation | P1 | 12 | 3 | 9 | 0 | 0 | 43–809 |
| `tests/ats408-view-mutation.test.mjs` | mutation | P1 | 10 | 2 | 8 | 0 | 0 | 44–817 |
| `tests/ats408-view.test.mjs` | unit | P2 | 11 | 2 | 0 | 9 | 0 | 46–1887 |
| `tests/ats409-mutation.test.mjs` | mutation | P1 | 13 | 1 | 12 | 0 | 0 | 318–829 |
| `tests/ats409-quality-gate-it.test.mjs` | bridge-it | P1 | 4 | 0 | 4 | 0 | 0 | 830–833 |
| `tests/ats409-quality-gate.test.mjs` | unit | P2 | 17 | 1 | 0 | 16 | 0 | 319–1903 |
| `tests/ats411-confidence.test.mjs` | unit | P2 | 11 | 0 | 0 | 11 | 0 | 1904–1914 |
| `tests/ats411-diagnosis-it.test.mjs` | bridge-it | P1 | 9 | 2 | 7 | 0 | 0 | 320–840 |
| `tests/ats411-mutation.test.mjs` | mutation | P1 | 3 | 1 | 2 | 0 | 0 | 322–842 |
| `tests/ats411-panel.test.mjs` | unit | P2 | 9 | 1 | 0 | 8 | 0 | 323–1922 |
| `tests/ats411-verdict.test.mjs` | unit | P2 | 17 | 7 | 0 | 10 | 0 | 324–1932 |
| `tests/ats412-evalset-it.test.mjs` | bridge-it | P1 | 4 | 3 | 1 | 0 | 0 | 330–843 |
| `tests/ats412-evalset-mutation.test.mjs` | mutation | P1 | 9 | 1 | 8 | 0 | 0 | 332–851 |
| `tests/ats412-evalset.test.mjs` | unit | P2 | 9 | 1 | 0 | 8 | 0 | 333–1940 |
| `tests/ats413-bridge-it.test.mjs` | bridge-it | P1 | 8 | 2 | 6 | 0 | 0 | 48–857 |
| `tests/ats413-gate.test.mjs` | unit | P2 | 10 | 1 | 0 | 9 | 0 | 335–1949 |
| `tests/ats413-guard.test.mjs` | unit | P2 | 22 | 2 | 0 | 20 | 0 | 49–1969 |
| `tests/ats413-mutation.test.mjs` | mutation | P1 | 6 | 0 | 6 | 0 | 0 | 858–863 |
| `tests/ats414-budget-it.test.mjs` | bridge-it | P1 | 8 | 8 | 0 | 0 | 0 | 51–456 |
| `tests/ats414-budget-mutation.test.mjs` | mutation | P1 | 5 | 5 | 0 | 0 | 0 | 52–460 |
| `tests/ats414-budget.test.mjs` | unit | P2 | 33 | 33 | 0 | 0 | 0 | 53–486 |
| `tests/ats415-isolation-it.test.mjs` | bridge-it | P1 | 4 | 4 | 0 | 0 | 0 | 487–490 |
| `tests/ats415-isolation.test.mjs` | unit | P2 | 9 | 9 | 0 | 0 | 0 | 491–499 |
| `tests/ats415-mutation.test.mjs` | mutation | P1 | 10 | 0 | 10 | 0 | 0 | 864–873 |
| `tests/ats416-assertion-guard-it.test.mjs` | bridge-it | P1 | 4 | 0 | 4 | 0 | 0 | 874–877 |
| `tests/ats416-assertion-guard.test.mjs` | unit | P2 | 13 | 2 | 0 | 11 | 0 | 342–1980 |
| `tests/ats416-mutation.test.mjs` | mutation | P1 | 13 | 1 | 12 | 0 | 0 | 344–889 |
| `tests/ats417-adversarial.test.mjs` | unit | P2 | 12 | 0 | 0 | 12 | 0 | 1981–1992 |
| `tests/ats417-mutation.test.mjs` | mutation | P1 | 11 | 0 | 11 | 0 | 0 | 890–900 |
| `tests/ats503-enrollment.test.mjs` | unit | P2 | 6 | 6 | 0 | 0 | 0 | 54–412 |
| `tests/ats504-isolation.test.mjs` | unit | P2 | 4 | 4 | 0 | 0 | 0 | 500–503 |
| `tests/ats505-ci-adapter.test.mjs` | unit | P2 | 2 | 0 | 0 | 2 | 0 | 1993–1994 |
| `tests/ats507-oidc-rbac.test.mjs` | unit | P2 | 4 | 4 | 0 | 0 | 0 | 55–58 |
| `tests/ats509-s3-sync.test.mjs` | unit | P2 | 5 | 2 | 0 | 3 | 0 | 413–1997 |
| `tests/ats511-api-contract.test.mjs` | unit | P2 | 5 | 2 | 0 | 3 | 0 | 59–2000 |
| `tests/ats513-team-console.test.mjs` | unit | P2 | 4 | 2 | 0 | 2 | 0 | 60–2002 |
| `tests/ats514-exploration.test.mjs` | unit | P2 | 3 | 0 | 0 | 3 | 0 | 2003–2005 |
| `tests/ats604-archive.test.mjs` | unit | P2 | 12 | 0 | 0 | 12 | 0 | 2006–2017 |
| `tests/ats604-negative.test.mjs` | unit | P2 | 10 | 1 | 0 | 9 | 0 | 349–2026 |
| `tests/ats604-unified-it.test.mjs` | bridge-it | P1 | 6 | 1 | 5 | 0 | 0 | 350–905 |
| `tests/ats605-capability.test.mjs` | unit | P2 | 12 | 0 | 0 | 12 | 0 | 2027–2038 |
| `tests/ats605-environment.test.mjs` | unit | P2 | 6 | 0 | 0 | 6 | 0 | 2039–2044 |
| `tests/ats605-negative.test.mjs` | unit | P2 | 11 | 0 | 0 | 11 | 0 | 2045–2055 |
| `tests/control-plane-it.test.mjs` | bridge-it | P1 | 18 | 3 | 15 | 0 | 0 | 61–920 |
| `tests/control-plane.test.mjs` | unit | P2 | 35 | 8 | 0 | 27 | 0 | 64–2082 |
| `tests/core.test.mjs` | unit | P2 | 8 | 0 | 0 | 8 | 0 | 2083–2090 |
| `tests/credential-redaction-api.test.mjs` | unit | P2 | 3 | 3 | 0 | 0 | 0 | 70–72 |
| `tests/credential-reference-api.test.mjs` | unit | P2 | 5 | 5 | 0 | 0 | 0 | 73–77 |
| `tests/credential-reference-boundaries.test.mjs` | unit | P2 | 19 | 19 | 0 | 0 | 0 | 78–96 |
| `tests/credential-status-api.test.mjs` | unit | P2 | 9 | 9 | 0 | 0 | 0 | 97–105 |
| `tests/credential-status.test.mjs` | unit | P2 | 17 | 17 | 0 | 0 | 0 | 106–122 |
| `tests/discovery-api.test.mjs` | unit | P2 | 12 | 1 | 0 | 11 | 0 | 123–2101 |
| `tests/discovery-async.test.mjs` | unit | P2 | 15 | 1 | 0 | 14 | 0 | 124–2115 |
| `tests/discovery-it.test.mjs` | bridge-it | P1 | 19 | 2 | 17 | 0 | 0 | 125–937 |
| `tests/discovery-regressions.test.mjs` | unit | P2 | 28 | 0 | 0 | 28 | 0 | 2116–2143 |
| `tests/discovery.test.mjs` | unit | P2 | 31 | 0 | 0 | 31 | 0 | 2144–2174 |
| `tests/env-adapter.test.mjs` | unit | P2 | 5 | 0 | 0 | 5 | 0 | 2175–2179 |
| `tests/env-api.test.mjs` | unit | P2 | 14 | 2 | 0 | 12 | 0 | 127–2191 |
| `tests/env-profiles-boundaries.test.mjs` | unit | P2 | 19 | 0 | 0 | 19 | 0 | 2192–2210 |
| `tests/env-sqlite.test.mjs` | unit | P2 | 11 | 1 | 0 | 10 | 0 | 353–2220 |
| `tests/env.test.mjs` | unit | P2 | 29 | 4 | 0 | 25 | 0 | 129–2245 |
| `tests/evidence-cli.test.mjs` | unit | P2 | 21 | 2 | 0 | 19 | 0 | 354–2264 |
| `tests/evidence-it.test.mjs` | bridge-it | P1 | 11 | 4 | 7 | 0 | 0 | 356–944 |
| `tests/evidence-workbench.test.mjs` | unit | P2 | 22 | 1 | 0 | 21 | 0 | 506–2285 |
| `tests/evidence.test.mjs` | unit | P2 | 55 | 3 | 0 | 52 | 0 | 359–2337 |
| `tests/execution-model-it.test.mjs` | bridge-it | P1 | 14 | 2 | 12 | 0 | 0 | 414–956 |
| `tests/execution-model.test.mjs` | unit | P2 | 33 | 3 | 0 | 30 | 0 | 416–2367 |
| `tests/identity.test.mjs` | unit | P2 | 41 | 0 | 0 | 41 | 0 | 2368–2408 |
| `tests/instance-lock-it.test.mjs` | bridge-it | P1 | 10 | 0 | 10 | 0 | 0 | 957–966 |
| `tests/instance-lock.test.mjs` | unit | P2 | 24 | 0 | 0 | 24 | 0 | 2409–2432 |
| `tests/migrate-regressions.test.mjs` | unit | P2 | 15 | 2 | 0 | 13 | 0 | 507–2445 |
| `tests/migrate-state.test.mjs` | unit | P2 | 92 | 18 | 0 | 74 | 0 | 509–2519 |
| `tests/migrate.test.mjs` | unit | P2 | 16 | 0 | 0 | 16 | 0 | 2520–2535 |
| `tests/mobile-adapter.test.mjs` | unit | P2 | 30 | 0 | 0 | 30 | 0 | 2536–2565 |
| `tests/mobile-import-it.test.mjs` | bridge-it | P1 | 17 | 0 | 17 | 0 | 0 | 967–983 |
| `tests/mobile-import.test.mjs` | unit | P2 | 87 | 0 | 0 | 87 | 0 | 2566–2652 |
| `tests/mobile-target.test.mjs` | unit | P2 | 69 | 0 | 0 | 69 | 0 | 2653–2721 |
| `tests/mock-boundary-integration.test.mjs` | unit | P2 | 5 | 2 | 0 | 3 | 0 | 133–2724 |
| `tests/mock-framework.test.mjs` | unit | P2 | 15 | 1 | 0 | 14 | 0 | 527–2738 |
| `tests/plugins-api.test.mjs` | unit | P2 | 17 | 2 | 0 | 15 | 0 | 134–2753 |
| `tests/plugins.test.mjs` | unit | P2 | 87 | 38 | 0 | 49 | 0 | 136–2802 |
| `tests/preflight-it.test.mjs` | bridge-it | P1 | 9 | 0 | 9 | 0 | 0 | 984–992 |
| `tests/preflight-real.test.mjs` | unit | P2 | 2 | 0 | 0 | 2 | 0 | 2803–2804 |
| `tests/preflight.test.mjs` | unit | P2 | 27 | 0 | 0 | 27 | 0 | 2805–2831 |
| `tests/project-self-test-suite.test.mjs` | unit | P2 | 7 | 7 | 0 | 0 | 0 | 4–10 |
| `tests/quality-overview.test.mjs` | unit | P2 | 54 | 5 | 0 | 49 | 0 | 383–2880 |
| `tests/queue.test.mjs` | unit | P2 | 45 | 1 | 0 | 44 | 0 | 528–2924 |
| `tests/runner.test.mjs` | unit | P2 | 4 | 1 | 0 | 3 | 0 | 529–2927 |
| `tests/scheduler.test.mjs` | unit | P2 | 31 | 5 | 0 | 26 | 0 | 154–2953 |
| `tests/security-api.test.mjs` | unit | P2 | 32 | 11 | 0 | 21 | 0 | 158–2974 |
| `tests/security-credentials.test.mjs` | unit | P2 | 20 | 20 | 0 | 0 | 0 | 163–182 |
| `tests/security-gate.test.mjs` | unit | P2 | 15 | 0 | 0 | 15 | 0 | 2975–2989 |
| `tests/security.test.mjs` | unit | P2 | 41 | 16 | 0 | 25 | 0 | 183–3014 |
| `tests/sqlite-bridge.test.mjs` | unit | P2 | 7 | 0 | 0 | 7 | 0 | 3015–3021 |
| `tests/sqlite.test.mjs` | unit | P2 | 53 | 2 | 0 | 51 | 0 | 397–3072 |
| `tests/tms-competitor.test.mjs` | unit | P2 | 7 | 3 | 0 | 4 | 0 | 196–3076 |
| `tests/tms-core.test.mjs` | unit | P2 | 9 | 1 | 0 | 8 | 0 | 400–3084 |
| `tests/tms-it.test.mjs` | bridge-it | P1 | 15 | 5 | 10 | 0 | 0 | 198–1002 |
| `tests/triage-api.test.mjs` | unit | P2 | 11 | 2 | 0 | 9 | 0 | 199–3093 |
| `tests/triage.test.mjs` | unit | P2 | 36 | 1 | 0 | 35 | 0 | 404–3128 |
| `tests/uid-api.test.mjs` | unit | P2 | 9 | 0 | 0 | 9 | 0 | 3129–3137 |
| `tests/uid-lexer.test.mjs` | unit | P2 | 14 | 0 | 0 | 14 | 0 | 3138–3151 |
| `tests/uid-regressions.test.mjs` | unit | P2 | 17 | 0 | 0 | 17 | 0 | 3152–3168 |
| `tests/uid.test.mjs` | unit | P2 | 27 | 0 | 0 | 27 | 0 | 3169–3195 |
| `tests/w3-integration-routes.test.mjs` | unit | P2 | 12 | 2 | 0 | 10 | 0 | 405–3205 |
| `tests/w4-integration-routes.test.mjs` | unit | P2 | 7 | 0 | 0 | 7 | 0 | 3206–3212 |
| `tests/w5-integration-routes.test.mjs` | unit | P2 | 8 | 0 | 0 | 8 | 0 | 3213–3220 |
| `tests/w6-integration-routes.test.mjs` | unit | P2 | 10 | 1 | 0 | 9 | 0 | 201–3229 |
| `tests/w7-integration-routes.test.mjs` | unit | P2 | 11 | 3 | 0 | 8 | 0 | 202–3237 |
| `tests/w8-integration-routes.test.mjs` | unit | P2 | 9 | 2 | 0 | 7 | 0 | 203–3244 |
| `tests/workbench-state.test.mjs` | unit | P2 | 55 | 0 | 0 | 55 | 0 | 3245–3299 |

## 使用方式

- 发布/快速冒烟：只跑 `priority=P0`（`awk -F, '$2=="P0"'` 或筛选 CSV）。
- 常规全量回归：`P0 → P1 → P2`，共 3299 条可执行 case。
- 环境补齐：接入 Android 物理真机后重跑 `P3` 11 条并更新 `triage.json` 与本清单。
