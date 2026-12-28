//! Lookout's GitLab half: the user's open merge requests on gitlab.com and on
//! self-managed GitLab, read through the user's own `glab`.
//!
//! **A host is GitLab when `glab` says it is signed in to it.** Every `origin`
//! that is not on github.com is asked about with `glab auth status
//! --hostname`, so a company's own server counts whatever it is named, and a
//! host `glab` has never heard of contributes nothing. Tug reads no `glab`
//! config and holds no token.
//!
//! **One request per host per four projects.** GitLab refuses a query whose
//! complexity passes 250, and one project with its merge requests and their
//! jobs costs about 50, so [`BATCH`] projects share a request.
//!
//! **GitLab has no event stream**, so its merge requests are read by the same
//! reads as everything else: the checks timer, Refresh and the wakes.
//!
//! **Nothing is dropped silently.** A read carries [`MRS_PER_PROJECT`] merge
//! requests a project and 100 jobs a pipeline; what lies past either is
//! counted. A host that looks like GitLab and cannot be read says why in a
//! notice.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::Value;

use super::lookout::{CheckOutcome, Forge, HostsRead, LookoutCheck, LookoutPr, LookoutRepo};

/// How long one `glab` call may run.
const CALL_TIMEOUT: Duration = Duration::from_secs(30);

/// How many projects one request reads.
const BATCH: usize = 4;

/// The most open merge requests read per project.
const MRS_PER_PROJECT: u32 = 20;

/// The fields a merge request is read with.
const MR_BODY: &str = "count nodes { iid title webUrl draft sourceBranch targetBranch diffHeadSha \
    updatedAt conflicts detailedMergeStatus approved approvalsRequired \
    headPipeline { status failureReason yamlErrorMessages \
    jobs(retried: false, first: 100) { count nodes { \
    id name status allowFailure webPath stage { name } } } } }";

/// A project on a host that may be a GitLab.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Remote {
    pub host: String,
    /// The full path, groups and subgroups included.
    pub path: String,
}

/// The host and full project path of a remote URL, or `None` for github.com,
/// a local path, or a URL that names no `group/project`.
pub fn parse_remote(url: &str) -> Option<Remote> {
    let url = url.trim();
    let (authority, path) = if let Some((scheme, after)) = url.split_once("://") {
        if scheme.eq_ignore_ascii_case("file") {
            return None;
        }
        after.split_once('/')?
    } else {
        // scp-like: [user@]host:path. A slash before the colon is a local path.
        let (authority, path) = url.split_once(':')?;
        if authority.contains('/') {
            return None;
        }
        (authority, path)
    };
    let host = authority.rsplit('@').next()?.split(':').next()?;
    let host = host.to_ascii_lowercase();
    if host.is_empty() || host.starts_with('-') || host == "github.com" {
        return None;
    }
    let path = path.trim_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let parts: Vec<&str> = path.split('/').collect();
    if parts.len() < 2 || parts.iter().any(|p| p.is_empty()) {
        return None;
    }
    Some(Remote {
        host,
        path: path.to_string(),
    })
}

/// Group `(project_dir, origin url)` pairs by host into the repos read there,
/// sorted, so a reading that did not change publishes the same bytes.
pub fn repos_by_host(origins: &[(String, String)]) -> BTreeMap<String, Vec<LookoutRepo>> {
    let mut by_host: BTreeMap<String, BTreeMap<String, Vec<String>>> = BTreeMap::new();
    for (project, url) in origins {
        if let Some(remote) = parse_remote(url) {
            by_host
                .entry(remote.host)
                .or_default()
                .entry(remote.path)
                .or_default()
                .push(project.clone());
        }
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
                        forge: Forge::GitLab,
                        host: host.clone(),
                    }
                })
                .collect();
            (host, repos)
        })
        .collect()
}

