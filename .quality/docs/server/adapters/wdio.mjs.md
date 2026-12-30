# Technical Design: `server/adapters/wdio.mjs`

Source: `server/adapters/wdio.mjs`
Source-SHA256: `6f67a2264d57bd5e02493185ccd47bb8ccad996e4b58db73f0c538e1b44e1c4a`
Design authority: docs/18-RUNNER-ADAPTER-CONTRACT.md; docs/evidence/ATS-301/02-wdio-ground-truth.log; docs/81-S5-LOCAL-STACK.md §3

## Responsibility

ATS-301 WebdriverIO adapter: capability probes, generated per-run `wdio.conf.js`, process start/stop, and merging `@wdio/json-reporter` worker files onto the shared result model. The runtime always passes a sealed `env` from `buildRunnerEnv`; direct adapter callers omitting `env` inherit platform base keys so Chrome/chromedriver can be resolved on Windows.

## Verification

tests/adapters-it.test.mjs; tools/ats301-probes/wdio-ground-truth.mjs
