/**
 * ATS-105 reap harness -- the PARENT (the "desktop shell" stand-in).
 *
 * Isomorphic to src-tauri/src/lib.rs: it starts the node child through the
 * SidecarManager (which holds the watchdog pipe) and then ends in one of
 * three ways, chosen by argv:
 *
 *   stop  -- graceful: await manager.stop() (tree kill), then exit;
 *   exit  -- the std::process::exit analogue: process.exit(0) WITHOUT any
 *            stop()/cleanup -- only the watchdog can reap the child;
 *   hang  -- stay alive; the test force-kills this parent with
 *            `taskkill /F /PID <parent>` (NO /T), the force-kill analogue.
 *
 * argv: [mode, readyFile, childScript, logFile]
 * env : ATS105_SIDECAR_URL -- file URL of the sidecar module to import.
 */
import fs from 'node:fs';

const sidecarUrl = process.env.ATS105_SIDECAR_URL
  || new URL('../../server/sidecar.mjs', import.meta.url).href;
const { SidecarManager } = await import(sidecarUrl);

const [mode, readyFile, childScript, logFile] = process.argv.slice(2);
const manager = new SidecarManager({
  command: process.execPath,
  args: [childScript, readyFile],
  logFile,
  name: 'reap-child'
});
manager.on('diagnostic', (d) => {
  try { fs.appendFileSync(logFile, JSON.stringify({ parentSaw: d }) + '\n'); } catch { /* best effort */ }
});
manager.start();

const deadline = Date.now() + 30_000;
while (!fs.existsSync(readyFile)) {
  if (Date.now() > deadline) { console.error('child never became ready'); process.exit(2); }
  await new Promise((r) => setTimeout(r, 50));
}

if (mode === 'stop') {
  await manager.stop();
  process.exit(0);
}
if (mode === 'exit') {
  // No stop(), no cleanup -- mirrors std::process::exit skipping destructors.
  process.exit(0);
}
// mode === 'hang': the test kills THIS process (and only this process).
setInterval(() => {}, 1000);