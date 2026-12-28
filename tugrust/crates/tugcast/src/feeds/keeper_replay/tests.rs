use super::*;
use crate::shared_agent::test_support::FakeSpawner;
use crate::shared_agent::{AgentSpec, AgentWorkerSpawner};
use tempfile::TempDir;

use super::super::keeper_agent::KEEPER_AGENT_JOBS;

fn pool(fake: &Arc<FakeSpawner>) -> Arc<SharedAgentPool> {
    SharedAgentPool::new(
        AgentSpec {
            name: "keeper",
            model: Arc::new(|| "sonnet".to_string()),
            jobs: KEEPER_AGENT_JOBS,
            max_workers: 1,
        },
        Arc::clone(fake) as Arc<dyn AgentWorkerSpawner>,
    )
}

/// A project of one brief, and a scratch directory beside it.
fn fixture() -> (TempDir, PathBuf, PathBuf) {
    let t = TempDir::new().unwrap();
    let project = t.path().join("source");
    fs::create_dir_all(project.join("briefs")).unwrap();
    fs::write(project.join("briefs/a.md"), "# The first brief\n\nBody.\n").unwrap();
    let scratch = t.path().join("scratch");
    fs::create_dir_all(&scratch).unwrap();
    (t, project, scratch)
}

async fn play(script: &Script, scratch: &Path, fake: &Arc<FakeSpawner>) -> (i32, Vec<String>) {
    play_with(script, scratch, fake, &|_| Some(false)).await
}

async fn play_with(
    script: &Script,
    scratch: &Path,
    fake: &Arc<FakeSpawner>,
    private: &(dyn Fn(&str) -> Option<bool> + Sync),
) -> (i32, Vec<String>) {
    let mut out = Vec::new();
    let code = replay(
        script,
        scratch,
        pool(fake),
        ClaudeHome::at(scratch.join("claude")),
        ReplaySessions {
            index: scratch.join("session_index.db"),
            private,
        },
        false,
        &mut out,
    )
    .await;
    let text = String::from_utf8(out).unwrap();
    (code, text.lines().map(str::to_owned).collect())
}