/// The one query for `count` projects, each under its own alias and variable.
pub fn graphql_document(count: usize) -> String {
    let vars: Vec<String> = (0..count).map(|i| format!("$p{i}: String!")).collect();
    let fields: Vec<String> = (0..count)
        .map(|i| {
            format!(
                "p{i}: currentUser {{ authoredMergeRequests(projectPath: $p{i}, state: opened, \
                 sort: UPDATED_DESC, first: {MRS_PER_PROJECT}) {{ {MR_BODY} }} }}"
            )
        })
        .collect();
    format!(
        "query Lookout({}) {{ {} }}",
        vars.join(", "),
        fields.join(" ")
    )
}

/// A job's standing. A job that may fail and did is not a failure of the merge
/// request, and a job never started in a finished pipeline is not running.
fn job_outcome(status: &str, allow_failure: bool, pipeline_over: bool) -> CheckOutcome {
    match status {
        "SUCCESS" => CheckOutcome::Passed,
        "FAILED" if allow_failure => CheckOutcome::Neutral,
        "FAILED" => CheckOutcome::Failed,
        "CANCELED" | "CANCELING" => CheckOutcome::Cancelled,
        "SKIPPED" | "MANUAL" => CheckOutcome::Skipped,
        "CREATED" if pipeline_over => CheckOutcome::Skipped,
        _ => CheckOutcome::Pending,
    }
}

/// The roll-up of a pipeline's status, in the words a snapshot uses.
fn rollup(status: &str) -> &'static str {
    match status {
        "SUCCESS" | "SKIPPED" | "MANUAL" => "SUCCESS",
        "FAILED" | "CANCELED" => "FAILURE",
        _ => "PENDING",
    }
}

/// Why a pipeline failed, in GitLab's words. A broken CI file's own errors say
/// more than the general reason GitLab gives beside them.
fn pipeline_reason(pipeline: &Value) -> Option<String> {
    ["yamlErrorMessages", "failureReason"]
        .iter()
        .filter_map(|key| pipeline[*key].as_str().map(str::trim))
        .find(|said| !said.is_empty())
        .map(str::to_string)
}

/// One merge request node, read for `repo`.
fn mr_of(node: &Value, repo: &LookoutRepo) -> Option<LookoutPr> {
    // GitLab answers `iid` as a string.
    let number = node["iid"].as_str()?.parse::<i64>().ok()?;
    let text = |key: &str| node[key].as_str().unwrap_or_default().to_string();
    let pipeline = &node["headPipeline"];
    let status = pipeline["status"].as_str();
    let over = matches!(
        status,
        // `MANUAL` waits for a person, so nothing after it is running.
        Some("SUCCESS" | "FAILED" | "CANCELED" | "SKIPPED" | "MANUAL")
    );
    let jobs = pipeline["jobs"]["nodes"].as_array();
    let mut checks: Vec<LookoutCheck> = jobs
        .into_iter()
        .flatten()
        .filter_map(|job| {
            Some(LookoutCheck {
                name: job["name"].as_str()?.to_string(),
                workflow: job["stage"]["name"].as_str().map(str::to_string),
                outcome: job_outcome(
                    job["status"].as_str().unwrap_or_default(),
                    job["allowFailure"].as_bool().unwrap_or(false),
                    over,
                ),
                // A global id, `gid://gitlab/Ci::Build/123`.
                job_id: job["id"]
                    .as_str()
                    .and_then(|id| id.rsplit('/').next())
                    .and_then(|id| id.parse().ok()),
                run_id: None,
                url: job["webPath"]
                    .as_str()
                    .map(|path| format!("https://{}{path}", repo.host)),
                reason: None,
            })
        })
        .collect();
    let carried = jobs.map_or(0, |j| j.len() as i64);
    let checks_hidden = (pipeline["jobs"]["count"].as_i64().unwrap_or(0) - carried).max(0);
    // A pipeline that failed before making a job (bad CI config) still failed.
    if status == Some("FAILED") && checks.is_empty() && checks_hidden == 0 {
        checks.push(LookoutCheck {
            name: "pipeline".to_string(),
            workflow: None,
            outcome: CheckOutcome::Failed,
            job_id: None,
            run_id: None,
            url: None,
            reason: pipeline_reason(pipeline),
        });
    }
    let needs_approval = node["approvalsRequired"].as_i64().unwrap_or(0) > 0;
    let approved = node["approved"].as_bool().unwrap_or(false);
    let review_decision = if node["detailedMergeStatus"] == "REQUESTED_CHANGES" {
        Some("CHANGES_REQUESTED")
    } else if needs_approval && approved {
        Some("APPROVED")
    } else if needs_approval {
        Some("REVIEW_REQUIRED")
    } else {
        None
    };
    Some(LookoutPr {
        forge: Forge::GitLab,
        host: repo.host.clone(),
        repo: repo.name_with_owner.clone(),
        number,
        title: text("title"),
        url: text("webUrl"),
        is_draft: node["draft"].as_bool().unwrap_or(false),
        head_ref: text("sourceBranch"),
        head_oid: text("diffHeadSha"),
        base_ref: text("targetBranch"),
        mergeable: match node["conflicts"].as_bool() {
            Some(true) => "CONFLICTING",
            Some(false) => "MERGEABLE",
            None => "UNKNOWN",
        }
        .to_string(),
        review_decision: review_decision.map(str::to_string),
        updated_at: text("updatedAt"),
        checks_state: status.map(|s| rollup(s).to_string()),
        checks,
        checks_hidden,
        projects: repo.projects.clone(),
        session: None,
    })
}

