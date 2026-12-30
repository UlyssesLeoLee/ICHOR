# Test Design: `tools/wbs_completion_proof.py`

Source: `tools/wbs_completion_proof.py`

Source-SHA256: `0000000000000000000000000000000000000000000000000000000000000000`

## Test Strategy

Direct CLI verification (`python tools/wbs_completion_proof.py`) plus byte-for-byte idempotence on a second invocation; `python tools/verify_checksums.py` and `node tools/ats518-probes/uat-readiness.mjs` act as upstream assertions.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | Current dev tree with 95 WBS rows, 215-case / 3261-assertion zero-fail merged shards | `localDeliverableProof=PASS`, `zeroUnstarted=True`, `checksums=OK`, `ats301=OK`, `pendingReview=74`, `factorySignoff=PENDING_HUMAN` | `python tools/wbs_completion_proof.py` |
| TC-002 | Two consecutive invocations | identical `WBS-COMPLETION-PROOF.json` and `.md` bytes | double CLI run |
| TC-003 | Any `待审核` / PENDING / BLOCKED / skipped item | preserved as-is in proof output; never rewritten as PASS or `已完成` | proof `honestBoundary`, `stBaseline`, `selfTest.junitSkipped` |
