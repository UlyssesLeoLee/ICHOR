/**
 * ATS-105 -- the Node-side Sidecar manager: diagnostics, logs and reaping.
 *
 * The W2.4.1 probe (docs/evidence/ATS-105/PROBE.md) proved four defects:
 *   - the desktop shell swallowed a missing `node` with `.spawn().ok()`;
 *   - the child's stdout/stderr went to Stdio::null(), so even a real error
 *     was invisible;
 *   - an occupied port ended the Bridge with a RAW EADDRINUSE stack and no
 *     recovery guidance;
 *   - a force-killed parent left the child tree orphaned.
 *
 * This module is the Node half of the fix. It is deliberately NOT wired
 * into server/index.mjs here (that file belongs to another lane); the
 * exports below are the wiring surface the integrator connects:
 *
 *   listenWithDiagnostics(server, {port, host})  -- wraps listen(), turns
 *     EADDRINUSE into a structured `port-conflict` diagnostic;
 *   acquireLockWithDiagnostics(file, opts)       -- wraps the EXISTING
 *     core.acquireBridgeLock (lock semantics unchanged), attaches a
 *     `duplicate-start` diagnostic to BRIDGE_ALREADY_RUNNING;
 *   SidecarManager                               -- spawn a sidecar with
 *     explicit ENOENT handling, a log file, abnormal-exit diagnostics and
 *     a process-TREE stop();
 *   installParentDeathWatch()                    -- the CHILD-side watchdog:
 *     when the parent dies (even force-killed), the pipe it held reaches
 *     EOF and the child reaps its own tree.
 *
 * Every diagnostic is a plain object {kind, code, message, recovery[], ...}
 * where `recovery` is an array of human-actionable recovery steps.
 *
 * Port discipline: no port literal appears in this module. The default
 * port is whatever the Bridge derives from ATS_PORT.
 */
import { EventEmitter } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { acquireBridgeLock } from './core.mjs';

/** How much of the log tail an abnormal-exit diagnostic quotes. */
const LOG_TAIL_BYTES = 4000;

/**
 * Structured diagnosis of a spawn failure (the JS twin of the Rust
 * `Command::spawn()` io::Error that `.ok()` used to discard).
 *
 * @param {Error & {code?:string, syscall?:string}} err
 * @param {string} command the executable that could not be started
 */
export function diagnoseSpawnError(err, command = 'node') {
  const isNode = /(^|[\\/])node(\.exe)?$/i.test(command) || command === 'node';
  const missing = err && err.code === 'ENOENT';
  const code = missing ? (isNode ? 'NODE_MISSING' : 'COMMAND_NOT_FOUND') : 'SPAWN_FAILED';
  const recovery = missing
    ? (isNode
      ? ['安装 Node.js >= 22 并确保 node 在 PATH 中（node --version 可验证）',
         '安装后重启桌面壳/宿主进程']
      : [`确认命令 ${command} 存在且在 PATH 中`, '修正 SidecarManager 的 command 配置'])
    : [`检查系统资源与权限（${err && err.code ? err.code : 'unknown'}）`,
       '查看日志文件中的完整错误后重试'];
  return {
    kind: 'spawn-failure',
    code,
    command,
    errno: err && err.code ? err.code : null,
    syscall: err && err.syscall ? err.syscall : null,
    message: missing
      ? `找不到可执行文件 ${command}（ENOENT）：${err.message}`
      : `启动 ${command} 失败：${err && err.message ? err.message : String(err)}`,
    recovery
  };
}

/**
 * listen() with a structured EADDRINUSE diagnosis.
 *
 * On success resolves {port, host} (the ACTUAL bound address). On failure
 * rejects the original error; when the cause is EADDRINUSE the error carries
 * `.diagnostic` with kind 'port-conflict' and recovery steps. The server is
 * left closed-on-error exactly as a bare listen() would leave it.
 *
 * @param {import('node:net').Server | import('node:http').Server} server
 * @param {{port:number, host?:string}} options
 */
