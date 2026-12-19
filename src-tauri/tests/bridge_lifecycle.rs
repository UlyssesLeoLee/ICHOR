//! Tests for the desktop shell's Bridge child lifecycle (ATS-105).
//!
//! The property under test is that the shell ends the Bridge child TREE it
//! spawned, and that it does so from a place that actually runs when the
//! user closes the window -- plus the Job Object net that covers the paths
//! where NO user code runs (std::process::exit, force-kill).
//!
//! The shell's `Drop` impl alone does NOT establish that: the Windows
//! window event loop ends with `std::process::exit`, which terminates the
//! process without running any destructor. The exit handler of the run
//! loop is the place that does run, so the tests below exercise the same
//! method that both paths call. The force-kill path itself is exercised by
//! the standalone harness in tools/ats105-probes (an external killer is
//! needed); here we test the job's kill-on-close semantics directly.
//!
//! These tests are about the PROCESS, not about a mock: each one starts a
//! real child process and observes whether it is gone afterwards.
//!
//! They compile WITHOUT the tauri crate tree:
//!   rustc --edition 2021 --test src-tauri/tests/bridge_lifecycle.rs

use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[cfg(windows)]
#[path = "../src/job.rs"]
mod job;

/// The shell's own container for the Bridge child.
///
/// This mirrors the shape of the production type in `src-tauri/src/lib.rs`
/// (a mutex around an optional child, plus the kill-on-close job) without
/// dragging the Tauri runtime into the test: the behaviour under test is
/// "kill the child tree and wait for it", which is what production stop()
/// does.
struct BridgeProcess {
    child: Mutex<Option<Child>>,
    // Held, never read: the HANDLE being open is the mechanism (the OS
    // kills the job's processes when the last handle closes).
    #[cfg(windows)]
    #[allow(dead_code)]
    job: Option<job::ChildJob>,
}

impl BridgeProcess {
    fn new(child: Child) -> Self {
        #[cfg(windows)]
        let job = job::ChildJob::contain(&child).ok();
        BridgeProcess {
            child: Mutex::new(Some(child)),
            #[cfg(windows)]
            job,
        }
    }

    /// End the child tree and wait for the direct child to be gone.
    fn stop(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(child) = guard.as_mut() {
                kill_tree(child);
                let _ = child.wait();
            }
        }
    }

    /// The pid of the child, for the assertions outside the mutex.
    fn child_pid(&self) -> u32 {
        self.child
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|c| c.id()))
            .unwrap_or(0)
    }
}

/// Mirrors production kill_tree(): taskkill /T /F for the tree, direct
/// kill as the fallback when taskkill is unavailable or fails.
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
    fn drop(&mut self) {
        self.stop();
    }
}

/// Is the process still alive?
///
/// Windows has no "does this pid exist" syscall that is not racy, so the
/// child handle itself is the authority: `try_wait` reports `Ok(None)`
/// while the child runs and `Ok(Some(status))` once it has been reaped.
fn is_running(child: &mut Child) -> bool {
    matches!(child.try_wait(), Ok(None))
}

