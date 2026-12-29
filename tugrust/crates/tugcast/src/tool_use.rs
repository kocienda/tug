//! Which code hosts the user uses Tug with: GitHub, GitLab, both or neither.
//!
//! Configure Tug keeps one Bool per optional tool in tugbank under
//! [`TOOLS_DOMAIN`]: `true` is in use, `false` is not, and absent is a
//! question nobody has answered. An absent answer is read from whether setup
//! has finished here: during a first run nothing is assumed, so the host is
//! not in use, and afterwards it is, as it was before the question existed.
//! The deck reads the same keys by the same rule (`tugdeck/src/lib/tool-use.ts`);
//! this module is tugcast's only reader. Codex has an answer there too, which
//! only the deck needs.
//!
//! A change is heard through tugbank's own change signal, never looked for on
//! a timer ([`watch_code_hosts`]).

use std::sync::Arc;

use serde::Serialize;
use tokio::sync::watch;
use tracing::{info, warn};
use tugbank_core::{CallbackHandle, TugbankClient, Value};

/// The tugbank domain holding one Bool per optional tool.
const TOOLS_DOMAIN: &str = "dev.tugapp.tools";
const GITHUB_KEY: &str = "github";
const GITLAB_KEY: &str = "gitlab";

/// Where the end of the first run of setup is recorded.
const SETUP_DOMAIN: &str = "dev.tugapp.app";
const SETUP_SEEN_KEY: &str = "setup-seen";

/// The code hosts in use.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct CodeHosts {
    pub github: bool,
    pub gitlab: bool,
}

impl CodeHosts {
    /// Neither host is in use, so there is nothing to read.
    pub fn none(self) -> bool {
        !self.github && !self.gitlab
    }

    /// The hosts the stored answers name, `setup_seen` standing in for an
    /// answer nobody has given.
    fn from_answers(github: Option<bool>, gitlab: Option<bool>, setup_seen: bool) -> Self {
        Self {
            github: github.unwrap_or(setup_seen),
            gitlab: gitlab.unwrap_or(setup_seen),
        }
    }

    fn read(bank: &TugbankClient) -> Self {
        Self::from_answers(
            stored_bool(bank, TOOLS_DOMAIN, GITHUB_KEY),
            stored_bool(bank, TOOLS_DOMAIN, GITLAB_KEY),
            stored_bool(bank, SETUP_DOMAIN, SETUP_SEEN_KEY).unwrap_or(false),
        )
    }
}

fn stored_bool(bank: &TugbankClient, domain: &str, key: &str) -> Option<bool> {
    match bank.get(domain, key) {
        Ok(Some(Value::Bool(b))) => Some(b),
        Ok(_) => None,
        Err(e) => {
            warn!(domain, key, error = %e, "could not read a tool answer");
            None
        }
    }
}

/// The code hosts in use, now and as the answers change. Only a change of the
/// answer moves the channel, so another key written to either domain wakes
/// nobody. The handle must be held for as long as the observation should last;
/// with no bank there is none, and nothing is in use.
pub fn watch_code_hosts(
    bank: Option<&Arc<TugbankClient>>,
) -> (Option<CallbackHandle>, watch::Receiver<CodeHosts>) {
    let initial = bank.map_or(CodeHosts::from_answers(None, None, false), |bank| {
        CodeHosts::read(bank)
    });
    let (tx, rx) = watch::channel(initial);
    let handle = bank.map(|bank| {
        let reader = Arc::clone(bank);
        bank.on_domain_changed(move |domain, _snapshot| {
            if domain != TOOLS_DOMAIN && domain != SETUP_DOMAIN {
                return;
            }
            let next = CodeHosts::read(&reader);
            tx.send_if_modified(|current| {
                if *current == next {
                    return false;
                }
                info!(
                    github = next.github,
                    gitlab = next.gitlab,
                    "code hosts in use"
                );
                *current = next;
                true
            });
        })
    });
    (handle, rx)
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOTH: CodeHosts = CodeHosts {
        github: true,
        gitlab: true,
    };
    const NEITHER: CodeHosts = CodeHosts {
        github: false,
        gitlab: false,
    };

    #[test]
    fn an_answer_settles_it_and_an_absent_one_follows_the_end_of_setup() {
        assert_eq!(CodeHosts::from_answers(None, None, true), BOTH);
        assert_eq!(CodeHosts::from_answers(None, None, false), NEITHER);
        for seen in [true, false] {
            assert_eq!(
                CodeHosts::from_answers(Some(true), Some(false), seen),
                CodeHosts {
                    github: true,
                    gitlab: false
                }
            );
        }
        assert_eq!(
            CodeHosts::from_answers(Some(false), None, true),
            CodeHosts {
                github: false,
                gitlab: true
            }
        );
    }

    #[test]
    fn a_stored_answer_moves_the_channel_and_an_unrelated_key_does_not() {
        let dir = tempfile::tempdir().expect("tempdir");
        let bank = Arc::new(TugbankClient::open(dir.path().join("bank.db")).expect("open a bank"));
        let write = |domain: &str, key: &str, value: bool| {
            bank.set(domain, key, Value::Bool(value)).expect("set");
            bank.refresh_domain(domain);
        };
        let (_handle, mut rx) = watch_code_hosts(Some(&bank));
        assert_eq!(*rx.borrow_and_update(), NEITHER, "a first run");

        write(SETUP_DOMAIN, SETUP_SEEN_KEY, true);
        assert!(rx.has_changed().expect("open"));
        assert_eq!(*rx.borrow_and_update(), BOTH);

        write(SETUP_DOMAIN, "getting-started-seen", true);
        assert!(!rx.has_changed().expect("open"));

        write(TOOLS_DOMAIN, GITLAB_KEY, false);
        assert!(rx.has_changed().expect("open"));
        assert_eq!(
            *rx.borrow_and_update(),
            CodeHosts {
                github: true,
                gitlab: false
            }
        );
    }
}
