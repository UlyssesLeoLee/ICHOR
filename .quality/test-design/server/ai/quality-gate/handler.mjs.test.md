# Test Design: `server/ai/quality-gate/handler.mjs`

Source: `server/ai/quality-gate/handler.mjs`
Source-SHA256: `3c626900b49f7b5ab700d2419956748ee04dcd43831270dc27c7f46b5f5b38d4`
Design authority: `docs/69-ATS409-QUALITY-GATE.md` §4

## Test Strategy

Mock-call UT and real HTTP IT (`freePort()` + `ATS_DATA_DIR` + `ATS_PORT`) covering routes, 403
force-pass/merge, 1MB body limit, evidence redaction and 500 sanitization; negative controls M8/M9/M11/M12.

## Verification

tests/ats409-quality-gate.test.mjs; tests/ats409-quality-gate-it.test.mjs; tests/ats409-mutation.test.mjs
