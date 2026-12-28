# Test Design: `src-tauri/src/handshake.rs`

Source: `src-tauri/src/handshake.rs`
Source-SHA256: `f8ee8b09d01691df9413d0d6ed89ba1ebdccfd42a78f402c5e15fdcc87441eb1`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

rustc --test 2/2：随机端口解析、缺失 schema/非整数/越界端口拒绝。

## Verification

src-tauri/tests/handshake.rs
