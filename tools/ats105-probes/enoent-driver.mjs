/**
 * ATS-105 mutation driver: start a sidecar whose binary does not exist and
 * print every structured diagnostic the manager produced.
 *
 * env ATS105_SIDECAR_URL points at the (possibly MUTATED) sidecar module.
 * With the explicit ENOENT handling removed, the child's 'error' event is
 * unhandled and this driver CRASHES (ERR_UNHANDLED_ERROR) instead of
 * printing a NODE_MISSING/COMMAND_NOT_FOUND diagnosis -- that crash is the
 * red the mutation test asserts on.
 */
const sidecarUrl = process.env.ATS105_SIDECAR_URL
  || new URL('../../server/sidecar.mjs', import.meta.url).href;
const { SidecarManager } = await import(sidecarUrl);

const seen = [];
const m = new SidecarManager({
  command: `node-missing-ats105-${process.pid}`,
  logFile: process.argv[2] || null,
  name: 'mut-driver'
});
m.on('diagnostic', (d) => seen.push(d));
try { m.start(); } catch (e) { if (e.diagnostic) seen.push(e.diagnostic); }
setTimeout(() => {
  console.log('DIAGNOSTICS:' + JSON.stringify(seen));
  process.exit(0);
}, 2000);