//! The record family of CONTROL actions: `search_arcs`, `resolve_sketches`
//! and `search_sketches` — the reads behind an `@`-completion of an arc or a
//! sketch, and behind a cited sketch's chip — `resolve_cycles`, the read
//! behind a cited cycle's chip and its reference line, and `read_arc`, one arc's whole
//! record, which is how a surface that draws an arc opens it to its steps
//! whether the arc is running or ended long ago.
//!
//! Each body is a pure function over the data root, the project's checkout
//! and the request, so the tests read it without a supervisor. The handlers
//! run the bodies off the reactor, because every one of them walks files.

use super::super::*;
use std::collections::BTreeSet;
use std::path::Path;
use tugarc_core::archive::{self, ArchiveEntry, ArchiveFate};
use tugarc_core::log::{GenerationEnd, arc_fates, arc_generations, arc_logs, generation_sketch_id};
use tugarc_core::ops::{documents_dir, first_heading};
use tugarc_core::sketch;
use tugcast_core::ControlAction;
use tugcore::instance::Paths;

/// The most rows a search answers with.
const SEARCH_LIMIT: usize = 20;

/// The most ids one `resolve_sketches` or `resolve_cycles` may ask after.
const MAX_IDS: usize = 512;

/// How long a stopped brief's session has to end its turn.
const STOP_BRIEF_CEILING: std::time::Duration = std::time::Duration::from_secs(10);

/// A search request: the project it was typed in, the fragment typed, and the
/// caller's id for the ask, echoed so a stale answer can be told apart.
struct SearchRequest {
    project_dir: String,
    query: String,
    request_id: Option<String>,
}

fn parse_search_payload(verb: &str, payload: &[u8]) -> Result<SearchRequest, String> {
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| format!("{verb} payload is not valid JSON"))?;
    let text = |key: &str| value.get(key).and_then(|v| v.as_str()).map(str::to_owned);
    let project_dir = text("project_dir")
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("{verb} payload is missing project_dir"))?;
    Ok(SearchRequest {
        project_dir,
        query: text("query").unwrap_or_default(),
        request_id: text("request_id"),
    })
}

fn parse_resolve_payload(verb: &str, payload: &[u8]) -> Result<(String, Vec<String>), String> {
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| format!("{verb} payload is not valid JSON"))?;
    let project_dir = value
        .get("project_dir")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("{verb} payload is missing project_dir"))?
        .to_owned();
    let ids = value
        .get("ids")
        .and_then(|v| v.as_array())
        .ok_or_else(|| format!("{verb} payload is missing ids"))?
        .iter()
        .filter_map(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .take(MAX_IDS)
        .map(str::to_owned)
        .collect();
    Ok((project_dir, ids))
}

/// A press on one of a proposal's two buttons: the project, the cycle and the
/// letter of the sketch proposed.
struct LineageRequest {
    project_dir: String,
    cycle: String,
    letter: String,
}

fn parse_lineage_payload(verb: &str, payload: &[u8]) -> Result<LineageRequest, String> {
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| format!("{verb} payload is not valid JSON"))?;
    let text = |key: &str| {
        value
            .get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .ok_or_else(|| format!("{verb} payload is missing {key}"))
    };
    Ok(LineageRequest {
        project_dir: text("project_dir")?,
        cycle: text("cycle")?,
        letter: text("letter")?,
    })
}

/// Apply the user's answer to a proposal through the cycle writer, which
/// holds the cycle's lock, and say what it left. The changed cycle reaches
/// the feed by the record's own watcher, so the reply carries no cycle.
fn settle_want_body(
    paths: &Paths,
    action: ControlAction,
    request: &LineageRequest,
) -> serde_json::Value {
    let verb = action.as_str();
    let repo = Path::new(&request.project_dir);
    let settled = match action {
        ControlAction::CycleConfirmWant => {
            tugarc_core::cycle::confirm_want(paths, repo, &request.cycle, &request.letter)
        }
        _ => tugarc_core::cycle::decline_want(paths, repo, &request.cycle, &request.letter),
    };
    match settled {
        Ok(settled) => serde_json::json!({
            "action": format!("{verb}_ok"),
            "project_dir": request.project_dir,
            "cycle": settled.cycle,
            "letter": settled.letter,
            "follows": settled.follows,
            "changed": settled.changed,
        }),
        Err(err) => serde_json::json!({
            "action": format!("{verb}_err"),
            "project_dir": request.project_dir,
            "cycle": request.cycle,
            "letter": request.letter,
            "message": err.to_string(),
        }),
    }
}

/// A press on a cycle's own controls: the project, the cycle, and for a
/// Drop or a Stop on one row the entry's number or the sketch's letter. Drop All,
/// Shelve and Unshelve name no item, since each acts on the whole cycle.
struct DropRequest {
    project_dir: String,
    cycle: String,
    item: Option<String>,
}

/// Read a `cycle_drop`, `cycle_drop_all`, `cycle_stop_brief`, `cycle_shelve`, `cycle_unshelve`,
/// `cycle_complete` or `cycle_uncomplete` payload. A drop and a stop must name their item,
/// which may arrive as a string or, for an entry, as a number.
fn parse_drop_payload(action: ControlAction, payload: &[u8]) -> Result<DropRequest, String> {
    let verb = action.as_str();
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| format!("{verb} payload is not valid JSON"))?;
    let text = |key: &str| {
        let field = value.get(key)?;
        let text = match field.as_u64() {
            Some(n) => n.to_string(),
            None => field.as_str()?.trim().to_owned(),
        };
        (!text.is_empty()).then_some(text)
    };
    let need = |key: &str| text(key).ok_or_else(|| format!("{verb} payload is missing {key}"));
    Ok(DropRequest {
        project_dir: need("project_dir")?,
        cycle: need("cycle")?,
        item: match action {
            ControlAction::CycleDrop | ControlAction::CycleStopBrief => Some(need("item")?),
            _ => None,
        },
    })
}

