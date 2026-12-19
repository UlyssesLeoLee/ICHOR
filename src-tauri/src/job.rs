//! ATS-105: the Windows Job Object that reaps the Bridge tree even when the
//! shell is FORCE-KILLED.
//!
//! Why this exists: the Windows event loop ends through `std::process::exit`
//! (no destructors), and a force-killed shell (`taskkill /F`) runs neither
//! the exit event nor any user code at all. The only mechanism that still
//! reaps the child in BOTH cases is the OS itself: a Job Object with
//! `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`. The shell holds the job handle; when
//! the shell dies -- however it dies -- the OS closes the handle and kills
//! every process in the job (the whole child tree).
//!
//! Zero new dependencies: plain std plus raw kernel32 FFI. The `#[repr(C)]`
//! layouts below mirror the Win32 `JOBOBJECT_EXTENDED_LIMIT_INFORMATION`
//! structure (MSVC ABI: Rust's repr(C) matches it on both x64 and x86).
//!
//! This module is deliberately free of any tauri dependency so it can be
//! compiled and TESTED standalone: `rustc --test src-tauri/tests/bridge_lifecycle.rs`
//! pulls it in via `#[path]` without building the tauri crate tree.

#![cfg(windows)]

use std::ffi::c_void;
use std::os::windows::io::AsRawHandle;
use std::process::Child;

const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;
const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION: i32 = 9;

#[repr(C)]
#[derive(Default)]
struct BasicLimitInformation {
    per_process_user_time_limit: i64,
    per_job_user_time_limit: i64,
    limit_flags: u32,
    minimum_working_set_size: usize,
    maximum_working_set_size: usize,
    active_process_limit: u32,
    affinity: usize,
    priority_class: u32,
    scheduling_class: u32,
}

#[repr(C)]
#[derive(Default)]
struct IoCounters {
    read_operation_count: u64,
    write_operation_count: u64,
    other_operation_count: u64,
    read_transfer_count: u64,
    write_transfer_count: u64,
    other_transfer_count: u64,
}

#[repr(C)]
#[derive(Default)]
struct ExtendedLimitInformation {
    basic: BasicLimitInformation,
    io: IoCounters,
    process_memory_limit: usize,
    job_memory_limit: usize,
    peak_process_memory_used: usize,
    peak_job_memory_used: usize,
}

#[link(name = "kernel32")]
extern "system" {
    fn CreateJobObjectW(attributes: *mut c_void, name: *const u16) -> *mut c_void;
    fn SetInformationJobObject(
        job: *mut c_void,
        class: i32,
        info: *const c_void,
        len: u32,
    ) -> i32;
    fn AssignProcessToJobObject(job: *mut c_void, process: *mut c_void) -> i32;
    fn CloseHandle(handle: *mut c_void) -> i32;
}

/// A kill-on-close job holding the Bridge child (and everything it spawns).
///
/// The handle must stay open for as long as the child may live; dropping it
/// (or the OS closing it when the shell dies) kills the whole tree.
pub struct ChildJob {
    handle: *mut c_void,
}

// The handle is an OS object, safe to move between threads.
unsafe impl Send for ChildJob {}
unsafe impl Sync for ChildJob {}

impl ChildJob {
    /// Put `child` into a fresh kill-on-close job.
    ///
    /// Failure is NOT fatal for the shell: the caller logs the error and
    /// falls back to the exit-event kill. Windows >= 8 supports nested jobs,
    /// so assignment also works when the shell itself was launched inside
    /// another job.
    pub fn contain(child: &Child) -> Result<ChildJob, String> {
        unsafe {
            let handle = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
            if handle.is_null() {
                return Err(format!(
                    "CreateJobObjectW failed (os error {})",
                    std::io::Error::last_os_error()
                ));
            }
            let mut info = ExtendedLimitInformation::default();
            info.basic.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                handle,
                JOB_OBJECT_EXTENDED_LIMIT_INFORMATION,
                &info as *const ExtendedLimitInformation as *const c_void,
                std::mem::size_of::<ExtendedLimitInformation>() as u32,
            );
            if ok == 0 {
                let err = std::io::Error::last_os_error();
                CloseHandle(handle);
                return Err(format!("SetInformationJobObject failed (os error {err})"));
            }
            let ok = AssignProcessToJobObject(handle, child.as_raw_handle() as *mut c_void);
            if ok == 0 {
                let err = std::io::Error::last_os_error();
                CloseHandle(handle);
                return Err(format!("AssignProcessToJobObject failed (os error {err})"));
            }
            Ok(ChildJob { handle })
        }
    }
}

impl Drop for ChildJob {
    fn drop(&mut self) {
        // Closing the LAST handle kills every process still in the job --
        // intended: the job is dropped only when the shell lets go of the
        // child for good.
        unsafe {
            CloseHandle(self.handle);
        }
    }
}