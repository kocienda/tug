//! Thread quality-of-service: the tier a thread's work runs in.
//!
//! macOS schedules a thread by its QoS class. Work the user is waiting on
//! (feed delivery, a request they made) belongs in the default tier; work
//! nobody is waiting on (indexing reads, backups, the warm scan, the janitor,
//! a catch-up, the process-table walk) belongs in `utility`, where the
//! scheduler gives it the cores the user's work leaves idle and, on a machine
//! with efficiency cores, prefers those. Nothing in a process sets this by
//! itself: every thread starts in the tier it was spawned in.
//!
//! Two shapes, for the two kinds of thread such work runs on:
//!
//! - [`enter_utility`] lowers a thread of the caller's own for its whole
//!   life — a dedicated worker thread.
//! - [`at_utility`] lowers the current thread for one closure and puts the
//!   tier back after, because a pooled thread (tokio's blocking pool) runs
//!   the next caller's work too, and that work may be the user's.
//!
//! Elsewhere than macOS both are plain calls.

/// Lower the current thread to the utility tier for the rest of its life.
pub fn enter_utility() {
    #[cfg(target_os = "macos")]
    // SAFETY: sets the calling thread's own QoS; no pointers are passed.
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0);
    }
}

/// Run `f` with the current thread in the utility tier, then restore the
/// tier the thread was in before.
pub fn at_utility<T>(f: impl FnOnce() -> T) -> T {
    #[cfg(target_os = "macos")]
    {
        let before = current_class();
        enter_utility();
        let _restore = Restore(before);
        f()
    }
    #[cfg(not(target_os = "macos"))]
    {
        f()
    }
}

#[cfg(target_os = "macos")]
fn current_class() -> libc::qos_class_t {
    let mut class = libc::qos_class_t::QOS_CLASS_UNSPECIFIED;
    let mut relative: libc::c_int = 0;
    // SAFETY: both out-pointers are to live locals of the right type.
    unsafe {
        libc::pthread_get_qos_class_np(libc::pthread_self(), &mut class, &mut relative);
    }
    class
}

/// Puts the thread back in its tier when the closure returns or unwinds.
/// An unspecified tier cannot be set again, and `default` is the tier an
/// unspecified thread is scheduled at.
#[cfg(target_os = "macos")]
struct Restore(libc::qos_class_t);

#[cfg(target_os = "macos")]
impl Drop for Restore {
    fn drop(&mut self) {
        let class = match self.0 {
            libc::qos_class_t::QOS_CLASS_UNSPECIFIED => libc::qos_class_t::QOS_CLASS_DEFAULT,
            other => other,
        };
        // SAFETY: sets the calling thread's own QoS; no pointers are passed.
        unsafe {
            libc::pthread_set_qos_class_self_np(class, 0);
        }
    }
}

/// How many threads background fan-out may use: half the machine's
/// performance cores, and at least one, so a pool of work nobody is waiting
/// on always leaves performance cores free for the work someone is.
pub fn background_threads() -> usize {
    background_threads_for(performance_cores())
}

fn background_threads_for(performance_cores: usize) -> usize {
    (performance_cores / 2).max(1)
}

/// The machine's performance cores: `hw.perflevel0.physicalcpu` on Apple
/// silicon, the cores the OS reports anywhere that key is missing.
pub fn performance_cores() -> usize {
    #[cfg(target_os = "macos")]
    {
        let mut count: libc::c_int = 0;
        let mut len = std::mem::size_of::<libc::c_int>();
        // SAFETY: a NUL-terminated name, and an out-pointer to a live local
        // whose size is passed with it.
        let ok = unsafe {
            libc::sysctlbyname(
                c"hw.perflevel0.physicalcpu".as_ptr(),
                (&mut count as *mut libc::c_int).cast(),
                &mut len,
                std::ptr::null_mut(),
                0,
            )
        } == 0;
        if ok && count > 0 {
            return count as usize;
        }
    }
    std::thread::available_parallelism().map_or(1, |n| n.get())
}

#[cfg(test)]
mod core_tests {
    use super::*;

    #[test]
    fn background_fan_out_leaves_performance_cores_free() {
        assert_eq!(background_threads_for(1), 1, "one core still gets a thread");
        assert_eq!(background_threads_for(2), 1);
        assert_eq!(background_threads_for(4), 2);
        assert_eq!(background_threads_for(12), 6);
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn at_utility_lowers_the_thread_for_the_closure_and_restores_it() {
        std::thread::spawn(|| {
            // SAFETY: sets this test thread's own QoS.
            unsafe {
                libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_USER_INITIATED, 0);
            }
            let inside = at_utility(current_class);
            assert_eq!(inside as u32, libc::qos_class_t::QOS_CLASS_UTILITY as u32);
            assert_eq!(
                current_class() as u32,
                libc::qos_class_t::QOS_CLASS_USER_INITIATED as u32
            );
        })
        .join()
        .unwrap();
    }

    #[test]
    fn enter_utility_holds_for_the_thread() {
        std::thread::spawn(|| {
            enter_utility();
            assert_eq!(
                current_class() as u32,
                libc::qos_class_t::QOS_CLASS_UTILITY as u32
            );
        })
        .join()
        .unwrap();
    }
}
