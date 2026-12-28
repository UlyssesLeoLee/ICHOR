# Test Design: `tools/build_desktop_frontend.mjs`

Source: `tools/build_desktop_frontend.mjs`
Source-SHA256: `1772442a475e56fb5f703c0d1f69c90f890a4112d7bdbcd84dd777834cee2138`
Design authority: docs/72-TAURI-DESKTOP-TMS.md §2

## Test Strategy

连续两次运行校验输出字节一致（written=0）；tauri.conf.json 的 beforeDev/BeforeBuild 调用。

## Verification

src-tauri/tauri.conf.json
