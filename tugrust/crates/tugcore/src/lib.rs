//! tugcore — shared low-level primitives for Tug binaries.
//!
//! This crate is the foundation other Tug crates build on. It holds
//! identity, path, port-allocation, and registry helpers — code that
//! the tugcast, tugbank, tuglog, tug, and Swift-bridged binaries
//! all need to agree on but that does not belong inside any single
//! binary.
//!
//! Nothing in this crate may depend on any other Tug crate.

#[cfg(target_os = "macos")]
pub mod apple_event;
pub mod call_id;
pub mod changes_schema;
pub mod child_fds;
pub mod claude_home;
#[cfg(test)]
mod cli_test_env_scan;
pub mod emblem_rotation;
pub mod emblems;
pub mod engine;
pub mod facts;
pub mod git_cmd;
pub mod host_tools;
#[cfg(any(test, feature = "test-fixtures"))]
pub mod hostile_repo;
pub mod instance;
pub mod janitor;
pub mod ledger_db;
#[cfg(test)]
mod lock_policy_scan;
pub mod moved_call;
pub mod pathform;
pub mod ports;
pub mod progress_line;
pub mod qos;
pub mod quiesce;
pub mod registry;
pub mod report_gaps;
pub mod run_shape;
pub mod session_finder;
#[cfg(test)]
mod session_identity_scan;
pub mod session_index;
pub mod session_schema;
pub mod session_transcript;
pub mod session_usage;
#[cfg(test)]
mod source_scan;
#[cfg(any(test, feature = "test-fixtures"))]
pub mod test_fixtures;
pub mod transcript_source;
pub mod version;

pub use git_cmd::{git_command, git_command_for_check_ignore};

/// Resolve the per-instance data directory for `instance_id` without
/// consulting the environment. Mirrors `instance::data_dir` but with
/// an explicit ID — used by external CLIs (e.g. `tugtool host instance
/// remove`) operating on instances that are not the caller.
pub fn instance_data_dir_for(instance_id: &str) -> std::path::PathBuf {
    instances_root().join(instance_id)
}

/// Resolve the `instances/` root directory, the parent of every
/// per-instance data dir.
pub fn instances_root() -> std::path::PathBuf {
    instance::base_data_dir().join("instances")
}
