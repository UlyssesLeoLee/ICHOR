/**
 * ATS-302 WebdriverIO Tauri Service Runner prototype.
 *
 * The application binary is injected through WDIO_TAURI_APP (or `application`
 * below for local runs); no port or absolute host path is hardcoded. When the
 * binary/driver is unavailable the runner MUST fail with an explicit error.
 */
export const config = {
  runner: 'local',
  specs: ['./specs/**/*.spec.mjs'],
  // The desktop shell does not register the embedded Rust WebDriver plugin:
  // drive the real WebView2 window through the CrabNebula WebDriver provider.
  services: [['@wdio/tauri-service', {
    driverProvider: 'crabnebula',
  }]],
  capabilities: [{
    browserName: 'tauri',
    'tauri:options': {
      application: process.env.WDIO_TAURI_APP || './src-tauri/target/debug/ai-test-studio.exe',
    },
  }],
  // The Rust shell intentionally does not register the WDIO focus plugin;
  // its optional focus-recovery hook logs a warning before each DOM command,
  // so allow enough Mocha headroom for real WebView2 command round trips.
  mochaOpts: { timeout: 60000 },
  logLevel: 'warn',
  specFileRetries: 0,
  waitforTimeout: 10000,
  connectionRetryTimeout: 30000,
  connectionRetryCount: 1,
};
