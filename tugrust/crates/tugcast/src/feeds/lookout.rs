//! The Lookout feed: the user's open GitHub pull requests across the repos of
//! the open projects, read through the user's own `gh`.
//!
//! **One read, one snapshot.** Every read is one `gh api graphql` request
//! carrying one `search` per batch of repos, so a read costs one request
//! against the user's rate limit however many projects are open, and it
//! returns everything a row draws: each PR's title, branch, review decision,
//! mergeability, and every check on its head commit. The answer is published
//! as one `LOOKOUT` frame on a snapshot watch, so a deck that connects later is
//! handed the latest reading, and every card, the notifier and the hand-off
//! read that one snapshot rather than asking GitHub anything of their own.
//!
//! **The repo set is the open projects' `origin`.** A project whose `origin`
//! is a github.com remote contributes its `owner/repo`; any other project
//! contributes nothing. Two projects on the same repo (a checkout and its arc
//! worktrees) are one repo, and each PR carries every project directory that
//! names its repo, for the session link and the hand-off that follow.
//!
//! **What causes a read is the user's choice.** This module runs a read when
//! it is asked and coalesces asks that arrive while one is running into a
//! single read after it. The card's first load and its Refresh ask on
//! `LOOKOUT_INPUT` in both modes; beyond those, the update mode the user picks
//! causes reads: in Automatic, GitHub's event stream for each open PR and a
//! 30 s timer that runs only while a PR's checks are running; in Manual,
//! nothing ([`super::lookout_modes`]). Three wakes read as the mode allows
//! ([`run_wakes`]): the open projects changing, a session opening a PR or
//! pushing, and the user taking up a code host or stopping one. After every
//! read the feed brings the listeners and the timer into line with what it
//! just read.
//!
//! **Only the hosts in use are read.** Configure Tug keeps whether the user
//! uses GitHub and GitLab ([`crate::tool_use`]). A host not in use is never
//! asked anything: its command-line tool is not run, its rows and its trouble
//! leave the snapshot, and its listeners end with its rows. `uses` tells the
//! card which are read.
//!
//! **Nothing is dropped silently.** A search returns at most 100 PRs per batch
//! and 100 checks per PR; what lies past either is counted (`prsHidden`,
//! `checksHidden`) and the card says how many it is not showing.
//!
//! **Tug holds no token.** `gh` holds the sign-in; when it is missing or
//! signed out, the snapshot says so with the command that fixes it
//! ([`super::gh_setup::GhView`]) and no read is attempted. What the setup wizard
//! learns of `gh` reaches a card that has stopped for want of it ([`run_gh`]).
//!
//! **A PR is tied to a session by what Tug saw, never by a guess.** The
//! strongest tie is the session whose Bash call ran `gh pr create` and whose
//! result printed the PR's URL, kept in the shell ledger as the call ended
//! ([`created_pr`]). Failing that, the line whose `/push` receipt names the
//! PR's head branch from one of the PR's projects ([`pushed_branch`]). A PR
//! with neither shows no session, and a private session is never shown.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use parking_lot::Mutex;
use serde::Serialize;
use serde_json::Value;
use tokio::sync::{mpsc, watch};
use tracing::{debug, warn};
use tugcast_core::{FeedId, Frame};
use tugcore::host_tools::GhState;

use super::gh_setup::{self, GhView};
use super::lookout_ghe;
use super::lookout_gitlab;
use super::lookout_modes::{
    self, HeadsSeen, ListenerExit, PrPulse, TimerState, UpdateMode, Wake, note_heads,
    plan_listeners, timer_state, wake_reads, watching,
};
use super::workspace_registry::WorkspaceRegistry;
use crate::tool_use::CodeHosts;

/// The public GitHub, the one host with an event stream.
pub const GITHUB_COM: &str = "github.com";

/// What a read of the hosts other than github.com found.
#[derive(Debug, Default)]
pub struct HostsRead {
    /// The projects read, or that would be once their host can be.
    pub repos: Vec<LookoutRepo>,
    pub prs: Vec<LookoutPr>,
    pub hidden: i64,
    /// Why a host could not be read, one line each.
    pub notices: Vec<String>,
    /// Hosts whose read failed, so what was last read there stands.
    pub failed_hosts: HashSet<String>,
}

/// The three readers, each of which replaces only its own rows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Slice {
    DotCom,
    Enterprise,
    GitLab,
}

fn slice_of(forge: Forge, host: &str) -> Slice {
    match forge {
        Forge::GitLab => Slice::GitLab,
        Forge::GitHub if host == GITHUB_COM => Slice::DotCom,
        Forge::GitHub => Slice::Enterprise,
    }
}

/// What one slice's read did to the rows on show.
struct SliceOutcome {
    /// There was something to ask.
    asked: bool,
    /// Old rows stand because the read failed.
    stale: bool,
}

impl SliceOutcome {
    /// A slice whose host is not in use: nothing asked, nothing kept.
    const NOT_IN_USE: Self = Self {
        asked: false,
        stale: false,
    };
}

/// Which service a repo or a request lives on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Forge {
    GitHub,
    GitLab,
}

/// How long one `gh api graphql` read may run. A healthy one answers in about
/// a second; this bounds a network that never answers, so a read that hangs
/// becomes an error on the card rather than a spinner that never stops.
const READ_TIMEOUT: Duration = Duration::from_secs(30);

/// How long reading one project's `origin` may run.
const REMOTE_TIMEOUT: Duration = Duration::from_secs(5);

/// The longest search string one `search` field is given. GitHub refuses a
/// search query longer than 256 characters, so the repo set is split into
/// batches that each fit, and each batch is one aliased `search` in the same
/// request.
const SEARCH_QUERY_LIMIT: usize = 256;

/// The qualifiers every batch's search carries ahead of its `repo:` terms.
const SEARCH_PREFIX: &str = "is:pr is:open author:@me archived:false";

/// The most PRs one batch's search returns. GitHub's ceiling for `first`.
const SEARCH_FIRST: u32 = 100;

/// One repo the open projects name, with the project directories that name it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookoutRepo {
    /// `owner/repo`, as GitHub spells it in `nameWithOwner`. On GitLab, the
    /// full `group/subgroup/project` path.
    pub name_with_owner: String,
    /// Every open project whose `origin` is this repo, sorted.
    pub projects: Vec<String>,
    pub forge: Forge,
    /// The server's hostname.
    pub host: String,
}

/// How a check stands, read from a check run's status and conclusion or a
/// commit status's state.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CheckOutcome {
    Pending,
    Passed,
    Failed,
    Cancelled,
    Skipped,
    Neutral,
}

/// One check on a PR's head commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookoutCheck {
    /// The check run's name, or a commit status's context.
    pub name: String,
    /// The workflow a check run belongs to, when it is an Actions run.
    pub workflow: Option<String>,
    pub outcome: CheckOutcome,
    /// The check run's id, which is the job id `gh run view --job` takes.
    /// `None` for a commit status, which has no job.
    pub job_id: Option<i64>,
    /// The workflow run the job belongs to, when it is an Actions run.
    pub run_id: Option<i64>,
    /// Where the check's own page is.
    pub url: Option<String>,
    /// Why it failed, in the service's words, when there is no job log to say:
    /// a GitLab pipeline that failed before making a job.
    pub reason: Option<String>,
}

/// One open pull request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookoutPr {
    pub forge: Forge,
    /// The server's hostname.
    pub host: String,
    /// `owner/repo`.
    pub repo: String,
    pub number: i64,
    pub title: String,
    pub url: String,
    pub is_draft: bool,
    pub head_ref: String,
    pub head_oid: String,
    pub base_ref: String,
    /// GitHub's `mergeable`: `MERGEABLE`, `CONFLICTING` or `UNKNOWN`.
    pub mergeable: String,
    /// GitHub's `reviewDecision`: `APPROVED`, `CHANGES_REQUESTED`,
    /// `REVIEW_REQUIRED`, or `None` when the repo requires no review.
    pub review_decision: Option<String>,
    pub updated_at: String,
    /// The roll-up of every check on the head commit, as GitHub states it
    /// (`SUCCESS`, `FAILURE`, `PENDING`, `ERROR`, `EXPECTED`), or `None` when
    /// the head commit has no checks.
    pub checks_state: Option<String>,
    pub checks: Vec<LookoutCheck>,
    /// Checks on the head commit past the 100 a read carries, which the row
    /// counts rather than shows.
    pub checks_hidden: i64,
    /// The open projects whose `origin` is this PR's repo.
    pub projects: Vec<String>,
    /// The session this PR is tied to, or `None` when nothing Tug saw ties it.
    pub session: Option<LookoutSession>,
}

/// Which fact tied a PR to its session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LinkVia {
    /// The session's Bash call ran `gh pr create` and printed the PR's URL.
    Created,
    /// The line's `/push` receipt named the PR's head branch.
    Pushed,
}

/// The session a PR is tied to, as a row names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookoutSession {
    /// The segment that did the act; the line's live head may be newer.
    pub session_id: String,
    pub line_id: String,
    /// The line's callsign, when the ledger knows the line.
    pub callsign: Option<String>,
    /// The line's name, when it has one.
    pub name: Option<String>,
    pub via: LinkVia,
}

/// The rate-limit reading the last read reported.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimit {
    pub cost: i64,
    pub remaining: i64,
}

/// One `LOOKOUT` frame.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookoutSnapshot {
    /// A read is running now.
    pub reading: bool,
    /// When the last read finished, in milliseconds since the epoch, or
    /// `None` before the first. A read that failed still sets it: it says
    /// when Lookout last asked, and `error` says what came back.
    pub read_at_ms: Option<i64>,
    /// When the PRs on show were read, or `None` while there are none from
    /// a good read. A failed read keeps the last PRs and this time with
    /// them, so the card can say how old what it shows is.
    pub prs_read_at_ms: Option<i64>,
    /// `None` until the first read probes `gh`.
    pub gh: Option<GhView>,
    pub repos: Vec<LookoutRepo>,
    pub prs: Vec<LookoutPr>,
    /// Open PRs the search matched past the 100 per batch it returns.
    pub prs_hidden: i64,
    /// Why the last read failed, in the words that came back.
    pub error: Option<String>,
    /// Why a GitLab host could not be read, one line each.
    pub notices: Vec<String>,
    /// Each slice's own notices and hidden count, which `notices` and
    /// `prs_hidden` add up.
    #[serde(skip)]
    slice_notices: [Vec<String>; 3],
    #[serde(skip)]
    slice_hidden: [i64; 3],
    pub rate_limit: Option<RateLimit>,
    /// How reads are caused.
    pub mode: UpdateMode,
    /// How the checks timer stands in Automatic: running while checks run,
    /// idle while none do, stopped past its horizon until Refresh. `None` in
    /// Manual.
    pub timer: Option<TimerState>,
    /// Why GitHub's event stream is off in Automatic, in GitHub's words: the
    /// account cannot listen, so the timer runs alone until Refresh or a mode
    /// pick tries again. `None` while it listens, and in Manual.
    pub events_off: Option<String>,
    /// The code hosts in use, which are the ones read.
    pub uses: CodeHosts,
}

impl LookoutSnapshot {
    fn unread(mode: UpdateMode, uses: CodeHosts) -> Self {
        Self {
            mode,
            uses,
            timer: None,
            events_off: None,
            reading: false,
            read_at_ms: None,
            prs_read_at_ms: None,
            gh: None,
            repos: Vec::new(),
            prs: Vec::new(),
            prs_hidden: 0,
            error: None,
            notices: Vec::new(),
            slice_notices: Default::default(),
            slice_hidden: [0; 3],
            rate_limit: None,
        }
    }

    /// Put `prs` and `repos` in place of the slice's own, keeping the old PRs
    /// `keep` names that the new ones do not replace. Says whether any stayed.
    fn put(
        &mut self,
        slice: Slice,
        repos: Vec<LookoutRepo>,
        prs: Vec<LookoutPr>,
        keep: impl Fn(&LookoutPr) -> bool,
    ) -> bool {
        let mut kept = false;
        self.prs.retain(|old| {
            if slice_of(old.forge, &old.host) != slice {
                return true;
            }
            let stays = keep(old) && !prs.iter().any(|new| new.url == old.url);
            kept |= stays;
            stays
        });
        self.prs.extend(prs);
        // Newest activity first, the order a reader scans for what moved.
        self.prs.sort_by(|a, b| {
            b.updated_at
                .cmp(&a.updated_at)
                .then_with(|| a.repo.cmp(&b.repo))
                .then_with(|| b.number.cmp(&a.number))
        });
        self.repos.retain(|r| slice_of(r.forge, &r.host) != slice);
        self.repos.extend(repos);
        self.repos.sort_by_key(|r| slice_of(r.forge, &r.host) as u8);
        kept
    }

    fn count(&mut self, slice: Slice, notices: Vec<String>, hidden: i64) {
        self.slice_notices[slice as usize] = notices;
        self.slice_hidden[slice as usize] = hidden;
        self.notices = self.slice_notices.concat();
        self.prs_hidden = self.slice_hidden.iter().sum();
    }

    /// Take the hosts in use, and drop everything held of one that is not:
    /// its rows, its counts and notices, and for GitHub what is known of `gh`
    /// and what its last read said. With neither there is no reading at all,
    /// so the card has no time to show for one.
    fn take_uses(&mut self, uses: CodeHosts) {
        self.uses = uses;
        let mut off = Vec::new();
        if !uses.github {
            off.extend([Slice::DotCom, Slice::Enterprise]);
            self.gh = None;
            self.error = None;
            self.rate_limit = None;
            self.events_off = None;
        }
        if !uses.gitlab {
            off.push(Slice::GitLab);
        }
        for slice in off {
            self.put(slice, Vec::new(), Vec::new(), |_| false);
            self.count(slice, Vec::new(), 0);
        }
        if uses.none() {
            self.read_at_ms = None;
            self.prs_read_at_ms = None;
        }
    }

    fn frame(&self) -> Frame {
        let bytes = serde_json::to_vec(self).unwrap_or_else(|e| {
            warn!(error = %e, "lookout: failed to serialize snapshot");
            b"{}".to_vec()
        });
        Frame::new(FeedId::LOOKOUT, bytes)
    }
}

/// The `owner/repo` of a github.com remote URL, or `None` for any other host.
///
/// Reads every spelling git accepts for GitHub: `git@github.com:o/r.git`,
/// `ssh://git@github.com/o/r.git`, `https://github.com/o/r(.git)`, with or
/// without a user, a port, or a trailing slash.
pub fn parse_github_remote(url: &str) -> Option<String> {
    let url = url.trim();
    let rest = if let Some((_, after)) = url.split_once("://") {
        // scheme://[user@]host[:port]/path
        let (authority, path) = after.split_once('/')?;
        let host = authority.rsplit('@').next()?;
        let host = host.split(':').next()?;
        if !host.eq_ignore_ascii_case("github.com") {
            return None;
        }
        path
    } else {
        // scp-like: [user@]host:path
        let (authority, path) = url.split_once(':')?;
        let host = authority.rsplit('@').next()?;
        if !host.eq_ignore_ascii_case("github.com") {
            return None;
        }
        path
    };
    let path = rest.trim_start_matches('/').trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let mut parts = path.split('/');
    let owner = parts.next().filter(|s| !s.is_empty())?;
    let repo = parts.next().filter(|s| !s.is_empty())?;
    if parts.next().is_some() {
        return None;
    }
    Some(format!("{owner}/{repo}"))
}

