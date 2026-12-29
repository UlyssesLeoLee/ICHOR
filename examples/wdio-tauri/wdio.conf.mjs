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
  services: ['@wdio/tauri-service'],
  capabilities: [{
    browserName: 'tauri',
    'tauri:options': {
      application: process.env.WDIO_TAURI_APP || './src-tauri/target/debug/ai-test-studio.exe',
    },
  }],
  logLevel: 'warn',
  specFileRetries: 0,
  waitforTimeout: 10000,
  connectionRetryTimeout: 30000,
  connectionRetryCount: 1,
};
