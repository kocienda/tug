//! Keeping a long-lived child from inheriting descriptors that are not its own.
//!
//! macOS has no `pipe2`, so the standard library makes a pipe and marks it
//! close-on-exec in two steps. A child spawned by another thread between the
//! two inherits the pipe's write end, and keeps it for as long as it lives.
//! The reader of that pipe, a `Command::output()` waiting for end of file,
//! then waits for the unrelated child to exit instead of its own.
//!
//! On 2026-11-12 that froze a session's restore. The `ps` behind the
//! terminal-liveness gate was read through such a pipe at the moment another
//! session's tugcode was spawned, so `spawn_session` never returned, the
//! client's loop stopped sending heartbeats, and the card stayed blank until
//! the page's watchdog reconnected a minute later. Twelve seconds of four
//! threads calling `output()` beside a spawn loop reproduces it a few times
//! in ten thousand calls.
//!
//! A short-lived child that inherits a stray end holds it for milliseconds.
//! The harm is a child that stays: tugcode, a shell, a helper. Those spawn
//! through [`seal_above_stdio`], which marks every descriptor above stdio
//! close-on-exec in the forked child, so nothing but its own three pipes
//! survives the exec.

/// The highest descriptor [`seal_above_stdio`] visits. Descriptors are handed
/// out lowest first, so a stray pipe end sits far below this in any process
/// that has not opened tens of thousands of files.
#[cfg(unix)]
const SEAL_CEILING: libc::c_int = 1 << 16;

/// Mark every descriptor above stdio close-on-exec.
///
/// For a `pre_exec` hook, where the standard library has already moved the
/// child's stdin, stdout and stderr onto 0, 1 and 2. It makes only `fcntl`
/// calls and allocates nothing, so it is safe between `fork` and `exec`. A
/// descriptor that is not open answers `EBADF`, which is ignored.
///
/// ```ignore
/// unsafe {
///     cmd.pre_exec(|| {
///         tugcore::child_fds::seal_above_stdio();
///         Ok(())
///     });
/// }
/// ```
#[cfg(unix)]
pub fn seal_above_stdio() {
    let limit = unsafe { libc::getdtablesize() }.clamp(3, SEAL_CEILING);
    for fd in 3..limit {
        unsafe {
            libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC);
        }
    }
}

/// Make `cmd`'s child inherit nothing above stdio. See [`seal_above_stdio`].
#[cfg(unix)]
pub fn seal(cmd: &mut std::process::Command) {
    use std::os::unix::process::CommandExt;
    unsafe {
        cmd.pre_exec(|| {
            seal_above_stdio();
            Ok(())
        });
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    /// A pipe whose ends are inheritable, as a pipe is in the instant before
    /// the standard library marks it. Returns `(read, write)`.
    fn inheritable_pipe() -> (libc::c_int, libc::c_int) {
        let mut fds = [0 as libc::c_int; 2];
        assert_eq!(unsafe { libc::pipe(fds.as_mut_ptr()) }, 0);
        (fds[0], fds[1])
    }

    /// Whether anything but the caller still holds the pipe's write end
    /// after waiting up to `wait_ms` for it to be let go. The caller closes
    /// its own end, then waits for the read end to answer end of file.
    ///
    /// It waits rather than reading once because `spawn()` returns when the
    /// exec closes the standard library's own error pipe, and the exec
    /// closes close-on-exec descriptors one at a time: on a loaded machine
    /// the parent can look before the child has closed the stray end, and
    /// a single read then reports a sealed child as holding it.
    fn write_end_is_held_elsewhere(read: libc::c_int, write: libc::c_int, wait_ms: i32) -> bool {
        unsafe {
            libc::close(write);
            let mut ready = libc::pollfd {
                fd: read,
                events: libc::POLLIN,
                revents: 0,
            };
            let held = if libc::poll(&mut ready, 1, wait_ms) > 0 {
                let mut byte = 0u8;
                libc::read(read, &mut byte as *mut u8 as *mut libc::c_void, 1) != 0
            } else {
                true
            };
            libc::close(read);
            held
        }
    }

    fn sleeper() -> Command {
        let mut cmd = Command::new("/bin/sleep");
        cmd.arg("30")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        cmd
    }

    #[test]
    fn an_unsealed_child_keeps_a_stray_write_end() {
        let (read, write) = inheritable_pipe();
        let mut child = sleeper().spawn().unwrap();
        // The child holds the end for its whole 30 s, so a short wait answers.
        let held = write_end_is_held_elsewhere(read, write, 200);
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(
            held,
            "the control case: an inheritable end reaches the child"
        );
    }

    #[test]
    fn a_sealed_child_inherits_nothing_above_stdio() {
        let (read, write) = inheritable_pipe();
        let mut cmd = sleeper();
        seal(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        // Answers the moment the exec has closed the end; the bound is only
        // for a seal that failed.
        let held = write_end_is_held_elsewhere(read, write, 10_000);
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(!held, "a sealed child must not hold the stray write end");
    }

    #[test]
    fn a_sealed_child_still_has_its_own_stdio() {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "cat; echo err >&2"])
            .env_clear()
            .env("PATH", "/usr/bin:/bin")
            .env("HOME", std::env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        seal(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        {
            use std::io::Write;
            child.stdin.take().unwrap().write_all(b"in\n").unwrap();
        }
        let out = child.wait_with_output().unwrap();
        assert_eq!(out.stdout, b"in\n");
        assert_eq!(out.stderr, b"err\n");
    }
}
