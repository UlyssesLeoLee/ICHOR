use std::{
  fs::{File, OpenOptions},
  io::Write,
  path::PathBuf,
  process::{Child, Command, Stdio},
  sync::Mutex,
};
use tauri::{webview::PageLoadEvent, Manager};

#[cfg(windows)]
mod job;
mod handshake;

/// The Node.js Bridge process the desktop shell starts.
///
/// The child is held behind a mutex because the shell has to end it from two
/// places: the exit event of the Tauri run loop and the `Drop` impl below.
/// On Windows the child additionally lives inside a kill-on-close Job Object
/// (`job.rs`): when the shell dies -- even force-killed, where neither the
/// exit event nor any destructor runs -- the OS closes the job handle and
/// reaps the whole child tree.
struct BridgeProcess {
  child: Mutex<Option<Child>>,
  // Held, never read: the HANDLE being open is the mechanism (the OS kills
  // the job's processes when the shell's last handle closes -- however the
  // shell dies).
  #[cfg(windows)]
  #[allow(dead_code)]
  job: Option<job::ChildJob>,
}

impl BridgeProcess {
  /// End the Bridge process TREE and wait for the direct child to be gone.
  ///
  /// This is the method the run loop's exit event calls, and it is the ONLY
  /// reliable place to end the child on Windows from user code: the window
  /// event loop exits through `std::process::exit`, which terminates the
  /// process without running any destructor. A `Drop` impl therefore never
  /// runs on the normal "the user closed the window" path. The force-kill
  /// path runs no user code at all -- that one is covered by the Job Object.
  fn stop(&self) {
    if let Ok(mut guard) = self.child.lock() {
      if let Some(child) = guard.as_mut() {
        kill_tree(child);
        let _ = child.wait();
      }
    }
  }
}

/// Kill the child and everything it spawned. `taskkill /T` covers the tree;
/// when taskkill is unavailable or fails we fall back to the direct kill
/// (the Job Object still reaps any grandchildren when the shell exits).
fn kill_tree(child: &mut Child) {
  #[cfg(windows)]
  {
    let tree_killed = Command::new("taskkill")
      .args(["/PID", &child.id().to_string(), "/T", "/F"])
      .stdin(Stdio::null())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .status()
      .map(|s| s.success())
      .unwrap_or(false);
    if tree_killed {
      return;
    }
  }
  let _ = child.kill();
}

impl Drop for BridgeProcess {
  fn drop(&mut self) { self.stop(); }
}

/// The startup diagnosis, surfaced to the frontend verbatim when the Bridge
/// could not be started (ATS-105: a missing node must never be silent).
struct BridgeStartup(Mutex<Option<String>>);

#[tauri::command]
fn local_bridge_status(startup: tauri::State<BridgeStartup>) -> String {
  if let Ok(guard) = startup.0.lock() {
    if let Some(diagnostic) = guard.as_ref() {
      return diagnostic.clone();
    }
  }
  "local Node.js Playwright runner required".into()
}

/// The ACTUAL Bridge port published in the handshake file
/// (ATS-110: may be a random fallback port). Never guessed by the frontend.
fn bridge_port() -> Option<u16> {
  let file = bridge_data_dir().join("bridge-handshake.json");
  std::fs::read_to_string(file).ok().and_then(|s| handshake::parse_handshake_port(&s))
}

/// The data directory the Bridge uses (same rule as server/core.mjs
/// `dataDir()`): ATS_DATA_DIR, else ~/.ai-test-studio. The sidecar log lives
/// there so stdout/stderr are no longer swallowed by Stdio::null().
fn bridge_data_dir() -> PathBuf {
  if let Some(dir) = std::env::var_os("ATS_DATA_DIR") {
    return PathBuf::from(dir);
  }
  let home = std::env::var_os("USERPROFILE")
    .or_else(|| std::env::var_os("HOME"))
    .map(PathBuf::from)
    .unwrap_or_else(std::env::temp_dir);
  home.join(".ai-test-studio")
}