/// The merge requests a response carries for `repos`, in the order their
/// aliases were asked, and how many lie past those returned. A response with
/// no data is a failed read in GitLab's own words.
pub fn parse_response(
    body: &Value,
    repos: &[LookoutRepo],
) -> Result<(Vec<LookoutPr>, i64), String> {
    let data = &body["data"];
    if data.is_null() {
        return Err(body["errors"][0]["message"]
            .as_str()
            .unwrap_or("GitLab returned no data")
            .to_string());
    }
    let mut prs = Vec::new();
    let mut hidden = 0;
    for (i, repo) in repos.iter().enumerate() {
        let requests = &data[format!("p{i}")]["authoredMergeRequests"];
        let nodes = requests["nodes"].as_array();
        let returned = nodes.map_or(0, |n| n.len() as i64);
        hidden += (requests["count"].as_i64().unwrap_or(0) - returned).max(0);
        prs.extend(nodes.into_iter().flatten().filter_map(|n| mr_of(n, repo)));
    }
    Ok((prs, hidden))
}

/// The `owner/repo` path, iid and URL of a
/// `https://<host>/<group>/<project>/-/merge_requests/<n>` URL at the start of
/// `text`.
pub fn merge_request_url_at(text: &str) -> Option<(String, i64, String)> {
    let url = text.split(char::is_whitespace).next()?;
    let rest = url.strip_prefix("https://")?;
    let (project, tail) = rest.split_once("/-/merge_requests/")?;
    let (host, path) = project.split_once('/')?;
    let digits: String = tail.chars().take_while(char::is_ascii_digit).collect();
    let number = digits.parse::<i64>().ok()?;
    Some((
        path.to_string(),
        number,
        format!("https://{host}/{path}/-/merge_requests/{number}"),
    ))
}

/// Where `glab` stands with one host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HostStanding {
    SignedIn,
    /// Not a GitLab `glab` knows, so none of Lookout's business.
    Unknown,
    /// A GitLab that cannot be read, with the words to show for it.
    Broken(String),
}

/// Read a `glab auth status --hostname` run. A host never signed in to is only
/// worth a word when its name says it is a GitLab.
pub fn host_standing(host: &str, success: bool, output: &str) -> HostStanding {
    if success {
        return HostStanding::SignedIn;
    }
    let login = format!("Run this in a terminal: glab auth login --hostname {host}");
    if output.contains("has not been authenticated") {
        return if host.contains("gitlab") {
            HostStanding::Broken(format!("glab is not signed in to {host}. {login}"))
        } else {
            HostStanding::Unknown
        };
    }
    let said = output
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with('x') || l.contains("failed"))
        .map(|l| l.trim_start_matches(['x', ' ']))
        .unwrap_or("glab auth status failed");
    HostStanding::Broken(format!("glab cannot sign in to {host}: {said}. {login}"))
}

