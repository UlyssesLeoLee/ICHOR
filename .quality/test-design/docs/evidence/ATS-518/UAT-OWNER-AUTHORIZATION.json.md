# Test Strategy: `docs/evidence/ATS-518/UAT-OWNER-AUTHORIZATION.json`

Source: `docs/evidence/ATS-518/UAT-OWNER-AUTHORIZATION.json`
Source-SHA256: `49d6c97068676ae5f8fd65eb01dcf7f85137b0ca525be3128f5335d3a9db0277`
Design authority: docs/81-S5-LOCAL-STACK.md §1–§2

## Test Strategy
绑定逐字归档授权原文 SHA-256、精确范围 ATS-518-PILOT-UAT；reviewerSignature 恒空、realNameSignatures=0、factorySignoffGranted=false。

## Verification
tools/ats518-probes/pilot-uat-probe.mjs; tools/ats518-probes/uat-readiness.mjs