/// Drop one item of a cycle, drop all that is left on it, shelve it,
/// unshelve it, or move it to Completed and back, through the cycle writer,
/// which holds the cycle's lock. The reply says what was dropped, when the
/// cycle was shelved or moved and whether it is closed, or carries the
/// writer's own refusal; the changed cycle reaches the feed by the record's
/// own watcher, so the reply carries no cycle.
fn drop_body(paths: &Paths, action: ControlAction, request: &DropRequest) -> serde_json::Value {
    use tugarc_core::cycle::{
        close_cycle, complete_cycle, drop_item, shelve_cycle, uncomplete_cycle, unshelve_cycle,
    };
    let verb = action.as_str();
    let repo = Path::new(&request.project_dir);
    let mut body = serde_json::json!({
        "project_dir": request.project_dir,
        "cycle": request.cycle,
    });
    if let Some(item) = &request.item {
        body["item"] = serde_json::json!(item);
    }
    let shelf = |done: tugarc_core::cycle::Shelf| match done.shelved {
        Some(at) => serde_json::json!({ "shelved": at }),
        None => serde_json::json!({}),
    };
    let completion = |done: tugarc_core::cycle::Completion| match done.completed {
        Some(at) => serde_json::json!({ "completed": at, "closed": done.closed }),
        None => serde_json::json!({ "closed": done.closed }),
    };
    let done = match (action, &request.item) {
        (ControlAction::CycleShelve, _) => shelve_cycle(paths, repo, &request.cycle).map(shelf),
        (ControlAction::CycleUnshelve, _) => unshelve_cycle(paths, repo, &request.cycle).map(shelf),
        (ControlAction::CycleComplete, _) => {
            complete_cycle(paths, repo, &request.cycle).map(completion)
        }
        (ControlAction::CycleUncomplete, _) => {
            uncomplete_cycle(paths, repo, &request.cycle).map(completion)
        }
        (_, Some(item)) => drop_item(paths, repo, &request.cycle, item)
            .map(|dropped| serde_json::json!({ "dropped": [dropped] })),
        (_, None) => close_cycle(paths, repo, &request.cycle)
            .map(|done| serde_json::json!({ "dropped": done.dropped, "closed": done.closed })),
    };
    match done {
        Ok(done) => {
            body["action"] = serde_json::json!(format!("{verb}_ok"));
            for key in ["dropped", "closed", "shelved", "completed"] {
                if let Some(value) = done.get(key) {
                    body[key] = value.clone();
                }
            }
        }
        Err(err) => {
            body["action"] = serde_json::json!(format!("{verb}_err"));
            body["message"] = serde_json::json!(err.to_string());
        }
    }
    body
}

/// A brief's first heading, read from the directory that holds it.
pub(super) fn brief_title(dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(dir.join("brief.md")).ok()?;
    first_heading(&text)
}

/// The wire spelling of an archive entry's fate: an abandoned arc reads as a
/// discarded one, since neither landed.
fn archive_fate(fate: ArchiveFate) -> &'static str {
    match fate {
        ArchiveFate::Joined => "joined",
        ArchiveFate::Discarded | ArchiveFate::Abandoned => "discarded",
    }
}

/// One generation of one arc, as `search_arcs` reports it.
struct ArcRow {
    name: String,
    created: String,
    fate: &'static str,
    join_sha: Option<String>,
    title: Option<String>,
    sketch_id: Option<String>,
}

impl ArcRow {
    fn from_entry(entry: &ArchiveEntry) -> ArcRow {
        ArcRow {
            name: entry.name.clone(),
            created: entry.created.clone(),
            fate: archive_fate(entry.fate),
            join_sha: entry.join_sha.clone(),
            title: brief_title(&entry.dir),
            sketch_id: entry.sketch_id.clone(),
        }
    }

    fn matches(&self, needle: &str) -> bool {
        needle.is_empty()
            || self.name.to_lowercase().contains(needle)
            || self
                .title
                .as_deref()
                .is_some_and(|t| t.to_lowercase().contains(needle))
    }

    fn to_json(&self) -> serde_json::Value {
        let mut row = serde_json::json!({
            "name": self.name,
            "created": self.created,
            "fate": self.fate,
        });
        if let Some(sha) = &self.join_sha {
            row["join_sha"] = serde_json::json!(sha);
        }
        if let Some(title) = &self.title {
            row["title"] = serde_json::json!(title);
        }
        if let Some(id) = &self.sketch_id {
            row["sketch_id"] = serde_json::json!(id);
        }
        row
    }
}

/// Every generation of every arc this checkout can read back: each one the
/// log records that is live, joined, or kept (an archive entry, or the newest
/// generation's documents still on disk), and each archive entry the log
/// does not name.
///
/// The log is split by name once ([`arc_logs`]) and each name's walks read only
/// its own lines: walking the whole log once per name made this quadratic, and
/// a long-lived checkout's log runs to tens of thousands of lines.
fn arc_rows(paths: &Paths, repo: &Path, log_text: &str) -> Vec<ArcRow> {
    let entries = archive::all_entries(paths, repo);
    let mut names: BTreeSet<String> = arc_fates(log_text).into_keys().collect();
    names.extend(entries.iter().map(|e| e.name.clone()));
    if let Ok(read) = std::fs::read_dir(repo.join(".tug/arcs")) {
        names.extend(
            read.filter_map(|e| e.ok())
                .filter(|e| e.path().is_dir())
                .map(|e| e.file_name().to_string_lossy().into_owned()),
        );
    }

    let mut rows = Vec::new();
    let mut covered: BTreeSet<(String, String)> = BTreeSet::new();
    let own_logs: std::collections::HashMap<&str, String> =
        arc_logs(log_text).into_iter().collect();
    for name in &names {
        let own_log = own_logs
            .get(name.as_str())
            .map(String::as_str)
            .unwrap_or("");
        let generations = arc_generations(own_log, name);
        let newest = generations.len().saturating_sub(1);
        for (i, generation) in generations.iter().enumerate() {
            let stamp = archive::compact_stamp(&generation.started_at);
            let entry = entries
                .iter()
                .find(|e| &e.name == name && archive::compact_stamp(&e.created) == stamp);
            let live_dir = documents_dir(repo, name);
            let kept_here = i == newest && live_dir.is_dir();
            let (fate, join_sha) = match &generation.end {
                GenerationEnd::Open => ("live", None),
                GenerationEnd::Joined { sha } => ("joined", Some(sha.clone())),
                GenerationEnd::Discarded => ("discarded", None),
            };
            if fate == "discarded" && entry.is_none() && !kept_here {
                continue;
            }
            let title = if kept_here {
                brief_title(&live_dir)
            } else {
                entry.and_then(|e| brief_title(&e.dir))
            };
            let sketch_id = entry.and_then(|e| e.sketch_id.clone()).or_else(|| {
                (i == newest)
                    .then(|| generation_sketch_id(own_log, name))
                    .flatten()
            });
            covered.insert((name.clone(), stamp));
            rows.push(ArcRow {
                name: name.clone(),
                created: generation.started_at.clone(),
                fate,
                join_sha,
                title,
                sketch_id,
            });
        }
    }
    for entry in &entries {
        let key = (entry.name.clone(), archive::compact_stamp(&entry.created));
        if covered.insert(key) {
            rows.push(ArcRow::from_entry(entry));
        }
    }
    rows.sort_by_key(|r| std::cmp::Reverse(archive::compact_stamp(&r.created)));
    rows
}