/// Group `(project_dir, origin url)` pairs into the repo set, dropping every
/// project whose origin is not on github.com. Sorted by repo, and each repo's
/// projects sorted, so a reading that did not change publishes the same bytes.
pub fn repo_set(origins: &[(String, String)]) -> Vec<LookoutRepo> {
    let mut by_repo: std::collections::BTreeMap<String, Vec<String>> = Default::default();
    for (project, url) in origins {
        if let Some(repo) = parse_github_remote(url) {
            by_repo.entry(repo).or_default().push(project.clone());
        }
    }
    by_repo
        .into_iter()
        .map(|(name_with_owner, mut projects)| {
            projects.sort();
            projects.dedup();
            LookoutRepo {
                name_with_owner,
                projects,
                forge: Forge::GitHub,
                host: "github.com".to_string(),
            }
        })
        .collect()
}

/// The search strings for a repo set: [`SEARCH_PREFIX`] followed by as many
/// `repo:` terms as fit under [`SEARCH_QUERY_LIMIT`], as many strings as the
/// set needs. A repo whose own term cannot fit is never split across two.
pub fn search_batches(repos: &[LookoutRepo]) -> Vec<String> {
    let mut batches = Vec::new();
    let mut current = String::from(SEARCH_PREFIX);
    let mut terms = 0;
    for repo in repos {
        let term = format!(" repo:{}", repo.name_with_owner);
        if terms > 0 && current.len() + term.len() > SEARCH_QUERY_LIMIT {
            batches.push(std::mem::replace(&mut current, String::from(SEARCH_PREFIX)));
            terms = 0;
        }
        current.push_str(&term);
        terms += 1;
    }
    if terms > 0 {
        batches.push(current);
    }
    batches
}

/// The fields every PR is read with, from a search or by its number.
const PR_BODY: &str = "number title url state isDraft \
    headRefName headRefOid baseRefName mergeable reviewDecision updatedAt \
    repository { nameWithOwner } \
    commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 100) { totalCount nodes { \
    __typename \
    ... on CheckRun { databaseId name status conclusion detailsUrl \
      checkSuite { workflowRun { databaseId workflow { name } } } } \
    ... on StatusContext { context state targetUrl } \
    } } } } } }";

/// How long after a session opens a PR each read also asks for it by number.
/// GitHub's search is eventually consistent, so a read the moment a PR opens
/// may not find it; asking by number does not wait on the index. A day is
/// far past any lag the index has, so a PR older than that is found by search.
pub const LINK_LOOKUP_HORIZON_MS: i64 = 24 * 60 * 60 * 1000;

/// The most PRs one read asks for by number because a session opened them.
const LINK_LOOKUPS: usize = 20;

/// The most PRs one read asks for by number in all: those sessions opened,
/// then those the card shows. The listeners cover at most
/// [`lookout_modes::LISTENER_CAP`], so every PR an event can name fits.
const DIRECT_ASKS: usize = 50;

/// What a read asks for by number: the PRs sessions opened recently
/// (`recent`), which search may not have indexed yet, then every PR the card
/// shows (`shown`), most recently active first, which search may still list
/// after it closed. GitHub's search is eventually consistent both ways, and a
/// PR read by number is read from the PR itself, so the by-number answer is
/// what a read believes ([`parse_response`]). Only PRs in `repos` are asked,
/// each once, at most [`DIRECT_ASKS`].
pub fn direct_asks(
    recent: &[(String, i64)],
    shown: &[(String, i64)],
    repos: &[LookoutRepo],
) -> Vec<(String, i64)> {
    let mut asks: Vec<(String, i64)> = Vec::new();
    for (repo, number) in recent.iter().chain(shown) {
        let read = repos
            .iter()
            .any(|r| r.name_with_owner.eq_ignore_ascii_case(repo));
        let asked = asks
            .iter()
            .any(|(r, n)| r.eq_ignore_ascii_case(repo) && n == number);
        if read && !asked && asks.len() < DIRECT_ASKS {
            asks.push((repo.clone(), *number));
        }
    }
    asks
}

/// The PRs a read asks for by number, `(owner/repo, number)`: those sessions
/// opened within [`LINK_LOOKUP_HORIZON_MS`] of `now_ms` in a repo the read
/// searches, newest first, at most [`LINK_LOOKUPS`].
pub fn recent_links(
    links: &[crate::shell_ledger::PrLinkRow],
    repos: &[LookoutRepo],
    now_ms: i64,
) -> Vec<(String, i64)> {
    let mut recent: Vec<&crate::shell_ledger::PrLinkRow> = links
        .iter()
        .filter(|l| now_ms - l.created_at_ms <= LINK_LOOKUP_HORIZON_MS)
        // Only github.com is asked by number.
        .filter(|l| l.url.starts_with("https://github.com/"))
        .filter(|l| {
            repos
                .iter()
                .any(|r| r.name_with_owner.eq_ignore_ascii_case(&l.repo))
        })
        .collect();
    recent.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
    recent
        .into_iter()
        .take(LINK_LOOKUPS)
        .map(|l| (l.repo.clone(), l.number))
        .collect()
}

/// The one GraphQL document for `batches` and the PRs asked for by number
/// (`direct`): an aliased `search` per batch, `s0`, `s1`, …, each taking its
/// string from the variable of the same name, and a `pullRequest` per direct
/// PR, `p0`, `p1`, …, taking its owner, name and number from `o`, `n` and `k`.
pub fn graphql_document(batches: &[String], direct: usize) -> String {
    let mut vars: Vec<String> = (0..batches.len())
        .map(|i| format!("$s{i}: String!"))
        .collect();
    let mut fields: Vec<String> = (0..batches.len())
        .map(|i| {
            format!(
                "s{i}: search(query: $s{i}, type: ISSUE, first: {SEARCH_FIRST}) \
                 {{ issueCount nodes {{ ... on PullRequest {{ {PR_BODY} }} }} }}"
            )
        })
        .collect();
    for i in 0..direct {
        vars.push(format!("$o{i}: String!, $n{i}: String!, $k{i}: Int!"));
        fields.push(format!(
            "p{i}: repository(owner: $o{i}, name: $n{i}) {{ pullRequest(number: $k{i}) {{ {PR_BODY} }} }}"
        ));
    }
    format!(
        "query Lookout({}) {{ rateLimit {{ cost remaining }} {} }}",
        vars.join(", "),
        fields.join(" ")
    )
}

/// Read a check run's status and conclusion, or a commit status's state, into
/// an outcome. A check run that has not completed is pending whatever its
/// conclusion field says.
fn check_outcome(node: &Value) -> CheckOutcome {
    if node["__typename"] == "StatusContext" {
        return match node["state"].as_str().unwrap_or("") {
            "SUCCESS" => CheckOutcome::Passed,
            "FAILURE" | "ERROR" => CheckOutcome::Failed,
            _ => CheckOutcome::Pending,
        };
    }
    if node["status"].as_str() != Some("COMPLETED") {
        return CheckOutcome::Pending;
    }
    match node["conclusion"].as_str().unwrap_or("") {
        "SUCCESS" => CheckOutcome::Passed,
        "FAILURE" | "TIMED_OUT" | "STARTUP_FAILURE" | "ACTION_REQUIRED" => CheckOutcome::Failed,
        "CANCELLED" => CheckOutcome::Cancelled,
        "SKIPPED" => CheckOutcome::Skipped,
        _ => CheckOutcome::Neutral,
    }
}

fn check_of(node: &Value) -> Option<LookoutCheck> {
    let outcome = check_outcome(node);
    match node["__typename"].as_str()? {
        "CheckRun" => Some(LookoutCheck {
            name: node["name"].as_str()?.to_string(),
            workflow: node["checkSuite"]["workflowRun"]["workflow"]["name"]
                .as_str()
                .map(str::to_string),
            outcome,
            job_id: node["databaseId"].as_i64(),
            run_id: node["checkSuite"]["workflowRun"]["databaseId"].as_i64(),
            url: node["detailsUrl"].as_str().map(str::to_string),
            reason: None,
        }),
        "StatusContext" => Some(LookoutCheck {
            name: node["context"].as_str()?.to_string(),
            workflow: None,
            outcome,
            job_id: None,
            run_id: None,
            url: node["targetUrl"].as_str().map(str::to_string),
            reason: None,
        }),
        _ => None,
    }
}

fn pr_of(node: &Value, repos: &[LookoutRepo]) -> Option<LookoutPr> {
    // A search hit that is not a pull request comes back as `{}`.
    let number = node["number"].as_i64()?;
    let repo = node["repository"]["nameWithOwner"].as_str()?.to_string();
    let rollup = &node["commits"]["nodes"][0]["commit"]["statusCheckRollup"];
    let nodes = rollup["contexts"]["nodes"].as_array();
    let checks = nodes
        .map(|nodes| nodes.iter().filter_map(check_of).collect())
        .unwrap_or_default();
    let carried = nodes.map_or(0, |n| n.len() as i64);
    let checks_hidden = (rollup["contexts"]["totalCount"].as_i64().unwrap_or(0) - carried).max(0);
    let projects = repos
        .iter()
        .find(|r| r.name_with_owner.eq_ignore_ascii_case(&repo))
        .map(|r| r.projects.clone())
        .unwrap_or_default();
    let text = |key: &str| node[key].as_str().unwrap_or_default().to_string();
    Some(LookoutPr {
        forge: Forge::GitHub,
        host: GITHUB_COM.to_string(),
        number,
        title: text("title"),
        url: text("url"),
        is_draft: node["isDraft"].as_bool().unwrap_or(false),
        head_ref: text("headRefName"),
        head_oid: text("headRefOid"),
        base_ref: text("baseRefName"),
        mergeable: node["mergeable"].as_str().unwrap_or("UNKNOWN").to_string(),
        review_decision: node["reviewDecision"].as_str().map(str::to_string),
        updated_at: text("updatedAt"),
        checks_state: rollup["state"].as_str().map(str::to_string),
        checks,
        checks_hidden,
        projects,
        repo,
        session: None,
    })
}

/// Map a `gh api graphql` response to the PRs it carries and the rate-limit
/// reading. A response with `errors` and no `data` is a failed read, in
/// GitHub's own words; one with both keeps what it could read, since a repo
/// the user cannot see must not hide the PRs in every other.
pub fn parse_response(
    body: &Value,
    repos: &[LookoutRepo],
) -> Result<(Vec<LookoutPr>, Option<RateLimit>), String> {
    let data = &body["data"];
    if data.is_null() {
        let message = body["errors"]
            .as_array()
            .and_then(|errors| errors.first())
            .and_then(|e| e["message"].as_str())
            .unwrap_or("GitHub returned no data")
            .to_string();
        return Err(message);
    }
    let mut prs = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let mut aliases: Vec<&String> = data
        .as_object()
        .map(|o| o.keys().filter(|k| k.starts_with('s')).collect())
        .unwrap_or_default();
    aliases.sort();
    for alias in aliases {
        for node in data[alias]["nodes"].as_array().into_iter().flatten() {
            if let Some(pr) = pr_of(node, repos)
                && seen.insert((pr.repo.clone(), pr.number))
            {
                prs.push(pr);
            }
        }
    }
    // A PR asked for by number is read from the PR itself, so its answer
    // stands over search's either way: an open one search has not indexed
    // yet counts, and one that closed or merged is gone even while search
    // still lists it, which is the moment just after an event says so.
    let mut direct: Vec<&String> = data
        .as_object()
        .map(|o| o.keys().filter(|k| k.starts_with('p')).collect())
        .unwrap_or_default();
    direct.sort();
    let mut done = std::collections::HashSet::new();
    for alias in direct {
        let node = &data[alias]["pullRequest"];
        let Some(pr) = pr_of(node, repos) else {
            continue;
        };
        if node["state"] != "OPEN" {
            done.insert((pr.repo.to_lowercase(), pr.number));
        } else if seen.insert((pr.repo.clone(), pr.number)) {
            prs.push(pr);
        }
    }
    prs.retain(|p| !done.contains(&(p.repo.to_lowercase(), p.number)));
    // Newest activity first, the order a reader scans for what moved.
    prs.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.repo.cmp(&b.repo))
            .then_with(|| b.number.cmp(&a.number))
    });
    let rate_limit = data["rateLimit"]["cost"]
        .as_i64()
        .zip(data["rateLimit"]["remaining"].as_i64())
        .map(|(cost, remaining)| RateLimit { cost, remaining });
    Ok((prs, rate_limit))
}

/// How many open PRs the searches in `body` matched past those they returned:
/// each batch returns at most [`SEARCH_FIRST`], and says how many it matched.
pub fn hidden_prs(body: &Value) -> i64 {
    let Some(data) = body["data"].as_object() else {
        return 0;
    };
    data.iter()
        .filter(|(alias, _)| alias.starts_with('s'))
        .map(|(_, search)| {
            let returned = search["nodes"].as_array().map_or(0, |n| n.len() as i64);
            (search["issueCount"].as_i64().unwrap_or(0) - returned).max(0)
        })
        .sum()
}

// ── The session link ───────────────────────────────────────────────────────

/// Whether `command` runs `gh pr create`: the three words in order, with `gh`
/// spelled bare or as a path, anywhere in a compound line.
fn runs_gh_pr_create(command: &str) -> bool {
    command_words(command)
        .windows(3)
        .any(|w| (w[0] == "gh" || w[0].ends_with("/gh")) && w[1] == "pr" && w[2] == "create")
}

/// Whether `command` runs `glab mr create` (or `new`), or a `git push` that
/// asks GitLab to open the merge request.
fn runs_mr_create(command: &str) -> bool {
    let words = command_words(command);
    words.windows(3).any(|w| {
        (w[0] == "glab" || w[0].ends_with("/glab"))
            && w[1] == "mr"
            && matches!(w[2], "create" | "new")
    }) || (runs_git_push(command) && command.contains("merge_request.create"))
}

/// Whether `command` runs `git push`: the two words in order, with `git`
/// spelled bare or as a path, anywhere in a compound line. A push may start
/// a PR's checks, which is what wakes the timer.
pub fn runs_git_push(command: &str) -> bool {
    command_words(command)
        .windows(2)
        .any(|w| (w[0] == "git" || w[0].ends_with("/git")) && w[1] == "push")
}

/// The words of a shell line, split at whitespace and the shell's operators.
fn command_words(command: &str) -> Vec<&str> {
    command
        .split(|c: char| c.is_whitespace() || matches!(c, ';' | '&' | '|' | '(' | ')'))
        .filter(|w| !w.is_empty())
        .collect()
}