/// Where `glab` is.
fn glab_executable() -> Option<PathBuf> {
    tugcore::host_tools::tool_executable("glab")
}

/// Run `glab`, outside any repository so no checkout's remote picks the host.
async fn run_glab(glab: &Path, args: &[String]) -> Result<std::process::Output, String> {
    let mut cmd = tokio::process::Command::new(glab);
    cmd.args(args)
        .current_dir("/")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    match tokio::time::timeout(CALL_TIMEOUT, cmd.output()).await {
        Err(_) => Err(format!(
            "GitLab did not answer within {} s",
            CALL_TIMEOUT.as_secs()
        )),
        Ok(Err(e)) => Err(format!("could not run glab: {e}")),
        Ok(Ok(out)) => Ok(out),
    }
}

/// One request's worth of projects on `host`.
async fn read_batch(
    glab: &Path,
    host: &str,
    repos: &[LookoutRepo],
) -> Result<(Vec<LookoutPr>, i64), String> {
    let mut args: Vec<String> = ["api", "graphql", "--hostname", host, "-f"]
        .map(str::to_string)
        .to_vec();
    args.push(format!("query={}", graphql_document(repos.len())));
    for (i, repo) in repos.iter().enumerate() {
        args.push("-f".to_string());
        args.push(format!("p{i}={}", repo.name_with_owner));
    }
    let out = run_glab(glab, &args).await?;
    if let Ok(body) = serde_json::from_slice::<Value>(&out.stdout) {
        return parse_response(&body, repos);
    }
    Err(String::from_utf8_lossy(&out.stderr)
        .lines()
        .map(str::trim)
        .rfind(|l| !l.is_empty())
        .unwrap_or("glab api graphql failed")
        .to_string())
}

/// The GitLab reader, remembering the hosts `glab` is signed in to, so a timer
/// read does not ask again. A failed read forgets the host, so the next one
/// finds out why.
#[derive(Default)]
pub struct Gitlab {
    signed_in: Mutex<HashSet<String>>,
}