/// The `search_arcs_ok` body: the newest generations first, at most
/// [`SEARCH_LIMIT`], matching `query` case-insensitively against an arc's
/// name or its brief's title. An empty query answers the newest.
pub(super) fn search_arcs_body(
    paths: &Paths,
    repo: &Path,
    project_dir: &str,
    query: &str,
    request_id: Option<&str>,
    log_text: &str,
) -> serde_json::Value {
    let needle = query.trim().to_lowercase();
    let arcs: Vec<serde_json::Value> = arc_rows(paths, repo, log_text)
        .iter()
        .filter(|r| r.matches(&needle))
        .take(SEARCH_LIMIT)
        .map(ArcRow::to_json)
        .collect();
    serde_json::json!({
        "action": "search_arcs_ok",
        "request_id": request_id,
        "project_dir": project_dir,
        "arcs": arcs,
    })
}

/// The `resolve_sketches_ok` body: each asked id in exactly one of `found`
/// and `missing`. An id is looked for under every checkout on this machine;
/// when two hold it, the asking project's copy answers, else the first.
pub(super) fn resolve_sketches_body(
    paths: &Paths,
    project_dir: &str,
    ids: &[String],
) -> serde_json::Value {
    // [L29]: compared through the gateway, the form a sketch record stores.
    let here = crate::path_resolver::CanonicalPath::from_raw(Path::new(project_dir));
    let here = here.as_str();
    let mut found = Vec::new();
    let mut missing = Vec::new();
    for id in ids {
        let mut records = sketch::find_sketch(paths, id);
        let pick = records
            .iter()
            .position(|(_, r)| r.project_dir == here)
            .unwrap_or(0);
        if records.is_empty() {
            missing.push(id.clone());
            continue;
        }
        let (_, record) = records.swap_remove(pick);
        let mut row = serde_json::json!({
            "id": record.id,
            "project_dir": record.project_dir,
            "versions": record.versions,
        });
        if let Some(arc) = &record.arc {
            row["arc"] = serde_json::json!(arc);
        }
        found.push(row);
    }
    serde_json::json!({
        "action": "resolve_sketches_ok",
        "project_dir": project_dir,
        "found": found,
        "missing": missing,
    })
}

/// The `resolve_cycles_ok` body: each asked id in exactly one of `found` and
/// `missing`. An id is looked for under every checkout on this machine, so a
/// cycle the feed's cap left out, or one of another project, still answers;
/// when two hold it, the asking project's copy answers, else the first. Each
/// found cycle is read against its own checkout's arc log, so its landed count
/// and its state are the ones every surface shows. `entries` is the scoped
/// work, and the stubs, open questions and checked items are counted beside it, as `cycle show`
/// heads them.
pub(super) fn resolve_cycles_body(
    paths: &Paths,
    project_dir: &str,
    ids: &[String],
) -> serde_json::Value {
    // [L29]: compared through the gateway, the form a cycle record stores.
    let here = crate::path_resolver::CanonicalPath::from_raw(Path::new(project_dir));
    let here = here.as_str();
    let mut found = Vec::new();
    let mut missing = Vec::new();
    for id in ids {
        let mut records = tugarc_core::cycle::find_cycle(paths, id);
        if records.is_empty() {
            missing.push(id.clone());
            continue;
        }
        let pick = records
            .iter()
            .position(|(_, r)| r.project_dir == here)
            .unwrap_or(0);
        let (_, record) = records.swap_remove(pick);
        let view = tugarc_core::cycle::view_cycle(paths, &record);
        // Closed wins over a shelf mark, and a shelf mark over finished: a
        // finished cycle set aside is off every surface until it comes back,
        // and one still standing waits for the user to move it to Completed.
        let state = if view.closed {
            "closed"
        } else if view.shelved.is_some() {
            "shelved"
        } else if view.finished {
            "finished"
        } else {
            "open"
        };
        found.push(serde_json::json!({
            "id": view.id,
            "name": view.name,
            "project_dir": view.project_dir,
            "landed": view.landed,
            "entries": view.scoped(),
            "stubs": view.stubs,
            "questions": view.questions,
            "checked": view.checked,
            "items": view.items,
            "state": state,
        }));
    }
    serde_json::json!({
        "action": "resolve_cycles_ok",
        "project_dir": project_dir,
        "found": found,
        "missing": missing,
    })
}

/// The `search_sketches_ok` body: this checkout's sketches, the most recently
/// written first, at most [`SEARCH_LIMIT`], matching `query`
/// case-insensitively against the id, the arc's name or the want.
pub(super) fn search_sketches_body(
    paths: &Paths,
    repo: &Path,
    project_dir: &str,
    query: &str,
    request_id: Option<&str>,
) -> serde_json::Value {
    let needle = query.trim().to_lowercase();
    let sketches: Vec<serde_json::Value> = sketch::sketches(paths, repo)
        .iter()
        .filter_map(|record| {
            let want = sketch::read_version(record, None)
                .ok()
                .and_then(|text| sketch::want_of(&text));
            let arc_name = record.arc.as_ref().map(|a| a.name.as_str());
            let hit = needle.is_empty()
                || record.id.contains(&needle)
                || arc_name.is_some_and(|n| n.to_lowercase().contains(&needle))
                || want
                    .as_deref()
                    .is_some_and(|w| w.to_lowercase().contains(&needle));
            if !hit {
                return None;
            }
            let mut row = serde_json::json!({
                "id": record.id,
                "updated": record.updated(),
            });
            if let Some(arc) = &record.arc {
                row["arc"] = serde_json::json!(arc);
            }
            if let Some(want) = want {
                row["want"] = serde_json::json!(want);
            }
            Some(row)
        })
        .take(SEARCH_LIMIT)
        .collect();
    serde_json::json!({
        "action": "search_sketches_ok",
        "request_id": request_id,
        "project_dir": project_dir,
        "sketches": sketches,
    })
}

/// A `read_arc` request: the project, the arc's name, the generation's start
/// when the asker knows it, and the asker's id for the ask.
struct ReadArcRequest {
    project_dir: String,
    name: String,
    created: Option<String>,
    request_id: Option<String>,
}

fn parse_read_arc_payload(payload: &[u8]) -> Result<ReadArcRequest, String> {
    let value: serde_json::Value = serde_json::from_slice(payload)
        .map_err(|_| "read_arc payload is not valid JSON".to_owned())?;
    let text = |key: &str| value.get(key).and_then(|v| v.as_str()).map(str::to_owned);
    let project_dir = text("project_dir")
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "read_arc payload is missing project_dir".to_owned())?;
    let name = text("name")
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "read_arc payload is missing name".to_owned())?;
    Ok(ReadArcRequest {
        project_dir,
        name,
        created: text("created").filter(|s| !s.is_empty()),
        request_id: text("request_id"),
    })
}

