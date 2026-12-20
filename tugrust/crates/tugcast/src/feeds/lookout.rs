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
//! `LOOKOUT_INPUT` in every mode; beyond those, the update mode the user picks
//! causes reads: a listener's events in Live, a 60 s timer, or nothing in
//! Manual ([`super::lookout_live`]). Two wakes read as the mode allows
//! ([`run_wakes`]): the open projects changing, and a session opening a PR.
//! After every read the feed brings the listeners and the timer into line
//! with the mode and the PRs it just read.
//!
//! **Nothing is dropped silently.** A search returns at most 100 PRs per batch
//! and 100 checks per PR; what lies past either is counted (`prsHidden`,
//! `checksHidden`) and the card says how many it is not showing.
//!
//! **Tug holds no token.** `gh` holds the sign-in; when it is missing or
//! signed out, the snapshot says so with the command that fixes it
//! ([`tugcore::host_tools::GhState`]) and no read is attempted.
//!
//! **A PR is tied to a session by what Tug saw, never by a guess.** The
//! strongest tie is the session whose Bash call ran `gh pr create` and whose
//! result printed the PR's URL, kept in the shell ledger as the call ended
//! ([`created_pr`]). Failing that, the line whose `/push` receipt names the
//! PR's head branch from one of the PR's projects ([`pushed_branch`]). A PR
//! with neither shows no session, and a private session is never shown.

use std::collections::{BTreeMap, BTreeSet, HashMap};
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

use super::lookout_live::{
    self, LIVE_LISTENER_CAP, ListenerExit, UpdateMode, Wake, choose_mode, first_use_mode,
    over_cap_note, plan_listeners, timer_wanted, wake_reads,
};
use super::workspace_registry::WorkspaceRegistry;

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
    /// `owner/repo`, as GitHub spells it in `nameWithOwner`.
    pub name_with_owner: String,
    /// Every open project whose `origin` is this repo, sorted.
    pub projects: Vec<String>,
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
}

/// One open pull request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LookoutPr {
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
    /// Why Live is not listening to this PR: its listener stopped, in `gh`'s
    /// words, until Refresh starts it again, or the PR is past
    /// [`LIVE_LISTENER_CAP`]. `None` while it listens and in any other mode.
    pub listen_error: Option<String>,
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

/// What `gh` can do, as the card shows it: the probe's state and the command
/// that fixes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhView {
    #[serde(flatten)]
    pub state: GhState,
    /// The command to run in a terminal, when one fixes this state.
    pub offer: Option<String>,
}

impl GhView {
    fn of(state: GhState) -> Self {
        Self {
            offer: state.offer_command().map(str::to_string),
            state,
        }
    }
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
    /// `None` until the first read probes `gh`.
    pub gh: Option<GhView>,
    pub repos: Vec<LookoutRepo>,
    pub prs: Vec<LookoutPr>,
    /// Open PRs the search matched past the 100 per batch it returns.
    pub prs_hidden: i64,
    /// Why the last read failed, in the words that came back.
    pub error: Option<String>,
    pub rate_limit: Option<RateLimit>,
    /// How reads are caused, or `None` before first use has chosen.
    pub mode: Option<UpdateMode>,
    /// Why the mode is not what was asked: a refusal of Live, or the reason
    /// the card fell to Manual. Cleared when a mode is next chosen.
    pub mode_notice: Option<String>,
}