/// The `owner/repo` and number of a `https://<host>/<owner>/<repo>/pull/<n>`
/// URL at the start of `text`, and the URL itself. The host may be a GitHub
/// Enterprise server.
fn pull_url_at(text: &str) -> Option<(String, i64, String)> {
    let (host, rest) = text.strip_prefix("https://")?.split_once('/')?;
    if host.contains(char::is_whitespace) {
        return None;
    }
    let mut parts = rest.splitn(4, '/');
    let owner = parts.next().filter(|s| !s.is_empty())?;
    let repo = parts.next().filter(|s| !s.is_empty())?;
    if parts.next()? != "pull" {
        return None;
    }
    let digits: String = parts
        .next()?
        .chars()
        .take_while(char::is_ascii_digit)
        .collect();
    let number = digits.parse::<i64>().ok()?;
    let repo_name = format!("{owner}/{repo}");
    let url = format!("https://{host}/{repo_name}/pull/{number}");
    Some((repo_name, number, url))
}

/// Whether `command` is one [`note_session_command`] answers: a `gh pr
/// create` or a `git push`. Cheap, so a caller asks it before spending a
/// task on the answer.
pub fn concerns_lookout(command: &str) -> bool {
    runs_gh_pr_create(command) || runs_mr_create(command) || runs_git_push(command)
}

/// Answer a command a session ran, from Claude's Bash or the card's own
/// shell, the one place both meet. A `gh pr create` that printed its PR's URL
/// keeps the tie between that PR and the session, the strongest fact the
/// card links a PR by, unless the session is private; it and a `git push` each
/// wake the card to read, since GitHub's event stream listens only to PRs
/// already known and cannot say a new one opened. Telemetry-grade: a failed
/// write is logged and touches nothing else. Runs off the runtime.
pub fn note_session_command(
    shell: &crate::shell_ledger::ShellLedger,
    sessions: Option<&crate::session_ledger::SessionLedger>,
    command: &str,
    output: &str,
    session_id: &str,
    project_dir: &str,
) {
    if let Some((repo, number, url)) = created_pr(command, output) {
        let private = sessions.is_some_and(|s| s.is_session_private(session_id).unwrap_or(true));
        if !private {
            let line_id = sessions
                .and_then(|s| s.line_of(session_id))
                .unwrap_or_else(|| session_id.to_string());
            let link = crate::shell_ledger::PrLinkRow {
                url,
                repo,
                number,
                tug_session_id: session_id.to_string(),
                line_id,
                project_dir: project_dir.to_string(),
                created_at_ms: crate::session_ledger::now_millis(),
            };
            if let Err(e) = shell.record_pr_link(&link) {
                warn!(error = %e, url = %link.url, "failed to keep a PR's session link");
            }
        }
        // A link kept for the first time wakes the card by itself; a private
        // session's PR, or one already linked, still has to be read.
        shell.note_activity();
    } else if runs_git_push(command) {
        shell.note_activity();
    }
}

/// The PR a Bash call opened: its `owner/repo`, number and URL, when the
/// command ran `gh pr create` and its output printed a PR URL. `gh` prints the
/// new PR's URL as its last line, so the last URL in the output is the one.
pub fn created_pr(command: &str, output: &str) -> Option<(String, i64, String)> {
    if runs_gh_pr_create(command) {
        return output
            .match_indices("https://")
            .filter_map(|(at, _)| pull_url_at(&output[at..]))
            .last();
    }
    if runs_mr_create(command) {
        return output
            .match_indices("https://")
            .filter_map(|(at, _)| lookout_gitlab::merge_request_url_at(&output[at..]))
            .last();
    }
    None
}

/// The branch a `/push` receipt names: its first line reads
/// `pushed <branch> → <upstream> · …`.
pub fn pushed_branch(receipt: &str) -> Option<&str> {
    let first = receipt.lines().next()?;
    let rest = first.strip_prefix("pushed ")?;
    let branch = rest.split(" → ").next()?.trim();
    (!branch.is_empty()).then_some(branch)
}

/// What a row names a session by: its line's callsign and its line's name.
pub type SessionNames = (Option<String>, Option<String>);

/// Tie each PR to its session by the two facts, strongest first.
///
/// `describe` names a session for a row — its callsign and its name — and
/// answers `None` for a private session, which is never shown, so the next
/// fact is tried instead. `pushes` is newest first, so the latest line to push
/// a branch is the one a PR on it is tied to.
pub fn link_sessions(
    prs: &mut [LookoutPr],
    links: &[crate::shell_ledger::PrLinkRow],
    pushes: &[crate::shell_ledger::PushReceiptRow],
    describe: &dyn Fn(&str, &str) -> Option<SessionNames>,
) {
    for pr in prs.iter_mut() {
        let created = links
            .iter()
            // By URL: two servers may hold the same path and number.
            .filter(|l| l.url.eq_ignore_ascii_case(&pr.url))
            .find_map(|l| {
                describe(&l.tug_session_id, &l.line_id).map(|(callsign, name)| LookoutSession {
                    session_id: l.tug_session_id.clone(),
                    line_id: l.line_id.clone(),
                    callsign,
                    name,
                    via: LinkVia::Created,
                })
            });
        let session = created.or_else(|| {
            if pr.head_ref.is_empty() {
                return None;
            }
            pushes
                .iter()
                .filter(|p| pr.projects.iter().any(|dir| dir == &p.cwd))
                .filter(|p| pushed_branch(&p.output) == Some(pr.head_ref.as_str()))
                .find_map(|p| {
                    describe(&p.tug_session_id, &p.line_id).map(|(callsign, name)| LookoutSession {
                        session_id: p.tug_session_id.clone(),
                        line_id: p.line_id.clone(),
                        callsign,
                        name,
                        via: LinkVia::Pushed,
                    })
                })
        });
        pr.session = session;
    }
}

/// Keep the `/push` receipts made from one of `dirs`, each wearing the
/// spelling `dirs` gives its project. A receipt keeps the directory the
/// request named, and the registry keeps the one its project was first opened
/// under; the two may be different spellings of one directory, so they are
/// compared through `canon`, the canonicalization gateway in the product
/// ([L29]), never as raw strings. Order is kept.
pub fn pushes_in(
    dirs: &[String],
    rows: Vec<crate::shell_ledger::PushReceiptRow>,
    canon: impl Fn(&str) -> String,
) -> Vec<crate::shell_ledger::PushReceiptRow> {
    let keyed: Vec<(String, &String)> = dirs.iter().map(|d| (canon(d), d)).collect();
    rows.into_iter()
        .filter_map(|mut row| {
            let key = canon(&row.cwd);
            let (_, dir) = keyed.iter().find(|(k, _)| *k == key)?;
            row.cwd = (*dir).clone();
            Some(row)
        })
        .collect()
}

/// The ledgers a read ties PRs to sessions from.
pub struct SessionLinks {
    pub shell: Arc<crate::shell_ledger::ShellLedger>,
    pub sessions: Arc<crate::session_ledger::SessionLedger>,
}

impl SessionLinks {
    /// The PRs sessions opened recently in `repos`, which a read asks for by
    /// number ([`recent_links`]). A ledger that cannot answer names none.
    async fn recent(self: &Arc<Self>, repos: &[LookoutRepo]) -> Vec<(String, i64)> {
        let links = Arc::clone(self);
        let repos = repos.to_vec();
        crate::ledger_handle::offload(move || {
            let rows = links.shell.pr_links().unwrap_or_else(|e| {
                warn!(error = %e, "lookout: could not read PR links");
                Vec::new()
            });
            recent_links(&rows, &repos, now_ms())
        })
        .await
    }

    /// Tie `prs` to their sessions, off the runtime: every read here is a
    /// ledger query. A ledger that cannot answer leaves the PRs untied.
    async fn apply(self: &Arc<Self>, prs: Vec<LookoutPr>) -> Vec<LookoutPr> {
        let links = Arc::clone(self);
        crate::ledger_handle::offload(move || {
            let mut prs = prs;
            let pr_links = links.shell.pr_links().unwrap_or_else(|e| {
                warn!(error = %e, "lookout: could not read PR links");
                Vec::new()
            });
            let mut dirs: Vec<String> = prs.iter().flat_map(|p| p.projects.clone()).collect();
            dirs.sort();
            dirs.dedup();
            let pushes = links.shell.push_receipts().unwrap_or_else(|e| {
                warn!(error = %e, "lookout: could not read push receipts");
                Vec::new()
            });
            let pushes = pushes_in(&dirs, pushes, |dir| {
                crate::path_resolver::CanonicalPath::from_raw(Path::new(dir))
                    .as_str()
                    .to_string()
            });
            let describe = |session_id: &str, line_id: &str| {
                if links
                    .sessions
                    .is_session_private(session_id)
                    .unwrap_or(true)
                {
                    return None;
                }
                let line = links.sessions.get_line(line_id).ok().flatten();
                Some((
                    line.as_ref().map(|l| l.tag.clone()),
                    line.and_then(|l| l.name),
                ))
            };
            link_sessions(&mut prs, &pr_links, &pushes, &describe);
            prs
        })
        .await
    }
}

/// Read `project_dir`'s `origin` URL, or `None` when it has none.
async fn origin_url(project_dir: &Path) -> Option<String> {
    let mut cmd = tokio::process::Command::from(tugcore::git_command());
    cmd.arg("-C")
        .arg(project_dir)
        .args(["remote", "get-url", "origin"])
        .kill_on_drop(true);
    let out = tokio::time::timeout(REMOTE_TIMEOUT, cmd.output())
        .await
        .ok()?
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let url = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!url.is_empty()).then_some(url)
}

/// Run the one query through `gh`, returning the parsed response.
async fn run_query(
    gh: &Path,
    batches: &[String],
    direct: &[(String, i64)],
) -> Result<Value, String> {
    let mut cmd = tokio::process::Command::from(tugcore::host_tools::gh_command(gh));
    cmd.args(["api", "graphql", "-f"])
        .arg(format!("query={}", graphql_document(batches, direct.len())));
    for (i, batch) in batches.iter().enumerate() {
        cmd.arg("-f").arg(format!("s{i}={batch}"));
    }
    for (i, (repo, number)) in direct.iter().enumerate() {
        let (owner, name) = repo.split_once('/').unwrap_or((repo, ""));
        cmd.arg("-f").arg(format!("o{i}={owner}"));
        cmd.arg("-f").arg(format!("n{i}={name}"));
        cmd.arg("-F").arg(format!("k{i}={number}"));
    }
    cmd.kill_on_drop(true);
    let out = match tokio::time::timeout(READ_TIMEOUT, cmd.output()).await {
        Err(_) => {
            return Err(format!(
                "GitHub did not answer within {} s",
                READ_TIMEOUT.as_secs()
            ));
        }
        Ok(Err(e)) => return Err(format!("could not run gh: {e}")),
        Ok(Ok(out)) => out,
    };
    // `gh api` prints the response body on stdout even when GraphQL reports
    // errors, and exits non-zero for them; the body says more than the exit.
    if let Ok(body) = serde_json::from_slice::<Value>(&out.stdout) {
        return Ok(body);
    }
    let stderr = String::from_utf8_lossy(&out.stderr);
    Err(stderr
        .lines()
        .map(str::trim)
        .rfind(|l| !l.is_empty())
        .unwrap_or("gh api graphql failed")
        .to_string())
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or_default()
}

/// A GitHub read: the PRs and rate limit, and the PRs past those carried.
type GithubRead = Result<((Vec<LookoutPr>, Option<RateLimit>), i64), String>;

/// Where the open projects are.
type ProjectSource = Arc<dyn Fn() -> Vec<PathBuf> + Send + Sync>;

/// How `gh` is probed: [`gh_setup::probe`] in the product, a fixed answer in a
/// test, which must not reach the network.
type GhProber = Arc<dyn Fn() -> GhView + Send + Sync>;

/// How a listener on one PR is run: [`lookout_modes::run_listener`] in the
/// product, a stand-in in a test, which must not reach the network. It is
/// handed the `gh`, the PR's URL, and what to call for each read.
type ListenerRunner = Arc<
    dyn Fn(
            PathBuf,
            String,
            Arc<dyn Fn() + Send + Sync>,
        ) -> Pin<Box<dyn Future<Output = ListenerExit> + Send>>
        + Send
        + Sync,
>;

/// How a done PR's subscriptions are deleted:
/// [`lookout_modes::delete_subscriptions`] in the product, a recorder in a
/// test.
type Retirer =
    Arc<dyn Fn(PathBuf, String) -> Pin<Box<dyn Future<Output = ()> + Send>> + Send + Sync>;

/// How the GitLab projects are read: [`lookout_gitlab::Gitlab`] in the product,
/// a fixed answer in a test. It is handed `(project_dir, origin)` pairs.
type HostsReader = Arc<
    dyn Fn(Vec<(String, String)>) -> Pin<Box<dyn Future<Output = HostsRead> + Send>> + Send + Sync,
>;

/// Where the update mode is kept: tugbank in the product, nowhere in a test.
pub struct ModeBank {
    load: Box<dyn Fn() -> Option<UpdateMode> + Send + Sync>,
    save: Box<dyn Fn(UpdateMode) + Send + Sync>,
}

impl ModeBank {
    /// The mode kept in tugbank under [`lookout_modes::LOOKOUT_DOMAIN`]. With
    /// no bank the mode lives only as long as tugcast does.
    pub fn tugbank(bank: Option<Arc<tugbank_core::TugbankClient>>) -> Self {
        let reader = bank.clone();
        Self {
            load: Box::new(move || {
                match reader.as_ref()?.get(
                    lookout_modes::LOOKOUT_DOMAIN,
                    lookout_modes::UPDATE_MODE_KEY,
                ) {
                    Ok(Some(tugbank_core::Value::String(s))) => UpdateMode::parse(&s),
                    _ => None,
                }
            }),
            save: Box::new(move |mode| {
                let Some(bank) = bank.as_ref() else { return };
                if let Err(e) = bank.set(
                    lookout_modes::LOOKOUT_DOMAIN,
                    lookout_modes::UPDATE_MODE_KEY,
                    tugbank_core::Value::String(mode.as_str().to_string()),
                ) {
                    warn!(error = %e, "lookout: could not keep the update mode");
                }
            }),
        }
    }
}

/// What the feed reads from beyond GitHub.
struct Sources {
    projects: ProjectSource,
    prober: GhProber,
    listener: ListenerRunner,
    retirer: Retirer,
    enterprise: HostsReader,
    gitlab: HostsReader,
    /// The keyboard and trackpad idle clock, which says whether the user is
    /// at the machine while the card is on screen.
    input_idle: crate::semantic::InputIdle,
    mode_bank: ModeBank,
    /// The code hosts in use, as Configure Tug last kept them.
    uses: watch::Receiver<CodeHosts>,
}

/// What Automatic runs: the listeners, the checks timer, and what decides
/// whether the timer runs.
#[derive(Default)]
struct Watch {
    /// Each running listener by its PR's URL, with the id that tells a
    /// listener from a later one on the same PR.
    listeners: HashMap<String, (u64, tokio::task::AbortHandle)>,
    /// PRs whose listener stopped by itself, left to the timer until Refresh.
    stopped: BTreeSet<String>,
    next_id: u64,
    /// The timer's next read, while one is armed.
    timer: Option<tokio::task::AbortHandle>,
    /// Each open PR's head and when it was first seen, so a fresh head with
    /// no checks yet is watched for a few minutes.
    heads: HeadsSeen,
    /// When the timer last started running, for its horizon. `None` while
    /// it is idle; Refresh clears it, so a stopped timer starts again.
    running_since: Option<i64>,
}

