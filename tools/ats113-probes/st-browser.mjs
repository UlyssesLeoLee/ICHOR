/**
 * ATS-113 ST environment probe -- HONESTLY records whether a real browser
 * ST can run in this tree. It does NOT fake a browser pass: when Playwright
 * is unavailable it prints the blocked verdict and the reproduction steps.
 *
 * Checks: (1) the playwright / playwright-core / @playwright/test modules
 * resolve from the repo and the studio app; (2) a playwright CLI answers
 * --version without installing anything.
 */
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..');
const lines = [];
const say = (s) => { lines.push(s); console.log(s); };

const require = createRequire(import.meta.url);
const studioRequire = createRequire(path.join(root, 'apps', 'studio', 'package.json'));
let moduleFound = null;
for (const name of ['playwright', 'playwright-core', '@playwright/test']) {
  for (const r of [require, studioRequire]) {
    try { r.resolve(name); moduleFound = name; break; } catch { /* not installed */ }
  }
  if (moduleFound) break;
}
say(`module check: ${moduleFound ? `FOUND ${moduleFound}` : 'no playwright/playwright-core/@playwright/test resolvable from repo or apps/studio'}`);

const cli = spawnSync('npx --no-install playwright --version', {
  encoding: 'utf8', timeout: 30_000, windowsHide: true, shell: true, cwd: root,
});
const cliOk = !cli.error && cli.status === 0;
say(`cli check: ${cliOk ? `OK ${String(cli.stdout).trim()}` : `unavailable (${cli.error ? cli.error.code : `exit ${cli.status}`})`}`);

if (moduleFound && cliOk) {
  say('ST browser: AVAILABLE -- a real-browser ST can be executed in this tree');
} else {
  say('ST browser: 未验证（环境阻断）-- 本树无真实 Playwright 模块/CLI，浏览器渲染/键盘/焦点未实测');
  say('复现步骤: npm --prefix apps/studio install 且安装 @playwright/test 与浏览器二进制后，运行 node tools/ats113-probes/st-browser.mjs 复核环境，再执行浏览器 ST');
  say('可测部分由 tests/ats113-bridge-it.test.mjs（真实 Bridge IT）与 tests/ats113-ui.test.mjs（组件逻辑/结构）覆盖；不以静态断言冒充浏览器实测');
}