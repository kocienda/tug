//! GitHub's `gh` as the setup wizard asks about it, and the one view of it the
//! wizard and Lookout both show.
//!
//! The probe and the command that fixes each state are
//! [`tugcore::host_tools`]'s. What is here is what needs tugcast: the read of
//! `gh`'s newest version from GitHub, and the passing of each answer on to
//! Lookout, so a card that stopped for want of `gh` does not go on saying so.
//!
//! The wizard asks when it opens and when the user presses Recheck, never on a
//! timer, and no Lookout read comes of asking. GitHub is asked its newest
//! version only when the install command is on show and needs it: `gh` is
//! missing, there is no Homebrew, and the asker says its rows are open. Lookout
//! never asks; it shows the command once the wizard has learned it, and the
//! download page until then.

use std::path::Path;
use std::sync::LazyLock;
use std::time::Duration;

use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{Value, json};
use tokio::sync::watch;
use tugcore::host_tools::{self, GhMac, GhState};

/// How long GitHub may take to say what the newest release is.
const NEWEST_TIMEOUT: Duration = Duration::from_secs(8);

/// What `gh` can do and what fixes it when it cannot, as a surface shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhView {
    #[serde(flatten)]
    pub state: GhState,
    /// The command to run in a terminal, when one fixes this state.
    pub offer: Option<String>,
    /// GitHub's install page, when `gh` is missing and there is no command.
    pub download: Option<&'static str>,
}

impl GhView {
    /// `state` on `mac`, with the command that suits it.
    fn of(state: GhState, mac: &GhMac<'_>) -> Self {
        let offer = host_tools::gh_offer_command(&state, mac);
        Self {
            download: (state == GhState::Missing && offer.is_none())
                .then_some(host_tools::GH_INSTALL_PAGE),
            offer,
            state,
        }
    }

    /// `state` on this Mac, with the newest version Tug has read so far.
    fn here(state: GhState) -> Self {
        let newest = NEWEST.lock().clone();
        let path = std::env::var_os("PATH");
        Self::of(
            state,
            &GhMac {
                homebrew: host_tools::has_homebrew(),
                arch: std::env::consts::ARCH,
                newest: newest.as_deref(),
                path: path.as_deref(),
            },
        )
    }
}

/// The newest `gh` release, once GitHub has said.
static NEWEST: Mutex<Option<String>> = Mutex::new(None);

/// Every answer given to the wizard, for Lookout to hear.
static ANSWERS: LazyLock<watch::Sender<Option<GhView>>> =
    LazyLock::new(|| watch::Sender::new(None));

/// Hear of each answer from now on.
pub fn answers() -> watch::Receiver<Option<GhView>> {
    ANSWERS.subscribe()
}

/// Probe this Mac's `gh`. Blocking, for as long as `gh` takes to check its
/// sign-in with GitHub.
pub fn probe() -> GhView {
    GhView::here(host_tools::gh_probe())
}

/// The view when the probe itself did not finish, which says nothing of
/// whether `gh` is here.
pub fn stopped() -> GhView {
    GhView {
        state: GhState::Unknown {
            path: "gh".into(),
            detail: "The check stopped unexpectedly.".into(),
        },
        offer: None,
        download: None,
    }
}

/// Ask GitHub its newest `gh` release and keep the answer. The release page
/// redirects to an address with the version in it, so one request with the
/// redirect left alone is the whole of it.
async fn read_newest() {
    let read = async {
        let client = reqwest::Client::builder()
            .timeout(NEWEST_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        client.head(host_tools::GH_LATEST_RELEASE).send().await
    };
    match read.await {
        Ok(answer) => {
            let version = answer
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|to| to.to_str().ok())
                .and_then(host_tools::gh_version_from_release_url);
            match version {
                Some(version) => *NEWEST.lock() = Some(version),
                None => {
                    tracing::warn!(status = %answer.status(), "gh: no version in the newest release's address")
                }
            }
        }
        Err(e) => tracing::warn!(error = %e, "gh: the newest release could not be read"),
    }
}

/// Answer the wizard's `check_gh`: probe, read the newest version when that is
/// asked for and is what the command is waiting on, tell Lookout, and return
/// the `gh_result` body.
pub async fn check(read_version: bool) -> Value {
    let probed = tokio::task::spawn_blocking(|| {
        let view = probe();
        let version = view
            .state
            .path()
            .and_then(|gh| host_tools::gh_version(Path::new(gh)));
        (view, version)
    });
    let (mut view, version) = probed.await.unwrap_or_else(|_| (stopped(), None));
    if read_version && view.download.is_some() {
        read_newest().await;
        view = GhView::here(view.state);
    }
    ANSWERS.send_replace(Some(view.clone()));
    result_body(&view, version.as_deref(), read_version)
}

/// The `gh_result` body. `versionAsked` tells a missing `gh` with no command
/// apart: GitHub was asked and could not say, or has not been asked yet.
fn result_body(view: &GhView, version: Option<&str>, version_asked: bool) -> Value {
    let mut body = json!(view);
    body["action"] = json!("gh_result");
    body["version"] = json!(version);
    body["versionAsked"] = json!(version_asked);
    body
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mac(homebrew: bool, newest: Option<&str>) -> GhMac<'_> {
        GhMac {
            homebrew,
            arch: "aarch64",
            newest,
            path: None,
        }
    }

    #[test]
    fn the_download_page_stands_in_only_for_a_missing_command() {
        let missing = |homebrew, newest| GhView::of(GhState::Missing, &mac(homebrew, newest));
        assert_eq!(missing(true, None).download, None);
        assert_eq!(missing(false, Some("2.108.0")).download, None);
        let bare = missing(false, None);
        assert_eq!(bare.offer, None);
        assert_eq!(bare.download, Some(host_tools::GH_INSTALL_PAGE));
        // An unknown state offers neither: `gh` is here, and is not missing.
        let unknown = GhView::of(stopped().state, &mac(false, None));
        assert_eq!((unknown.offer, unknown.download), (None, None));
    }

    #[test]
    fn the_answer_wears_the_names_the_deck_reads() {
        let view = GhView::of(
            GhState::SignedOut {
                path: "/Users/a/.local/bin/gh".into(),
                detail: "not logged in".into(),
            },
            &mac(false, None),
        );
        assert_eq!(
            result_body(&view, Some("2.108.0"), false),
            json!({
                "action": "gh_result",
                "state": "signedOut",
                "path": "/Users/a/.local/bin/gh",
                "detail": "not logged in",
                "offer": "/Users/a/.local/bin/gh auth login",
                "download": null,
                "version": "2.108.0",
                "versionAsked": false,
            })
        );
    }
}
