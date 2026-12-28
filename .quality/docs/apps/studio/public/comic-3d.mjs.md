# Technical Design: `apps/studio/public/comic-3d.mjs`

Source: `apps/studio/public/comic-3d.mjs`
Source-SHA256: `0daa5416db6d6aff78e415e7c145ee8d73c24acbf27f5b3651bf66ed2698d509`
Design authority: docs/71-UI-COMIC-3D.md §3

## Responsibility

ATS-UI-COMIC：便携 UI 流程视图的 Three.js 真 3D 分镜舞台；同源加载 /vendor/three.module.js，WebGL 不可用时退回 DOM 投影。

## Verification

docs/evidence/COMIC-UI-3D-PANELS.png; tests/ats110-bridge-it.test.mjs