/// The `read_arc_ok` body: one arc's record, with its steps.
///
/// It is [`tugarc_core::show_record_in`]'s answer, the one `tugtool arc show`
/// prints, so the card and the command line read an arc the same way. `name`
/// and `created` are echoed as asked, since they are the asker's key. The
/// `status` is `live` for the generation still open, the record's own word
/// (`joined`, `discarded`, `abandoned`, `paperwork`) for one that ended, and
/// `absent` when nothing on this machine answers for the arc: an answer, so
/// the asker settles rather than waits.
pub(super) fn read_arc_body(
    paths: &Paths,
    repo: &Path,
    project_dir: &str,
    name: &str,
    created: Option<&str>,
    request_id: Option<&str>,
) -> serde_json::Value {
    let mut body = serde_json::json!({
        "action": "read_arc_ok",
        "request_id": request_id,
        "project_dir": project_dir,
        "name": name,
        "created": created,
        "status": "absent",
        "steps": [],
        "documents": [],
    });
    let Ok(record) = tugarc_core::show_record_in(paths, repo, name, created) else {
        return body;
    };
    let log = read_arc_log(paths, repo);
    let open = arc_generations(&log, name).into_iter().any(|g| {
        matches!(g.end, GenerationEnd::Open)
            && record
                .created
                .as_deref()
                .is_some_and(|c| archive::compact_stamp(c) == archive::compact_stamp(&g.started_at))
    });
    body["status"] = serde_json::json!(if open { "live" } else { record.status.as_str() });
    body["record_created"] = serde_json::json!(record.created);
    body["ended_at"] = serde_json::json!(record.ended_at);
    body["join_sha"] = serde_json::json!(record.join_sha);
    body["sketch_id"] = serde_json::json!(record.sketch_id);
    body["documents_kept"] = serde_json::json!(record.documents_kept);
    body["documents"] = serde_json::json!(record.documents);
    body["steps_from"] = serde_json::json!(record.steps_from);
    body["steps"] = serde_json::json!(record.steps);
    body
}

/// A `read_closed_cycles` request: the project, where the page starts in its
/// newest-closed-first order, how many it holds, and the asker's id.
struct ClosedPageRequest {
    project_dir: String,
    offset: usize,
    limit: usize,
    request_id: Option<String>,
}

/// The most a page of closed cycles holds, whatever the asker asks for.
const MAX_CLOSED_PAGE: usize = 50;

fn parse_closed_page_payload(payload: &[u8]) -> Result<ClosedPageRequest, String> {
    let value: serde_json::Value = serde_json::from_slice(payload)
        .map_err(|_| "read_closed_cycles payload is not valid JSON".to_owned())?;
    let project_dir = value
        .get("project_dir")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "read_closed_cycles payload is missing project_dir".to_owned())?;
    let count = |key: &str| value.get(key).and_then(|v| v.as_u64()).map(|n| n as usize);
    Ok(ClosedPageRequest {
        project_dir,
        offset: count("offset").unwrap_or(0),
        limit: count("limit").unwrap_or(20).clamp(1, MAX_CLOSED_PAGE),
        request_id: value
            .get("request_id")
            .and_then(|v| v.as_str())
            .map(str::to_owned),
    })
}

/// The `read_closed_cycles_ok` body: one page of a project's closed cycles,
/// in the order the frame sends its first ones, and how many follow it. A
/// project that is no checkout answers with an empty page, so the asker
/// settles rather than waits.
fn read_closed_cycles_body(
    paths: &Paths,
    ledger: Option<&crate::session_ledger::SessionLedger>,
    root: Option<&Path>,
    request: &ClosedPageRequest,
) -> serde_json::Value {
    let (cycles, more) = match root {
        Some(root) => {
            let (offset, limit) = (request.offset, request.limit);
            crate::feeds::changeset::closed_cycles_page(paths, root, ledger, offset, limit)
        }
        None => (Vec::new(), 0),
    };
    serde_json::json!({
        "action": "read_closed_cycles_ok",
        "request_id": request.request_id,
        "project_dir": request.project_dir,
        "offset": request.offset,
        "cycles": cycles,
        "more": more,
    })
}

/// The `<verb>_err` frame a malformed ask is answered with, so the deck can
/// settle what it held pending rather than wait on a reply that never comes.
fn refusal(verb: &str, message: String, request_id: Option<&str>) -> serde_json::Value {
    serde_json::json!({
        "action": format!("{verb}_err"),
        "message": message,
        "request_id": request_id,
    })
}

/// The request id of a payload too broken to parse, when it still has one.
fn request_id_of(payload: &[u8]) -> Option<String> {
    serde_json::from_slice::<serde_json::Value>(payload)
        .ok()?
        .get("request_id")?
        .as_str()
        .map(str::to_owned)
}

fn read_arc_log(paths: &Paths, repo: &Path) -> String {
    let path = tugtool_core::paths::arc_log_path_at(paths, repo);
    std::fs::read_to_string(path).unwrap_or_default()
}