export function listenWithDiagnostics(server, { port, host = '127.0.0.1' }) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      if (err && err.code === 'EADDRINUSE') {
        err.diagnostic = {
          kind: 'port-conflict',
          code: 'PORT_IN_USE',
          port,
          host,
          message: `端口 ${host}:${port} 已被占用（EADDRINUSE），Bridge 无法监听`,
          recovery: [
            `查找占用进程：netstat -ano | findstr :${port}（Windows）或 lsof -i :${port}（POSIX），再按 pid 核查`,
            '若占用者是残留的旧 Bridge/侧车进程，结束它后重试',
            '设置环境变量 ATS_PORT 改用其他端口后重启（默认端口（ATS_PORT））'
          ]
        };
      }
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const addr = server.address();
      resolve({ port: addr && typeof addr === 'object' ? addr.port : port, host });
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

/**
 * The EXISTING single-instance lock, with a structured duplicate-start
 * diagnosis attached. The lock semantics (atomic acquire, live-holder
 * check, stale-lock takeover) are core.mjs's and are NOT changed here.
 *
 * @param {string} file the lock file (core.lockPath())
 * @param {object} [options] forwarded verbatim to acquireBridgeLock
 */
export function acquireLockWithDiagnostics(file, options = {}) {
  try {
    return acquireBridgeLock(file, options);
  } catch (e) {
    if (e && e.code === 'BRIDGE_ALREADY_RUNNING') {
      const pid = e.holder && e.holder.pid;
      e.diagnostic = {
        kind: 'duplicate-start',
        code: 'BRIDGE_ALREADY_RUNNING',
        lockFile: file,
        holder: e.holder || null,
        reason: e.reason || null,
        message: `数据目录已被另一个 Bridge 进程持有（holder pid ${pid ?? 'unknown'}），本次启动被单实例锁拒绝`,
        recovery: [
          `核查 holder 是否存活：tasklist /FI "PID eq ${pid}"（Windows）或 ps -p ${pid}（POSIX）`,
          '若 holder 是正在使用的 Bridge，直接复用它，不要重复启动',
          '若 holder 已死：锁会被判定陈旧并自动接管；确认无活 holder 后也可删除锁文件后重试'
        ]
      };
    }
    throw e;
  }
}

/**
 * Ends a child's whole process TREE and resolves when the kill was issued.
 *
 * Windows: `taskkill /PID <pid> /T /F`. taskkill's OWN 'error' event is
 * listened to (ATS-102's pitfall): when taskkill is unavailable the ENOENT
 * must not become an unhandled 'error' that crashes the host -- we fall
 * back to child.kill(). POSIX: the process group (spawn detached) gets
 * SIGKILL, with a direct kill fallback.
 *
 * @param {import('node:child_process').ChildProcess} child
 * @returns {Promise<boolean>} whether a kill had to be issued
 */
export function killTree(child) {
  return new Promise((resolve) => {
    if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return resolve(false);
    if (process.platform === 'win32' && child.pid) {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; resolve(v); } };
      const tk = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true, stdio: 'ignore'
      });
      tk.on('error', () => {          // taskkill itself missing (ENOENT)
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
        done(true);
      });
      tk.on('exit', () => done(true));
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); }   // detached group
      catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
      resolve(true);
    }
  });
}

/**
 * CHILD-side watchdog: reap this process's tree when the parent dies.
 *
 * The parent (SidecarManager) keeps the write end of an anonymous pipe
 * (stdio fd 3 by default) open and never writes. When the parent exits --
 * normally OR force-killed -- the OS closes that handle and this end sees
 * EOF ('end') or a broken-pipe error. The default reaction reaps this
 * process's whole tree (taskkill /T /F includes self) so no grandchild is
 * orphaned either.
 *
 * Returns false (installs nothing) when the fd does not exist, so a script
 * run standalone is never killed by a missing pipe.
 *
 * @param {{fd?:number, onParentDeath?:() => void}} [options]
 * @returns {boolean}
 */