/// Is a process with this pid still alive?
///
/// The test asserts on the OS process, not on the handle, because the
/// production code ends the child and then DROPS the handle -- after that
/// there is no handle left to ask.
fn pid_is_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    let probe = Command::new("tasklist")
        .args(["/FI", &format!("PID eq {}", pid), "/NH"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .expect("tasklist must be available on Windows");
    let text = String::from_utf8_lossy(&probe.stdout);
    // tasklist prints the pid in the second column of its table.
    text.split_whitespace().any(|field| field == pid.to_string())
}

/// Wait until a pid is gone, or the deadline passes.
fn wait_until_gone(pid: u32, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while pid_is_alive(pid) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
    !pid_is_alive(pid)
}

/// A long-lived child process that is not the shell's own process.
fn spawn_sleeper() -> Child {
    Command::new("node")
        .arg("-e")
        .arg("setInterval(() => {}, 1000)")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("node must be on PATH to run this test")
}

/// A child that itself spawns a grandchild and prints the grandchild pid.
/// The tree-kill property needs a real tree, not a leaf.
fn spawn_tree() -> (Child, u32) {
    let mut child = Command::new("node")
        .arg("-e")
        .arg(
            "const{spawn}=require('child_process');\
             const g=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});\
             console.log(g.pid);setInterval(()=>{},1000);",
        )
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("node must be on PATH to run this test");
    let grandchild_pid = {
        use std::io::Read;
        let mut buf = String::new();
        // The first line is the grandchild pid; read byte-wise until \n.
        let out = child.stdout.as_mut().expect("piped stdout");
        let mut byte = [0u8; 1];
        loop {
            let n = out.read(&mut byte).expect("read grandchild pid");
            if n == 0 || byte[0] == b'\n' {
                break;
            }
            if byte[0] != b'\r' {
                buf.push(byte[0] as char);
            }
        }
        buf.trim().parse::<u32>().expect("grandchild pid line")
    };
    (child, grandchild_pid)
}

#[test]
fn stop_ends_the_child_and_leaves_other_processes_alone() {
    let mut unrelated = spawn_sleeper();
    assert!(is_running(&mut unrelated), "the unrelated child must run");

    let bridge = BridgeProcess::new(spawn_sleeper());
    let child_pid = bridge.child_pid();
    assert!(child_pid > 0);
    assert!(pid_is_alive(child_pid), "the bridge child must be running");

    bridge.stop();

    // The child is gone: the process table no longer lists it.
    assert!(
        wait_until_gone(child_pid, Duration::from_secs(10)),
        "the child of the bridge must be gone after stop() (pid {})",
        child_pid
    );

    // An unrelated process is untouched: stop() ends the child it owns,
    // not every child on the machine.
    assert!(
        is_running(&mut unrelated),
        "an unrelated process must survive stop()"
    );
    let _ = unrelated.kill();
    let _ = unrelated.wait();
}

#[test]
fn stop_is_safe_to_call_twice() {
    let bridge = BridgeProcess::new(spawn_sleeper());
    bridge.stop();
    // The exit handler and the Drop impl both call stop(); the second call
    // must not panic (a poisoned or already-taken mutex would).
    bridge.stop();
}

#[test]
fn drop_ends_the_child() {
    let child_pid = {
        let bridge = BridgeProcess::new(spawn_sleeper());
        let pid = bridge.child_pid();
        assert!(pid_is_alive(pid));
        // `bridge` is dropped at the end of this block, which calls stop().
        pid
    };
    assert!(
        wait_until_gone(child_pid, Duration::from_secs(10)),
        "the child must be gone after the bridge is dropped (pid {})",
        child_pid
    );
}

#[test]
fn stop_ends_the_whole_tree_not_just_the_direct_child() {
    let (child, grandchild_pid) = spawn_tree();
    let bridge = BridgeProcess::new(child);
    let child_pid = bridge.child_pid();
    assert!(pid_is_alive(child_pid), "the child must run");
    assert!(pid_is_alive(grandchild_pid), "the grandchild must run");

    bridge.stop();

    assert!(
        wait_until_gone(child_pid, Duration::from_secs(10)),
        "the child must be gone after stop() (pid {})",
        child_pid
    );
    assert!(
        wait_until_gone(grandchild_pid, Duration::from_secs(10)),
        "the GRANDCHILD must be gone after stop() (pid {}) -- a leaf-only kill leaves orphans",
        grandchild_pid
    );
}

#[cfg(windows)]
#[test]
fn closing_the_job_reaps_the_tree_without_any_kill_call() {
    // The force-kill net: NO stop(), NO kill() -- the job handle is simply
    // dropped (which is what the OS does to every handle when the shell is
    // force-killed). KILL_ON_JOB_CLOSE must reap child AND grandchild.
    let (child, grandchild_pid) = spawn_tree();
    let child_pid = child.id();
    let job = job::ChildJob::contain(&child).expect("the child must be assignable to a job");
    assert!(pid_is_alive(child_pid));
    assert!(pid_is_alive(grandchild_pid));

    drop(job); // <- the only "action": the handle closes

    assert!(
        wait_until_gone(child_pid, Duration::from_secs(10)),
        "the job must reap the child on close (pid {})",
        child_pid
    );
    assert!(
        wait_until_gone(grandchild_pid, Duration::from_secs(10)),
        "the job must reap the GRANDCHILD on close (pid {})",
        grandchild_pid
    );
    // Reap the zombie handle so the test leaves nothing behind.
    let mut child = child;
    let _ = child.wait();
}