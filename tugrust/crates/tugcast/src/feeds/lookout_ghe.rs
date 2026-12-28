//! Lookout's GitHub Enterprise half: the user's open pull requests on a
//! company's own GitHub server, read through the same `gh` as github.com.
//!
//! **A host is GitHub when `gh` says it is signed in to it**, so Tug keeps no
//! list of company server names. The query and its reading are github.com's
//! ([`super::lookout`]), sent to the host.
//!
//! **No event stream.** GitHub's covers github.com only, so these pull
//! requests are read by the checks timer, Refresh and the wakes.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::Value;

use super::lookout::{
    Forge, HostsRead, LookoutPr, LookoutRepo, graphql_document, hidden_prs, parse_response,
    search_batches,
};
use super::lookout_gitlab::parse_remote;

/// How long one `gh` call may run.
const CALL_TIMEOUT: Duration = Duration::from_secs(30);

/// Group `(project_dir, origin url)` pairs by host into `owner/repo`s. Every
/// host but github.com's own is a candidate; `gh` decides which are GitHub.
pub fn repos_by_host(origins: &[(String, String)]) -> BTreeMap<String, Vec<LookoutRepo>> {
    let mut by_host: BTreeMap<String, BTreeMap<String, Vec<String>>> = BTreeMap::new();
    for (project, url) in origins {
        let Some(remote) = parse_remote(url) else {
            continue;
        };
        // `ssh.github.com` is github.com's own SSH-over-443 name.
        if remote.host.ends_with(".github.com") || remote.path.split('/').count() != 2 {
            continue;
        }
        by_host
            .entry(remote.host)
            .or_default()
            .entry(remote.path)
            .or_default()
            .push(project.clone());
    }
    by_host
        .into_iter()
        .map(|(host, repos)| {
            let repos = repos
                .into_iter()
                .map(|(name_with_owner, mut projects)| {
                    projects.sort();
                    projects.dedup();
                    LookoutRepo {
                        name_with_owner,
                        projects,
                        forge: Forge::GitHub,
                        host: host.clone(),
                    }
                })
                .collect();
            (host, repos)
        })
        .collect()
}

/// Where `gh` stands with one host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostStanding {
    SignedIn,
    /// Not a GitHub `gh` knows.
    Unknown,
    /// A GitHub that cannot be read, with the words to show for it.
    Broken(String),
}

/// Read a `gh auth status --hostname` run.
pub fn host_standing(host: &str, success: bool, output: &str) -> HostStanding {
    if success {
        return HostStanding::SignedIn;
    }
    let login = format!("Run this in a terminal: gh auth login --hostname {host}");
    if output.contains("not logged into any") {
        return if host.contains("github") {
            HostStanding::Broken(format!("gh is not signed in to {host}. {login}"))
        } else {
            HostStanding::Unknown
        };
    }
    let said = output
        .lines()
        .map(str::trim)
        .find(|l| l.contains("Failed") || l.contains("failed"))
        .map(|l| l.trim_start_matches(['X', ' ']))
        .unwrap_or("gh auth status failed");
    HostStanding::Broken(format!("gh cannot sign in to {host}: {said}. {login}"))
}

/// The pull requests a response carries for `repos` on their host.
fn parse_host_response(
    body: &Value,
    repos: &[LookoutRepo],
) -> Result<(Vec<LookoutPr>, i64), String> {
    let (mut prs, _) = parse_response(body, repos)?;
    for pr in &mut prs {
        pr.host = repos.first().map(|r| r.host.clone()).unwrap_or_default();
    }
    Ok((prs, hidden_prs(body)))
}

/// Run `gh`, outside any repository so no checkout's remote picks the host.
async fn run_gh(gh: &Path, args: &[String]) -> Result<std::process::Output, String> {
    let mut cmd = tokio::process::Command::from(tugcore::host_tools::gh_command(gh));
    cmd.args(args)
        .current_dir("/")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    match tokio::time::timeout(CALL_TIMEOUT, cmd.output()).await {
        Err(_) => Err(format!(
            "the server did not answer within {} s",
            CALL_TIMEOUT.as_secs()
        )),
        Ok(Err(e)) => Err(format!("could not run gh: {e}")),
        Ok(Ok(out)) => Ok(out),
    }
}

/// The one query, sent to `host`.
async fn read_host(
    gh: &Path,
    host: &str,
    repos: &[LookoutRepo],
) -> Result<(Vec<LookoutPr>, i64), String> {
    let batches = search_batches(repos);
    let document = graphql_document(&batches, 0);
    let first = send_query(gh, host, repos, &batches, &document).await;
    // Some Enterprise Server releases fail the whole query over one PR's
    // review decision. The rows without it beat no rows.
    match first {
        Err(e) if e.contains("Something went wrong") => {
            tracing::warn!(host, error = %e, "lookout: retrying without reviewDecision");
            let document = without_review_decision(&document);
            send_query(gh, host, repos, &batches, &document).await
        }
        other => other,
    }
}

fn without_review_decision(document: &str) -> String {
    document.replace("reviewDecision ", "")
}

async fn send_query(
    gh: &Path,
    host: &str,
    repos: &[LookoutRepo],
    batches: &[String],
    document: &str,
) -> Result<(Vec<LookoutPr>, i64), String> {
    let mut args: Vec<String> = ["api", "graphql", "--hostname", host, "-f"]
        .map(str::to_string)
        .to_vec();
    args.push(format!("query={document}"));
    for (i, batch) in batches.iter().enumerate() {
        args.push("-f".to_string());
        args.push(format!("s{i}={batch}"));
    }
    let out = run_gh(gh, &args).await?;
    if let Ok(body) = serde_json::from_slice::<Value>(&out.stdout) {
        return parse_host_response(&body, repos);
    }
    Err(String::from_utf8_lossy(&out.stderr)
        .lines()
        .map(str::trim)
        .rfind(|l| !l.is_empty())
        .unwrap_or("gh api graphql failed")
        .to_string())
}

