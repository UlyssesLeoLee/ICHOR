/**
 * ATS-301: Playwright adapter.
 *
 * Implements the runner contract (server/adapters/contract.mjs) on top of the
 * project's own local Playwright CLI. It never installs anything and never
 * falls back to a global binary -- the same trust boundary the Bridge has
 * always had.
 *
 * The one thing this adapter adds over the v0.1 code path is that its
 * argument vector is built from the NEGOTIATED capability set: an option is
 * only passed when the INSTALLED CLI actually accepts it. The v0.1 path built
 * the vector by hand, which is how `--screenshot` / `--video` -- options that
 * `playwright test` does not have -- reached the CLI (baseline defect B-01).
 *
 * MEASURED FACTS (see docs/evidence/ATS-301/01-playwright-ground-truth.log,
 * produced by tools/ats301-probes/playwright-ground-truth.mjs against
 * @playwright/test 1.64.1 on this machine):
 *
 *   - `playwright test --help` accepts --reporter / --output / --trace /
 *     --workers / --grep / --project / --list. It does NOT accept
 *     --screenshot or --video: those are `use` options of the project's
 *     playwright.config, not CLI options.
 *   - The test file is a POSITIONAL argument (`[test-filter...]` in the
 *     usage line), not an option.
 *   - The JSON report arrives through PLAYWRIGHT_JSON_OUTPUT_FILE with the
 *     shape { config, suites, errors, stats }; a suite carries `file`, a spec
 *     carries `title`/`file`, and a test carries `status` ('expected' |
 *     'unexpected' | 'flaky' | 'skipped') plus `results[]`.
 *   - A run with one failing case exits with code 1.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createTreeKiller } from '../execution/cancel.mjs';
import {
  ADAPTER_CONTRACT_VERSION,
  capability,
  hasPositionalFilter,
  parseCliOptions,
  parseCliUsage,
  probeCommand,
  readPackageVersion,
  resolveProjectBinary,
} from './contract.mjs';
import {
  PLAYWRIGHT_CLI_CANDIDATES,
  buildPlaywrightArgs,
  mapPlaywrightStatus,
  playwrightHtmlDir,
  playwrightReportFile,
  probePlaywrightCli,
} from './playwright-cli.mjs';
import { discoverStatic, sourcePath } from '../core.mjs';
import {
  CASE_STATUS,
  aggregateCases,
  mapEngineStatus,
  parseReport,
} from '../execution/model.mjs';

/**
 * Read the `use` block of the project's playwright config to find out whether
 * the PROJECT ITSELF produces screenshots / video / trace.
 *
 * This matters because the Playwright CLI has no --screenshot / --video option:
 * those are `use` options of playwright.config.ts. So the honest answer to
 * "can this project produce screenshots?" is a property of the project, not of
 * the CLI -- which is exactly what a per-project capability matrix is for.
 */