impl Gitlab {
    async fn standing(&self, glab: &Path, host: &str) -> HostStanding {
        if self.signed_in.lock().contains(host) {
            return HostStanding::SignedIn;
        }
        let args = ["auth", "status", "--hostname", host].map(str::to_string);
        let standing = match run_glab(glab, &args).await {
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

    /// Read every GitLab project among `origins`.
    pub async fn read(&self, origins: Vec<(String, String)>) -> HostsRead {
        let mut read = HostsRead::default();
        let by_host = repos_by_host(&origins);
        if by_host.is_empty() {
            return read;
        }
        let Some(glab) = glab_executable() else {
            let how = if tugcore::host_tools::has_homebrew() {
                "Run this in a terminal: brew install glab"
            } else {
                "Install it from https://gitlab.com/gitlab-org/cli#installation"
            };
            for (host, repos) in by_host {
                if host.contains("gitlab") {
                    read.notices.push(format!(
                        "Lookout reads {host} through glab, which is not installed. {how}"
                    ));
                    read.repos.extend(repos);
                }
            }
            return read;
        };
        for (host, repos) in by_host {
            match self.standing(&glab, &host).await {
                HostStanding::Unknown => {}
                HostStanding::Broken(why) => {
                    read.notices.push(why);
                    read.failed_hosts.insert(host);
                    read.repos.extend(repos);
                }
                HostStanding::SignedIn => {
                    for batch in repos.chunks(BATCH) {
                        match read_batch(&glab, &host, batch).await {
                            Ok((prs, hidden)) => {
                                read.prs.extend(prs);
                                read.hidden += hidden;
                            }
                            Err(why) => {
                                read.notices.push(format!("Couldn't read {host}: {why}"));
                                read.failed_hosts.insert(host.clone());
                                self.signed_in.lock().remove(&host);
                                break;
                            }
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
    fn a_pipeline_waiting_on_a_manual_job_has_nothing_running() {
        let node = json!({ "iid": "1", "headPipeline": { "status": "MANUAL", "jobs": {
            "count": 2, "nodes": [
                { "name": "approve", "status": "MANUAL" },
                { "name": "deploy", "status": "CREATED" },
            ] } } });
        let pr = mr_of(&node, &repo()).expect("mr");
        assert!(pr.checks.iter().all(|c| c.outcome == CheckOutcome::Skipped));
    }

    fn repo() -> LookoutRepo {
        LookoutRepo {
            name_with_owner: "team/apps/rocket".to_string(),
            projects: vec!["/work/rocket".to_string()],
            forge: Forge::GitLab,
            host: "git.acme.test".to_string(),
        }
    }

    #[test]
    fn every_spelling_of_a_gitlab_remote_names_host_and_full_path() {
        for url in [
            "git@git.acme.test:team/apps/rocket.git",
            "ssh://git@git.acme.test:2222/team/apps/rocket.git",
            "https://oauth2:secret@Git.Acme.Test/team/apps/rocket/",
        ] {
            assert_eq!(
                parse_remote(url),
                Some(Remote {
                    host: "git.acme.test".to_string(),
                    path: "team/apps/rocket".to_string()
                }),
                "{url}"
            );
        }
    }

    #[test]
    fn github_local_paths_and_bare_names_are_not_gitlab() {
        for url in [
            "git@github.com:acme/rocket.git",
            "https://github.com/acme/rocket",
            "/work/mirrors/rocket.git",
            "file:///work/mirrors/rocket.git",
            "../mirrors/c:drive/rocket",
            "git@gitlab.com:rocket.git",
            "ssh://-oProxyCommand=x/a/b",
        ] {
            assert_eq!(parse_remote(url), None, "{url}");
        }
    }

    #[test]
    fn repos_are_grouped_by_host_and_merged_across_checkouts() {
        let origins = [
            ("/work/b".to_string(), "git@gitlab.com:a/r.git".to_string()),
            ("/work/a".to_string(), "https://gitlab.com/a/r".to_string()),
            (
                "/work/c".to_string(),
                "git@git.acme.test:a/r.git".to_string(),
            ),
        ];
        let hosts = repos_by_host(&origins);
        assert_eq!(
            hosts.keys().collect::<Vec<_>>(),
            ["git.acme.test", "gitlab.com"]
        );
        assert_eq!(hosts["gitlab.com"][0].projects, ["/work/a", "/work/b"]);
    }

    #[test]
    fn a_merge_request_reads_into_the_same_shape_as_a_pull_request() {
        let body = json!({ "data": { "p0": { "authoredMergeRequests": { "count": 3, "nodes": [{
            "iid": "12", "title": "Throttle", "draft": false,
            "webUrl": "https://git.acme.test/team/apps/rocket/-/merge_requests/12",
            "sourceBranch": "throttle", "targetBranch": "main", "diffHeadSha": "abc",
            "updatedAt": "2026-12-01T10:00:00Z", "conflicts": true,
            "detailedMergeStatus": "NOT_APPROVED", "approved": false, "approvalsRequired": 2,
            "headPipeline": { "status": "FAILED", "jobs": { "count": 5, "nodes": [
                { "id": "gid://gitlab/Ci::Build/7", "name": "unit", "status": "FAILED",
                  "allowFailure": false, "webPath": "/team/apps/rocket/-/jobs/7",
                  "stage": { "name": "test" } },
                { "id": "gid://gitlab/Ci::Build/8", "name": "lint", "status": "FAILED",
                  "allowFailure": true },
                { "id": "gid://gitlab/Ci::Build/9", "name": "deploy", "status": "CREATED" },
            ] } }
        }] } } } });
        let (prs, hidden) = parse_response(&body, &[repo()]).expect("read");
        assert_eq!(hidden, 2);
        let pr = &prs[0];
        assert_eq!((pr.number, pr.repo.as_str()), (12, "team/apps/rocket"));
        assert_eq!(pr.forge, Forge::GitLab);
        assert_eq!(pr.mergeable, "CONFLICTING");
        assert_eq!(pr.review_decision.as_deref(), Some("REVIEW_REQUIRED"));
        assert_eq!(pr.checks_state.as_deref(), Some("FAILURE"));
        assert_eq!(pr.checks_hidden, 2);
        assert_eq!(pr.checks[0].job_id, Some(7));
        assert_eq!(
            pr.checks[0].url.as_deref(),
            Some("https://git.acme.test/team/apps/rocket/-/jobs/7")
        );
        assert_eq!(
            pr.checks.iter().map(|c| c.outcome).collect::<Vec<_>>(),
            [
                CheckOutcome::Failed,
                CheckOutcome::Neutral,
                CheckOutcome::Skipped
            ]
        );
    }

    #[test]
    fn a_failed_pipeline_with_no_jobs_still_shows_a_failure() {
        let node = json!({ "iid": "1", "headPipeline": { "status": "FAILED" } });
        let pr = mr_of(&node, &repo()).expect("mr");
        assert_eq!(pr.checks[0].outcome, CheckOutcome::Failed);
        assert_eq!(pr.checks[0].job_id, None);
        assert_eq!(pr.checks[0].reason, None);
    }

    #[test]
    fn a_pipeline_that_made_no_job_says_why_and_a_job_does_not() {
        let reason = |pipeline: Value| {
            let node = json!({ "iid": "1", "headPipeline": pipeline });
            mr_of(&node, &repo()).expect("mr").checks[0].reason.clone()
        };
        let unverified = "The pipeline failed due to the user not being verified.";
        assert_eq!(
            reason(json!({ "status": "FAILED", "failureReason": unverified,
                "yamlErrorMessages": null })),
            Some(unverified.to_string())
        );
        assert_eq!(
            reason(
                json!({ "status": "FAILED", "failureReason": "A general reason.",
                "yamlErrorMessages": "jobs:unit config should contain a script" })
            ),
            Some("jobs:unit config should contain a script".to_string())
        );
        assert_eq!(
            reason(
                json!({ "status": "FAILED", "failureReason": "A general reason.",
                "jobs": { "count": 1, "nodes": [{ "name": "unit", "status": "FAILED" }] } })
            ),
            None
        );
    }

    #[test]
    fn a_response_without_data_is_gitlabs_own_error() {
        let body = json!({ "errors": [{ "message": "Query has complexity of 443" }] });
        assert_eq!(
            parse_response(&body, &[repo()]),
            Err("Query has complexity of 443".to_string())
        );
    }

    #[test]
    fn only_a_host_that_is_or_looks_like_gitlab_is_reported() {
        let never = "x h has not been authenticated with glab; run `glab auth login`";
        assert_eq!(
            host_standing("git.acme.test", true, ""),
            HostStanding::SignedIn
        );
        assert_eq!(
            host_standing("bitbucket.org", false, never),
            HostStanding::Unknown
        );
        assert!(matches!(
            host_standing("gitlab.acme.test", false, never),
            HostStanding::Broken(why) if why.contains("--hostname gitlab.acme.test")
        ));
        assert!(matches!(
            host_standing("gitlab.com", false, "gitlab.com\n  x gitlab.com: API call failed: 401"),
            HostStanding::Broken(why) if why.contains("401")
        ));
    }

    #[test]
    fn a_merge_request_url_is_read_out_of_output() {
        assert_eq!(
            merge_request_url_at("https://git.acme.test/team/apps/rocket/-/merge_requests/12\n"),
            Some((
                "team/apps/rocket".to_string(),
                12,
                "https://git.acme.test/team/apps/rocket/-/merge_requests/12".to_string()
            ))
        );
        assert_eq!(
            merge_request_url_at("https://git.acme.test/a/b/-/merge_requests/new?x=1"),
            None
        );
    }
}
