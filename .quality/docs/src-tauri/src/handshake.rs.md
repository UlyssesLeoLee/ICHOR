# Technical Design: `src-tauri/src/handshake.rs`

Source: `src-tauri/src/handshake.rs`
Source-SHA256: `f8ee8b09d01691df9413d0d6ed89ba1ebdccfd42a78f402c5e15fdcc87441eb1`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Responsibility

无依赖 Rust 握手文件解析器：从 bridge-handshake.json 提取真实整数 port（含随机回退），错 schema 返回 None。

## Verification

src-tauri/tests/handshake.rs