/// The Enterprise reader, remembering the hosts `gh` is signed in to.
#[derive(Default)]
pub struct Enterprise {
    signed_in: Mutex<HashSet<String>>,
}

impl Enterprise {
    async fn standing(&self, gh: &Path, host: &str) -> HostStanding {
        if self.signed_in.lock().contains(host) {
            return HostStanding::SignedIn;
        }
        let args = ["auth", "status", "--hostname", host].map(str::to_string);
        let standing = match run_gh(gh, &args).await {
            Ok(out) => {
                let mut said = String::from_utf8_lossy(&out.stdout).into_owned();
                said.push_str(&String::from_utf8_lossy(&out.stderr));
                host_standing(host, out.status.success(), &said)
            }
            Err(e) => HostStanding::Broken(format!("{host}: {e}")),
        };
        if standing == HostStanding::SignedIn {
            self.signed_in.lock().insert(host.to_string());
        }
        standing
    }

    /// Read every Enterprise project among `origins`.
    pub async fn read(&self, origins: Vec<(String, String)>) -> HostsRead {
        let mut read = HostsRead::default();
        let by_host = repos_by_host(&origins);
        if by_host.is_empty() {
            return read;
        }
        let gh: Option<PathBuf> = tugcore::host_tools::gh_executable();
        for (host, repos) in by_host {
            let Some(gh) = gh.as_deref() else {
                if host.contains("github") {
                    let how = if tugcore::host_tools::has_homebrew() {
                        "Run this in a terminal: brew install gh"
                    } else {
                        "Install it from https://cli.github.com"
                    };
                    read.notices.push(format!(
                        "Lookout reads {host} through gh, which is not installed. {how}"
                    ));
                    read.repos.extend(repos);
                }
                continue;
            };
            match self.standing(gh, &host).await {
                HostStanding::Unknown => {}
                HostStanding::Broken(why) => {
                    read.notices.push(why);
                    read.failed_hosts.insert(host);
                    read.repos.extend(repos);
                }
                HostStanding::SignedIn => {
                    match read_host(gh, &host, &repos).await {
                        Ok((prs, hidden)) => {
                            read.prs.extend(prs);
                            read.hidden += hidden;
                        }
                        Err(why) => {
                            read.notices.push(format!("Couldn't read {host}: {why}"));
                            read.failed_hosts.insert(host.clone());
                            self.signed_in.lock().remove(&host);
                        }
                    }
                    read.repos.extend(repos);
                }
            }
        }
        read
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_owner_and_repo_on_another_host_is_a_candidate() {
        let origins = [
            ("/a", "git@github.acme.test:team/rocket.git"),
            ("/b", "git@github.com:team/rocket.git"),
            ("/c", "ssh://git@ssh.github.com:443/team/rocket.git"),
            ("/d", "git@git.acme.test:group/sub/rocket.git"),
        ]
        .map(|(p, u)| (p.to_string(), u.to_string()));
        let hosts = repos_by_host(&origins);
        assert_eq!(hosts.keys().collect::<Vec<_>>(), ["github.acme.test"]);
        assert_eq!(hosts["github.acme.test"][0].name_with_owner, "team/rocket");
    }

    #[test]
    fn only_a_host_that_is_or_looks_like_github_is_reported() {
        let never = "You are not logged into any accounts on h";
        assert_eq!(
            host_standing("git.acme.test", true, ""),
            HostStanding::SignedIn
        );
        assert_eq!(
            host_standing("bitbucket.org", false, never),
            HostStanding::Unknown
        );
        assert!(matches!(
            host_standing("github.acme.test", false, never),
            HostStanding::Broken(why) if why.contains("--hostname github.acme.test")
        ));
        assert!(matches!(
            host_standing("git.acme.test", false, "git.acme.test\n  X Failed to log in"),
            HostStanding::Broken(why) if why.contains("Failed to log in")
        ));
    }

    #[test]
    fn a_response_from_a_host_names_the_host_on_every_row() {
        let repos = repos_by_host(&[("/a".into(), "git@github.acme.test:team/rocket.git".into())])
            ["github.acme.test"]
            .clone();
        let body = json!({ "data": { "rateLimit": null, "s0": { "issueCount": 1, "nodes": [{
            "number": 5, "title": "t", "state": "OPEN",
            "url": "https://github.acme.test/team/rocket/pull/5",
            "repository": { "nameWithOwner": "team/rocket" }
        }] } } });
        let (prs, hidden) = parse_host_response(&body, &repos).expect("read");
        assert_eq!(hidden, 0);
        assert_eq!(prs[0].host, "github.acme.test");
        assert_eq!(prs[0].forge, Forge::GitHub);
        assert_eq!(prs[0].projects, ["/a"]);
    }
}

#[cfg(test)]
mod retry_tests {
    use super::*;

    #[test]
    fn the_retry_asks_for_everything_but_the_review_decision() {
        let document = graphql_document(&["is:pr".to_string()], 0);
        let retry = without_review_decision(&document);
        assert!(document.contains("reviewDecision"));
        assert!(!retry.contains("reviewDecision"));
        assert!(retry.contains("mergeable updatedAt"));
    }
}