impl AgentSupervisor {
    /// The record family's share of [`AgentSupervisor::handle_control`].
    pub(in crate::feeds::agent_supervisor) async fn handle_records_control(
        &self,
        action: ControlAction,
        payload: &[u8],
    ) -> ControlOutcome {
        let verb = action.as_str();
        let body = match action {
            ControlAction::SearchArcs => match parse_search_payload(verb, payload) {
                Ok(request) => {
                    tokio::task::spawn_blocking(move || {
                        let paths = Paths::from_env();
                        let repo = Path::new(&request.project_dir);
                        let log = read_arc_log(&paths, repo);
                        search_arcs_body(
                            &paths,
                            repo,
                            &request.project_dir,
                            &request.query,
                            request.request_id.as_deref(),
                            &log,
                        )
                    })
                    .await
                }
                Err(message) => Ok(refusal(verb, message, request_id_of(payload).as_deref())),
            },
            ControlAction::ResolveSketches => match parse_resolve_payload(verb, payload) {
                Ok((project_dir, ids)) => {
                    tokio::task::spawn_blocking(move || {
                        resolve_sketches_body(&Paths::from_env(), &project_dir, &ids)
                    })
                    .await
                }
                Err(message) => Ok(refusal(verb, message, None)),
            },
            ControlAction::ResolveCycles => match parse_resolve_payload(verb, payload) {
                Ok((project_dir, ids)) => {
                    tokio::task::spawn_blocking(move || {
                        resolve_cycles_body(&Paths::from_env(), &project_dir, &ids)
                    })
                    .await
                }
                Err(message) => Ok(refusal(verb, message, None)),
            },
            ControlAction::SearchSketches => match parse_search_payload(verb, payload) {
                Ok(request) => {
                    tokio::task::spawn_blocking(move || {
                        search_sketches_body(
                            &Paths::from_env(),
                            Path::new(&request.project_dir),
                            &request.project_dir,
                            &request.query,
                            request.request_id.as_deref(),
                        )
                    })
                    .await
                }
                Err(message) => Ok(refusal(verb, message, request_id_of(payload).as_deref())),
            },
            ControlAction::ReadArc => match parse_read_arc_payload(payload) {
                Ok(request) => {
                    tokio::task::spawn_blocking(move || {
                        read_arc_body(
                            &Paths::from_env(),
                            Path::new(&request.project_dir),
                            &request.project_dir,
                            &request.name,
                            request.created.as_deref(),
                            request.request_id.as_deref(),
                        )
                    })
                    .await
                }
                Err(message) => Ok(refusal(verb, message, request_id_of(payload).as_deref())),
            },
            ControlAction::ReadClosedCycles => match parse_closed_page_payload(payload) {
                Ok(request) => {
                    let root =
                        crate::feeds::attribution::repo_root_for(Path::new(&request.project_dir))
                            .await;
                    let ledger = self.session_ledger.clone();
                    tokio::task::spawn_blocking(move || {
                        read_closed_cycles_body(
                            &Paths::from_env(),
                            ledger.as_deref(),
                            root.as_deref(),
                            &request,
                        )
                    })
                    .await
                }
                Err(message) => Ok(refusal(verb, message, request_id_of(payload).as_deref())),
            },
            ControlAction::CycleConfirmWant | ControlAction::CycleKeepFollowing => {
                match parse_lineage_payload(verb, payload) {
                    Ok(request) => {
                        tokio::task::spawn_blocking(move || {
                            settle_want_body(&Paths::from_env(), action, &request)
                        })
                        .await
                    }
                    Err(message) => Ok(refusal(verb, message, None)),
                }
            }
            ControlAction::CycleDrop
            | ControlAction::CycleDropAll
            | ControlAction::CycleShelve
            | ControlAction::CycleUnshelve
            | ControlAction::CycleComplete
            | ControlAction::CycleUncomplete => match parse_drop_payload(action, payload) {
                Ok(request) => {
                    tokio::task::spawn_blocking(move || {
                        drop_body(&Paths::from_env(), action, &request)
                    })
                    .await
                }
                Err(message) => Ok(refusal(verb, message, None)),
            },
            ControlAction::CycleStopBrief => match parse_drop_payload(action, payload) {
                Ok(request) => Ok(self.stop_brief_body(&request).await),
                Err(message) => Ok(refusal(verb, message, None)),
            },
            _ => return ControlOutcome::PassThrough,
        };
        let body = body.unwrap_or_else(|err| {
            refusal(
                verb,
                format!("{verb} task failed: {err}"),
                request_id_of(payload).as_deref(),
            )
        });
        send_control(&self.control_tx, body);
        ControlOutcome::Handled
    }