/// The feed: the snapshot watch, and the read loop that fills it.
pub struct LookoutFeed {
    tx: watch::Sender<Frame>,
    snapshot: Mutex<LookoutSnapshot>,
    sources: Sources,
    /// Where PRs are tied to sessions; `None` leaves every PR untied.
    links: Option<Arc<SessionLinks>>,
    /// A read was asked for while one was running: run one more after it.
    pending: Mutex<ReadState>,
    /// The Lookout card is on screen, as its page last said.
    card_shown: std::sync::atomic::AtomicBool,
    watch: Mutex<Watch>,
}

#[derive(Debug, Default)]
struct ReadState {
    running: bool,
    again: bool,
}

/// The read loop's hold on [`ReadState::running`]. A loop that ends without
/// finishing, which is a panic in a read, clears it on drop and says so on
/// the card, so one failed read never stops every later one.
struct ReadRun {
    feed: Arc<LookoutFeed>,
    finished: bool,
}

impl ReadRun {
    /// The loop ended as it should: dropping this changes nothing.
    fn finish(&mut self) {
        self.finished = true;
    }
}

impl Drop for ReadRun {
    fn drop(&mut self) {
        if self.finished {
            return;
        }
        warn!("lookout: a read ended without finishing");
        {
            let mut state = self.feed.pending.lock();
            state.running = false;
            state.again = false;
        }
        self.feed.publish(|s| {
            s.reading = false;
            s.error = Some("The read stopped unexpectedly. Refresh to try again.".to_string());
        });
    }
}

impl LookoutFeed {
    /// A feed reading the open projects in `registry`, and the receiver the
    /// router hands every deck. The first frame is the unread snapshot with
    /// the kept mode, so a card drawn before any read has a frame to draw from.
    pub fn new(
        registry: Arc<WorkspaceRegistry>,
        links: Option<SessionLinks>,
        mode_bank: ModeBank,
        uses: watch::Receiver<CodeHosts>,
    ) -> (Arc<Self>, watch::Receiver<Frame>) {
        Self::with_sources(
            Sources {
                projects: Arc::new(move || {
                    registry
                        .project_dirs()
                        .into_iter()
                        .map(|(dir, _)| dir)
                        .collect()
                }),
                prober: Arc::new(gh_setup::probe),
                listener: Arc::new(
                    |gh: PathBuf, url: String, on_read: Arc<dyn Fn() + Send + Sync>| {
                        Box::pin(async move {
                            lookout_modes::run_listener(&gh, &url, move || on_read()).await
                        })
                    },
                ),
                retirer: Arc::new(|gh: PathBuf, url: String| {
                    Box::pin(async move { lookout_modes::delete_subscriptions(&gh, &url).await })
                }),
                enterprise: {
                    let reader = Arc::new(lookout_ghe::Enterprise::default());
                    Arc::new(move |origins| {
                        let reader = Arc::clone(&reader);
                        Box::pin(async move { reader.read(origins).await })
                    })
                },
                gitlab: {
                    let reader = Arc::new(lookout_gitlab::Gitlab::default());
                    Arc::new(move |origins| {
                        let reader = Arc::clone(&reader);
                        Box::pin(async move { reader.read(origins).await })
                    })
                },
                input_idle: crate::semantic::InputIdle::system(),
                mode_bank,
                uses,
            },
            links.map(Arc::new),
        )
    }

    fn with_sources(
        sources: Sources,
        links: Option<Arc<SessionLinks>>,
    ) -> (Arc<Self>, watch::Receiver<Frame>) {
        let snapshot = LookoutSnapshot::unread(
            (sources.mode_bank.load)().unwrap_or(UpdateMode::DEFAULT),
            *sources.uses.borrow(),
        );
        let (tx, rx) = watch::channel(snapshot.frame());
        (
            Arc::new(Self {
                tx,
                snapshot: Mutex::new(snapshot),
                sources,
                links,
                pending: Mutex::new(ReadState::default()),
                card_shown: std::sync::atomic::AtomicBool::new(false),
                watch: Mutex::new(Watch::default()),
            }),
            rx,
        )
    }

    fn publish(&self, update: impl FnOnce(&mut LookoutSnapshot)) {
        let frame = {
            let mut snapshot = self.snapshot.lock();
            update(&mut snapshot);
            snapshot.frame()
        };
        self.tx.send_replace(frame);
    }

    /// [`Self::publish`], only when `update` says it changed something.
    fn publish_if(&self, update: impl FnOnce(&mut LookoutSnapshot) -> bool) {
        let frame = {
            let mut snapshot = self.snapshot.lock();
            if !update(&mut snapshot) {
                return;
            }
            snapshot.frame()
        };
        self.tx.send_replace(frame);
    }

    /// Ask for a read. One already running absorbs every ask made while it
    /// runs into a single read after it, so a burst of asks is at most two
    /// reads and never a queue. After each read the timer is armed or idled
    /// from what it read.
    pub fn request_read(self: &Arc<Self>) {
        {
            let mut state = self.pending.lock();
            if state.running {
                state.again = true;
                return;
            }
            state.running = true;
        }
        let mut run = ReadRun {
            feed: Arc::clone(self),
            finished: false,
        };
        tokio::spawn(async move {
            loop {
                run.feed.read_once().await;
                run.feed.apply_watch();
                let mut state = run.feed.pending.lock();
                if state.again {
                    state.again = false;
                    continue;
                }
                state.running = false;
                drop(state);
                run.finish();
                break;
            }
        });
    }

    /// The Refresh button: a read, a fresh horizon for a timer that stopped,
    /// and a fresh start for the event stream and every listener that
    /// stopped.
    pub fn refresh(self: &Arc<Self>) {
        {
            let mut watch = self.watch.lock();
            watch.running_since = None;
            watch.stopped.clear();
        }
        self.publish_if(|s| s.events_off.take().is_some());
        self.request_read();
    }

    /// One read of the hosts in use: probe `gh` when it was not known signed
    /// in, read the repo set, run the query, publish. With neither in use it
    /// asks nothing.
    async fn read_once(&self) {
        let uses = *self.sources.uses.borrow();
        self.publish(|s| {
            s.take_uses(uses);
            s.reading = !uses.none();
        });
        if uses.none() {
            return;
        }

        let gh = if uses.github {
            let known = self.snapshot.lock().gh.clone();
            Some(match known.filter(|g| g.state.is_ready()) {
                Some(gh) => gh,
                None => self.probe_gh().await,
            })
        } else {
            None
        };

        let dirs = (self.sources.projects)();
        let mut origins = Vec::new();
        for dir in &dirs {
            if let Some(url) = origin_url(dir).await {
                origins.push((dir.to_string_lossy().into_owned(), url));
            }
        }
        let repos = repo_set(&origins);

        // Each service publishes its own rows as soon as it answers, so a slow
        // server delays nothing but its own.
        let (dotcom, enterprise, gitlab) = tokio::join!(
            async {
                match gh {
                    Some(gh) => self.read_dotcom(gh, repos).await,
                    None => SliceOutcome::NOT_IN_USE,
                }
            },
            async {
                if !uses.github {
                    return SliceOutcome::NOT_IN_USE;
                }
                let read = (self.sources.enterprise)(origins.clone()).await;
                self.take_hosts(Slice::Enterprise, read).await
            },
            async {
                if !uses.gitlab {
                    return SliceOutcome::NOT_IN_USE;
                }
                let read = (self.sources.gitlab)(origins.clone()).await;
                self.take_hosts(Slice::GitLab, read).await
            },
        );
        let outcomes = [dotcom, enterprise, gitlab];
        self.publish(|s| {
            s.reading = false;
            s.read_at_ms = Some(now_ms());
            // Rows a failed read could not replace keep their old time.
            if !outcomes.iter().any(|o| o.stale) {
                let asked = outcomes.iter().any(|o| o.asked);
                s.prs_read_at_ms = s.read_at_ms.filter(|_| asked);
            }
        });
    }

    /// Read github.com and publish what came back.
    async fn read_dotcom(&self, gh: GhView, repos: Vec<LookoutRepo>) -> SliceOutcome {
        let github = self.read_github(&gh, &repos).await;
        // A failed read may be a sign-in that went bad since it was known
        // good; probe again so the card offers the fix rather than an error.
        let gh = match &github {
            Some(Err(_)) => self.probe_gh().await,
            _ => gh,
        };
        let outcome = SliceOutcome {
            asked: github.is_some(),
            stale: matches!(github, Some(Err(_))),
        };
        self.publish(|s| {
            s.gh = Some(gh);
            match github {
                Some(Ok(((found, rate_limit), hidden))) => {
                    s.put(Slice::DotCom, repos, found, |_| false);
                    s.count(Slice::DotCom, Vec::new(), hidden);
                    s.rate_limit = rate_limit;
                    s.error = None;
                }
                // The error says the reading is old, and the time beside
                // Refresh says how old.
                Some(Err(message)) => {
                    s.put(Slice::DotCom, repos, Vec::new(), |_| true);
                    s.error = Some(message);
                }
                None => {
                    s.put(Slice::DotCom, repos, Vec::new(), |_| false);
                    s.count(Slice::DotCom, Vec::new(), 0);
                    s.error = None;
                }
            }
        });
        outcome
    }

    /// Publish what one reader of other hosts found, tied to their sessions.
    async fn take_hosts(&self, slice: Slice, mut read: HostsRead) -> SliceOutcome {
        if let Some(links) = &self.links
            && !read.prs.is_empty()
        {
            read.prs = links.apply(std::mem::take(&mut read.prs)).await;
        }
        let asked = !read.repos.is_empty();
        let failed = read.failed_hosts;
        let mut stale = false;
        self.publish(|s| {
            stale = s.put(slice, read.repos, read.prs, |pr| failed.contains(&pr.host));
            s.count(slice, read.notices, read.hidden);
        });
        SliceOutcome { asked, stale }
    }

    /// Read github.com's open PRs in `repos`, tied to their sessions, with the
    /// rate limit and the count past those carried. `None` when there is
    /// nothing to ask: no GitHub repo, or no `gh` that can.
    async fn read_github(&self, gh: &GhView, repos: &[LookoutRepo]) -> Option<GithubRead> {
        let GhState::SignedIn { path, .. } = &gh.state else {
            debug!("lookout: gh is not ready; no GitHub read");
            return None;
        };
        if repos.is_empty() {
            return None;
        }
        let path = PathBuf::from(path);
        let batches = search_batches(repos);
        let recent = match &self.links {
            Some(links) => links.recent(repos).await,
            None => Vec::new(),
        };
        let shown: Vec<(String, i64)> = self
            .snapshot
            .lock()
            .prs
            .iter()
            .filter(|p| slice_of(p.forge, &p.host) == Slice::DotCom)
            .map(|p| (p.repo.clone(), p.number))
            .collect();
        let direct = direct_asks(&recent, &shown, repos);
        let mut outcome = run_query(&path, &batches, &direct)
            .await
            .and_then(|body| parse_response(&body, repos).map(|r| (r, hidden_prs(&body))));
        if let (Ok(((prs, _), _)), Some(links)) = (&mut outcome, &self.links) {
            *prs = links.apply(std::mem::take(prs)).await;
        }
        Some(outcome)
    }

    /// Keep `mode` and show it. A pick tries the event stream again.
    fn take_mode(&self, mode: UpdateMode) {
        (self.sources.mode_bank.save)(mode);
        self.publish(|s| {
            s.mode = mode;
            s.events_off = None;
        });
    }

    /// Bring the listeners and the timer into line with the mode and the PRs
    /// last read. In Automatic with `gh` signed in, each open PR up to the
    /// cap has a listener unless the stream is off or its own stopped; the
    /// timer runs while some PR's checks are queued or running, or a fresh
    /// head shows none yet, and stops at its horizon until Refresh. Without
    /// `gh`, or in Manual, nothing runs, since a read could only fail.
    fn apply_watch(self: &Arc<Self>) {
        let now = now_ms();
        let (mode, gh, has_hosts, events_on, pulses, open, read_repos) = {
            let s = self.snapshot.lock();
            let gh = match s.gh.as_ref().map(|g| &g.state) {
                Some(GhState::SignedIn { path, .. }) => Some(PathBuf::from(path)),
                _ => None,
            };
            (
                s.mode,
                gh,
                s.repos
                    .iter()
                    .any(|r| slice_of(r.forge, &r.host) != Slice::DotCom),
                s.events_off.is_none(),
                s.prs.iter().map(pulse).collect::<Vec<_>>(),
                // Only github.com has an event stream.
                s.prs
                    .iter()
                    .filter(|p| slice_of(p.forge, &p.host) == Slice::DotCom)
                    .map(|p| p.url.clone())
                    .collect::<Vec<_>>(),
                s.repos
                    .iter()
                    .filter(|r| slice_of(r.forge, &r.host) == Slice::DotCom)
                    .map(|r| r.name_with_owner.clone())
                    .collect::<BTreeSet<_>>(),
            )
        };
        let readable = gh.is_some() || has_hosts;
        let listen = mode == UpdateMode::Automatic && gh.is_some() && events_on;
        let state = {
            let mut watch = self.watch.lock();
            watch.stopped.retain(|url| open.contains(url));
            let running: BTreeSet<String> = watch.listeners.keys().cloned().collect();
            let plan = plan_listeners(listen, &open, &running, &watch.stopped, &read_repos);
            for url in &plan.stop {
                if let Some((_, task)) = watch.listeners.remove(url) {
                    task.abort();
                    debug!(%url, "lookout: listener ended");
                }
                if let (true, Some(gh)) = (plan.retire.contains(url), gh.as_ref()) {
                    tokio::spawn((self.sources.retirer)(gh.clone(), url.clone()));
                }
            }
            if let Some(gh) = gh.as_ref() {
                for url in plan.start {
                    watch.next_id += 1;
                    let id = watch.next_id;
                    let task = self.spawn_listener(gh.clone(), url.clone(), id);
                    debug!(%url, "lookout: listening");
                    watch.listeners.insert(url, (id, task));
                }
            }

            note_heads(&mut watch.heads, &pulses, now);
            let wanted = readable && watching(&pulses, &watch.heads, now);
            let (state, since) = timer_state(mode, wanted, watch.running_since, now);
            watch.running_since = since;
            // Armed while checks run, and while the card is on screen, since
            // a PR opened anywhere can only be found by asking.
            let on_screen = mode == UpdateMode::Automatic
                && readable
                && self.card_shown.load(std::sync::atomic::Ordering::Relaxed);
            if state == Some(TimerState::Running) || on_screen {
                if watch.timer.is_none() {
                    let feed = Arc::clone(self);
                    let timer = tokio::spawn(async move {
                        tokio::time::sleep(lookout_modes::TIMER_INTERVAL).await;
                        feed.watch.lock().timer = None;
                        feed.tick();
                    });
                    watch.timer = Some(timer.abort_handle());
                }
            } else if let Some(timer) = watch.timer.take() {
                timer.abort();
            }
            state
        };
        self.publish_if(|s| {
            let changed = s.timer != state;
            s.timer = state;
            changed
        });
    }