impl LookoutSnapshot {
    fn unread(mode: Option<UpdateMode>) -> Self {
        Self {
            mode,
            mode_notice: None,
            reading: false,
            read_at_ms: None,
            gh: None,
            repos: Vec::new(),
            prs: Vec::new(),
            prs_hidden: 0,
            error: None,
            rate_limit: None,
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

/// The fields every PR in every batch is read with.
const PR_FIELDS: &str = "nodes { ... on PullRequest { number title url state isDraft \
    headRefName headRefOid baseRefName mergeable reviewDecision updatedAt \
    repository { nameWithOwner } \
    commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 100) { totalCount nodes { \
    __typename \
    ... on CheckRun { databaseId name status conclusion detailsUrl \
      checkSuite { workflowRun { databaseId workflow { name } } } } \
    ... on StatusContext { context state targetUrl } \
    } } } } } } } }";

/// The one GraphQL document for `batches`: an aliased `search` per batch,
/// `s0`, `s1`, …, each taking its string from the variable of the same name.
pub fn graphql_document(batches: &[String]) -> String {
    let vars: Vec<String> = (0..batches.len())
        .map(|i| format!("$s{i}: String!"))
        .collect();
    let fields: Vec<String> = (0..batches.len())
        .map(|i| {
            format!(
                "s{i}: search(query: $s{i}, type: ISSUE, first: {SEARCH_FIRST}) {{ issueCount {PR_FIELDS} }}"
            )
        })
        .collect();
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
        }),
        "StatusContext" => Some(LookoutCheck {
            name: node["context"].as_str()?.to_string(),
            workflow: None,
            outcome,
            job_id: None,
            run_id: None,
            url: node["targetUrl"].as_str().map(str::to_string),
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
        listen_error: None,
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

/// Set each row's `listen_error` for `mode`: in Live, a stopped listener's
/// reason, or the cap's note past [`LIVE_LISTENER_CAP`]; in any other mode,
/// nothing. Whether any row changed.
fn listen_notes(
    prs: &mut [LookoutPr],
    mode: Option<UpdateMode>,
    stopped: &BTreeMap<String, String>,
) -> bool {
    let mut changed = false;
    for (index, pr) in prs.iter_mut().enumerate() {
        let note = match mode {
            Some(UpdateMode::Live) => stopped
                .get(&pr.url)
                .cloned()
                .or_else(|| (index >= LIVE_LISTENER_CAP).then(over_cap_note)),
            _ => None,
        };
        if pr.listen_error != note {
            pr.listen_error = note;
            changed = true;
        }
    }
    changed
}

// ── The session link ───────────────────────────────────────────────────────

/// Whether `command` runs `gh pr create`: the three words in order, with `gh`
/// spelled bare or as a path, anywhere in a compound line.
fn runs_gh_pr_create(command: &str) -> bool {
    let words: Vec<&str> = command
        .split(|c: char| c.is_whitespace() || matches!(c, ';' | '&' | '|' | '(' | ')'))
        .filter(|w| !w.is_empty())
        .collect();
    words
        .windows(3)
        .any(|w| (w[0] == "gh" || w[0].ends_with("/gh")) && w[1] == "pr" && w[2] == "create")
}

/// The `owner/repo` and number of a `https://github.com/<owner>/<repo>/pull/<n>`
/// URL at the start of `text`, and the URL itself.
fn pull_url_at(text: &str) -> Option<(String, i64, String)> {
    let rest = text.strip_prefix("https://github.com/")?;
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
    let url = format!("https://github.com/{repo_name}/pull/{number}");
    Some((repo_name, number, url))
}

/// The PR a Bash call opened: its `owner/repo`, number and URL, when the
/// command ran `gh pr create` and its output printed a PR URL. `gh` prints the
/// new PR's URL as its last line, so the last URL in the output is the one.
pub fn created_pr(command: &str, output: &str) -> Option<(String, i64, String)> {
    if !runs_gh_pr_create(command) {
        return None;
    }
    output
        .match_indices("https://github.com/")
        .filter_map(|(at, _)| pull_url_at(&output[at..]))
        .last()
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
            .filter(|l| l.repo.eq_ignore_ascii_case(&pr.repo) && l.number == pr.number)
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
async fn run_query(gh: &Path, batches: &[String]) -> Result<Value, String> {
    let mut cmd = tokio::process::Command::from(tugcore::host_tools::gh_command(gh));
    cmd.args(["api", "graphql", "-f"])
        .arg(format!("query={}", graphql_document(batches)));
    for (i, batch) in batches.iter().enumerate() {
        cmd.arg("-f").arg(format!("s{i}={batch}"));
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

/// Where the open projects are.
type ProjectSource = Arc<dyn Fn() -> Vec<PathBuf> + Send + Sync>;

/// How `gh` is probed: [`tugcore::host_tools::gh_probe`] in the product, a
/// fixed answer in a test, which must not reach the network.
type GhProber = Arc<dyn Fn() -> GhState + Send + Sync>;

/// How the eligibility for Live is asked: [`lookout_live::check_eligibility`]
/// in the product, a fixed answer in a test.
type EligibilityCheck =
    Arc<dyn Fn(PathBuf) -> Pin<Box<dyn Future<Output = Result<(), String>> + Send>> + Send + Sync>;

/// Where the update mode is kept: tugbank in the product, nowhere in a test.
pub struct ModeBank {
    load: Box<dyn Fn() -> Option<UpdateMode> + Send + Sync>,
    save: Box<dyn Fn(UpdateMode) + Send + Sync>,
}

impl ModeBank {
    /// The mode kept in tugbank under [`lookout_live::LOOKOUT_DOMAIN`]. With
    /// no bank the mode lives only as long as tugcast does.
    pub fn tugbank(bank: Option<Arc<tugbank_core::TugbankClient>>) -> Self {
        let reader = bank.clone();
        Self {
            load: Box::new(move || {
                match reader
                    .as_ref()?
                    .get(lookout_live::LOOKOUT_DOMAIN, lookout_live::UPDATE_MODE_KEY)
                {
                    Ok(Some(tugbank_core::Value::String(s))) => UpdateMode::parse(&s),
                    _ => None,
                }
            }),
            save: Box::new(move |mode| {
                let Some(bank) = bank.as_ref() else { return };
                if let Err(e) = bank.set(
                    lookout_live::LOOKOUT_DOMAIN,
                    lookout_live::UPDATE_MODE_KEY,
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
    eligibility: EligibilityCheck,
    mode_bank: ModeBank,
}

/// The listeners and the timer the mode runs.
#[derive(Default)]
struct LiveState {
    /// Each running listener by its PR's URL, with the id that tells a
    /// listener from a later one on the same PR.
    listeners: HashMap<String, (u64, tokio::task::AbortHandle)>,
    /// PRs whose listener stopped, with the reason, until Refresh.
    stopped: BTreeMap<String, String>,
    /// The timer mode's next read, while one is armed.
    timer: Option<tokio::task::AbortHandle>,
    next_id: u64,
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
    live: Mutex<LiveState>,
    /// How many mode picks have been asked. A pick applies only while it is
    /// the latest, so a slow Live check never overrides a later pick.
    mode_asks: Mutex<u64>,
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
                prober: Arc::new(tugcore::host_tools::gh_probe),
                eligibility: Arc::new(|gh: PathBuf| {
                    Box::pin(async move { lookout_live::check_eligibility(&gh).await })
                }),
                mode_bank,
            },
            links.map(Arc::new),
        )
    }

    fn with_sources(
        sources: Sources,
        links: Option<Arc<SessionLinks>>,
    ) -> (Arc<Self>, watch::Receiver<Frame>) {
        let snapshot = LookoutSnapshot::unread((sources.mode_bank.load)());
        let (tx, rx) = watch::channel(snapshot.frame());
        (
            Arc::new(Self {
                tx,
                snapshot: Mutex::new(snapshot),
                sources,
                links,
                pending: Mutex::new(ReadState::default()),
                live: Mutex::new(LiveState::default()),
                mode_asks: Mutex::new(0),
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
    /// reads and never a queue. After each read the listeners and the timer
    /// are brought into line with what it read.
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
                run.feed.reconcile().await;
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

    /// The Refresh button: a read, and in Live a fresh start for every
    /// listener that stopped.
    pub fn refresh(self: &Arc<Self>) {
        self.live.lock().stopped.clear();
        self.request_read();
    }

    /// One read: probe `gh` when it was not known signed in, read the repo
    /// set, run the query, publish.
    async fn read_once(&self) {
        self.publish(|s| s.reading = true);

        let known_ready = self
            .snapshot
            .lock()
            .gh
            .as_ref()
            .is_some_and(|g| g.state.is_ready());
        let mut gh = if known_ready {
            self.snapshot.lock().gh.clone().map(|g| g.state)
        } else {
            None
        };
        if gh.is_none() {
            gh = Some(self.probe_gh().await);
        }
        let gh = gh.unwrap_or(GhState::Missing);

        let dirs = (self.sources.projects)();
        let mut origins = Vec::new();
        for dir in &dirs {
            if let Some(url) = origin_url(dir).await {
                origins.push((dir.to_string_lossy().into_owned(), url));
            }
        }
        let repos = repo_set(&origins);

        let path = match &gh {
            GhState::SignedIn { path, .. } => Some(PathBuf::from(path)),
            _ => None,
        };
        let Some(path) = path else {
            debug!("lookout: gh is not ready; no read");
            self.publish(|s| {
                s.reading = false;
                s.read_at_ms = Some(now_ms());
                s.gh = Some(GhView::of(gh));
                s.repos = repos;
                s.prs.clear();
                s.prs_hidden = 0;
                s.error = None;
            });
            return;
        };

        if repos.is_empty() {
            self.publish(|s| {
                s.reading = false;
                s.read_at_ms = Some(now_ms());
                s.gh = Some(GhView::of(gh));
                s.repos = repos;
                s.prs.clear();
                s.prs_hidden = 0;
                s.error = None;
            });
            return;
        }

        let batches = search_batches(&repos);
        let mut outcome = run_query(&path, &batches)
            .await
            .and_then(|body| parse_response(&body, &repos).map(|r| (r, hidden_prs(&body))));
        if let (Ok(((prs, _), _)), Some(links)) = (&mut outcome, &self.links) {
            *prs = links.apply(std::mem::take(prs)).await;
        }
        // A failed read may be a sign-in that went bad since it was known
        // good; probe again so the card offers the fix rather than an error.
        let gh = match &outcome {
            Ok(_) => gh,
            Err(_) => self.probe_gh().await,
        };
        let stopped = self.live.lock().stopped.clone();
        self.publish(|s| {
            s.reading = false;
            s.read_at_ms = Some(now_ms());
            s.gh = Some(GhView::of(gh));
            s.repos = repos;
            match outcome {
                Ok(((mut prs, rate_limit), hidden)) => {
                    listen_notes(&mut prs, s.mode, &stopped);
                    s.prs = prs;
                    s.prs_hidden = hidden;
                    s.rate_limit = rate_limit;
                    s.error = None;
                }
                // Keep the last PRs on a failed read: the error says the
                // reading is old, and the time beside Refresh says how old.
                Err(message) => s.error = Some(message),
            }
        });
    }

    /// The `gh` the last read found signed in, if it did.
    fn gh_path(&self) -> Option<PathBuf> {
        match self.snapshot.lock().gh.as_ref().map(|g| &g.state) {
            Some(GhState::SignedIn { path, .. }) => Some(PathBuf::from(path)),
            _ => None,
        }
    }

    /// After a read: on first use, choose the default mode from the
    /// eligibility check; then start and end listeners and arm the timer as
    /// the mode wants.
    async fn reconcile(self: &Arc<Self>) {
        let Some(gh) = self.gh_path() else {
            // With no `gh` nothing can listen and nothing is worth a timer.
            self.apply_mode(None);
            return;
        };
        if self.snapshot.lock().mode.is_none() {
            let (mode, notice) = first_use_mode((self.sources.eligibility)(gh.clone()).await);
            // A mode the user chose while the check ran stands.
            if self.snapshot.lock().mode.is_none() {
                self.take_mode(mode, notice);
            }
        }
        self.apply_mode(Some(&gh));
    }

    /// Keep `mode` and show it, with `notice` as the reason beside it.
    fn take_mode(&self, mode: UpdateMode, notice: Option<String>) {
        (self.sources.mode_bank.save)(mode);
        self.publish(|s| {
            s.mode = Some(mode);
            s.mode_notice = notice;
        });
    }

    /// Bring the listeners and the timer into line with the mode and the PRs
    /// last read. With no `gh`, everything running is ended.
    fn apply_mode(self: &Arc<Self>, gh: Option<&Path>) {
        let (mode, open, read_repos) = {
            let s = self.snapshot.lock();
            let mode = if gh.is_some() { s.mode } else { None };
            (
                mode,
                s.prs.iter().map(|p| p.url.clone()).collect::<Vec<_>>(),
                s.repos
                    .iter()
                    .map(|r| r.name_with_owner.clone())
                    .collect::<BTreeSet<_>>(),
            )
        };
        let plan = {
            let mut live = self.live.lock();
            live.stopped.retain(|url, _| open.contains(url));
            let running: BTreeSet<String> = live.listeners.keys().cloned().collect();
            let stopped: BTreeSet<String> = live.stopped.keys().cloned().collect();
            plan_listeners(mode, &open, &running, &stopped, &read_repos)
        };
        for url in &plan.stop {
            let done = plan.retire.contains(url);
            self.end_listener(url, gh.filter(|_| done));
        }
        if let Some(gh) = gh {
            for url in plan.start {
                self.start_listener(url, gh.to_path_buf());
            }
        }
        let stopped = self.live.lock().stopped.clone();
        self.publish_if(|s| listen_notes(&mut s.prs, mode, &stopped));
        let mut live = self.live.lock();
        if !timer_wanted(mode, open.len()) {
            if let Some(timer) = live.timer.take() {
                timer.abort();
            }
        } else if live.timer.is_none() {
            let feed = Arc::clone(self);
            let timer = tokio::spawn(async move {
                tokio::time::sleep(lookout_live::TIMER_INTERVAL).await;
                feed.live.lock().timer = None;
                feed.request_read();
            });
            live.timer = Some(timer.abort_handle());
        }
    }

    /// Start one listener on `url`, unless one already runs.
    fn start_listener(self: &Arc<Self>, url: String, gh: PathBuf) {
        let mut live = self.live.lock();
        if live.listeners.contains_key(&url) {
            return;
        }
        live.next_id += 1;
        let id = live.next_id;
        let feed = Arc::clone(self);
        let listened = url.clone();
        let task = tokio::spawn(async move {
            let reader = Arc::clone(&feed);
            let exit =
                lookout_live::run_listener(&gh, &listened, move || reader.request_read()).await;
            feed.listener_ended(&listened, id, exit, &gh);
        });
        debug!(%url, "lookout: listening");
        live.listeners.insert(url, (id, task.abort_handle()));
    }

    /// End the listener on `url`. With `retire_with`, its PR is done, so its
    /// subscription is deleted through that `gh`; otherwise the subscription
    /// is left, since another listener may share it.
    fn end_listener(&self, url: &str, retire_with: Option<&Path>) {
        let Some((_, task)) = self.live.lock().listeners.remove(url) else {
            return;
        };
        task.abort();
        debug!(%url, "lookout: listener ended");
        if let Some(gh) = retire_with {
            let gh = gh.to_path_buf();
            let url = url.to_string();
            tokio::spawn(async move { lookout_live::delete_subscriptions(&gh, &url).await });
        }
    }

    /// A listener exited by itself. It is never restarted on a timer: the
    /// account's refusal or limit drops the card to Manual, and any other
    /// reason waits on that PR's row for Refresh.
    fn listener_ended(self: &Arc<Self>, url: &str, id: u64, exit: ListenerExit, gh: &Path) {
        {
            let mut live = self.live.lock();
            match live.listeners.get(url) {
                Some((current, _)) if *current == id => {
                    live.listeners.remove(url);
                }
                // Ended on purpose, or replaced: nothing to answer.
                _ => return,
            }
        }
        match exit {
            ListenerExit::FallToManual(reason) => {
                warn!(%url, %reason, "lookout: Live is not available; falling to Manual");
                self.take_mode(UpdateMode::Manual, Some(reason));
                self.apply_mode(Some(gh));
            }
            ListenerExit::Row(reason) => {
                debug!(%url, %reason, "lookout: listener stopped");
                self.live
                    .lock()
                    .stopped
                    .insert(url.to_string(), reason.clone());
                self.publish(|s| {
                    for pr in s.prs.iter_mut().filter(|p| p.url == url) {
                        pr.listen_error = Some(reason.clone());
                    }
                });
            }
        }
    }

    /// The user picked a mode from the card's menu. Live is asked of GitHub
    /// first, and a refusal leaves the mode where it was with the reason
    /// shown; any other mode is taken as asked. A pick made while this one
    /// was being asked supersedes it, so this one's answer is dropped.
    pub async fn set_mode(self: &Arc<Self>, requested: UpdateMode) {
        let ask = {
            let mut asks = self.mode_asks.lock();
            *asks += 1;
            *asks
        };
        let gh = match self.gh_path() {
            Some(gh) => Some(gh),
            None => match self.probe_gh().await {
                GhState::SignedIn { path, .. } => Some(PathBuf::from(path)),
                _ => None,
            },
        };
        let eligibility = match (&gh, requested) {
            (Some(gh), UpdateMode::Live) => Some((self.sources.eligibility)(gh.clone()).await),
            _ => None,
        };
        // Held through the take, so no later pick can apply between the
        // check and it.
        let latest = self.mode_asks.lock();
        if *latest != ask {
            debug!(?requested, "lookout: a later mode pick supersedes this one");
            return;
        }
        match choose_mode(requested, eligibility) {
            Ok(mode) => {
                self.take_mode(mode, None);
                self.apply_mode(gh.as_deref());
            }
            Err(reason) => self.publish(|s| s.mode_notice = Some(reason)),
        }
        drop(latest);
    }
}

impl LookoutFeed {
    /// Probe `gh` off the runtime: the probe runs a process and waits on it.
    async fn probe_gh(&self) -> GhState {
        let prober = Arc::clone(&self.sources.prober);
        tokio::task::spawn_blocking(move || prober())
            .await
            .unwrap_or(GhState::Missing)
    }
}

/// Serve `LOOKOUT_INPUT`: each frame is one ask, `{"kind": "refresh"}` or
/// `{"kind": "mode", "mode": "live" | "timer" | "manual"}`. A frame that does
/// not parse is ignored rather than read as an ask.
pub async fn run_input(feed: Arc<LookoutFeed>, mut rx: mpsc::Receiver<Frame>) {
    #[derive(serde::Deserialize)]
    struct Ask {
        kind: String,
        mode: Option<String>,
    }
    while let Some(frame) = rx.recv().await {
        match serde_json::from_slice::<Ask>(&frame.payload) {
            Ok(ask) if ask.kind == "refresh" => feed.refresh(),
            Ok(ask) if ask.kind == "mode" => {
                match ask.mode.as_deref().and_then(UpdateMode::parse) {
                    // The check for Live may take seconds; a Refresh pressed
                    // meanwhile is not held behind it.
                    Some(mode) => {
                        let feed = Arc::clone(&feed);
                        tokio::spawn(async move { feed.set_mode(mode).await });
                    }
                    None => debug!(mode = ?ask.mode, "lookout: unknown mode"),
                }
            }
            Ok(ask) => debug!(kind = %ask.kind, "lookout: unknown ask"),
            Err(e) => debug!(error = %e, "lookout: unreadable ask"),
        }
    }
}

/// Read when a wake says to ([`wake_reads`]): `projects` moves when the open
/// projects change, and `pr_links` when a session opens a PR. A launch is a
/// wake of its own, since the projects a launch reopens may have opened
/// before this listened, so a kept Live or Every 60 s is current from launch
/// whether or not the card is ever drawn.
pub async fn run_wakes(
    feed: Arc<LookoutFeed>,
    mut projects: watch::Receiver<u64>,
    mut pr_links: Option<watch::Receiver<u64>>,
) {
    let mut wake = Some(Wake::ProjectSet);
    loop {
        if let Some(wake) = wake.take() {
            let (mode, read_before) = {
                let s = feed.snapshot.lock();
                (s.mode, s.read_at_ms.is_some())
            };
            if wake_reads(wake, mode, read_before) {
                debug!(?wake, "lookout: woken to read");
                feed.request_read();
            }
        }
        tokio::select! {
            changed = projects.changed() => match changed {
                Ok(()) => wake = Some(Wake::ProjectSet),
                Err(_) => return,
            },
            changed = async {
                match pr_links.as_mut() {
                    Some(rx) => rx.changed().await,
                    None => std::future::pending().await,
                }
            } => match changed {
                Ok(()) => wake = Some(Wake::PrOpened),
                Err(_) => pr_links = None,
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
            projects: projects.iter().map(|s| s.to_string()).collect(),
            session: None,
            listen_error: None,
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
                },
                LookoutRepo {
                    name_with_owner: "octo/tug".into(),
                    projects: vec!["/u/tug".into(), "/u/tug/.tug/worktrees/lookout".into()],
                },
            ]
        );
    }

    fn repo(name: &str) -> LookoutRepo {
        LookoutRepo {
            name_with_owner: name.to_string(),
            projects: Vec::new(),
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
        let doc = graphql_document(&["a".into(), "b".into()]);
        assert!(doc.starts_with("query Lookout($s0: String!, $s1: String!)"));
        assert!(doc.contains("s0: search(query: $s0, type: ISSUE, first: 100)"));
        assert!(doc.contains("s1: search(query: $s1, type: ISSUE, first: 100)"));
        assert!(doc.contains("rateLimit { cost remaining }"));
    }

    fn fixture() -> Value {
        serde_json::from_str(include_str!("lookout_search_response.json")).expect("fixture")
    }

    #[test]
    fn a_recorded_response_maps_to_rows_with_their_checks() {
        let repos = vec![LookoutRepo {
            name_with_owner: "octo/tug".into(),
            projects: vec!["/u/tug".into()],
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
                },
                LookoutCheck {
                    name: "ci/legacy".into(),
                    workflow: None,
                    outcome: CheckOutcome::Pending,
                    job_id: None,
                    run_id: None,
                    url: Some("https://ci.example.com/build/7".into()),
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
        let mut snapshot = LookoutSnapshot::unread(Some(UpdateMode::Live));
        snapshot.gh = Some(GhView::of(GhState::SignedOut {
            path: "/opt/homebrew/bin/gh".into(),
            detail: "You are not logged into any GitHub hosts.".into(),
        }));
        let json: Value = serde_json::to_value(&snapshot).expect("serialize");
        assert_eq!(json["reading"], false);
        assert_eq!(json["mode"], "live");
        assert_eq!(json["modeNotice"], Value::Null);
        assert_eq!(json["readAtMs"], Value::Null);
        assert_eq!(json["gh"]["state"], "signedOut");
        assert_eq!(json["gh"]["offer"], "gh auth login");
        assert_eq!(json["prs"], serde_json::json!([]));
    }

    /// Sources with no projects, `gh` signed in at a path nothing runs, an
    /// eligibility check that answers `eligible`, and a bank holding `kept`
    /// that records every mode saved to it.
    fn quiet_sources(
        eligible: Result<(), String>,
        kept: Option<UpdateMode>,
    ) -> (Sources, Arc<Mutex<Vec<UpdateMode>>>) {
        let saved = Arc::new(Mutex::new(Vec::new()));
        let saver = Arc::clone(&saved);
        let sources = Sources {
            projects: Arc::new(Vec::new),
            prober: Arc::new(|| GhState::SignedIn {
                path: "/opt/homebrew/bin/gh".into(),
                account: Some("octo".into()),
            }),
            eligibility: Arc::new(move |_gh: PathBuf| {
                let answer = eligible.clone();
                Box::pin(async move { answer })
            }),
            mode_bank: ModeBank {
                load: Box::new(move || kept),
                save: Box::new(move |mode| saver.lock().push(mode)),
            },
        };
        (sources, saved)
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

    #[tokio::test]
    async fn first_use_takes_live_when_eligible_and_keeps_it() {
        let (sources, saved) = quiet_sources(Ok(()), None);
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        assert_eq!(frame_where(&mut rx, |_| true).await["mode"], Value::Null);
        feed.request_read();
        let s = frame_where(&mut rx, |s| !s["mode"].is_null()).await;
        assert_eq!(s["mode"], "live");
        assert_eq!(s["modeNotice"], Value::Null);
        assert_eq!(*saved.lock(), vec![UpdateMode::Live]);
    }

    #[tokio::test]
    async fn first_use_takes_manual_with_the_refusal_when_not_eligible() {
        let refusal = "HTTP 403: Event subscriptions are not enabled for this account";
        let (sources, saved) = quiet_sources(Err(refusal.into()), None);
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        feed.request_read();
        let s = frame_where(&mut rx, |s| !s["mode"].is_null()).await;
        assert_eq!(s["mode"], "manual");
        assert_eq!(s["modeNotice"], refusal);
        assert_eq!(*saved.lock(), vec![UpdateMode::Manual]);
    }

    #[tokio::test]
    async fn a_kept_mode_is_the_first_frame_s_and_first_use_does_not_choose_again() {
        let (sources, saved) = quiet_sources(Ok(()), Some(UpdateMode::Timer));
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        assert_eq!(frame_where(&mut rx, |_| true).await["mode"], "timer");
        feed.request_read();
        let s = frame_where(&mut rx, |s| {
            !s["readAtMs"].is_null() && s["reading"] == false
        })
        .await;
        assert_eq!(s["mode"], "timer");
        assert!(saved.lock().is_empty());
    }

    #[tokio::test]
    async fn a_refused_live_leaves_the_mode_and_says_why_and_another_mode_clears_it() {
        let refusal = "Events are only available for pull requests on github.com";
        let (sources, saved) = quiet_sources(Err(refusal.into()), Some(UpdateMode::Manual));
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        feed.set_mode(UpdateMode::Live).await;
        let s = frame_where(&mut rx, |s| !s["modeNotice"].is_null()).await;
        assert_eq!(s["mode"], "manual");
        assert_eq!(s["modeNotice"], refusal);
        assert!(saved.lock().is_empty());

        feed.set_mode(UpdateMode::Timer).await;
        let s = frame_where(&mut rx, |s| s["mode"] == "timer").await;
        assert_eq!(s["modeNotice"], Value::Null);
        assert_eq!(*saved.lock(), vec![UpdateMode::Timer]);
    }

    #[tokio::test]
    async fn an_eligible_live_is_taken_and_kept() {
        let (sources, saved) = quiet_sources(Ok(()), Some(UpdateMode::Manual));
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        feed.set_mode(UpdateMode::Live).await;
        assert_eq!(
            frame_where(&mut rx, |s| s["mode"] == "live").await["modeNotice"],
            Value::Null
        );
        assert_eq!(*saved.lock(), vec![UpdateMode::Live]);
    }

    #[tokio::test]
    async fn a_read_with_no_projects_publishes_a_reading_and_no_rows() {
        let (sources, _) = quiet_sources(Ok(()), Some(UpdateMode::Manual));
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        // The first frame on the watch is the unread snapshot.
        let first: Value = serde_json::from_slice(&rx.borrow_and_update().payload).expect("json");
        assert_eq!(first["readAtMs"], Value::Null);
        feed.request_read();
        let settled = tokio::time::timeout(Duration::from_secs(20), async {
            loop {
                rx.changed().await.expect("feed alive");
                let s: Value = serde_json::from_slice(&rx.borrow().payload).expect("json");
                if s["reading"] == false && !s["readAtMs"].is_null() {
                    return s;
                }
            }
        })
        .await
        .expect("the read settles");
        assert_eq!(settled["repos"], serde_json::json!([]));
        assert_eq!(settled["prs"], serde_json::json!([]));
        assert_eq!(settled["gh"]["state"], "signedIn");
        assert_eq!(settled["error"], Value::Null);
    }

    #[tokio::test]
    async fn a_later_mode_pick_stands_when_an_earlier_live_check_answers_after_it() {
        let (mut sources, saved) = quiet_sources(Ok(()), Some(UpdateMode::Timer));
        let asked = Arc::new(tokio::sync::Notify::new());
        let answer = Arc::new(tokio::sync::Notify::new());
        let (asked_tx, answer_rx) = (Arc::clone(&asked), Arc::clone(&answer));
        sources.eligibility = Arc::new(move |_gh: PathBuf| {
            let (asked, answer) = (Arc::clone(&asked_tx), Arc::clone(&answer_rx));
            Box::pin(async move {
                asked.notify_one();
                answer.notified().await;
                Ok(())
            })
        });
        let (feed, mut rx) = LookoutFeed::with_sources(sources, None);
        let live = tokio::spawn({
            let feed = Arc::clone(&feed);
            async move { feed.set_mode(UpdateMode::Live).await }
        });
        asked.notified().await;
        feed.set_mode(UpdateMode::Manual).await;
        answer.notify_one();
        live.await.expect("the Live pick ends");
        let s = frame_where(&mut rx, |s| s["mode"] == "manual").await;
        assert_eq!(s["modeNotice"], Value::Null);
        assert_eq!(*saved.lock(), vec![UpdateMode::Manual], "Live never kept");
    }

    #[tokio::test]
    async fn a_read_that_panics_says_so_and_the_next_read_runs() {
        let (mut sources, _) = quiet_sources(Ok(()), Some(UpdateMode::Manual));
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
        let s = frame_where(&mut rx, |s| {
            !s["readAtMs"].is_null() && s["reading"] == false
        })
        .await;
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

    #[test]
    fn live_notes_a_stopped_listener_and_every_row_past_the_cap_and_no_other_mode_notes() {
        let mut prs: Vec<LookoutPr> = (0..LIVE_LISTENER_CAP as i64 + 2)
            .map(|n| bare_pr("o/r", n, "b", &[]))
            .collect();
        let stopped: BTreeMap<String, String> =
            [(prs[0].url.clone(), "HTTP 404: Not Found".to_string())].into();
        assert!(listen_notes(&mut prs, Some(UpdateMode::Live), &stopped));
        assert_eq!(prs[0].listen_error.as_deref(), Some("HTTP 404: Not Found"));
        assert_eq!(prs[1].listen_error, None);
        assert_eq!(prs[LIVE_LISTENER_CAP].listen_error, Some(over_cap_note()));
        assert!(!listen_notes(&mut prs, Some(UpdateMode::Live), &stopped));
        assert!(listen_notes(&mut prs, Some(UpdateMode::Timer), &stopped));
        assert!(prs.iter().all(|p| p.listen_error.is_none()));
    }
}