/// The moments run in order, a line the keeper wakes on reaches `tend`, and
/// the verdict counts an expectation that held and one that missed.
#[tokio::test]
async fn the_moments_run_in_order_and_the_verdict_counts_what_held() {
    let (_t, project, scratch) = fixture();
    let script: Script = serde_json::from_value(serde_json::json!({
        "project": project,
        "moments": [
            {"do": "brief", "path": "briefs/a.md", "sketch": "from-brief", "name": "One brief"},
            {"do": "open", "arc": "aa", "brief": "briefs/a.md"},
            {"do": "keep", "cycle": "run", "note": "look again"}
        ],
        "expect": {
            "must": [
                {"queue": []},
                {"sketch": "A", "written": "afterwards"}
            ],
            "reading": [{"stale_names": ["aa"]}]
        }
    }))
    .unwrap();
    let fake = FakeSpawner::always(Ok(r#"{"changes": []}"#.to_string()));
    let (code, lines) = play(&script, &scratch, &fake).await;

    let moments: Vec<&str> = lines
        .iter()
        .filter(|l| l.starts_with("ok ") && l.contains('-') && !l.contains(':'))
        .map(|l| l.split(' ').nth(1).unwrap())
        .collect();
    assert_eq!(moments, ["1-brief", "2-open", "3-keep"], "{lines:#?}");
    assert!(
        lines
            .iter()
            .any(|l| l.starts_with("  tended cycle ") && l.contains("ran:")),
        "the request to keep reached tend: {lines:#?}"
    );
    assert!(!fake.turns_seen().is_empty(), "a model turn ran");
    assert!(lines.contains(&"ok must:queue".to_owned()), "{lines:#?}");
    assert!(
        lines.contains(&"fail must:sketch-A-grounded".to_owned()),
        "{lines:#?}"
    );
    assert!(
        lines.contains(&"skip reading:stale-names".to_owned()),
        "{lines:#?}"
    );
    assert_eq!(lines.last().unwrap(), "VERDICT: 1/2 must, 0/1 reading");
    assert_eq!(code, 1, "a missed must fails the run");
    assert!(
        !project.join(".tug").exists(),
        "nothing is written in the project the script names"
    );
}

/// A day whose project is not on this machine is said in one line, and is
/// not a failure.
#[tokio::test]
async fn a_project_not_on_this_machine_is_one_line_and_no_failure() {
    let (_t, project, scratch) = fixture();
    let script = Script {
        project: project.join("gone"),
        moments: vec![Moment::Join { arc: "aa".into() }],
        expect: Expect::default(),
    };
    let fake = FakeSpawner::always(Ok(r#"{"changes": []}"#.to_string()));
    let (code, lines) = play(&script, &scratch, &fake).await;
    assert_eq!(lines, [NOT_HERE]);
    assert_eq!(code, 0);
}

/// A session the real ledger marks private, or one no ledger answers for,
/// refuses the run before anything is acted out.
#[tokio::test]
async fn a_private_or_unanswered_session_refuses_the_replay() {
    let (_t, project, scratch) = fixture();
    let script: Script = serde_json::from_value(serde_json::json!({
        "project": project,
        "moments": [
            {"do": "brief", "path": "briefs/a.md", "session": "sess-public"},
            {"do": "state", "session": "sess-secret", "turn": 3}
        ]
    }))
    .unwrap();
    let fake = FakeSpawner::always(Ok(r#"{"changes": []}"#.to_string()));
    let private = |s: &str| match s {
        "sess-public" => Some(false),
        "sess-secret" => Some(true),
        _ => None,
    };
    let (code, lines) = play_with(&script, &scratch, &fake, &private).await;
    assert_eq!(code, 1);
    assert_eq!(lines.len(), 1, "{lines:#?}");
    assert!(lines[0].contains("sess-secret is private"), "{lines:#?}");
    assert!(!scratch.join("project").exists(), "nothing was acted out");
    assert!(fake.turns_seen().is_empty(), "no model turn ran");

    let unanswered = |s: &str| (s == "sess-public").then_some(false);
    let (code, lines) = play_with(&script, &scratch, &fake, &unanswered).await;
    assert_eq!(code, 1);
    assert!(lines[0].contains("no ledger on this machine"), "{lines:#?}");
}

/// Two arcs recorded on one brief are replayed on a brief each, the same one
/// every time they are named, so the list that names both is read.
#[test]
fn each_arc_of_a_day_is_given_a_brief_of_its_own() {
    let (_t, project, _scratch) = fixture();
    fs::write(
        project.join("briefs/a.md"),
        "<!-- tug-brief: 0a1b2c3d -->\n# The first brief\n",
    )
    .unwrap();
    let answer = "Next, in order:\n\n1. `/arc aa @briefs/a.md`\n2. `/arc bb @briefs/a.md`\n";
    assert!(read_answer(answer).is_none(), "one brief for two arcs");

    let mut briefs = OwnBriefs::default();
    let text = briefs.restate(&project, answer).unwrap();
    let (statement, _) = read_answer(&text).unwrap();
    let named: Vec<(&str, &str)> = statement
        .arcs
        .iter()
        .map(|a| (a.name.as_str(), a.brief.as_str()))
        .collect();
    let copy = "briefs/bb-own-brief.md";
    assert_eq!(named, [("aa", "briefs/a.md"), ("bb", copy)]);
    assert_eq!(
        fs::read_to_string(project.join(copy)).unwrap(),
        "# The first brief\n",
        "a copy is a brief of its own"
    );
    assert_eq!(briefs.of(&project, "bb", "briefs/a.md").unwrap(), copy);
    assert_eq!(briefs.restate(&project, answer).unwrap(), text);
}

/// The turns shown for an arc are chosen once, at the end of the day, and only
/// for an arc an expectation speaks of; an answer that names none it was shown
/// is a miss.
#[tokio::test]
async fn an_arc_an_expectation_speaks_of_has_its_turns_chosen() {
    let (_t, project, scratch) = fixture();
    let script: Script = serde_json::from_value(serde_json::json!({
        "project": project,
        "moments": [
            {"do": "brief", "path": "briefs/a.md", "session": "sess-a", "sketch": "from-brief", "name": "One brief"},
            {"do": "open", "arc": "aa", "brief": "briefs/a.md", "session": "sess-a"}
        ],
        "expect": {"must": [{"excerpt": "aa", "excerpt_turns": [1, 6]}]}
    }))
    .unwrap();
    let fake = FakeSpawner::always(Ok(r#"{"changes": []}"#.to_string()));
    let (code, lines) = play(&script, &scratch, &fake).await;
    // The session has no history here, so there is nothing to choose from.
    assert!(
        lines.contains(&"  chose for arc aa: Nothing".to_owned()),
        "{lines:#?}"
    );
    assert!(
        lines.contains(&"fail must:excerpt-aa".to_owned()),
        "{lines:#?}"
    );
    assert_eq!(code, 1);
}

/// The shipped day reads as a script, and every moment in it is one the
/// replay acts out.
#[test]
fn the_shipped_liven_day_is_a_script_the_replay_knows() {
    let path =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/keeper-eval/liven-day.json");
    let text = fs::read_to_string(&path).unwrap();
    let script: Script = serde_json::from_str(&text).expect("the shipped script parses");
    assert!(!script.moments.is_empty());
    let verbs: Vec<&str> = script.moments.iter().map(Moment::verb).collect();
    assert!(
        verbs
            .iter()
            .all(|v| ["brief", "state", "open", "join", "keep"].contains(v))
    );
    assert_eq!(script.expect.must.len(), 5);
    assert!(script.expect.must.iter().all(|e| e.label() != "empty"));
    assert!(script.expect.reading.iter().all(|e| e.label() != "empty"));
}