export function installParentDeathWatch(options = {}) {
  // On POSIX, fd 3 is often inherited from a CI runner or shell as a live
  // FIFO that is NOT a parent-death pipe. Watching it via
  // fs.createReadStream(null, { fd }) aborts libuv's epoll/kqueue poller
  // (SIGABRT, kqueue.c:294) on Linux/macOS. Only Windows' Tauri sidecar
  // implicitly creates the watchdog pipe on fd 3; POSIX callers must pass an
  // explicit `fd` they own.
  if (process.platform !== 'win32' && options.fd === undefined) return false;
  const fd = options.fd ?? 3;
  let st;
  try { st = fs.fstatSync(fd); } catch { return false; }   // no pipe: standalone run
  // Even with an explicit fd, a non-FIFO (socket/eventfd/regular file) cannot
  // serve as the parent-death watchdog channel.
  if (process.platform !== 'win32' && typeof st.isFIFO === 'function' && !st.isFIFO()) return false;
  let stream;
  try { stream = fs.createReadStream(null, { fd, autoClose: true }); }
  catch { return false; }
  const die = () => {
    if (options.onParentDeath) { try { options.onParentDeath(); } catch { /* best effort */ } }
    if (process.platform === 'win32') {
      const r = spawnSync('taskkill', ['/PID', String(process.pid), '/T', '/F'], {
        windowsHide: true, stdio: 'ignore'
      });
      if (r.error || r.status !== 0) process.exit(1);  // taskkill missing: at least end self
    }
    process.exit(1);
  };
  stream.on('end', die);
  stream.on('error', die);
  stream.on('data', () => { /* the parent never writes; ignore stray bytes */ });
  return true;
}

/**
 * The Sidecar manager: spawn with explicit error handling, a log file,
 * abnormal-exit diagnostics and a tree-reaping stop().
 *
 * Events: 'start' {pid}, 'diagnostic' (structured object, also appended to
 * the log file as a JSON line), 'exit' {code, signal}.
 */
export class SidecarManager extends EventEmitter {
  /**
   * @param {object} options
   * @param {string} [options.command=process.execPath]
   * @param {string[]} [options.args]
   * @param {object} [options.env] merged over process.env
   * @param {string} [options.cwd]
   * @param {string|null} [options.logFile] stdout/stderr destination (append)
   * @param {string} [options.name]
   * @param {boolean} [options.watchdog=true] give the child the parent-death pipe
   */
  constructor({ command = process.execPath, args = [], env = {}, cwd = process.cwd(),
                logFile = null, name = 'sidecar', watchdog = true } = {}) {
    super();
    this.command = command;
    this.args = args;
    this.env = env;
    this.cwd = cwd;
    this.logFile = logFile;
    this.name = name;
    this.watchdog = watchdog;
    this.child = null;
    this.diagnostics = [];
    this._stopping = false;
    this._buffer = '';
    this._exitPromise = null;
    this._resolveExit = null;
    this._watchPipe = null;
  }

