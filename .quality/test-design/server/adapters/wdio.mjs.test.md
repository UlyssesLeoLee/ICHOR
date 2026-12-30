# Test Design: `server/adapters/wdio.mjs`

Source: `server/adapters/wdio.mjs`
Source-SHA256: `6f67a2264d57bd5e02493185ccd47bb8ccad996e4b58db73f0c538e1b44e1c4a`

## Test Strategy

Real engine IT against `examples/sample-wdio` (real `@wdio/cli` v10 + real Chrome), plus sealed-env runtime verification through `server/index.mjs`.

## Test Cases

| Case ID | Input / Setup | Expected Outcome | Test Location |
| --- | --- | --- | --- |
| TC-001 | Direct `createWdioAdapter().start()` without `env` | inherits platform base keys; real Chrome produces 1 PASS + 1 FAIL and `collect()` maps both | `tests/adapters-it.test.mjs` IT-ADP-009/010/011B |
| TC-002 | Runtime-sealed `env` passed to `start()` | sealed variables are preserved, no extra `process.env` leakage | `server/index.mjs:1248` + runtime IT |