    /// Stop the session writing a stub's brief, then take its
    /// mark off the entry, so the entry is offered to be briefed or dropped
    /// again.
    ///
    /// The turn is interrupted as the card's own Stop interrupts it, and the
    /// mark goes only once the turn has ended: a surface that offered Drop
    /// over a session still writing would offer to drop work that could land
    /// under it. A turn that will not end keeps the mark, and the reply says
    /// so. A session between turns, or one no card seats any more, has
    /// nothing to interrupt.
    async fn stop_brief_body(&self, request: &DropRequest) -> serde_json::Value {
        let item = request.item.clone().unwrap_or_default();
        let reply = |outcome: Result<(), String>| {
            let verb = ControlAction::CycleStopBrief.as_str();
            let mut body = serde_json::json!({
                "action": format!("{verb}_{}", if outcome.is_ok() { "ok" } else { "err" }),
                "project_dir": request.project_dir,
                "cycle": request.cycle,
                "item": item,
            });
            if let Err(message) = outcome {
                body["message"] = serde_json::json!(message);
            }
            body
        };
        let Ok(n) = item.parse::<u32>() else {
            return reply(Err(format!("{item} is not an entry's number")));
        };
        let (project, cycle) = (request.project_dir.clone(), request.cycle.clone());
        let ledger = self.session_ledger.clone();
        // Whose mark it is, and the segment its line is seated on now: the
        // session may have rotated since it took the entry up.
        let found = tokio::task::spawn_blocking(move || {
            let paths = Paths::from_env();
            let taken = tugarc_core::cycle::stub_taken_by(&paths, Path::new(&project), &cycle, n)
                .map_err(|err| err.to_string())?;
            Ok::<_, String>(taken.map(|session| {
                let live = ledger
                    .and_then(|l| l.live_segment_of(&session).ok().flatten())
                    .unwrap_or_else(|| session.clone());
                (session, live)
            }))
        })
        .await
        .unwrap_or_else(|err| Err(format!("the stop failed: {err}")));
        let (session, live) = match found {
            Ok(Some(found)) => found,
            // Nobody is writing it: the press was for a mark already gone.
            Ok(None) => return reply(Ok(())),
            Err(message) => return reply(Err(message)),
        };
        if let Some((card, entry)) = self.card_entry_for_segment(&live).await {
            let writing = entry.lock().await.turn_active();
            if writing {
                self.dispatch_one(code_input_frame(&serde_json::json!({
                    "type": "interrupt",
                    "tug_session_id": card.as_str(),
                })))
                .await;
                if !Self::await_turn_end(&entry, STOP_BRIEF_CEILING).await {
                    return reply(Err("The session writing this brief did not stop.".into()));
                }
            }
        }
        let (project, cycle) = (request.project_dir.clone(), request.cycle.clone());
        let released = tokio::task::spawn_blocking(move || {
            tugarc_core::cycle::release_stub(
                &Paths::from_env(),
                Path::new(&project),
                &cycle,
                n,
                &session,
            )
            .map_err(|err| err.to_string())
        })
        .await
        .unwrap_or_else(|err| Err(format!("the stop failed: {err}")));
        reply(released.map(|_| ()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tugarc_core::log::append_arc_log;

    /// A scratch checkout and data root, isolated from the user's.
    struct Scratch {
        _repo: tempfile::TempDir,
        _state: tempfile::TempDir,
        repo: std::path::PathBuf,
        paths: Paths,
    }

    fn scratch() -> Scratch {
        let repo_dir = tempfile::tempdir().unwrap();
        let state_dir = tempfile::tempdir().unwrap();
        let repo = repo_dir.path().canonicalize().unwrap();
        let paths = Paths::under(&state_dir.path().canonicalize().unwrap());
        Scratch {
            _repo: repo_dir,
            _state: state_dir,
            repo,
            paths,
        }
    }

    impl Scratch {
        fn log(&self, arc: &str, marker: &str, note: &str) {
            append_arc_log(&self.paths, &self.repo, arc, marker, note).unwrap();
        }

        fn log_text(&self) -> String {
            read_arc_log(&self.paths, &self.repo)
        }

        fn write_doc(&self, arc: &str, file: &str, text: &str) {
            let dir = documents_dir(&self.repo, arc);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(file), text).unwrap();
        }

        fn project(&self) -> &str {
            self.repo.to_str().unwrap()
        }
    }

    /// A log line with a chosen timestamp, so generations order without
    /// waiting on the clock.
    fn line(when: &str, arc: &str, marker: &str, note: &str) -> String {
        format!("{when}  {arc}  {marker}  {note}\n")
    }

    #[test]
    fn search_arcs_matches_by_name_and_by_brief_title() {
        let s = scratch();
        s.log("parser", "arc-start", "");
        s.log("renderer", "arc-start", "");
        s.write_doc("parser", "brief.md", "# Faster parsing\n\nbody\n");
        s.write_doc("renderer", "brief.md", "# Glyph caching\n\nbody\n");

        let names = |query: &str| -> Vec<String> {
            let body = search_arcs_body(
                &s.paths,
                &s.repo,
                s.project(),
                query,
                Some("q1"),
                &s.log_text(),
            );
            assert_eq!(body["request_id"], "q1");
            body["arcs"]
                .as_array()
                .unwrap()
                .iter()
                .map(|r| r["name"].as_str().unwrap().to_owned())
                .collect()
        };
        assert_eq!(names("pars"), ["parser"]);
        assert_eq!(names("GLYPH"), ["renderer"], "the brief title, any case");
        assert_eq!(names("nothing-like-it"), Vec::<String>::new());

        let body = search_arcs_body(&s.paths, &s.repo, s.project(), "glyph", None, &s.log_text());
        let row = &body["arcs"][0];
        assert_eq!(row["fate"], "live");
        assert_eq!(row["title"], "Glyph caching");
        assert!(row["created"].as_str().is_some_and(|c| !c.is_empty()));
    }

    #[test]
    fn search_arcs_orders_newest_first_and_caps_at_twenty() {
        let s = scratch();
        let mut text = String::new();
        for day in 1..=25 {
            text.push_str(&line(
                &format!("2026-10-{day:02}T00:00:00Z"),
                &format!("arc-{day:02}"),
                "arc-start",
                "",
            ));
        }
        let body = search_arcs_body(&s.paths, &s.repo, s.project(), "", None, &text);
        let arcs = body["arcs"].as_array().unwrap();
        assert_eq!(arcs.len(), SEARCH_LIMIT);
        assert_eq!(arcs[0]["name"], "arc-25", "the newest first");
        assert_eq!(arcs[19]["name"], "arc-06");
    }

    #[test]
    fn search_arcs_reports_each_generation_and_drops_a_discard_nothing_kept() {
        let s = scratch();
        let text = [
            line("2026-10-01T00:00:00Z", "twice", "arc-start", ""),
            line("2026-10-02T00:00:00Z", "twice", "abc1234567", "joined"),
            line("2026-10-03T00:00:00Z", "twice", "arc-start", ""),
            line("2026-10-04T00:00:00Z", "gone", "arc-start", ""),
            line("2026-10-05T00:00:00Z", "gone", "discarded", ""),
        ]
        .concat();
        let body = search_arcs_body(&s.paths, &s.repo, s.project(), "", None, &text);
        assert_eq!(
            body["arcs"],
            serde_json::json!([
                { "name": "twice", "created": "2026-10-03T00:00:00Z", "fate": "live" },
                { "name": "twice", "created": "2026-10-01T00:00:00Z", "fate": "joined", "join_sha": "abc1234567" },
            ]),
            "{body}"
        );
    }

    #[test]
    fn resolve_sketches_finds_an_id_in_another_checkout() {
        let s = scratch();
        s.log("drawn", "arc-start", "");
        s.write_doc(
            "drawn",
            "sketch.md",
            "# Sketch\n\nWant the atoms.\n\nSource: session x, turns 1–2\n",
        );
        let recorded = sketch::record_arc_sketch(
            &s.paths,
            &s.repo,
            "drawn",
            &tugarc_core::work_log::By::none(),
            sketch::Written::AtTheTime,
        )
        .unwrap();

        // Asked from a different checkout: the id is found where it lives.
        let elsewhere = tempfile::tempdir().unwrap();
        let ids = vec![recorded.id.clone(), "00ff00ff".to_owned()];
        let body = resolve_sketches_body(&s.paths, elsewhere.path().to_str().unwrap(), &ids);
        let found = body["found"].as_array().unwrap();
        assert_eq!(found.len(), 1, "{body}");
        assert_eq!(found[0]["id"], recorded.id.as_str());
        assert_eq!(found[0]["project_dir"], s.project());
        assert_eq!(found[0]["arc"]["name"], "drawn");
        assert_eq!(found[0]["versions"].as_array().unwrap().len(), 1);
        assert_eq!(body["missing"], serde_json::json!(["00ff00ff"]));
    }

    #[test]
    fn resolve_cycles_answers_a_present_and_an_absent_id() {
        use tugarc_core::cycle::create_cycle;
        let s = scratch();
        let id = create_cycle(&s.paths, &s.repo, "Finished work", None)
            .unwrap()
            .id;

        // Asked from another checkout: the cycle is found where it lives.
        let elsewhere = tempfile::tempdir().unwrap();
        let ids = vec![id.clone(), "00ff00ff".to_owned()];
        let body = resolve_cycles_body(&s.paths, elsewhere.path().to_str().unwrap(), &ids);
        assert_eq!(body["action"], "resolve_cycles_ok");
        assert_eq!(
            body["found"],
            serde_json::json!([{
                "id": id,
                "name": "Finished work",
                "project_dir": s.project(),
                "landed": 0,
                "entries": 0,
                "stubs": 0,
                "questions": 0,
                "checked": 0,
                "items": 0,
                "state": "open",
            }]),
            "{body}"
        );
        assert_eq!(body["missing"], serde_json::json!(["00ff00ff"]));
    }

    #[test]
    fn a_press_confirms_or_declines_through_the_cycle_writer() {
        use tugarc_core::cycle::{add_sketch, create_cycle, find_cycle, propose_want};
        let s = scratch();
        let by = tugarc_core::work_log::By::none();
        let id = create_cycle(&s.paths, &s.repo, "Cycle", None).unwrap().id;
        for want in ["first", "second", "third"] {
            let sketch = sketch::record_free_sketch(
                &s.paths,
                &s.repo,
                &format!("# Sketch\n\nWant the {want}.\n\nSource: session s, turns 1–1\n"),
                None,
                &by,
                sketch::Written::AtTheTime,
            )
            .unwrap()
            .id;
            add_sketch(&s.paths, &s.repo, &id, &sketch, None).unwrap();
        }
        for letter in ["B", "C"] {
            propose_want(&s.paths, &s.repo, &id, letter, "It stands apart.", &by).unwrap();
        }
        let press = |action: ControlAction, letter: &str| {
            let payload = serde_json::json!({
                "project_dir": s.project(), "cycle": id, "letter": letter,
            })
            .to_string();
            let request = parse_lineage_payload(action.as_str(), payload.as_bytes()).unwrap();
            settle_want_body(&s.paths, action, &request)
        };

        let body = press(ControlAction::CycleConfirmWant, "B");
        assert_eq!(
            body,
            serde_json::json!({
                "action": "cycle_confirm_want_ok", "project_dir": s.project(),
                "cycle": id, "letter": "B", "follows": null, "changed": true,
            })
        );
        let body = press(ControlAction::CycleKeepFollowing, "C");
        assert_eq!(body["action"], "cycle_keep_following_ok");
        assert_eq!(body["follows"], "A");

        let record = &find_cycle(&s.paths, &id)[0].1;
        assert!(record.sketches[1].confirmed.is_some());
        assert_eq!(record.sketches[1].follows, None);
        assert!(
            record.sketches[2]
                .proposal
                .as_ref()
                .unwrap()
                .declined
                .is_some()
        );

        // A refusal is the writer's own sentence, and a press names all three.
        let body = press(ControlAction::CycleConfirmWant, "A");
        assert_eq!(body["action"], "cycle_confirm_want_err");
        assert!(
            body["message"].as_str().unwrap().contains("no proposal"),
            "{body}"
        );
        let err = parse_lineage_payload(
            "cycle_confirm_want",
            br#"{"project_dir":"/p","cycle":"3f9a1c2e"}"#,
        )
        .err()
        .unwrap();
        assert_eq!(err, "cycle_confirm_want payload is missing letter");
    }

    #[test]
    fn a_press_drops_one_item_or_closes_the_cycle_through_the_cycle_writer() {
        use tugarc_core::cycle::{
            NewEntry, add_entry, add_sketch, attach, create_cycle, find_cycle, view_cycle,
        };
        let s = scratch();
        let by = tugarc_core::work_log::By::none();
        let id = create_cycle(&s.paths, &s.repo, "Cycle", None).unwrap().id;
        for want in ["first", "second"] {
            let sketch = sketch::record_free_sketch(
                &s.paths,
                &s.repo,
                &format!("# Sketch\n\nWant the {want}.\n\nSource: session s, turns 1–1\n"),
                None,
                &by,
                sketch::Written::AtTheTime,
            )
            .unwrap()
            .id;
            add_sketch(&s.paths, &s.repo, &id, &sketch, None).unwrap();
        }
        for brief in ["briefs/one.md", "briefs/two.md", "briefs/three.md"] {
            let entry = NewEntry {
                brief: brief.to_owned(),
                from: vec!["A".to_owned()],
                ..NewEntry::default()
            };
            add_entry(&s.paths, &s.repo, &id, entry).unwrap();
        }
        s.log("one", "arc-start", "");
        attach(&s.paths, &s.repo, &id, 1, "one").unwrap();
        let press = |action: ControlAction, item: Option<serde_json::Value>| {
            let mut payload = serde_json::json!({ "project_dir": s.project(), "cycle": id });
            if let Some(item) = item {
                payload["item"] = item;
            }
            let request = parse_drop_payload(action, payload.to_string().as_bytes()).unwrap();
            drop_body(&s.paths, action, &request)
        };
        let view = || view_cycle(&s.paths, &find_cycle(&s.paths, &id)[0].1);

        // A drop of a running entry is refused in the writer's own words.
        let body = press(ControlAction::CycleDrop, Some(serde_json::json!(1)));
        assert_eq!(body["action"], "cycle_drop_err");
        assert_eq!(body["item"], "1");
        assert!(
            body["message"].as_str().unwrap().contains("still open"),
            "{body}"
        );

        // A drop of an entry that has not started settles it.
        let body = press(ControlAction::CycleDrop, Some(serde_json::json!("2")));
        assert_eq!(
            body,
            serde_json::json!({
                "action": "cycle_drop_ok", "project_dir": s.project(),
                "cycle": id, "item": "2", "dropped": [{ "entry": 2 }],
            })
        );
        assert_eq!(view().entries[1].state.as_str(), "dropped");

        // Drop All, the frame Close became, is refused while the arc runs,
        // and writes nothing.
        let body = press(ControlAction::CycleDropAll, None);
        assert_eq!(body["action"], "cycle_drop_all_err");
        assert!(
            body["message"].as_str().unwrap().contains("arc one"),
            "{body}"
        );
        assert_eq!(view().entries[2].state.as_str(), "ready");

        // So is a shelve, in the writer's own words.
        let body = press(ControlAction::CycleShelve, None);
        assert_eq!(body["action"], "cycle_shelve_err");
        assert!(
            body["message"]
                .as_str()
                .unwrap()
                .contains("cannot be shelved while arc one"),
            "{body}"
        );
        assert_eq!(view().shelved, None);

        // A move to Completed is refused while work is unfinished, in the
        // writer's own words, and writes nothing.
        let body = press(ControlAction::CycleComplete, None);
        assert_eq!(body["action"], "cycle_complete_err");
        assert!(
            body["message"]
                .as_str()
                .unwrap()
                .contains("cannot be moved to Completed while arc one"),
            "{body}"
        );
        assert_eq!(view().completed, None);

        // The arc landed, a shelve stores when and drops nothing, and an
        // unshelve brings the cycle back as it was.
        s.log("one", "302d43b5d1", "joined");
        let body = press(ControlAction::CycleShelve, None);
        let at = view().shelved.expect("the shelve is stored");
        assert_eq!(
            body,
            serde_json::json!({
                "action": "cycle_shelve_ok", "project_dir": s.project(), "cycle": id,
                "shelved": at,
            })
        );
        assert_eq!(view().entries[2].state.as_str(), "ready");
        let body = press(ControlAction::CycleUnshelve, None);
        assert_eq!(
            body,
            serde_json::json!({
                "action": "cycle_unshelve_ok", "project_dir": s.project(), "cycle": id,
            })
        );
        assert_eq!(view().shelved, None);

        // Drop All drops what is left and the cycle is closed.
        let body = press(ControlAction::CycleDropAll, None);
        assert_eq!(
            body,
            serde_json::json!({
                "action": "cycle_drop_all_ok", "project_dir": s.project(), "cycle": id,
                "dropped": [{ "entry": 3 }, { "sketch": "B" }], "closed": true,
            })
        );
        assert!(view().closed);

        // Moved back, the cycle is open and finished; moved to Completed
        // again, it is closed with the time of the move.
        let body = press(ControlAction::CycleUncomplete, None);
        assert_eq!(
            body,
            serde_json::json!({
                "action": "cycle_uncomplete_ok", "project_dir": s.project(), "cycle": id,
                "closed": false,
            })
        );
        let back = view();
        assert!(back.finished && !back.closed && back.completed.is_none());
        let body = press(ControlAction::CycleComplete, None);
        let at = view().completed.expect("the move is stored");
        assert_eq!(
            body,
            serde_json::json!({
                "action": "cycle_complete_ok", "project_dir": s.project(), "cycle": id,
                "completed": at, "closed": true,
            })
        );
        assert!(view().closed);

        // A drop names its item, and the whole-cycle presses need none.
        let err = parse_drop_payload(
            ControlAction::CycleDrop,
            br#"{"project_dir":"/p","cycle":"3f9a1c2e"}"#,
        )
        .err()
        .unwrap();
        assert_eq!(err, "cycle_drop payload is missing item");
        let err = parse_drop_payload(ControlAction::CycleDropAll, br#"{"project_dir":"/p"}"#)
            .err()
            .unwrap();
        assert_eq!(err, "cycle_drop_all payload is missing cycle");
        let whole = parse_drop_payload(
            ControlAction::CycleShelve,
            br#"{"project_dir":"/p","cycle":"3f9a1c2e"}"#,
        )
        .ok()
        .unwrap();
        assert_eq!(whole.item, None);
    }

    #[test]
    fn search_sketches_matches_the_want_text() {
        let s = scratch();
        for (arc, want) in [
            ("drawn", "Want the atoms."),
            ("other", "Want a faster parse."),
        ] {
            s.log(arc, "arc-start", "");
            s.write_doc(
                arc,
                "sketch.md",
                &format!("# Sketch\n\n{want}\n\nSource: x\n"),
            );
            sketch::record_arc_sketch(
                &s.paths,
                &s.repo,
                arc,
                &tugarc_core::work_log::By::none(),
                sketch::Written::AtTheTime,
            )
            .unwrap();
        }
        let body = search_sketches_body(&s.paths, &s.repo, s.project(), "ATOMS", Some("q2"));
        assert_eq!(body["request_id"], "q2");
        let rows = body["sketches"].as_array().unwrap();
        assert_eq!(rows.len(), 1, "{body}");
        assert_eq!(rows[0]["arc"]["name"], "drawn");
        assert_eq!(rows[0]["want"], "Want the atoms.");
        assert!(rows[0]["updated"].as_str().is_some());

        let all = search_sketches_body(&s.paths, &s.repo, s.project(), "", None);
        assert_eq!(all["sketches"].as_array().unwrap().len(), 2);
    }

    /// A ledger document of `rows`, each a title and a status.
    fn ledger_doc(rows: &[(&str, &str)]) -> String {
        let mut ledger = String::new();
        let mut steps = String::new();
        for (i, (title, status)) in rows.iter().enumerate() {
            let n = i + 1;
            ledger.push_str(&format!("| #step-{n} | {title} | {status} | — |\n"));
            steps.push_str(&format!(
                "#### Step {n}: {title} {{#step-{n}}}\n\nDo it.\n\n"
            ));
        }
        format!(
            "# The list {{#tasks}}\n\n\
             ### Execution Steps {{#execution-steps}}\n\n\
             #### Step Status Ledger {{#step-status-ledger}}\n\n\
             | Step | Title | Status | Commit |\n|---|---|---|---|\n{ledger}\n{steps}"
        )
    }

    fn steps_of(body: &serde_json::Value) -> Vec<(String, String)> {
        body["steps"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| {
                (
                    s["title"].as_str().unwrap().to_owned(),
                    s["status"].as_str().unwrap().to_owned(),
                )
            })
            .collect()
    }

    /// The gap this verb closes: an arc that landed still opens to its steps.
    #[test]
    fn read_arc_answers_a_landed_arc_with_its_steps() {
        let s = scratch();
        s.log("done", "arc-start", "");
        let tasks = ledger_doc(&[("The calendar", "done"), ("The coin", "done")]);
        s.write_doc("done", "brief.md", "# Done\n");
        s.write_doc("done", "tasks.md", &tasks);
        archive::archive_documents(
            &s.paths,
            &s.repo,
            "done",
            ArchiveFate::Joined,
            Some("a34061901aa"),
            Some("main"),
        )
        .unwrap();
        std::fs::remove_dir_all(documents_dir(&s.repo, "done")).unwrap();
        s.log("done", "a34061901aa", "joined");

        let body = read_arc_body(&s.paths, &s.repo, s.project(), "done", None, Some("r1"));
        assert_eq!(body["action"], "read_arc_ok");
        assert_eq!(body["request_id"], "r1");
        assert_eq!(body["name"], "done");
        assert_eq!(body["status"], "joined");
        assert_eq!(body["join_sha"], "a34061901aa");
        assert_eq!(body["steps_from"], "tasks");
        assert_eq!(
            steps_of(&body),
            [
                ("The calendar".to_owned(), "done".to_owned()),
                ("The coin".to_owned(), "done".to_owned())
            ]
        );
    }

    /// An arc still open answers `live`, with its ledger as it stands.
    #[test]
    fn read_arc_answers_an_open_arc_as_live() {
        let s = scratch();
        s.log("going", "arc-start", "");
        let tasks = ledger_doc(&[("First", "done"), ("Second", "in progress")]);
        s.write_doc("going", "tasks.md", &tasks);

        let body = read_arc_body(&s.paths, &s.repo, s.project(), "going", None, None);
        assert_eq!(body["status"], "live");
        assert_eq!(
            steps_of(&body),
            [
                ("First".to_owned(), "done".to_owned()),
                ("Second".to_owned(), "in progress".to_owned())
            ]
        );
    }

    /// Nothing answering is still an answer, so the asker settles.
    #[test]
    fn read_arc_answers_absent_for_an_arc_nothing_records() {
        let s = scratch();
        let body = read_arc_body(
            &s.paths,
            &s.repo,
            s.project(),
            "never-was",
            Some("2026-11-01T00:00:00Z"),
            Some("r2"),
        );
        assert_eq!(body["action"], "read_arc_ok");
        assert_eq!(body["status"], "absent");
        assert_eq!(body["created"], "2026-11-01T00:00:00Z");
        assert_eq!(body["request_id"], "r2");
        assert!(steps_of(&body).is_empty());
    }

    #[test]
    fn read_arc_refuses_a_payload_with_no_name() {
        let err = parse_read_arc_payload(br#"{"project_dir":"/p"}"#)
            .err()
            .unwrap();
        assert!(err.contains("missing name"), "{err}");
        let ok =
            parse_read_arc_payload(br#"{"project_dir":"/p","name":"a","created":""}"#).unwrap();
        assert_eq!(ok.created, None, "an empty created is no created");
    }
}
