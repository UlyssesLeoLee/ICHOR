/**
 * ATS-302 Runner prototype smoke spec: asserts the Tauri session exposes a
 * working WebDriver endpoint and window handle. Never skips on driver absence.
 */
describe('ATS-302 Tauri service capability', () => {
  it('exposes a live Tauri session window', async () => {
    const handle = await browser.getWindowHandle();
    if (!handle || typeof handle !== 'string') {
      throw new Error('WDIO_TAURI_SESSION_NO_WINDOW: no window handle from Tauri driver');
    }
  });
});