  /** Spawn the sidecar. A synchronous spawn throw carries `.diagnostic`. */
  start() {
    if (this.child) throw new Error('SIDECAR_ALREADY_STARTED');
    let logFd = null;
    let out = 'pipe';
    if (this.logFile) {
      fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
      logFd = fs.openSync(this.logFile, 'a');
      out = logFd;
    }
    const stdio = ['ignore', out, out, this.watchdog ? 'pipe' : 'ignore'];
    let child;
    try {
      child = spawn(this.command, this.args, {
        cwd: this.cwd,
        env: { ...process.env, ...this.env },
        stdio,
        windowsHide: true,
        // Detached on BOTH platforms, for two different reasons:
        //  - POSIX: own process group, so killTree can SIGKILL the group;
        //  - Windows: DETACHED_PROCESS -- the child must NOT share the
        //    parent's console. Console-close semantics would otherwise
        //    kill the child when the parent dies and MASK the watchdog
        //    (the mutation control proved this masking is real). With no
        //    shared console, the parent-death watchdog is the ONLY thing
        //    that reaps the tree on a force-kill -- and it is under test.
        detached: true,
        shell: false
      });
    } catch (err) {
      if (logFd !== null) fs.closeSync(logFd);
      err.diagnostic = diagnoseSpawnError(err, this.command);
      this._record(err.diagnostic);
      throw err;
    }
    if (logFd !== null) fs.closeSync(logFd);
    this.child = child;
    this._stopping = false;
    this._exitPromise = new Promise((r) => { this._resolveExit = r; });
    // EXPLICIT error handling -- the defect the probe proved was that
    // nobody listened here and a missing node vanished (or crashed us).
    child.on('error', (err) => {
      this._record(diagnoseSpawnError(err, this.command));
      // A spawn that never got a pid (ENOENT) emits NO 'exit' event; the
      // exit promise must still settle or stop() would wait forever.
      if (child.pid === undefined) this._resolveExit({ code: null, signal: null });
    });
    child.on('exit', (code, signal) => {
      this._resolveExit({ code, signal });
      if (!this._stopping && (code !== 0 || signal)) {
        this._record(this._abnormalExit(code, signal));
      }
      this.emit('exit', { code, signal });
    });
    if (!this.logFile) {
      const keep = (d) => { this._buffer = (this._buffer + d).slice(-LOG_TAIL_BYTES); };
      child.stdout.on('data', keep);
      child.stderr.on('data', keep);
    }
    if (this.watchdog && child.stdio[3]) {
      // Keep the write end open for the child's whole life; never write.
      this._watchPipe = child.stdio[3];
      this._watchPipe.on('error', () => { /* child gone: nothing to signal */ });
    }
    this.emit('start', { pid: child.pid });
    return child;
  }

  /** Reap the whole tree and wait until the child is gone. Idempotent. */
  async stop() {
    if (!this.child) return;
    this._stopping = true;
    await killTree(this.child);
    await this._exitPromise;
  }

  /** Resolves {code, signal} when the child exits (however it happens). */
  waitExit() { return this._exitPromise; }

  _abnormalExit(code, signal) {
    const tail = this._logTail();
    const d = {
      kind: 'abnormal-exit',
      code: 'SIDECAR_ABNORMAL_EXIT',
      name: this.name,
      pid: this.child ? this.child.pid : null,
      exitCode: code,
      signal,
      logFile: this.logFile,
      logTail: tail,
      message: `侧车 ${this.name} 异常退出（exit=${code}, signal=${signal ?? 'none'}）`,
      recovery: ['查看日志尾部定位原因（本诊断 logTail / 日志文件）', '按下方 cause 的指引恢复后重启侧车']
    };
    if (/EADDRINUSE/.test(tail)) {
      d.cause = 'port-conflict';
      d.recovery = [
        '端口被占用（EADDRINUSE）：netstat -ano | findstr :<端口> 找到占用进程并核查',
        '结束残留占用者，或设置 ATS_PORT 改用其他端口后重启（默认端口（ATS_PORT））'
      ];
    } else if (/BRIDGE_ALREADY_RUNNING/.test(tail)) {
      d.cause = 'duplicate-start';
      d.recovery = [
        '数据目录已被另一个 Bridge 持有（BRIDGE_ALREADY_RUNNING）：按 stderr 中的 holder pid 用 tasklist 核查',
        '复用已在运行的 Bridge；holder 已死时锁会被自动接管，可直接重启'
      ];
    }
    return d;
  }

  _logTail() {
    if (!this.logFile) return this._buffer;
    try {
      const fd = fs.openSync(this.logFile, 'r');
      try {
        const size = fs.fstatSync(fd).size;
        const len = Math.min(size, LOG_TAIL_BYTES);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, size - len);
        return buf.toString('utf8');
      } finally { fs.closeSync(fd); }
    } catch { return ''; }
  }

  _record(diagnostic) {
    this.diagnostics.push(diagnostic);
    if (this.logFile) {
      try {
        fs.appendFileSync(this.logFile,
          JSON.stringify({ ts: new Date().toISOString(), sidecar: this.name, ...diagnostic }) + '\n');
      } catch { /* the diagnostic event below still carries it */ }
    }
    this.emit('diagnostic', diagnostic);
  }
}