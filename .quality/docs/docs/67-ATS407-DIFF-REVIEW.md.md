# Technical Design: `docs/67-ATS407-DIFF-REVIEW.md`

Source: `docs/67-ATS407-DIFF-REVIEW.md`
Source-SHA256: `37361e6f6bc58f83b550d57927fd4c914c9f98719ab896857260e70005a69012`
Design authority: `docs/67-ATS407-DIFF-REVIEW.md`

## Responsibility

ATS-407 審查模型設計契約（ai-diff-review/v1）：逐文件/hunk 解析、證據引用、影響測試、digest 與默認不採納。

## Verification

tests/ats407-review.test.mjs; tests/ats407-review-it.test.mjs; tests/ats407-mutation.test.mjs; docs/evidence/ATS-407/
