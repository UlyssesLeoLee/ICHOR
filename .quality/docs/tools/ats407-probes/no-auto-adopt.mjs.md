# Technical Design: `tools/ats407-probes/no-auto-adopt.mjs`

Source: `tools/ats407-probes/no-auto-adopt.mjs`
Source-SHA256: `203e825e67fc3414a60cde86183b7635c735ec3e0508d6de9b3d45995c26e694`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md §3`

## Responsibility

ATS-407 靜態守護：禁止寫文件/spawn/git 寫操作，正控 OK / --inject DEFECT。

## Verification

docs/evidence/ATS-407/05-static-guard.log
