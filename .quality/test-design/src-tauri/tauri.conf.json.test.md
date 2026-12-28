# Test Design: `src-tauri/tauri.conf.json`

Source: `src-tauri/tauri.conf.json`
Source-SHA256: `34c095767823a2c6d96b0009575b430c7efb6f4534543792a69088e8653ea0e3`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

UT-CP-029 与 cargo check 核对壳只托管本地 Bridge；CSP 与本地 Three.js 同源资产一致。

## Verification

tests/control-plane.test.mjs