    /// Start one listener on `url`; its end is answered by
    /// [`Self::listener_ended`].
    fn spawn_listener(
        self: &Arc<Self>,
        gh: PathBuf,
        url: String,
        id: u64,
    ) -> tokio::task::AbortHandle {
        let feed = Arc::clone(self);
        let reader = Arc::clone(self);
        let on_read: Arc<dyn Fn() + Send + Sync> = Arc::new(move || reader.request_read());
        let run = (self.sources.listener)(gh, url.clone(), on_read);
        tokio::spawn(async move {
            let exit = run.await;
            feed.listener_ended(&url, id, exit);
        })
        .abort_handle()
    }

    /// A listener exited by itself. It is never restarted on a timer, since
    /// `gh` already retries what can be retried: an account-wide refusal
    /// turns the stream off and Automatic runs on the timer alone, and any
    /// other exit leaves that PR to the timer; Refresh tries both again.
    fn listener_ended(self: &Arc<Self>, url: &str, id: u64, exit: ListenerExit) {
        {
            let mut watch = self.watch.lock();
            match watch.listeners.get(url) {
                Some((current, _)) if *current == id => {
                    watch.listeners.remove(url);
                }
                // Ended on purpose, or replaced: nothing to answer.
                _ => return,
            }
            if let ListenerExit::Stopped(reason) = &exit {
                debug!(%url, %reason, "lookout: listener stopped");
                watch.stopped.insert(url.to_string());
            }
        }
        if let ListenerExit::Off(reason) = exit {
            warn!(%url, %reason, "lookout: GitHub's event stream is off; the timer runs alone");
            self.publish(|s| s.events_off = Some(reason));
            self.apply_watch();
        }
    }

    /// A tick of the timer: a read while checks run or the user is at the
    /// machine ([`lookout_modes::tick_reads`]), and otherwise nothing but
    /// arming the next tick, which [`Self::apply_watch`] does after a read too.
    fn tick(self: &Arc<Self>) {
        let checks_running = self.snapshot.lock().timer == Some(TimerState::Running);
        if lookout_modes::tick_reads(checks_running, self.sources.input_idle.idle()) {
            self.request_read();
        } else {
            self.apply_watch();
        }
    }

    /// The card's page says whether it is on screen. Shown in Automatic, it
    /// reads at once, so the card is current the moment it is looked at, and
    /// the timer stays armed while it stays shown; hidden, the timer falls
    /// back to watching checks.
    pub fn set_card_shown(self: &Arc<Self>, shown: bool) {
        let was = self
            .card_shown
            .swap(shown, std::sync::atomic::Ordering::Relaxed);
        if was == shown {
            return;
        }
        tracing::info!(shown, "lookout: the card is on screen");
        if shown && self.snapshot.lock().mode == UpdateMode::Automatic {
            self.request_read();
        } else {
            self.apply_watch();
        }
    }

    /// The user picked a mode from the card's menu. It is taken as asked,
    /// and Automatic reads at once, so it starts from a fresh reading.
    pub fn set_mode(self: &Arc<Self>, mode: UpdateMode) {
        self.take_mode(mode);
        self.apply_watch();
        if mode == UpdateMode::Automatic {
            self.request_read();
        }
    }
}

/// What the timer reads of a PR: its head, how many checks it carries, and
/// whether any is queued or running, counting those past the 100 a read
/// carries by the rollup's state.
fn pulse(pr: &LookoutPr) -> PrPulse {
    let shown = pr.checks.iter().any(|c| c.outcome == CheckOutcome::Pending);
    let hidden =
        pr.checks_hidden > 0 && matches!(pr.checks_state.as_deref(), Some("PENDING" | "EXPECTED"));
    PrPulse {
        url: pr.url.clone(),
        head: pr.head_oid.clone(),
        checks: pr.checks.len() + pr.checks_hidden.max(0) as usize,
        pending: shown || hidden,
    }
}
impl LookoutFeed {
    /// Probe `gh` off the runtime: the probe runs a process and waits on it.
    async fn probe_gh(&self) -> GhView {
        let prober = Arc::clone(&self.sources.prober);
        tokio::task::spawn_blocking(move || prober())
            .await
            .unwrap_or_else(|_| gh_setup::stopped())
    }

    /// Take what the setup wizard learned of `gh`, when this feed has asked
    /// and been stopped by it: the card shows the same command the wizard
    /// does, and a `gh` that is ready now finishes the read that could not be
    /// made. A feed that has never read, or whose `gh` works, takes nothing.
    fn hear_gh(self: &Arc<Self>, heard: GhView) {
        let ready = heard.state.is_ready();
        let mut taken = false;
        self.publish_if(|s| {
            taken =
                s.gh.as_ref()
                    .is_some_and(|known| !known.state.is_ready() && *known != heard);
            if taken {
                s.gh = Some(heard);
            }
            taken
        });
        if taken && ready {
            self.request_read();
        }
    }
}

/// Hand the feed each answer the setup wizard gets about `gh`.
pub async fn run_gh(feed: Arc<LookoutFeed>, mut answers: watch::Receiver<Option<GhView>>) {
    while answers.changed().await.is_ok() {
        let heard = answers.borrow_and_update().clone();
        if let Some(heard) = heard {
            feed.hear_gh(heard);
        }
    }
}

/// Serve `LOOKOUT_INPUT`: each frame is one ask, `{"kind": "refresh"}`,
/// `{"kind": "mode", "mode": "automatic" | "manual"}`, or `{"kind": "shown",
/// "shown": true | false}`, the card's page saying whether it is on screen.
/// A frame that does not parse is ignored rather than read as an ask.
pub async fn run_input(feed: Arc<LookoutFeed>, mut rx: mpsc::Receiver<Frame>) {
    #[derive(serde::Deserialize)]
    struct Ask {
        kind: String,
        mode: Option<String>,
        shown: Option<bool>,
    }
    while let Some(frame) = rx.recv().await {
        match serde_json::from_slice::<Ask>(&frame.payload) {
            Ok(ask) if ask.kind == "refresh" => feed.refresh(),
            Ok(Ask {
                kind,
                shown: Some(shown),
                ..
            }) if kind == "shown" => feed.set_card_shown(shown),
            Ok(ask) if ask.kind == "mode" => {
                match ask.mode.as_deref().and_then(UpdateMode::parse) {
                    Some(mode) => feed.set_mode(mode),
                    None => debug!(mode = ?ask.mode, "lookout: unknown mode"),
                }
            }
            Ok(ask) => debug!(kind = %ask.kind, "lookout: unknown ask"),
            Err(e) => debug!(error = %e, "lookout: unreadable ask"),
        }
    }
}

