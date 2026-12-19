/**
 * ATS-105 reap harness -- the CHILD (the "Bridge" stand-in).
 *
 * Isomorphic to the desktop shell's node child: it installs the
 * parent-death watchdog from server/sidecar.mjs and spawns its own
 * grandchild, so the harness tests a real TREE, not a leaf.
 *
 * argv: [readyFile]
 * env : ATS105_SIDECAR_URL -- file URL of the sidecar module to import
 *       (the mutation test points this at a mutated COPY).
 */
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const sidecarUrl = process.env.ATS105_SIDECAR_URL
  || new URL('../../server/sidecar.mjs', import.meta.url).href;
const { installParentDeathWatch } = await import(sidecarUrl);

const grandchild = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
  stdio: 'ignore', windowsHide: true
});

const armed = installParentDeathWatch();
fs.writeFileSync(process.argv[2], JSON.stringify({
  childPid: process.pid,
  grandchildPid: grandchild.pid,
  watchdogArmed: armed
}));
setInterval(() => {}, 1000);