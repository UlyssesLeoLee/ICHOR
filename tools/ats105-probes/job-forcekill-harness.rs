//! ATS-105 standalone harness: the Job Object force-kill net, measured.
//!
//! Isomorphic to the desktop shell (src-tauri/src/lib.rs): it spawns a node
//! child TREE, puts it into the kill-on-close job from src/job.rs, and then
//! ends in one of two ways:
//!
//!   exit       -- std::process::exit(0): NO destructors run (the Windows
//!                 event loop's exit path). Only the OS closing the job
//!                 handle can reap the child.
//!   hang       -- stay alive; the probe force-kills THIS process with
//!                 `taskkill /F /PID <pid>` (no /T). No user code runs.
//!   hang-nojob -- same, but the child is NOT put into a job: the probe's
//!                 negative control. The child must SURVIVE, proving the
//!                 reaping in 'hang' is the job's effect, not console
//!                 semantics or some other environmental masking.
//!
//! The node child is spawned CREATE_NO_WINDOW (its own invisible console),
//! so it shares no console with this harness. (DETACHED_PROCESS was tried
//! first: node spawned from Rust with it never writes stdout on this box.)
//!
//! Build (no cargo, no tauri crate tree):
//!   rustc --edition 2021 -O tools/ats105-probes/job-forcekill-harness.rs
//!
//! argv: [mode, readyFile]

#[path = "../../src-tauri/src/job.rs"]
mod job;

use std::io::Read;
use std::process::{Command, Stdio};

fn main() {
    let mode = std::env::args().nth(1).expect("mode");
    let ready_file = std::env::args().nth(2).expect("readyFile");

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    use std::os::windows::process::CommandExt;
    let mut child = Command::new("node")
        .arg("-e")
        .arg(
            "const{spawn}=require('child_process');\
             const g=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});\
             console.log(g.pid);setInterval(()=>{},1000);",
        )
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("node must be on PATH");

    let grandchild_pid = {
        let out = child.stdout.as_mut().expect("piped stdout");
        let mut buf = String::new();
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
        buf.trim().parse::<u32>().expect("grandchild pid")
    };

    let _job = if mode == "hang-nojob" {
        None
    } else {
        Some(job::ChildJob::contain(&child).expect("assign to kill-on-close job"))
    };

    std::fs::write(
        &ready_file,
        format!(
            "{{\"harnessPid\":{},\"childPid\":{},\"grandchildPid\":{}}}",
            std::process::id(),
            child.id(),
            grandchild_pid
        ),
    )
    .expect("write ready file");

    if mode == "exit" {
        // No destructors, no kill, no wait -- exactly the Windows event
        // loop's std::process::exit path. The OS closes the job handle.
        std::process::exit(0);
    }
    loop {
        std::thread::sleep(std::time::Duration::from_secs(1));
    }
}