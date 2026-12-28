# 71 · UI 美漫卡通渲染 + Three.js 真 3D

## 1. 目标与边界

把两套界面（Bridge 直接伺服的便携控制台 `apps/studio/public/fallback.html`，以及 Next 工作台 `apps/studio/app/page.tsx` + `globals.css`）从深蓝科技风改为**美漫卡通分镜（American comic / cel-shading）**风格，并用 **Three.js WebGL** 渲染真实 3D，而非 CSS 伪 3D。

不改变任何业务契约：ATS-111 四态词表、ATS-313 七个目的地、ATS-214/215/216 共享模块、Bridge 路由与会话 token 闸门、`fallback.html:24` 的 ADR 端口文本锚点均保持原样。

## 2. 视觉系统

- 四原色色板：墨黑 `#14111b`、漫画纸黄 `#ffd23f`、天蓝 `#29b6f6`、宝石红 `#ff4757`、嫩绿 `#8be04e`、奶油纸 `#fff8e7`。
- 3px 墨线边框 + 5px 硬偏移投影（无柔光高斯阴影）；半调网点（halftone）背景、速度线（speed lines）、斜切分镜标题与气泡式 Toast。
- 按钮有按下位移反馈；标题采用 `Arial Black / Impact` 加墨线描边与硬投影。
- `prefers-reduced-motion` 停止空闲动画，但仍可拖拽观察。

## 3. Three.js 真 3D 实现

| 文件 | 角色 |
| --- | --- |
| `apps/studio/public/vendor/three.module.js`、`three.core.js`、`LICENSE.three` | Three.js 0.188.0 官方构建本地化，随 Bridge 同源伺服，无外部 CDN 依赖，兼容 `script-src 'self'` CSP |
| `apps/studio/public/comic-3d.mjs` | 便携 UI 流程视图的真实 3D 分镜舞台：PerspectiveCamera + WebGLRenderer、三阶硬色阶 `MeshToonMaterial` + `DataTexture(NearestFilter)`、法线外扩反向外壳墨线描边、半调网点地面、速度线背景、挤出星爆、CanvasTexture 手绘分镜卡片、CatmullRomCurve3 连线与箭头；支持拖曳旋转、滚轮缩放、射线拾取卡片聚焦 |
| `apps/studio/app/components/ComicStage.tsx` | Next 工作台同源 3D 英雄区，同样的卡通材质、描边与半调舞台，使用 `three` + `@types/three` 依赖 |
| `apps/studio/public/fallback.html` | importmap 将裸模块 `three` 映射到 `/vendor/three.module.js`；`renderGraph()` 一次解析步骤，同时驱动 3D 卡片与 DOM 剧情条（WebGL 不可用时保留 DOM 投影） |
| `apps/studio/app/globals.css` | 末尾追加美漫覆写层，不改动基础样式首行与 ATS-113/211 结构断言锚点 |

依赖登记：`apps/studio/package.json` / `package-lock.json` 增加 `three` 与 `@types/three`，`docs/dependencies/dependency-manifest.*` 已重算并通过 `--check`（96 个包，许可全已知）。

## 4. 验证

- `node --check apps/studio/public/comic-3d.mjs` 通过；Bridge 静态伺服 `/vendor/three.module.js`、`/comic-3d.mjs` 均为 `200 text/javascript; charset=utf-8`。
- 真实浏览器驱动便携 UI：importmap 与 `<canvas class="comic-canvas">` 存在（997×424），零 console error；导入 `examples/sample-playwright` 并打开用例后，2 张 3D `ASSERT!` 分镜卡片、连线与半调舞台正常渲染；证据见 `docs/evidence/COMIC-UI-PREVIEW.png`、`docs/evidence/COMIC-UI-3D-PANELS.png`。
- 定向回归 94/95 通过；唯一失败为宿主 safe-delete 批量删除阈值阻断（`ats110-mutation` after hook 清理 721 个临时文件），非代码缺陷。
- `bash tools/ats301-probes/check-ats301-gate.sh`：`RESULT: OK`（含 ADR 行号与默认端口清单审计）。

## 5. 诚实边界

- 本机没有 Next `node_modules` 与 `next` CLI，Next 工作台的 `ComicStage.tsx` / `globals.css` 已通过源码与依赖登记校验，但**未在真实浏览器中构建并驱动**；已在浏览器完成验证的是 Bridge 直接伺服的便携控制台。
- 3D 舞台为分镜语义投影（ASSERT / NAVIGATE / INPUT / CLICK），不是 Playwright 执行轨迹的实时空间重建；复杂 TypeScript 仍需在代码编辑视图中修改。