/// Read when a wake says to ([`wake_reads`]): `projects` moves when the open
/// projects change, `activity` when a session opens a PR or pushes, and the
/// feed's own `uses` when the user takes up a code host or stops one. A
/// launch is a wake of its own, since the projects a launch reopens may have
/// opened before this listened, so Automatic is current from launch
/// whether or not the card is ever drawn.
pub async fn run_wakes(
    feed: Arc<LookoutFeed>,
    mut projects: watch::Receiver<u64>,
    mut activity: Option<watch::Receiver<u64>>,
) {
    let mut wake = Some(Wake::ProjectSet);
    let mut uses = Some(feed.sources.uses.clone());
    loop {
        if let Some(wake) = wake.take() {
            let (mode, read_before) = {
                let s = feed.snapshot.lock();
                (s.mode, s.read_at_ms.is_some())
            };
            if wake_reads(wake, mode, read_before) {
                tracing::info!(?wake, "lookout: woken to read");
                feed.request_read();
            }
        }
        tokio::select! {
            changed = projects.changed() => match changed {
                Ok(()) => wake = Some(Wake::ProjectSet),
                Err(_) => return,
            },
            changed = async {
                match activity.as_mut() {
                    Some(rx) => rx.changed().await,
                    None => std::future::pending().await,
                }
            } => match changed {
                Ok(()) => wake = Some(Wake::SessionActivity),
                Err(_) => activity = None,
            },
            changed = async {
                match uses.as_mut() {
                    Some(rx) => rx.changed().await,
                    None => std::future::pending().await,
                }
            } => match changed {
                Ok(()) => wake = Some(Wake::HostsInUse),
                Err(_) => uses = None,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bare_pr(repo: &str, number: i64, head: &str, projects: &[&str]) -> LookoutPr {
        LookoutPr {
            repo: repo.to_string(),
            number,
            title: String::new(),
            url: format!("https://github.com/{repo}/pull/{number}"),
            is_draft: false,
            head_ref: head.to_string(),
            head_oid: String::new(),
            base_ref: "main".to_string(),
            mergeable: "MERGEABLE".to_string(),
            review_decision: None,
            updated_at: String::new(),
            checks_state: None,
            checks: Vec::new(),
            checks_hidden: 0,
            forge: Forge::GitHub,
            host: GITHUB_COM.to_string(),
            projects: projects.iter().map(|s| s.to_string()).collect(),
            session: None,
        }
    }

    fn link_row(repo: &str, number: i64, sid: &str) -> crate::shell_ledger::PrLinkRow {
        crate::shell_ledger::PrLinkRow {
            url: format!("https://github.com/{repo}/pull/{number}"),
            repo: repo.to_string(),
            number,
            tug_session_id: sid.to_string(),
            line_id: format!("line-{sid}"),
            project_dir: "/work/rocket".to_string(),
            created_at_ms: 1,
        }
    }

    fn push_row(sid: &str, cwd: &str, branch: &str) -> crate::shell_ledger::PushReceiptRow {
        crate::shell_ledger::PushReceiptRow {
            tug_session_id: sid.to_string(),
            line_id: format!("line-{sid}"),
            cwd: cwd.to_string(),
            output: format!(
                "pushed {branch} → origin/{branch} · 2 commit(s) · 1111111111..2222222222\nsubject"
            ),
            settled_at_ms: 1,
        }
    }

    /// Names every session by its id, and keeps `private` out.
    fn describe_all_but(private: &'static str) -> impl Fn(&str, &str) -> Option<SessionNames> {
        move |sid: &str, _line: &str| (sid != private).then(|| (Some(format!("call-{sid}")), None))
    }

    #[test]
    fn a_gh_pr_create_call_names_the_pr_its_output_printed() {
        let out = "Creating pull request for throttle into main in acme/rocket\n\nhttps://github.com/acme/rocket/pull/12\n";
        assert_eq!(
            created_pr("gh pr create --fill", out),
            Some((
                "acme/rocket".to_string(),
                12,
                "https://github.com/acme/rocket/pull/12".to_string()
            ))
        );
        // A compound line, and `gh` spelled as a path.
        assert!(
            created_pr(
                "cd /work/rocket && /opt/homebrew/bin/gh pr create -t x -b y",
                out
            )
            .is_some()
        );
        // The last URL is the new PR's, whatever the output mentioned first.
        let two = "see https://github.com/acme/rocket/pull/3 for context\nhttps://github.com/acme/rocket/pull/13";
        assert_eq!(created_pr("gh pr create", two).map(|p| p.1), Some(13));
    }

    #[test]
    fn only_a_create_that_printed_a_pr_url_is_a_link() {
        let out = "https://github.com/acme/rocket/pull/12";
        assert_eq!(created_pr("gh pr view 12", out), None);
        assert_eq!(created_pr("echo gh pr", out), None);
        assert_eq!(
            created_pr("gh pr create", "a pull request for throttle already exists"),
            None
        );
        assert_eq!(
            created_pr("gh pr create", "https://github.com/acme/rocket/issues/4"),
            None
        );
    }

    #[test]
    fn a_push_receipt_names_its_branch() {
        assert_eq!(
            pushed_branch("pushed feature/x → origin/feature/x · 1 commit(s) · a..b\nsubject"),
            Some("feature/x")
        );
        assert_eq!(pushed_branch("committed 302d43b5d1"), None);
        assert_eq!(pushed_branch(""), None);
    }

    #[test]
    fn the_created_link_outranks_a_push_of_the_same_branch() {
        let mut prs = vec![bare_pr("acme/rocket", 12, "throttle", &["/work/rocket"])];
        let links = [link_row("acme/rocket", 12, "creator")];
        let pushes = [push_row("pusher", "/work/rocket", "throttle")];
        link_sessions(&mut prs, &links, &pushes, &describe_all_but(""));
        let session = prs[0].session.as_ref().expect("linked");
        assert_eq!(session.session_id, "creator");
        assert_eq!(session.line_id, "line-creator");
        assert_eq!(session.callsign.as_deref(), Some("call-creator"));
        assert_eq!(session.via, LinkVia::Created);
    }

    #[test]
    fn with_no_create_the_newest_push_of_the_head_branch_from_its_project_links() {
        let mut prs = vec![bare_pr("acme/rocket", 12, "throttle", &["/work/rocket"])];
        // Newest first: another project's push of the same branch, then a
        // push of another branch, then the two that match.
        let pushes = [
            push_row("elsewhere", "/work/other", "throttle"),
            push_row("wrong-branch", "/work/rocket", "docs"),
            push_row("newest", "/work/rocket", "throttle"),
            push_row("older", "/work/rocket", "throttle"),
        ];
        link_sessions(&mut prs, &[], &pushes, &describe_all_but(""));
        let session = prs[0].session.as_ref().expect("linked");
        assert_eq!(session.session_id, "newest");
        assert_eq!(session.via, LinkVia::Pushed);
    }

    #[test]
    fn a_push_from_another_spelling_of_the_project_is_the_project_s() {
        // `/u` stands for `/Users/me/Mounts/u`, as a symlink would make it.
        let canon = |dir: &str| match dir.strip_prefix("/u/") {
            Some(rest) => format!("/Users/me/Mounts/u/{rest}"),
            None => dir.to_string(),
        };
        let rows = vec![
            push_row("other", "/u/src/other", "throttle"),
            push_row("aliased", "/u/src/rocket", "throttle"),
        ];
        let pushes = pushes_in(&["/Users/me/Mounts/u/src/rocket".to_string()], rows, canon);
        assert_eq!(pushes.len(), 1);
        assert_eq!(pushes[0].tug_session_id, "aliased");
        assert_eq!(pushes[0].cwd, "/Users/me/Mounts/u/src/rocket");

        let mut prs = vec![bare_pr(
            "acme/rocket",
            12,
            "throttle",
            &["/Users/me/Mounts/u/src/rocket"],
        )];
        link_sessions(&mut prs, &[], &pushes, &describe_all_but(""));
        assert_eq!(
            prs[0].session.as_ref().expect("linked").session_id,
            "aliased"
        );
    }

    #[test]
    fn a_private_session_is_never_linked_and_the_next_fact_is_tried() {
        let mut prs = vec![bare_pr("acme/rocket", 12, "throttle", &["/work/rocket"])];
        let links = [link_row("acme/rocket", 12, "secret")];
        let pushes = [
            push_row("secret", "/work/rocket", "throttle"),
            push_row("open", "/work/rocket", "throttle"),
        ];
        link_sessions(&mut prs, &links, &pushes, &describe_all_but("secret"));
        let session = prs[0].session.as_ref().expect("linked");
        assert_eq!(session.session_id, "open");
        assert_eq!(session.via, LinkVia::Pushed);

        let mut alone = vec![bare_pr("acme/rocket", 12, "throttle", &["/work/rocket"])];
        link_sessions(
            &mut alone,
            &links,
            &pushes[..1],
            &describe_all_but("secret"),
        );
        assert_eq!(alone[0].session, None);
    }

    #[test]
    fn a_pr_with_neither_fact_shows_no_session() {
        let mut prs = vec![
            bare_pr("acme/rocket", 12, "throttle", &["/work/rocket"]),
            bare_pr("acme/rocket", 13, "", &["/work/rocket"]),
        ];
        let links = [link_row("acme/rocket", 99, "other-pr")];
        let pushes = [push_row("pusher", "/work/rocket", "docs")];
        link_sessions(&mut prs, &links, &pushes, &describe_all_but(""));
        assert!(prs.iter().all(|p| p.session.is_none()));
    }

    #[test]
    fn every_spelling_of_a_github_remote_names_its_repo() {
        for url in [
            "git@github.com:octo/tug.git",
            "git@github.com:octo/tug",
            "ssh://git@github.com/octo/tug.git",
            "ssh://git@github.com:22/octo/tug.git",
            "https://github.com/octo/tug.git",
            "https://github.com/octo/tug",
            "https://github.com/octo/tug/",
            "https://you@github.com/octo/tug.git",
            "  https://GitHub.com/octo/tug.git\n",
        ] {
            assert_eq!(
                parse_github_remote(url).as_deref(),
                Some("octo/tug"),
                "{url}"
            );
        }
    }

    #[test]
    fn a_remote_on_any_other_host_names_nothing() {
        for url in [
            "git@gitlab.com:octo/tug.git",
            "https://github.example.com/octo/tug.git",
            "https://notgithub.com/octo/tug",
            "/Users/ken/src/tug",
            "../tug.git",
            "https://github.com/octo",
            "https://github.com/octo/tug/pulls",
            "",
        ] {
            assert_eq!(parse_github_remote(url), None, "{url}");
        }
    }

    #[test]
    fn projects_on_one_repo_are_one_repo_and_other_hosts_drop_out() {
        let origins = vec![
            (
                "/u/tug/.tug/worktrees/lookout".to_string(),
                "git@github.com:octo/tug.git".to_string(),
            ),
            (
                "/u/tug".to_string(),
                "https://github.com/octo/tug".to_string(),
            ),
            (
                "/u/eucit".to_string(),
                "git@gitlab.com:octo/eucit.git".to_string(),
            ),
            (
                "/u/alpha".to_string(),
                "git@github.com:acme/alpha.git".to_string(),
            ),
        ];
        assert_eq!(
            repo_set(&origins),
            vec![
                LookoutRepo {
                    name_with_owner: "acme/alpha".into(),
                    projects: vec!["/u/alpha".into()],
                    forge: Forge::GitHub,
                    host: "github.com".to_string(),
                },
                LookoutRepo {
                    name_with_owner: "octo/tug".into(),
                    projects: vec!["/u/tug".into(), "/u/tug/.tug/worktrees/lookout".into()],
                    forge: Forge::GitHub,
                    host: "github.com".to_string(),
                },
            ]
        );
    }

    fn repo(name: &str) -> LookoutRepo {
        LookoutRepo {
            name_with_owner: name.to_string(),
            projects: Vec::new(),
            forge: Forge::GitHub,
            host: "github.com".to_string(),
        }
    }

    #[test]
    fn a_few_repos_are_one_search_and_many_are_batches_that_each_fit() {
        let few = search_batches(&[repo("octo/tug"), repo("acme/alpha")]);
        assert_eq!(
            few,
            vec![format!("{SEARCH_PREFIX} repo:octo/tug repo:acme/alpha")]
        );

        let many: Vec<LookoutRepo> = (0..40)
            .map(|i| repo(&format!("an-organisation/repository-{i:02}")))
            .collect();
        let batches = search_batches(&many);
        assert!(batches.len() > 1);
        for batch in &batches {
            assert!(batch.len() <= SEARCH_QUERY_LIMIT, "{} chars", batch.len());
            assert!(batch.starts_with(SEARCH_PREFIX));
        }
        let terms: usize = batches.iter().map(|b| b.matches(" repo:").count()).sum();
        assert_eq!(terms, 40, "every repo is searched exactly once");

        assert!(search_batches(&[]).is_empty());
    }

    #[test]
    fn the_document_aliases_one_search_per_batch() {
        let doc = graphql_document(&["a".into(), "b".into()], 0);
        assert!(doc.starts_with("query Lookout($s0: String!, $s1: String!)"));
        assert!(doc.contains("s0: search(query: $s0, type: ISSUE, first: 100)"));
        assert!(doc.contains("s1: search(query: $s1, type: ISSUE, first: 100)"));
        assert!(doc.contains("rateLimit { cost remaining }"));
    }

    #[test]
    fn a_recently_opened_pr_is_also_asked_for_by_number() {
        let doc = graphql_document(&["a".into()], 2);
        assert!(doc.starts_with(
            "query Lookout($s0: String!, $o0: String!, $n0: String!, $k0: Int!, \
             $o1: String!, $n1: String!, $k1: Int!)"
        ));
        assert!(doc.contains("p1: repository(owner: $o1, name: $n1) { pullRequest(number: $k1) {"));

        let now = 10 * LINK_LOOKUP_HORIZON_MS;
        let at = |repo: &str, number: i64, created_at_ms: i64| crate::shell_ledger::PrLinkRow {
            created_at_ms,
            ..link_row(repo, number, "s")
        };
        let links = vec![
            at("acme/rocket", 1, now - LINK_LOOKUP_HORIZON_MS - 1),
            at("acme/rocket", 2, now - 5),
            at("ACME/Rocket", 3, now - 1),
            at("acme/other", 4, now),
        ];
        let repos = vec![LookoutRepo {
            name_with_owner: "acme/rocket".into(),
            projects: vec!["/work/rocket".into()],
            forge: Forge::GitHub,
            host: "github.com".to_string(),
        }];
        // Past the horizon and outside the repos read are not asked for;
        // the newest first.
        assert_eq!(
            recent_links(&links, &repos, now),
            vec![
                ("ACME/Rocket".to_string(), 3),
                ("acme/rocket".to_string(), 2)
            ]
        );
    }

    #[test]
    fn a_pr_asked_for_by_number_counts_while_open_and_once() {
        let mut body = fixture();
        let open = body["data"]["s0"]["nodes"][0].clone();
        let mut new_pr = open.clone();
        new_pr["number"] = 186.into();
        new_pr["updatedAt"] = "2030-01-01T00:00:00Z".into();
        let mut closed = open.clone();
        closed["number"] = 187.into();
        closed["state"] = "CLOSED".into();
        body["data"]["p0"] = serde_json::json!({"pullRequest": new_pr});
        body["data"]["p1"] = serde_json::json!({"pullRequest": closed});
        body["data"]["p2"] = serde_json::json!({"pullRequest": open});
        body["data"]["p3"] = serde_json::json!({"pullRequest": null});
        let (prs, _) = parse_response(&body, &[]).expect("parse");
        assert_eq!(
            prs.iter().map(|p| p.number).collect::<Vec<_>>(),
            vec![186, 165, 164],
            "the unindexed PR reads; a closed one and a repeat of a search hit do not"
        );
    }

    #[test]
    fn a_pr_read_by_number_as_closed_is_gone_though_search_still_lists_it() {
        let mut body = fixture();
        let listed = body["data"]["s0"]["nodes"][0].clone();
        let number = listed["number"].as_i64().expect("a number");
        let mut closed = listed.clone();
        closed["state"] = "CLOSED".into();
        body["data"]["p0"] = serde_json::json!({"pullRequest": closed});
        let (prs, _) = parse_response(&body, &[]).expect("parse");
        assert!(
            prs.iter().all(|p| p.number != number),
            "the PR's own answer stands over search's"
        );
        assert!(!prs.is_empty(), "every other PR stays");
    }

    #[test]
    fn a_read_asks_by_number_for_what_sessions_opened_then_what_it_shows_once_each() {
        let repos = [repo("acme/rocket")];
        let pr = |repo: &str, n: i64| (repo.to_string(), n);
        assert_eq!(
            direct_asks(
                &[pr("acme/rocket", 9)],
                &[
                    pr("ACME/rocket", 9),
                    pr("acme/rocket", 3),
                    pr("acme/site", 4)
                ],
                &repos,
            ),
            vec![pr("acme/rocket", 9), pr("acme/rocket", 3)],
            "a repeat and a repo not read are not asked"
        );
        let shown: Vec<_> = (0..DIRECT_ASKS as i64 + 5)
            .map(|n| pr("acme/rocket", n))
            .collect();
        assert_eq!(direct_asks(&[], &shown, &repos).len(), DIRECT_ASKS);
    }

    fn fixture() -> Value {
        serde_json::from_str(include_str!("lookout_search_response.json")).expect("fixture")
    }

    #[test]
    fn a_recorded_response_maps_to_rows_with_their_checks() {
        let repos = vec![LookoutRepo {
            name_with_owner: "octo/tug".into(),
            projects: vec!["/u/tug".into()],
            forge: Forge::GitHub,
            host: "github.com".to_string(),
        }];
        let (prs, rate) = parse_response(&fixture(), &repos).expect("parse");
        assert_eq!(
            rate,
            Some(RateLimit {
                cost: 1,
                remaining: 4993
            })
        );
        // The non-PR hit (`{}`) is dropped; newest activity first.
        assert_eq!(
            prs.iter().map(|p| p.number).collect::<Vec<_>>(),
            vec![165, 164]
        );

        let pr = &prs[0];
        assert_eq!(pr.repo, "octo/tug");
        assert_eq!(pr.head_ref, "tugplan/tuglaws-tidyup-20250427-225114");
        assert_eq!(pr.mergeable, "MERGEABLE");
        assert_eq!(pr.review_decision.as_deref(), Some("APPROVED"));
        assert_eq!(pr.checks_state.as_deref(), Some("FAILURE"));
        assert_eq!(pr.projects, vec!["/u/tug".to_string()]);
        assert_eq!(
            pr.checks,
            vec![
                LookoutCheck {
                    name: "build".into(),
                    workflow: Some("CI".into()),
                    outcome: CheckOutcome::Failed,
                    job_id: Some(73295670771),
                    run_id: Some(25025522958),
                    url: Some(
                        "https://github.com/octo/tug/actions/runs/25025522958/job/73295670771"
                            .into()
                    ),
                    reason: None,
                },
                LookoutCheck {
                    name: "format".into(),
                    workflow: Some("CI".into()),
                    outcome: CheckOutcome::Passed,
                    job_id: Some(73295670768),
                    run_id: Some(25025522958),
                    url: Some(
                        "https://github.com/octo/tug/actions/runs/25025522958/job/73295670768"
                            .into()
                    ),
                    reason: None,
                },
                LookoutCheck {
                    name: "clippy".into(),
                    workflow: Some("CI".into()),
                    outcome: CheckOutcome::Pending,
                    job_id: Some(73295670805),
                    run_id: Some(25025522958),
                    url: Some(
                        "https://github.com/octo/tug/actions/runs/25025522958/job/73295670805"
                            .into()
                    ),
                    reason: None,
                },
                LookoutCheck {
                    name: "ci/legacy".into(),
                    workflow: None,
                    outcome: CheckOutcome::Pending,
                    job_id: None,
                    run_id: None,
                    url: Some("https://ci.example.com/build/7".into()),
                    reason: None,
                },
            ]
        );

        let draft = &prs[1];
        assert!(draft.is_draft);
        assert_eq!(draft.mergeable, "CONFLICTING");
        assert_eq!(draft.review_decision, None);
        assert_eq!(draft.checks_state, None);
        assert!(draft.checks.is_empty());
    }

    #[test]
    fn a_completed_run_reads_its_conclusion_and_a_running_one_is_pending() {
        let run = |status: &str, conclusion: Value| {
            check_outcome(&serde_json::json!({
                "__typename": "CheckRun", "status": status, "conclusion": conclusion
            }))
        };
        assert_eq!(run("COMPLETED", "SUCCESS".into()), CheckOutcome::Passed);
        assert_eq!(run("COMPLETED", "TIMED_OUT".into()), CheckOutcome::Failed);
        assert_eq!(
            run("COMPLETED", "CANCELLED".into()),
            CheckOutcome::Cancelled
        );
        assert_eq!(run("COMPLETED", "SKIPPED".into()), CheckOutcome::Skipped);
        assert_eq!(run("COMPLETED", "NEUTRAL".into()), CheckOutcome::Neutral);
        assert_eq!(run("QUEUED", Value::Null), CheckOutcome::Pending);
        assert_eq!(run("IN_PROGRESS", "FAILURE".into()), CheckOutcome::Pending);
        let status = |state: &str| {
            check_outcome(&serde_json::json!({"__typename": "StatusContext", "state": state}))
        };
        assert_eq!(status("ERROR"), CheckOutcome::Failed);
        assert_eq!(status("EXPECTED"), CheckOutcome::Pending);
    }

    #[test]
    fn errors_with_no_data_are_a_failed_read_in_githubs_words() {
        let body = serde_json::json!({
            "errors": [{"message": "API rate limit exceeded for user ID 1."}]
        });
        assert_eq!(
            parse_response(&body, &[]),
            Err("API rate limit exceeded for user ID 1.".to_string())
        );
    }

    #[test]
    fn errors_beside_data_keep_what_could_be_read() {
        let mut body = fixture();
        body["errors"] = serde_json::json!([{"message": "Could not resolve to a Repository"}]);
        let (prs, _) = parse_response(&body, &[]).expect("partial data still reads");
        assert_eq!(prs.len(), 2);
    }

    #[test]
    fn the_snapshot_wears_the_names_the_deck_reads() {
        let mut snapshot = LookoutSnapshot::unread(UpdateMode::Automatic, BOTH);
        snapshot.gh = Some(GhView {
            state: GhState::SignedOut {
                path: "/opt/homebrew/bin/gh".into(),
                detail: "You are not logged into any GitHub hosts.".into(),
            },
            offer: Some("gh auth login".into()),
            download: None,
        });
        snapshot.timer = Some(TimerState::Running);
        let json: Value = serde_json::to_value(&snapshot).expect("serialize");
        assert_eq!(json["reading"], false);
        assert_eq!(json["mode"], "automatic");
        assert_eq!(json["timer"], "running");
        assert_eq!(json["eventsOff"], Value::Null);
        assert_eq!(json["readAtMs"], Value::Null);
        assert_eq!(json["prsReadAtMs"], Value::Null);
        assert_eq!(json["gh"]["state"], "signedOut");
        assert_eq!(json["gh"]["offer"], "gh auth login");
        assert_eq!(json["prs"], serde_json::json!([]));
        assert_eq!(
            json["uses"],
            serde_json::json!({ "github": true, "gitlab": true })
        );
    }

    const BOTH: CodeHosts = CodeHosts {
        github: true,
        gitlab: true,
    };

    /// A `gh` signed in at a path nothing runs.
    fn ready_gh() -> GhView {
        GhView {
            state: GhState::SignedIn {
                path: "/opt/homebrew/bin/gh".into(),
                account: Some("octo".into()),
            },
            offer: None,
            download: None,
        }
    }

    /// Sources with no projects, a [`ready_gh`], and a bank holding `kept`
    /// that records every mode saved to it.
    fn quiet_sources(kept: Option<UpdateMode>) -> (Sources, Arc<Mutex<Vec<UpdateMode>>>) {
        let saved = Arc::new(Mutex::new(Vec::new()));
        let saver = Arc::clone(&saved);
        let sources = Sources {
            projects: Arc::new(Vec::new),
            prober: Arc::new(ready_gh),
            // A listener that never ends and a retirer that does nothing:
            // no test reaches GitHub.
            listener: Arc::new(|_gh, _url, _on_read| Box::pin(std::future::pending())),
            retirer: Arc::new(|_gh, _url| Box::pin(async {})),
            // At the machine, so a tick reads.
            enterprise: Arc::new(|_origins| Box::pin(async { HostsRead::default() })),
            gitlab: Arc::new(|_origins| Box::pin(async { HostsRead::default() })),
            input_idle: crate::semantic::InputIdle::from_fn(|| Some(Duration::ZERO)),
            mode_bank: ModeBank {
                load: Box::new(move || kept),
                save: Box::new(move |mode| saver.lock().push(mode)),
            },
            uses: watch::channel(BOTH).1,
        };
        (sources, saved)
    }

    /// Sources that count what each host is asked, reading the hosts in use
    /// from the returned sender. The counts are the `gh` prober's, the
    /// Enterprise reader's, which leaves a notice, and the GitLab reader's,
    /// which finds one merge request.
    #[allow(clippy::type_complexity)]
    fn counted_sources(
        uses: CodeHosts,
    ) -> (
        Sources,
        watch::Sender<CodeHosts>,
        [Arc<std::sync::atomic::AtomicUsize>; 3],
    ) {
        use std::sync::atomic::Ordering::SeqCst;
        let counts: [Arc<std::sync::atomic::AtomicUsize>; 3] = Default::default();
        let [probes, enterprise, gitlab] = counts.clone();
        let (tx, rx) = watch::channel(uses);
        let (mut sources, _) = quiet_sources(Some(UpdateMode::Manual));
        sources.uses = rx;
        sources.prober = Arc::new(move || {
            probes.fetch_add(1, SeqCst);
            ready_gh()
        });
        sources.enterprise = Arc::new(move |_origins| {
            enterprise.fetch_add(1, SeqCst);
            Box::pin(async {
                HostsRead {
                    notices: vec!["Couldn't read github.acme.test".to_string()],
                    ..HostsRead::default()
                }
            })
        });
        sources.gitlab = Arc::new(move |_origins| {
            gitlab.fetch_add(1, SeqCst);
            Box::pin(async {
                HostsRead {
                    prs: vec![merge_request(
                        "https://git.acme.test/team/rocket/-/merge_requests/4",
                    )],
                    ..HostsRead::default()
                }
            })
        });
        (sources, tx, counts)
    }

    fn asked(counts: &[Arc<std::sync::atomic::AtomicUsize>; 3]) -> [usize; 3] {
        counts
            .each_ref()
            .map(|c| c.load(std::sync::atomic::Ordering::SeqCst))
    }

    #[tokio::test]
    async fn a_host_not_in_use_is_never_asked() {
        let (sources, _tx, counts) = counted_sources(CodeHosts {
            github: false,
            gitlab: true,
        });
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        assert_eq!(
            frame_where(&mut rx, |_| true).await["uses"]["github"],
            false,
            "the unread frame says so"
        );
        feed.request_read();
        let s = frame_where(&mut rx, settled).await;
        assert_eq!(asked(&counts), [0, 0, 1]);
        assert_eq!(s["gh"], Value::Null);
        assert_eq!(s["prs"][0]["forge"], "gitlab");

        let (sources, _tx, counts) = counted_sources(CodeHosts {
            github: true,
            gitlab: false,
        });
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        feed.request_read();
        let s = frame_where(&mut rx, settled).await;
        assert_eq!(asked(&counts), [1, 1, 0]);
        assert_eq!(s["gh"]["state"], "signedIn");
        assert_eq!(s["prs"], serde_json::json!([]));
    }

    #[tokio::test]
    async fn stopping_a_host_empties_its_rows_and_taking_it_up_reads_in_manual_too() {
        let (sources, tx, counts) = counted_sources(BOTH);
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        let (_projects_tx, projects_rx) = watch::channel(0u64);
        tokio::spawn(run_wakes(Arc::clone(&feed), projects_rx, None));
        feed.request_read();
        let s = frame_where(&mut rx, settled).await;
        assert_eq!(s["prs"].as_array().map(Vec::len), Some(1));
        assert_eq!(s["notices"].as_array().map(Vec::len), Some(1));

        // Neither: nothing is held, and there is no reading to give a time to.
        tx.send_replace(CodeHosts {
            github: false,
            gitlab: false,
        });
        let s = frame_where(&mut rx, |s| s["uses"]["gitlab"] == false).await;
        assert_eq!(s["reading"], false);
        assert_eq!(s["readAtMs"], Value::Null);
        assert_eq!(s["prsReadAtMs"], Value::Null);
        assert_eq!(s["gh"], Value::Null);
        assert_eq!(s["prs"], serde_json::json!([]));
        assert_eq!(s["notices"], serde_json::json!([]));
        assert_eq!(asked(&counts), [1, 1, 1], "and nothing was asked to say so");

        tx.send_replace(BOTH);
        let s = frame_where(&mut rx, settled).await;
        assert_eq!(asked(&counts), [2, 2, 2]);
        assert_eq!(s["prs"].as_array().map(Vec::len), Some(1));
    }

    #[tokio::test]
    async fn stopping_github_ends_its_listeners_and_clears_its_trouble() {
        let (tx, uses) = watch::channel(BOTH);
        let (mut sources, started, retired) = listening_sources(None);
        sources.uses = uses;
        let (feed, mut rx) = holding_with(sources, CheckOutcome::Pending);
        {
            let mut s = feed.snapshot.lock();
            s.error = Some("GitHub did not answer".to_string());
            s.rate_limit = Some(RateLimit {
                cost: 1,
                remaining: 0,
            });
        }
        feed.apply_watch();
        assert_eq!(started.lock().len(), 1);
        assert!(feed.watch.lock().timer.is_some());
        feed.snapshot.lock().events_off = Some("HTTP 403".to_string());

        tx.send_replace(CodeHosts {
            github: false,
            gitlab: true,
        });
        feed.request_read();
        let s = frame_where(&mut rx, |s| s["timer"] == "idle").await;
        assert_eq!(s["prs"], serde_json::json!([]));
        assert_eq!(s["error"], Value::Null);
        assert_eq!(s["rateLimit"], Value::Null);
        assert_eq!(s["eventsOff"], Value::Null);
        let watch = feed.watch.lock();
        assert!(watch.listeners.is_empty());
        assert!(watch.timer.is_none());
        assert!(
            retired.lock().is_empty(),
            "the PR is still open, so its shared subscription is left to lapse"
        );
    }

    fn merge_request(url: &str) -> LookoutPr {
        LookoutPr {
            forge: Forge::GitLab,
            host: "git.acme.test".to_string(),
            url: url.to_string(),
            ..bare_pr("team/rocket", 4, "throttle", &[])
        }
    }

    #[tokio::test]
    async fn gitlab_reads_without_gh_and_a_failed_host_keeps_its_merge_requests() {
        let url = "https://git.acme.test/team/rocket/-/merge_requests/4";
        let reads = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let (mut sources, _) = quiet_sources(None);
        sources.prober = Arc::new(gh_setup::stopped);
        sources.gitlab = Arc::new(move |_origins| {
            // The first read answers; every later one fails on the host.
            let first = reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0;
            Box::pin(async move {
                let mut read = HostsRead {
                    repos: vec![LookoutRepo {
                        forge: Forge::GitLab,
                        host: "git.acme.test".to_string(),
                        ..repo("team/rocket")
                    }],
                    ..HostsRead::default()
                };
                if first {
                    read.prs.push(merge_request(url));
                } else {
                    read.notices.push("Couldn't read git.acme.test".to_string());
                    read.failed_hosts.insert("git.acme.test".to_string());
                }
                read
            })
        });
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);

        feed.request_read();
        let good = frame_where(&mut rx, |s| s["readAtMs"].is_i64() && s["reading"] == false).await;
        assert_eq!(good["prs"][0]["forge"], "gitlab");
        assert_eq!(good["repos"][0]["forge"], "gitlab");
        assert!(good["prsReadAtMs"].is_i64());

        feed.request_read();
        let failed = frame_where(&mut rx, |s| {
            s["reading"] == false && s["notices"].as_array().is_some_and(|n| !n.is_empty())
        })
        .await;
        assert_eq!(failed["prs"][0]["url"], url);
        assert_eq!(failed["prsReadAtMs"], good["prsReadAtMs"]);
    }

    #[test]
    fn a_read_replaces_only_its_own_slice_and_keeps_a_failed_hosts_rows() {
        let other = LookoutPr {
            host: "git.other.test".to_string(),
            ..merge_request("https://git.other.test/team/rocket/-/merge_requests/4")
        };
        let mine = merge_request("https://git.acme.test/team/rocket/-/merge_requests/4");
        let mut snapshot = LookoutSnapshot::unread(UpdateMode::Automatic, BOTH);
        snapshot.put(Slice::GitLab, Vec::new(), vec![mine.clone(), other], |_| {
            false
        });
        snapshot.put(Slice::DotCom, Vec::new(), Vec::new(), |_| false);
        assert_eq!(snapshot.prs.len(), 2);
        // A failed host keeps its own row; the other host's answer replaces it.
        let kept = snapshot.put(Slice::GitLab, Vec::new(), vec![mine], |pr| {
            pr.host == "git.other.test"
        });
        assert!(kept);
        assert_eq!(snapshot.prs.len(), 2);
    }

    #[tokio::test]
    async fn rows_show_while_another_service_has_not_answered() {
        let (mut sources, _) = quiet_sources(None);
        sources.prober = Arc::new(gh_setup::stopped);
        sources.enterprise = Arc::new(|_origins| Box::pin(std::future::pending()));
        sources.gitlab = Arc::new(|_origins| {
            Box::pin(async {
                HostsRead {
                    prs: vec![merge_request(
                        "https://git.acme.test/team/rocket/-/merge_requests/4",
                    )],
                    ..HostsRead::default()
                }
            })
        });
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);

        feed.request_read();
        let early = frame_where(&mut rx, |s| {
            s["prs"].as_array().is_some_and(|p| !p.is_empty())
        })
        .await;
        assert_eq!(early["reading"], true);
        assert_eq!(early["prs"][0]["host"], "git.acme.test");
    }

    #[test]
    fn a_merge_request_a_session_opened_is_linked_by_its_url() {
        let out = "https://git.acme.test/team/rocket/-/merge_requests/4\n";
        for command in [
            "glab mr create --fill",
            "git push -o merge_request.create origin throttle",
        ] {
            assert_eq!(
                created_pr(command, out).map(|p| p.2).as_deref(),
                Some(out.trim())
            );
        }
        assert_eq!(created_pr("glab mr view 4", out), None);

        let mut prs = vec![merge_request(out.trim())];
        let mut link = link_row("team/rocket", 4, "creator");
        link.url = out.trim().to_string();
        // The same path and number on another server is another request.
        let other = link_row("team/rocket", 4, "elsewhere");
        link_sessions(&mut prs, &[other, link], &[], &describe_all_but(""));
        assert_eq!(
            prs[0].session.as_ref().map(|s| s.session_id.as_str()),
            Some("creator")
        );
    }

    /// Wait for the first frame `done` accepts.
    async fn frame_where(rx: &mut watch::Receiver<Frame>, done: impl Fn(&Value) -> bool) -> Value {
        tokio::time::timeout(Duration::from_secs(20), async {
            loop {
                let s: Value =
                    serde_json::from_slice(&rx.borrow_and_update().payload).expect("json");
                if done(&s) {
                    return s;
                }
                rx.changed().await.expect("feed alive");
            }
        })
        .await
        .expect("the frame arrives")
    }

    fn settled(s: &Value) -> bool {
        !s["readAtMs"].is_null() && s["reading"] == false
    }

    #[tokio::test]
    async fn with_no_kept_mode_the_timer_is_the_mode_and_nothing_is_saved() {
        let (sources, saved) = quiet_sources(None);
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        assert_eq!(frame_where(&mut rx, |_| true).await["mode"], "automatic");
        feed.request_read();
        let s = frame_where(&mut rx, settled).await;
        assert_eq!(s["mode"], "automatic");
        assert!(saved.lock().is_empty());
    }

    #[tokio::test]
    async fn a_kept_mode_is_the_first_frame_s() {
        let (sources, saved) = quiet_sources(Some(UpdateMode::Manual));
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        assert_eq!(frame_where(&mut rx, |_| true).await["mode"], "manual");
        feed.request_read();
        let s = frame_where(&mut rx, settled).await;
        assert_eq!(s["mode"], "manual");
        assert_eq!(s["timer"], Value::Null, "Manual has no timer");
        assert!(saved.lock().is_empty());
    }

    #[tokio::test]
    async fn a_picked_mode_is_taken_and_kept() {
        let (sources, saved) = quiet_sources(Some(UpdateMode::Automatic));
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        feed.set_mode(UpdateMode::Manual);
        assert_eq!(frame_where(&mut rx, |_| true).await["mode"], "manual");
        feed.set_mode(UpdateMode::Automatic);
        frame_where(&mut rx, |s| s["mode"] == "automatic").await;
        assert_eq!(
            *saved.lock(),
            vec![UpdateMode::Manual, UpdateMode::Automatic]
        );
    }

    #[tokio::test]
    async fn a_read_with_no_projects_publishes_a_reading_and_no_rows() {
        let (sources, _) = quiet_sources(Some(UpdateMode::Manual));
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        // The first frame on the watch is the unread snapshot.
        let first: Value = serde_json::from_slice(&rx.borrow_and_update().payload).expect("json");
        assert_eq!(first["readAtMs"], Value::Null);
        feed.request_read();
        let settled = frame_where(&mut rx, settled).await;
        assert_eq!(settled["repos"], serde_json::json!([]));
        assert_eq!(settled["prs"], serde_json::json!([]));
        assert_eq!(settled["gh"]["state"], "signedIn");
        assert_eq!(settled["error"], Value::Null);
        // No PRs from a good read, so no time for them.
        assert_eq!(settled["prsReadAtMs"], Value::Null);
        assert!(!settled["readAtMs"].is_null());
    }

    #[tokio::test]
    async fn a_read_that_panics_says_so_and_the_next_read_runs() {
        let (mut sources, _) = quiet_sources(Some(UpdateMode::Manual));
        let first = Arc::new(std::sync::atomic::AtomicBool::new(true));
        sources.projects = Arc::new(move || {
            if first.swap(false, std::sync::atomic::Ordering::SeqCst) {
                panic!("a read that panics");
            }
            Vec::new()
        });
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        feed.request_read();
        let s = frame_where(&mut rx, |s| !s["error"].is_null()).await;
        assert_eq!(s["reading"], false);
        feed.request_read();
        let s = frame_where(&mut rx, settled).await;
        assert_eq!(s["error"], Value::Null, "the next read ran and settled");
    }

    #[test]
    fn what_a_search_matched_past_what_it_returned_is_counted() {
        let body = serde_json::json!({"data": {
            "rateLimit": {"cost": 1, "remaining": 4999},
            "s0": {"issueCount": 103, "nodes": [{}, {}, {}]},
            "s1": {"issueCount": 2, "nodes": [{}, {}]}
        }});
        assert_eq!(hidden_prs(&body), 100);
        assert_eq!(hidden_prs(&fixture()), 0);
        let pr = pr_of(
            &serde_json::json!({
                "number": 1, "repository": {"nameWithOwner": "o/r"},
                "commits": {"nodes": [{"commit": {"statusCheckRollup": {
                    "state": "PENDING",
                    "contexts": {"totalCount": 130, "nodes": [
                        {"__typename": "StatusContext", "context": "ci", "state": "PENDING"}
                    ]}
                }}}]}
            }),
            &[],
        )
        .expect("a PR");
        assert_eq!(pr.checks_hidden, 129);
    }

    fn check(outcome: CheckOutcome) -> LookoutCheck {
        LookoutCheck {
            name: "ci".into(),
            workflow: None,
            outcome,
            job_id: None,
            run_id: None,
            url: None,
            reason: None,
        }
    }

    #[test]
    fn a_pr_pulses_pending_from_a_shown_check_or_the_rollup_of_hidden_ones() {
        let mut pr = bare_pr("o/r", 1, "b", &[]);
        pr.head_oid = "abc".into();
        pr.checks = vec![check(CheckOutcome::Passed), check(CheckOutcome::Pending)];
        let p = pulse(&pr);
        assert_eq!((p.head.as_str(), p.checks, p.pending), ("abc", 2, true));

        pr.checks = vec![check(CheckOutcome::Passed)];
        assert!(!pulse(&pr).pending);
        pr.checks_hidden = 40;
        pr.checks_state = Some("SUCCESS".into());
        assert!(!pulse(&pr).pending);
        pr.checks_state = Some("PENDING".into());
        let p = pulse(&pr);
        assert_eq!((p.checks, p.pending), (41, true));
    }

    #[tokio::test]
    async fn what_setup_learns_of_gh_reaches_a_card_stopped_for_want_of_it() {
        let missing = |offer: Option<&str>| GhView {
            state: GhState::Missing,
            offer: offer.map(str::to_string),
            download: offer.is_none().then_some("https://example.com"),
        };
        let (feed, mut rx) = LookoutFeed::with_sources(quiet_sources(None).0, None);
        // A feed that has not asked is told nothing: its first read asks.
        feed.hear_gh(missing(None));
        assert_eq!(frame_where(&mut rx, |_| true).await["gh"], Value::Null);

        // Stopped, it shows the command the wizard came to show.
        feed.snapshot.lock().gh = Some(missing(None));
        feed.hear_gh(missing(Some("install it")));
        let s = frame_where(&mut rx, |s| s["gh"]["state"] == "missing").await;
        assert_eq!(s["gh"]["offer"], "install it");
        assert_eq!(s["readAtMs"], Value::Null, "and it does not read");

        // Ready, it makes the read it could not make.
        feed.hear_gh(ready_gh());
        let s = frame_where(&mut rx, settled).await;
        assert_eq!(s["gh"]["state"], "signedIn");

        // A `gh` that works is not undone by a check that went wrong.
        feed.hear_gh(gh_setup::stopped());
        assert_eq!(
            frame_where(&mut rx, |_| true).await["gh"]["state"],
            "signedIn"
        );
    }

    /// A timer-mode feed holding one PR whose check is `outcome`, signed in.
    fn holding(outcome: CheckOutcome) -> (Arc<LookoutFeed>, watch::Receiver<Frame>) {
        holding_with(quiet_sources(Some(UpdateMode::Automatic)).0, outcome)
    }

    /// [`holding`], from `sources`.
    fn holding_with(
        sources: Sources,
        outcome: CheckOutcome,
    ) -> (Arc<LookoutFeed>, watch::Receiver<Frame>) {
        let (feed, rx) = LookoutFeed::with_sources(sources, None);
        {
            let mut s = feed.snapshot.lock();
            s.gh = Some(ready_gh());
            let mut pr = bare_pr("o/r", 1, "b", &[]);
            pr.head_oid = "abc".into();
            pr.checks = vec![check(outcome)];
            s.prs = vec![pr];
        }
        (feed, rx)
    }

    #[tokio::test]
    async fn a_running_check_arms_the_timer_and_finished_ones_idle_it() {
        let (feed, mut rx) = holding(CheckOutcome::Pending);
        feed.apply_watch();
        assert_eq!(frame_where(&mut rx, |_| true).await["timer"], "running");
        assert!(feed.watch.lock().timer.is_some());

        feed.snapshot.lock().prs[0].checks = vec![check(CheckOutcome::Passed)];
        feed.apply_watch();
        assert_eq!(frame_where(&mut rx, |_| true).await["timer"], "idle");
        let watch = feed.watch.lock();
        assert!(watch.timer.is_none());
        assert_eq!(watch.running_since, None);
    }

    #[tokio::test]
    async fn the_timer_stops_at_its_horizon_and_refresh_starts_it_again() {
        let (feed, mut rx) = holding(CheckOutcome::Pending);
        feed.watch.lock().running_since = Some(now_ms() - lookout_modes::WATCH_HORIZON_MS);
        feed.apply_watch();
        assert_eq!(frame_where(&mut rx, |_| true).await["timer"], "stopped");
        assert!(feed.watch.lock().timer.is_none());

        feed.refresh();
        assert_eq!(feed.watch.lock().running_since, None, "a fresh horizon");
    }

    #[tokio::test]
    async fn manual_has_no_timer_whatever_the_checks() {
        let (feed, mut rx) = holding(CheckOutcome::Pending);
        feed.set_mode(UpdateMode::Manual);
        let s = frame_where(&mut rx, |s| s["mode"] == "manual").await;
        assert_eq!(s["timer"], Value::Null);
        assert!(feed.watch.lock().timer.is_none());
    }

    /// The PRs a stand-in was handed, in order.
    type Urls = Arc<Mutex<Vec<String>>>;

    /// Sources whose listener records each PR it is started on and then
    /// either never ends or ends at once with `exit`, and whose retirer
    /// records each PR it is asked to retire.
    fn listening_sources(exit: Option<ListenerExit>) -> (Sources, Urls, Urls) {
        let (mut sources, _) = quiet_sources(Some(UpdateMode::Automatic));
        let (started, retired) = (
            Arc::new(Mutex::new(Vec::new())),
            Arc::new(Mutex::new(Vec::new())),
        );
        let (starts, retires) = (Arc::clone(&started), Arc::clone(&retired));
        sources.listener = Arc::new(move |_gh, url: String, _on_read| {
            starts.lock().push(url);
            let exit = exit.clone();
            Box::pin(async move {
                match exit {
                    Some(exit) => exit,
                    None => std::future::pending().await,
                }
            })
        });
        sources.retirer = Arc::new(move |_gh, url: String| {
            retires.lock().push(url);
            Box::pin(async {})
        });
        (sources, started, retired)
    }

    const PR_URL: &str = "https://github.com/o/r/pull/1";

    #[tokio::test]
    async fn automatic_listens_to_each_open_pr_and_manual_ends_every_listener() {
        let (sources, started, _) = listening_sources(None);
        let (feed, _rx) = holding_with(sources, CheckOutcome::Passed);
        feed.apply_watch();
        feed.apply_watch();
        assert_eq!(*started.lock(), vec![PR_URL.to_string()], "started once");
        assert!(feed.watch.lock().listeners.contains_key(PR_URL));

        feed.set_mode(UpdateMode::Manual);
        assert!(feed.watch.lock().listeners.is_empty());
    }

    #[tokio::test]
    async fn an_account_that_cannot_listen_keeps_the_timer_and_refresh_tries_again() {
        let refusal = "HTTP 403: Event subscriptions are not enabled for this account";
        let (sources, started, _) = listening_sources(Some(ListenerExit::Off(refusal.into())));
        let (feed, mut rx) = holding_with(sources, CheckOutcome::Pending);
        feed.apply_watch();
        let s = frame_where(&mut rx, |s| !s["eventsOff"].is_null()).await;
        assert_eq!(s["eventsOff"], refusal);
        assert_eq!(s["mode"], "automatic", "the mode stays");
        assert_eq!(s["timer"], "running", "the timer still watches the checks");
        assert!(feed.watch.lock().listeners.is_empty());
        assert_eq!(started.lock().len(), 1, "no listener is started while off");
        feed.apply_watch();
        assert_eq!(started.lock().len(), 1);

        feed.refresh();
        let s = frame_where(&mut rx, |s| s["eventsOff"].is_null()).await;
        assert_eq!(s["mode"], "automatic");
    }

    #[tokio::test]
    async fn a_listener_that_stops_leaves_its_pr_to_the_timer_until_refresh() {
        let (sources, started, _) =
            listening_sources(Some(ListenerExit::Stopped("HTTP 404: Not Found".into())));
        let (feed, mut rx) = holding_with(sources, CheckOutcome::Pending);
        feed.apply_watch();
        tokio::time::timeout(Duration::from_secs(20), async {
            while !feed.watch.lock().stopped.contains(PR_URL) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the listener's end is answered");
        feed.apply_watch();
        assert_eq!(started.lock().len(), 1, "a stopped PR is not restarted");
        assert_eq!(
            frame_where(&mut rx, |_| true).await["eventsOff"],
            Value::Null
        );
        feed.refresh();
        assert!(feed.watch.lock().stopped.is_empty());
    }

    #[tokio::test]
    async fn the_card_on_screen_keeps_the_timer_armed_and_hidden_lets_it_idle() {
        let (feed, _rx) = holding(CheckOutcome::Passed);
        feed.apply_watch();
        assert!(feed.watch.lock().timer.is_none(), "no checks, not shown");
        feed.set_card_shown(true);
        tokio::time::timeout(Duration::from_secs(20), async {
            while feed.watch.lock().timer.is_none() {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("showing the card arms the timer");
        feed.set_card_shown(false);
        tokio::time::timeout(Duration::from_secs(20), async {
            while feed.watch.lock().timer.is_some() {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("hiding it lets the timer idle");
    }

    /// A feed holding one finished PR, shown on screen, whose user has been
    /// idle for `idle`, and the count of reads it runs.
    fn shown_with_idle(idle: Duration) -> (Arc<LookoutFeed>, Arc<std::sync::atomic::AtomicUsize>) {
        let (mut sources, _) = quiet_sources(Some(UpdateMode::Automatic));
        let reads = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counter = Arc::clone(&reads);
        sources.projects = Arc::new(move || {
            counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Vec::new()
        });
        sources.input_idle = crate::semantic::InputIdle::from_fn(move || Some(idle));
        let (feed, _rx) = holding_with(sources, CheckOutcome::Passed);
        feed.card_shown
            .store(true, std::sync::atomic::Ordering::Relaxed);
        (feed, reads)
    }

    #[tokio::test]
    async fn a_tick_reads_while_the_user_is_at_the_machine_and_not_while_away() {
        let (away, reads) = shown_with_idle(lookout_modes::PRESENT_WITHIN);
        away.tick();
        tokio::task::yield_now().await;
        assert_eq!(reads.load(std::sync::atomic::Ordering::SeqCst), 0);
        assert!(away.watch.lock().timer.is_some(), "the next tick is armed");

        let (present, reads) = shown_with_idle(Duration::from_secs(5));
        present.tick();
        tokio::time::timeout(Duration::from_secs(20), async {
            while reads.load(std::sync::atomic::Ordering::SeqCst) == 0 {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("a tick with the user present reads");
    }

    #[tokio::test]
    async fn a_pr_that_closed_has_its_subscription_retired() {
        let (sources, _, retired) = listening_sources(None);
        let (feed, _rx) = holding_with(sources, CheckOutcome::Passed);
        feed.snapshot.lock().repos = vec![LookoutRepo {
            name_with_owner: "o/r".into(),
            projects: Vec::new(),
            forge: Forge::GitHub,
            host: "github.com".to_string(),
        }];
        feed.apply_watch();
        assert!(retired.lock().is_empty());
        feed.snapshot.lock().prs.clear();
        feed.apply_watch();
        assert_eq!(*retired.lock(), vec![PR_URL.to_string()]);
        assert!(feed.watch.lock().listeners.is_empty());
    }

    #[test]
    fn a_pr_opened_or_a_push_from_any_shell_wakes_the_card_and_a_pr_is_linked() {
        let shell = crate::shell_ledger::ShellLedger::open_in_memory().unwrap();
        let mut rx = shell.watch_session_activity();
        rx.borrow_and_update();
        let answer = |command: &str, output: &str| {
            note_session_command(&shell, None, command, output, "s-1", "/work/rocket")
        };

        answer("ls -la", "");
        assert!(
            !rx.has_changed().unwrap(),
            "any other command wakes nothing"
        );
        assert!(!concerns_lookout("ls -la"));

        answer("git push -u origin topic", "");
        assert!(rx.has_changed().unwrap(), "a push wakes the card");
        rx.borrow_and_update();

        let url = "https://github.com/acme/rocket/pull/7";
        assert!(concerns_lookout("gh pr create --fill"));
        answer(
            "gh pr create --fill",
            &format!("Creating pull request\n{url}\n"),
        );
        assert!(rx.has_changed().unwrap(), "a PR opened wakes the card");
        rx.borrow_and_update();
        let links = shell.pr_links().unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(links[0].url, url);
        assert_eq!(links[0].tug_session_id, "s-1");

        answer("gh pr create --fill", &format!("{url}\n"));
        assert!(rx.has_changed().unwrap(), "a PR already linked still wakes");
    }

    #[test]
    fn a_git_push_is_seen_anywhere_in_a_line_and_nothing_else_is() {
        assert!(runs_git_push("git push"));
        assert!(runs_git_push("cd /w && /usr/bin/git push -u origin topic"));
        assert!(!runs_git_push("git pull"));
        assert!(!runs_git_push("git stash push"));
    }

    #[tokio::test]
    async fn in_automatic_a_launch_and_session_activity_each_cause_a_read() {
        let (mut sources, _) = quiet_sources(Some(UpdateMode::Automatic));
        let reads = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counter = Arc::clone(&reads);
        sources.projects = Arc::new(move || {
            counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Vec::new()
        });
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        let (_projects_tx, projects_rx) = watch::channel(0u64);
        let (activity_tx, activity_rx) = watch::channel(0u64);
        tokio::spawn(run_wakes(Arc::clone(&feed), projects_rx, Some(activity_rx)));
        let count = |n: usize| {
            let reads = Arc::clone(&reads);
            move |s: &Value| {
                reads.load(std::sync::atomic::Ordering::SeqCst) >= n && s["reading"] == false
            }
        };
        frame_where(&mut rx, count(1)).await;
        activity_tx.send_modify(|n| *n += 1);
        frame_where(&mut rx, count(2)).await;
    }
}