function readProjectUseOptions(projectRoot) {
  const candidates = ['playwright.config.ts', 'playwright.config.js', 'playwright.config.mjs', 'playwright.config.mts', 'playwright.config.cts'];
  for (const name of candidates) {
    const p = path.join(projectRoot, name);
    if (!fs.existsSync(p)) continue;
    let text = '';
    try { text = fs.readFileSync(p, 'utf8'); } catch { continue; }
    return {
      configFile: name,
      screenshot: /\bscreenshot\s*:\s*['"`]/.test(text),
      video: /\bvideo\s*:\s*['"`]/.test(text),
      trace: /\btrace\s*:\s*['"`]/.test(text),
      retries: /\bretries\s*:\s*(\d+)/.exec(text)?.[1] ?? null,
    };
  }
  return null;
}

/**
 * Probe the INSTALLED CLI for the options it accepts.
 * Returns null when the project has no local Playwright CLI at all.
 */
function probeCli(projectRoot) {
  const probe = probePlaywrightCli(projectRoot);
  if (!probe) return null;
  return {
    ...probe,
    version: readPackageVersion(projectRoot, '@playwright/test') || readPackageVersion(projectRoot, 'playwright'),
  };
}

/**
 * The options the adapter is allowed to pass when the installed CLI's --help
 * could not be parsed.
 *
 * This is a FALLBACK, not a guess: when the help output is unreadable the
 * adapter cannot know the option set, and passing nothing would silently
 * change the run (no --output => no artefacts, no --reporter => no report).
 * The vector below is the one the product has always used and that every
 * Playwright version from 1.x accepts, so it is the conservative choice.
 *
 * The fallback is NOT used to claim a capability: `cliContract` and the
 * option-derived capabilities stay `supported: false` when the help could not
 * be parsed, because "the CLI declares it" was not proven.
 */
export const FALLBACK_PLAYWRIGHT_OPTIONS = Object.freeze([
  'reporter',
  'output',
  'trace',
  'workers',
]);

export function createPlaywrightAdapter() {
  return {
    kind: 'playwright',
    contractVersion: ADAPTER_CONTRACT_VERSION,

    /**
     * Capability matrix for one project.
     * Every entry is either proven on this machine or carries a reason.
     */
    capabilities(project) {
      const root = project.root;
      const probe = probeCli(root);
      const use = readProjectUseOptions(root);

      if (!probe) {
        const reason = 'the project has no local Playwright CLI (node_modules/@playwright/test/cli.js); the adapter never installs one';
        const cap = (name) => capability(name, false, { reason });
        return [
          cap('discover'), cap('start'), cap('stop'), cap('collect'),
          cap('filterByFile'), cap('filterByTestUid'), cap('structuredReport'),
          cap('htmlReport'), cap('trace'), cap('screenshot'), cap('video'),
          cap('cancel'), cap('nativeBrowser'), cap('cliContract'),
        ];
      }

      const opts = probe.options;
      // When the help output could not be parsed the adapter cannot PROVE
      // that the CLI accepts an option. It may still PASS the conservative
      // fallback vector so the run behaves as it always has, but the
      // capability itself stays unsupported -- an unproven claim is a lie.
      const helpReadable = probe.helpOk && opts.length > 0;
      const effective = helpReadable ? opts : [...FALLBACK_PLAYWRIGHT_OPTIONS];
      const has = (name) => effective.includes(name);
      const declared = (name) => opts.includes(name);
      // The positional filter is a property of the USAGE LINE, not of the
      // option list. `probe.usage` is the usage line the adapter already
      // extracted, so it is matched DIRECTLY -- the help-text path would
      // look for a `Usage:` prefix that is no longer there and would report
      // the capability as unsupported while `start()` still passes the file
      // as a positional argument.
      const positional = helpReadable && hasPositionalFilter(probe.usage);

      const unsupportedBecauseUnproven = 'the installed CLI\'s --help output could not be parsed, so it was not proven that the CLI accepts this option';

      const caps = [
        capability('discover', true, {
          evidence: 'the adapter enumerates *.spec/*.test files and test()/it() titles of the project (the same static index the v0.1 /tests endpoint returns)',
          detail: { discovery: 'static-heuristic', engine: 'playwright' },
        }),
        capability('start', true, {
          evidence: `the installed CLI ${probe.version || '?'} was probed at ${probe.cli} and its --help parsed (${opts.length} options)`,
          detail: { cli: probe.cli, version: probe.version },
        }),
        capability('stop', true, {
          evidence: 'the adapter terminates the spawned child process (taskkill /T /F on Windows, SIGTERM elsewhere), the same mechanism the v0.1 path uses',
        }),
        capability('collect', true, {
          evidence: 'the adapter reads the JSON report the CLI writes (PLAYWRIGHT_JSON_OUTPUT_FILE) and maps it onto the common result model',
        }),
        capability('filterByFile', positional, {
          evidence: positional
            ? `the installed CLI takes the test file as a positional argument (usage: ${probe.usage})`
            : '',
          reason: positional
            ? ''
            : (helpReadable
              ? 'the installed CLI declares no positional test-filter argument in its usage line'
              : unsupportedBecauseUnproven),
          detail: { usage: probe.usage },
        }),
        capability('filterByTestUid', false, {
          reason: 'the index ID is a temporary hash (sha256(projectId:file:title)[0:16]), not a stable UID; authoritative discovery with stable UIDs is FR-021 and is not implemented',
        }),
        capability('structuredReport', declared('reporter'), {
          evidence: declared('reporter')
            ? 'the installed CLI accepts --reporter (probed from --help)'
            : '',
          reason: declared('reporter') ? '' : (helpReadable ? 'the installed CLI does not accept --reporter' : unsupportedBecauseUnproven),
        }),
        capability('htmlReport', declared('reporter'), {
          evidence: declared('reporter')
            ? "the installed CLI accepts --reporter and 'html' is one of its built-in reporters (measured: the html reporter wrote index.html and a trace/ viewer under PLAYWRIGHT_HTML_OUTPUT_DIR)"
            : '',
          reason: declared('reporter') ? '' : (helpReadable ? 'the installed CLI does not accept --reporter, so no HTML report can be requested' : unsupportedBecauseUnproven),
        }),
        capability('trace', declared('trace'), {
          evidence: declared('trace')
            ? 'the installed CLI accepts --trace (probed from --help); the measured run wrote trace.zip per test under the --output directory'
            : '',
          reason: declared('trace') ? '' : (helpReadable ? 'the installed CLI does not accept --trace' : unsupportedBecauseUnproven),
        }),
        capability('screenshot', Boolean(use && use.screenshot), {
          evidence: use && use.screenshot
            ? `the project's ${use.configFile} declares a use.screenshot option`
            : '',
          reason: use && use.screenshot ? '' : 'the Playwright CLI has no --screenshot option; screenshots come from the project\'s own use.screenshot config, which this project does not set (injecting it is ATS-106)',
          detail: use ? { configFile: use.configFile, projectDeclares: use.screenshot } : {},
        }),
        capability('video', Boolean(use && use.video), {
          evidence: use && use.video
            ? `the project's ${use.configFile} declares a use.video option`
            : '',
          reason: use && use.video ? '' : 'the Playwright CLI has no --video option; video comes from the project\'s own use.video config, which this project does not set (injecting it is ATS-106)',
          detail: use ? { configFile: use.configFile, projectDeclares: use.video } : {},
        }),
        capability('cancel', true, {
          evidence: 'the adapter spawns the CLI without a shell and keeps the child handle, so a cancel request can terminate the process tree',
        }),
        capability('nativeBrowser', true, {
          evidence: 'the adapter runs the project\'s own @playwright/test CLI, which launches a real browser; no stub or double is involved',
        }),
        capability('cliContract', declared('reporter') && declared('output') && declared('trace'), {
          evidence: `every option the adapter passes is one the installed CLI declares (probed from --help: ${opts.join(', ')}); the v0.1 defect B-01 was that the hand-written vector contained --screenshot/--video, which \`playwright test\` does not accept`,
          reason: (declared('reporter') && declared('output') && declared('trace'))
            ? ''
            : (helpReadable
              ? `the installed CLI does not accept all of --reporter/--output/--trace (probed: ${opts.join(', ')})`
              : unsupportedBecauseUnproven),
          detail: { options: opts, passed: ['--reporter', '--output', '--trace', '--workers'].filter((o) => effective.includes(o)) },
        }),
      ];
      return caps;
    },

    /** Enumerate the test cases of a project (the common TestDefinition shape). */
    discover(project) {
      const result = discoverStatic(project);
      return {
        tests: result.tests.map((t) => ({ ...t, runner: 'playwright' })),
        files: result.files,
        warning: result.warning,
        runner: 'playwright',
      };
    },

    /**
     * Start a run.
     * Returns a handle the runtime can stream logs from and stop.
     *
     * ATS-212: the environment of the child is SEALED. The adapter does not
     * pass the host environment on -- it passes the environment the runtime
     * prepared (the project's environment profile, plus the platform
     * variables the child needs) and adds the engine's own output
     * variables, which say where the report goes.
     *
     * The host environment is NOT spread in. Nothing the operator had in
     * their shell -- their cloud credentials, their CI tokens -- reaches the
     * code under test, and the code under test cannot print it into a report
     * that is archived as evidence.
     */
    start({ project, run, file, outputDir, env: runEnv }) {
      const probe = probeCli(project.root);
      if (!probe) throw new Error('PLAYWRIGHT_NOT_INSTALLED_RUN_NPM_INSTALL_IN_PROJECT');
      if (file) sourcePath(project, file); // rejects anything outside the project
      // The RUN uses the effective option set (the probed one, or the
      // conservative fallback when the help could not be read). The
      // CAPABILITY report uses the probed one only -- see capabilities().
      const helpReadable = probe.helpOk && probe.options.length > 0;
      const options = helpReadable ? probe.options : [...FALLBACK_PLAYWRIGHT_OPTIONS];
      const args = buildPlaywrightArgs({
        cli: probe.cli,
        options,
        outputDir,
        testFile: file || null,
      });
      // The sealed environment: the runtime's environment (the profile's
      // variables plus the platform base keys) and the engine's own output
      // variables on top. `buildRunnerEnv` is what decides what the base
      // keys are; the adapter only adds what the ENGINE owns.
      const env = {
        ...(runEnv ?? {}),
        PLAYWRIGHT_JSON_OUTPUT_FILE: playwrightReportFile(outputDir),
        PLAYWRIGHT_HTML_OUTPUT_DIR: playwrightHtmlDir(outputDir),
        PLAYWRIGHT_HTML_OPEN: 'never',
        CI: '1',
        FORCE_COLOR: '0',
      };
      const child = spawn(process.execPath, args, {
        cwd: project.root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false,
      });
      return {
        child,
        pid: child.pid,
        command: process.execPath,
        args,
        reportFile: playwrightReportFile(outputDir),
        engine: 'playwright',
        // ATS-215: the version of the engine that produced the run. The
        // Trace Viewer is a SEPARATE program whose version must match the
        // one that wrote the trace, so the version travels with the run:
        // a reader who opens a trace must be able to tell which viewer it
        // needs. The version is the one the adapter PROBED (the installed
        // CLI), not a guess.
        engineVersion: probe.version || null,
      };
    },

    /** Stop a run that is already in flight. */
    stop(handle) {
      if (!handle || !handle.child) throw new Error('RUN_NOT_ACTIVE');
      // ATS-108 (§5.4): the same defect class as cancelRun -- the old
      // spawn('taskkill') had no error listener, so a missing taskkill
      // (ENOENT) crashed the whole Bridge. The module listens on every
      // spawn it makes and degrades to killing the direct child.
      const killTree = createTreeKiller({ log: (m) => console.error(m) });
      killTree(handle.child).then((result) => {
        if (result.degraded) console.error(`the engine tree was killed degraded (${result.strategy}: ${result.reason})`);
      });
    },

    /**
         * Collect the results of a finished run and map them onto the common
         * result model. Returns null when the engine produced no report.
         *
         * ATS-208: the retried case is ONE case with SEVERAL attempts, and the
         * counters are computed from the CASES. The earlier implementation
         * flattened every execution into its own "case", so a case that failed
         * once and then passed was counted TWICE and its first attempt was
         * lost: the summary said `total: 2, passed: 0, flaky: 2` for a case
         * that had one failure and one success.
         *
         * The cases now carry their attempts, so a reader can see that the first
         * attempt failed and the second one passed.
         */
        collect({ outputDir }) {
          const reportFile = playwrightReportFile(outputDir);
          if (!fs.existsSync(reportFile)) return null;
          const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
          // The report is parsed by the ONE parser of the model, so the bridge
          // and the adapter describe the same run in the same way.
          const parsed = parseReport(report);
          return {
            summary: {
              passed: parsed.passed,
              failed: parsed.failed,
              skipped: parsed.skipped,
              flaky: parsed.flaky,
              total: parsed.total,
              executions: parsed.executions,
              cases: parsed.cases.map((c) => ({
                title: c.title,
                file: c.file,
                status: c.status,
                // The IDENTITY of the case, as the model computed it: the
                // describe path, the line and the case key.
                //
                // Without them two cases of one file that share a title --
                // `describe('a') { test('works') }` and
                // `describe('b') { test('works') }` -- are indistinguishable
                // in the stored summary, and every view that groups cases
                // across runs merges them into one. The model already
                // separates them (`parseReport` keys the case on the
                // describe path and the line), so the projection carries
                // the model's own identity rather than re-deriving one.
                scope: Array.isArray(c.scope) ? [...c.scope] : [],
                line: c.line ?? null,
                column: c.column ?? null,
                caseKey: c.caseKey ?? null,
                // The OUTCOME of the case: what the ENGINE concluded about
                // it (`expected` / `unexpected` / `flaky` / `skipped`).
                // It is what makes the counters agree with the engine's own
                // `stats` -- a case that declares `test.fail()` and fails
                // is an `expected` outcome, not a failed case.
                outcome: c.outcome,
                duration: c.duration,
                error: c.error,
                attemptsCount: c.attemptsCount,
                // ATS-215: the attachments of the case -- the link from the
                // case to the files the engine wrote for it (the trace
                // above all). The bridge makes the paths relative to the
                // run folder.
                attachments: (c.attachments ?? []).map((a) => ({
                  name: a.name,
                  contentType: a.contentType,
                  path: a.path,
                })),
                attempts: c.attempts.map((a) => ({
                  status: a.status,
                  expectedStatus: a.expectedStatus ?? null,
                  outcome: a.outcome,
                  retry: a.retry,
                  duration: a.duration,
                  error: a.error,
                })),
              })),
            },
          };
        },
  };
}
