# Technical Design: `apps/studio/app/components/approval/view.mjs`

Source: `apps/studio/app/components/approval/view.mjs`
Source-SHA256: `61399e2b5c7b742d38b73ea3cf5781bd9b9566abdd091bb179365d19bcbe77c0`
Design authority: `apps/studio/app/components/approval/README.md`

## Responsibility

ATS-408 純視圖模型（ai-approval-loop-view/v1）：按 seq 升序只讀時間線、人工動作白名單、
human-only 橫幅、closed 交接如實標記、selectEvent 精確閘與純 JS SHA-256 可復算 digest。

## Verification

tests/ats408-view.test.mjs; tests/ats408-view-mutation.test.mjs
