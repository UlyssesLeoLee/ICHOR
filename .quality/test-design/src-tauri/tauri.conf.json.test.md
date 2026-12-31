# Test Design: `src-tauri/tauri.conf.json`

Source: `src-tauri/tauri.conf.json`
Source-SHA256: `b8dd7f943cbc0e12603f51ab559cbf86bbf6cd4a2498ebc2111f05b923523a3c`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

UT-CP-029 与 cargo check 核对壳只托管本地 Bridge；CSP 与本地 Three.js 同源资产一致。

## Verification

tests/control-plane.test.mjs