/// A native error dialog with zero new dependencies (user32 FFI). Shown when
/// the Bridge could not be spawned so the failure is visible to the user,
/// not only in the log.
#[cfg(windows)]
fn show_error_dialog(message: &str) {
  #[link(name = "user32")]
  extern "system" {
    fn MessageBoxW(hwnd: *mut std::ffi::c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
  }
  let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
  let text = wide(message);
  let caption = wide("AI Test Studio — Bridge 启动失败");
  const MB_OK_ICONERROR: u32 = 0x0000_0010;
  unsafe {
    MessageBoxW(std::ptr::null_mut(), text.as_ptr(), caption.as_ptr(), MB_OK_ICONERROR);
  }
}

#[cfg(not(windows))]
fn show_error_dialog(message: &str) {
  eprintln!("{message}");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let app = tauri::Builder::default()
    .setup(|app| {
      let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
      let script = root.join("../server/index.mjs");
      let data_dir = bridge_data_dir();
      let _ = std::fs::create_dir_all(&data_dir);
      let log_path = data_dir.join("bridge-sidecar.log");

      // Developer/portable mode: Node.js >=22 needs to be installed. A
      // bundled sidecar is a P1 item. The port is inherited from the
      // environment; the Bridge itself derives the default port (ATS_PORT).
      let spawned: Result<Child, String> = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|e| format!("打开侧车日志 {} 失败: {e}", log_path.display()))
        .and_then(|out: File| {
          let err = out.try_clone()
            .map_err(|e| format!("复制日志句柄失败: {e}"))?;
          Command::new("node")
            .arg(&script)
            .stdout(Stdio::from(out))
            .stderr(Stdio::from(err))
            .spawn()
            .map_err(|e| {
              let hint = if e.kind() == std::io::ErrorKind::NotFound {
                "找不到 node 可执行文件（ENOENT）。请安装 Node.js >= 22 并确保 node 在 PATH 中，然后重启桌面壳。"
              } else {
                "请检查系统资源与权限后重启桌面壳。"
              };
              format!("启动 node 失败: {e}。{hint}")
            })
        });

      // ATS-TMS: publish the ACTUAL handshake port into the webview as a
      // plain global (no Tauri invoke API in the UI -- the shell hosts only
      // the local Bridge). Inject on every completed page load so a slow
      // WebView2 navigation cannot wipe an early injection, with a bounded
      // polling fallback for handshakes that arrive after the first load.
      let handle = app.handle().clone();
      std::thread::spawn(move || {
        for _ in 0..160 {
          if let Some(port) = bridge_port() {
            let script = format!(
              "window.__ATS_BRIDGE_PORT__={port};window.dispatchEvent(new Event('ats-bridge-port'));"
            );
            // The handshake can appear before the embedded page finishes
            // navigating: an early eval succeeds but its global is wiped by
            // the load of tauri.localhost. Re-inject for a bounded window so
            // the webview converges on the actual port without manual reload.
            for _ in 0..100 {
              if let Some(win) = handle.get_webview_window("main") {
                let _ = win.eval(&script);
              }
              std::thread::sleep(std::time::Duration::from_millis(100));
            }
            return;
          }
          std::thread::sleep(std::time::Duration::from_millis(50));
        }
      });

      match spawned {
        Ok(child) => {
          // The kill-on-close job is the force-kill safety net: if this
          // shell is terminated without running the exit event, the OS
          // still reaps the Bridge tree when our job handle closes.
          #[cfg(windows)]
          let job = match job::ChildJob::contain(&child) {
            Ok(j) => Some(j),
            Err(e) => {
              let note = format!("{{\"kind\":\"job-object\",\"code\":\"JOB_CONTAIN_FAILED\",\"message\":\"{e}\"}}");
              eprintln!("{note}");
              if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_path) {
                let _ = writeln!(f, "{note}");
              }
              None
            }
          };
          app.manage(BridgeProcess {
            child: Mutex::new(Some(child)),
            #[cfg(windows)]
            job,
          });
          app.manage(BridgeStartup(Mutex::new(None)));
        }
        Err(diagnostic) => {
          // ATS-105: the old `.spawn().ok()` discarded this error and the
          // shell came up silently without a Bridge. Now the failure is
          // visible in three places: a native dialog, stderr, and the log
          // file -- and local_bridge_status returns it to the frontend.
          let full = format!(
            "BRIDGE_SPAWN_FAILED: {diagnostic} 日志: {}",
            log_path.display()
          );
          eprintln!("{full}");
          if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_path) {
            let _ = writeln!(f, "{{\"kind\":\"spawn-failure\",\"code\":\"BRIDGE_SPAWN_FAILED\",\"message\":{}}}",
              serde_json::to_string(&full).unwrap_or_else(|_| "\"(unserializable)\"".into()));
          }
          show_error_dialog(&full);
          app.manage(BridgeProcess {
            child: Mutex::new(None),
            #[cfg(windows)]
            job: None,
          });
          app.manage(BridgeStartup(Mutex::new(Some(full))));
        }
      }
      Ok(())
    })
    // Inject the real Bridge port on every completed WebView2 page load:
    // eval from a background thread races navigation and can be wiped by the
    // load of tauri.localhost, leaving the UI stranded on "WAIT".
    .on_page_load(|webview, payload| {
      if matches!(payload.event(), PageLoadEvent::Finished) {
        if let Some(port) = bridge_port() {
          let script = format!(
            "window.__ATS_BRIDGE_PORT__={port};window.dispatchEvent(new Event('ats-bridge-port'));"
          );
          let _ = webview.eval(&script);
        }
      }
    })
    .invoke_handler(tauri::generate_handler![local_bridge_status])
    .build(tauri::generate_context!())
    .expect("error while building AI Test Studio");
  // `RunEvent::Exit` is delivered while the event loop is still running (it
  // is emitted for the loop-destroyed event, which the Windows event loop
  // emits BEFORE it calls `std::process::exit`). Ending the Bridge here is
  // therefore the last point at which the shell can still end its child
  // from user code; the Job Object covers the paths where even this does
  // not run.
  app.run(|app_handle, event| {
    if let tauri::RunEvent::Exit = event {
      if let Some(bridge) = app_handle.try_state::<BridgeProcess>() {
        bridge.stop();
      }
    }
  });
}