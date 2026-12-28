//! GitLab's `glab` as the setup wizard asks about it: whether it is here and
//! signed in, and the command that fixes it when not.
//!
//! The wizard asks when it opens and on Recheck, never on a timer. Lookout
//! asks `glab` host by host for itself ([`super::lookout_gitlab`]); this is the
//! wizard's one answer for the Mac, signed in when any GitLab is.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde_json::{Value, json};
use tugcore::host_tools;

/// How long `glab` may take to check its sign-ins.
const PROBE_TIMEOUT: Duration = Duration::from_secs(15);

const BREW_INSTALL: &str = "brew install glab";
const INSTALL_PAGE: &str = "https://gitlab.com/gitlab-org/cli#installation";

/// What `glab auth status` showed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GlabState {
    /// Signed in to at least one server: `user on host`, comma separated.
    SignedIn(String),
    SignedOut(String),
    Unknown(String),
}

/// Read a `glab auth status` run over every configured server. One server
/// with a bad token fails the run, so the signed-in lines are read first.
pub fn classify(success: bool, output: &str) -> GlabState {
    let accounts: Vec<String> = output
        .lines()
        .filter_map(|line| {
            let (_, rest) = line.split_once("Logged in to ")?;
            let (host, rest) = rest.split_once(" as ")?;
            let user = rest.split_whitespace().next()?;
            Some(format!("{user} on {host}"))
        })
        .collect();
    if !accounts.is_empty() {
        return GlabState::SignedIn(accounts.join(", "));
    }
    let said = output
        .lines()
        .map(str::trim)
        .find(|l| l.contains("401") || l.contains("failed") || l.contains("not "))
        .map(|l| l.trim_start_matches(['x', 'X', ' ']).to_string())
        .unwrap_or_else(|| "glab is not logged in to any server.".to_string());
    let signed_out = [
        "401",
        "not logged in",
        "has not been authenticated",
        "No token",
    ]
    .iter()
    .any(|words| output.contains(words));
    if success || signed_out {
        GlabState::SignedOut(said)
    } else {
        GlabState::Unknown(said)
    }
}

/// The `glab_result` body for a `glab` at `path` in `state`, or for none.
/// It wears `GhView`'s names, so the deck reads both the same way.
fn result_body(
    glab: Option<(&Path, GlabState)>,
    homebrew: bool,
    terminal_path: Option<&std::ffi::OsStr>,
    version: Option<&str>,
) -> Value {
    let (state, path, account, detail, offer, download) = match glab {
        None => (
            "missing",
            None,
            None,
            None,
            homebrew.then(|| BREW_INSTALL.to_string()),
            (!homebrew).then_some(INSTALL_PAGE),
        ),
        Some((path, state)) => {
            let path = path.to_string_lossy().into_owned();
            match state {
                GlabState::SignedIn(account) => {
                    ("signedIn", Some(path), Some(account), None, None, None)
                }
                GlabState::SignedOut(detail) => (
                    "signedOut",
                    Some(path.clone()),
                    None,
                    Some(detail),
                    Some(format!(
                        "{} auth login",
                        host_tools::terminal_name(&path, "glab", terminal_path)
                    )),
                    None,
                ),
                GlabState::Unknown(detail) => {
                    ("unknown", Some(path), None, Some(detail), None, None)
                }
            }
        }
    };
    json!({
        "action": "glab_result",
        "state": state,
        "path": path,
        "account": account,
        "detail": detail,
        "offer": offer,
        "download": download,
        "version": version,
    })
}

async fn run(glab: &Path, args: &[&str]) -> Result<(bool, String), String> {
    let mut cmd = tokio::process::Command::new(glab);
    cmd.args(args)
        .current_dir("/")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    match tokio::time::timeout(PROBE_TIMEOUT, cmd.output()).await {
        Err(_) => Err(format!(
            "glab did not answer within {} s",
            PROBE_TIMEOUT.as_secs()
        )),
        Ok(Err(e)) => Err(format!("could not run glab: {e}")),
        Ok(Ok(out)) => {
            let mut said = String::from_utf8_lossy(&out.stdout).into_owned();
            said.push_str(&String::from_utf8_lossy(&out.stderr));
            Ok((out.status.success(), said))
        }
    }
}

/// `1.132.0` from `glab 1.132.0 (abc)` or `glab version 1.132.0`.
fn version_of(output: &str) -> Option<String> {
    output
        .split_whitespace()
        .find(|word| word.starts_with(|c: char| c.is_ascii_digit()))
        .map(str::to_string)
}

/// Answer the wizard's `check_glab`.
pub async fn check() -> Value {
    let homebrew = host_tools::has_homebrew();
    let Some(glab) = host_tools::tool_executable("glab") else {
        return result_body(None, homebrew, None, None);
    };
    let state = match run(&glab, &["auth", "status"]).await {
        Ok((success, output)) => classify(success, &output),
        Err(e) => GlabState::Unknown(e),
    };
    let version = run(&glab, &["--version"])
        .await
        .ok()
        .and_then(|(_, output)| version_of(&output));
    result_body(
        Some((&glab, state)),
        homebrew,
        std::env::var_os("PATH").as_deref(),
        version.as_deref(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_good_server_is_signed_in_though_another_fails_the_run() {
        let output = "gitlab.com\n  x gitlab.com: API call failed: 401\ngit.acme.test\n  \
                      ✓ Logged in to git.acme.test as someone (keyring)\n";
        assert_eq!(
            classify(false, output),
            GlabState::SignedIn("someone on git.acme.test".to_string())
        );
    }

    #[test]
    fn a_refused_token_is_signed_out_and_anything_else_is_unknown() {
        assert!(matches!(
            classify(
                false,
                "x git.acme.test: API call failed: 401 {error: invalid_token}"
            ),
            GlabState::SignedOut(_)
        ));
        assert!(matches!(
            classify(false, "dial tcp: lookup failed"),
            GlabState::Unknown(_)
        ));
    }

    #[test]
    fn the_answer_offers_the_command_that_fixes_each_state() {
        let missing = result_body(None, true, None, None);
        assert_eq!(missing["offer"], BREW_INSTALL);
        assert_eq!(missing["download"], Value::Null);
        assert_eq!(
            result_body(None, false, None, None)["download"],
            INSTALL_PAGE
        );
        let out = result_body(
            Some((Path::new("/bin/glab"), GlabState::SignedOut("x".into()))),
            true,
            Some(std::ffi::OsStr::new("/bin")),
            version_of("glab 1.132.0 (abc)").as_deref(),
        );
        assert_eq!(out["offer"], "glab auth login");
        // Off the terminal's PATH, the command names `glab` in full.
        let elsewhere = result_body(
            Some((Path::new("/a/bin/glab"), GlabState::SignedOut("x".into()))),
            true,
            None,
            None,
        );
        assert_eq!(elsewhere["offer"], "/a/bin/glab auth login");
        assert_eq!(out["version"], "1.132.0");
    }
}
