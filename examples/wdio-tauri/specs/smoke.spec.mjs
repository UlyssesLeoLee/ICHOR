/**
 * ATS-302/303 real WebdriverIO Tauri Service smoke spec.
 *
 * Asserts the WebDriver session exposes a real window, that the embedded
 * desktop TMS page loaded, and that the Rust shell injected the actual Bridge
 * port (the same port the sidecar published in the handshake). Never skips on
 * driver absence.
 */
describe('ATS-302/303 Tauri service capability', () => {
  it('exposes a live Tauri session window', async () => {
    const handle = await browser.getWindowHandle();
    if (!handle || typeof handle !== 'string') {
      throw new Error('WDIO_TAURI_SESSION_NO_WINDOW: no window handle from Tauri driver');
    }
  });

  it('loads the desktop TMS and connects to the injected Bridge port', async () => {
    const title = await browser.getTitle();
    if (!title.includes('Desktop TMS')) {
      throw new Error(`WDIO_TAURI_TITLE_MISMATCH: ${title}`);
    }
    // Poll inside the WebView in a single WebDriver command: the optional
    // WDIO focus-recovery hook is not registered in this Rust shell and adds
    // latency to every DOM command, while the page itself converges in <2s.
    const state = await browser.execute(async () => {
      for (let i = 0; i < 80; i++) {
        const tag = document.querySelector('#bridge-tag')?.textContent || '';
        if (tag.includes('OK')) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const injected = Number(window.__ATS_BRIDGE_PORT__) || 0;
      let fetchResult = null;
      try {
        const sr = await fetch(`http://127.0.0.1:${injected}/api/session`, { signal: AbortSignal.timeout(6000) });
        const sess = await sr.json();
        const hr = await fetch(`http://127.0.0.1:${injected}/api/health`, {
          headers: { 'X-ATS-Token': sess.token }, signal: AbortSignal.timeout(6000),
        });
        const ar = await fetch(`http://127.0.0.1:${injected}/api/tms/audit`, {
          headers: { 'X-ATS-Token': sess.token }, signal: AbortSignal.timeout(6000),
        });
        fetchResult = { session: sr.status, health: hr.status, audit: ar.status, body: (await hr.text()).slice(0, 150) };
      } catch (e) { fetchResult = { error: String(e) }; }
      return {
        tag: document.querySelector('#bridge-tag')?.textContent || '',
        rail: document.querySelector('#rail-port')?.textContent || '',
        injected, fetchResult,
      };
    });
    const port = Number(process.env.ATS_PORT) || 0;
    if (!state.tag.includes('OK')) {
      throw new Error(`WDIO_TAURI_BRIDGE_NOT_READY: tag=${state.tag}, rail=${state.rail}, injected=${state.injected}, fetch=${JSON.stringify(state.fetchResult)}`);
    }
    if (port && (!state.tag.includes(`:${port}`) || state.injected !== port)) {
      throw new Error(`WDIO_TAURI_PORT_MISMATCH: expected :${port}, tag=${state.tag}, rail=${state.rail}, injected=${state.injected}`);
    }
  });
});
