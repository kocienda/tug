//! A brief whose Exit is a spike, and the spike it makes.
//!
//! A brief may name a spike as what it spawns: "a design spike", or "a code
//! spike". No arc runs on one, so the work it puts on a cycle is a spike
//! ([`crate::spike_record`]) that keeps the brief as the paper it was written
//! up in. [`record`] makes it when the brief is recorded, and
//! [`crate::cycle::add_entry`] when the brief is put on a cycle.
//!
//! # Entries written before spikes were records
//!
//! Such a brief once held an entry of its own, whose state was read from the
//! brief's settlement or from the project's spike files (`[tugtool.spikes]`).
//! [`convert`] turns each into a spike entry on the same number when its
//! cycle is next read or changed, under the cycle's lock. An entry converted
//! has no brief left to convert, so doing it again changes nothing.
//!
//! What was known of the old spike carries over: a brief settled done or
//! replaced, or a spike its file says is closed, is answered; a brief settled
//! wontfix, or an entry dropped by hand, is dropped. The project's
//! declaration is read here, for this, and nowhere else. When it cannot be
//! read the entry is left for a later read, because a closed spike carried
//! over as open could not be told from an open one again.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use tugcore::instance::Paths;
use tugtool_core::config::file_name_glob_matches;
use tugtool_core::session::{iso8601_at, now_iso8601};

use crate::brief::{BriefRecord, ExitKind, ExitReading, Outcome};
use crate::cycle::{CycleEntry, CycleRecord, EntryWork, WORK_VERSION};
use crate::error::ArcError;
use crate::record_version::{Extra, RECORD_VERSION};
use crate::spike_record::{
    Effect, NewOption, NewSpike, SpikeRecord, Tried, TriedBy, draft_spike, on_brief,
    spike_on_brief, spikes, write_spike,
};
use crate::work_log::By;

/// Whether `brief` has a spike for its Exit.
pub fn is_spike(brief: &BriefRecord) -> bool {
    crate::brief::exit_of(brief).kind == ExitKind::Spike
}

/// Why no arc runs on `brief`, when a spike is what carries it: one written
/// up in it, in this checkout's store or the brief's own, or one its Exit
/// names.
pub fn refusal(paths: &Paths, repo: &Path, brief: &BriefRecord) -> Option<String> {
    let home = Path::new(&brief.project_dir);
    let spike =
        spike_on_brief(paths, repo, &brief.id).or_else(|| spike_on_brief(paths, home, &brief.id));
    if let Some(spike) = spike {
        return Some(spike.no_arc(&brief.path));
    }
    is_spike(brief).then(|| {
        format!(
            "{} has a spike for its Exit: a question is answered, never run as an arc. `tugtool brief record {}` makes the spike",
            brief.path, brief.path
        )
    })
}

/// The spike of brief `id`, made now when its Exit is a spike and it has
/// none. `None` for any other brief, and for one an arc already carries.
pub fn record(
    paths: &Paths,
    repo: &Path,
    id: &str,
    by: &By,
) -> Result<Option<SpikeRecord>, ArcError> {
    let Some(brief) = crate::brief::brief_anywhere(paths, repo, id) else {
        return Ok(None);
    };
    if !is_spike(&brief) {
        return Ok(None);
    }
    // Reading the cycles converts any entry that still holds the brief.
    let carried = crate::cycle::cycles(paths, repo)
        .iter()
        .flat_map(|c| &c.entries)
        .any(|e| e.brief_id == brief.id);
    if carried {
        return Ok(None);
    }
    match spike_on_brief(paths, repo, &brief.id) {
        Some(spike) => Ok(Some(spike)),
        None => make(paths, repo, &brief, None, by).map(Some),
    }
}

/// The work a new entry for brief `id` is, when the brief's Exit is a spike:
/// the spike it has, or a new one when it has none still wanted.
pub(crate) fn work_of(
    paths: &Paths,
    repo: &Path,
    id: &str,
    by: &By,
) -> Result<Option<EntryWork>, ArcError> {
    let Some(brief) = crate::brief::brief_anywhere(paths, repo, id) else {
        return Ok(None);
    };
    let Some(foreseen) = foresee_work(paths, repo, &brief, by)? else {
        return Ok(None);
    };
    foreseen.write(paths, repo)?;
    Ok(Some(foreseen.work()))
}

/// The spike an entry for a brief will be, settled and perhaps not written.
pub(crate) struct ForeseenSpike {
    spike: SpikeRecord,
    /// Whether the spike is new, so [`Self::write`] has something to write.
    drafted: bool,
}

impl ForeseenSpike {
    pub(crate) fn work(&self) -> EntryWork {
        EntryWork::Spike {
            id: self.spike.id.clone(),
        }
    }

    pub(crate) fn write(&self, paths: &Paths, repo: &Path) -> Result<(), ArcError> {
        match self.drafted {
            true => write_spike(paths, repo, &self.spike),
            false => Ok(()),
        }
    }
}

/// What [`work_of`] would answer for `brief`, writing nothing: the caller
/// settles its refusals first and then writes the spike.
pub(crate) fn foresee_work(
    paths: &Paths,
    repo: &Path,
    brief: &BriefRecord,
    by: &By,
) -> Result<Option<ForeseenSpike>, ArcError> {
    if !is_spike(brief) {
        return Ok(None);
    }
    let kept = spike_on_brief(paths, repo, &brief.id).filter(|s| s.dropped.is_none());
    let drafted = kept.is_none();
    let spike = match kept {
        Some(spike) => spike,
        None => draft(paths, repo, brief, None, by)?,
    };
    Ok(Some(ForeseenSpike { spike, drafted }))
}

/// How an old spike had ended.
enum End {
    /// Answered, with the answer's words, at a time.
    Answered(String, String),
    Dropped(String),
}

/// Record the spike `brief` asks for, ended as `end` says. It is written
/// once, whole, so a crash leaves no half of it.
fn make(
    paths: &Paths,
    repo: &Path,
    brief: &BriefRecord,
    end: Option<End>,
    by: &By,
) -> Result<SpikeRecord, ArcError> {
    let spike = draft(paths, repo, brief, end, by)?;
    write_spike(paths, repo, &spike)?;
    Ok(spike)
}

/// The spike [`make`] records, not yet written.
fn draft(
    paths: &Paths,
    repo: &Path,
    brief: &BriefRecord,
    end: Option<End>,
    by: &By,
) -> Result<SpikeRecord, ArcError> {
    let exit = crate::brief::exit_of(brief);
    let head = exit.phrase.split([',', '.', ':', ';', '—', '(']).next();
    let head = head.map(str::trim).unwrap_or_default();
    let code = head
        .split_whitespace()
        .any(|w| w.eq_ignore_ascii_case("code"));
    let new = NewSpike {
        question: brief
            .title
            .clone()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| brief.path.clone()),
        tried: Some(Tried {
            by: if code { TriedBy::Code } else { TriedBy::Mockup },
            name: head.to_string(),
            at: None,
            extra: Extra::new(),
        }),
        effect: Effect::Blocks,
        brief: Some((
            brief.path_from(&crate::record_store::project_dir_of(repo)),
            brief.id.clone(),
        )),
        ..NewSpike::default()
    };
    draft_spike(paths, repo, &new, by, |spike| {
        match end {
            Some(End::Answered(label, at)) => {
                let n = spike.add_option(&NewOption {
                    label,
                    ..NewOption::default()
                })?;
                spike.choose(n, &at)?;
            }
            Some(End::Dropped(at)) => {
                spike.give_up(&at)?;
            }
            None => {}
        }
        Ok(())
    })
}

/// The brief of `e` when it is an old spike entry: one a brief whose Exit is
/// a spike holds, that no arc was ever put on.
fn old_spike(paths: &Paths, repo: &Path, e: &CycleEntry) -> Option<BriefRecord> {
    let held = e.work.is_none() && e.stub.is_none() && e.arc.is_none() && !e.brief_id.is_empty();
    held.then(|| crate::brief::brief_here(paths, repo, &e.brief_id))
        .flatten()
        .filter(is_spike)
}

/// Whether [`convert`] has anything to do on `record`.
pub(crate) fn due(paths: &Paths, record: &CycleRecord) -> bool {
    let repo = Path::new(&record.project_dir);
    record.version <= RECORD_VERSION
        && record
            .entries
            .iter()
            .any(|e| old_spike(paths, repo, e).is_some())
}

/// Make every old spike entry of `record` an entry that is a spike, and say
/// whether that changed it. The caller holds the cycle's lock and writes the
/// record. The entry keeps its number, waits, sketches and note.
pub(crate) fn convert(paths: &Paths, record: &mut CycleRecord) -> bool {
    if !due(paths, record) {
        return false;
    }
    let repo = PathBuf::from(&record.project_dir);
    let files = match SpikeFiles::declared(&repo) {
        Ok(files) => files,
        Err(why) => {
            eprintln!(
                "cycle {} keeps its old spike entries for now: {why}",
                record.id
            );
            return false;
        }
    };
    let mut on_a_cycle: BTreeSet<String> = crate::cycle::spikes_held(paths, &repo);
    let mut changed = false;
    // A cycle the user moved to Completed stays there only while nothing on
    // it settled after the move, so what is carried over settled before it.
    let completed = record.completed.clone();
    let not_after = |at: String| match &completed {
        Some(done) if *done < at => done.clone(),
        _ => at,
    };
    for e in &mut record.entries {
        let Some(brief) = old_spike(paths, &repo, e) else {
            continue;
        };
        let end = match (&e.dropped, ending(&repo, &brief, files.as_ref())) {
            (Some(at), _) => Some(End::Dropped(at.clone())),
            (None, Some(End::Answered(label, at))) => Some(End::Answered(label, not_after(at))),
            (None, Some(End::Dropped(at))) => Some(End::Dropped(not_after(at))),
            (None, None) => None,
        };
        // One on no cycle is the question already recorded for this brief,
        // or what an interrupted conversion left.
        let dropped = matches!(end, Some(End::Dropped(_)));
        let loose: Vec<SpikeRecord> = spikes(paths, &repo)
            .into_iter()
            .filter(|s| !on_a_cycle.contains(&s.id) && s.dropped.is_some() == dropped)
            .collect();
        let spike = match on_brief(&loose, &brief.id) {
            Some(spike) => spike.clone(),
            None => match make(paths, &repo, &brief, end, &By::none()) {
                Ok(spike) => spike,
                Err(err) => {
                    eprintln!("could not make the spike of entry {}: {err}", e.n);
                    continue;
                }
            },
        };
        on_a_cycle.insert(spike.id.clone());
        // Its own record says it was dropped.
        e.dropped = None;
        e.becomes(EntryWork::Spike { id: spike.id }, Some(brief.id));
        record.version = record.version.max(WORK_VERSION);
        changed = true;
    }
    changed
}

/// How the old spike of `brief` had ended, or `None` when it was open. The
/// user's word on the brief wins over the project's file.
fn ending(repo: &Path, brief: &BriefRecord, files: Option<&SpikeFiles>) -> Option<End> {
    if let Some(s) = &brief.settled {
        let at = s.at.clone();
        match s.outcome {
            Outcome::Wontfix => return Some(End::Dropped(at)),
            Outcome::Done => return Some(End::Answered("Settled in its brief".into(), at)),
            Outcome::Replaced => {
                let by = s.replaced_by.as_deref().unwrap_or("other work");
                let by = by.replacen(':', " ", 1);
                return Some(End::Answered(format!("Replaced by {by}"), at));
            }
            Outcome::Open => {}
        }
    }
    let (dir, at) = files?.closed(repo, &crate::brief::exit_of(brief))?;
    Some(End::Answered(format!("Closed in {dir}"), at))
}

/// The project's declared spike files: a glob matching one TOML file per
/// spike, whose directory is the spike, and the key whose value `closed`
/// closes it.
struct SpikeFiles {
    files: String,
    state: String,
}

impl SpikeFiles {
    /// What `repo` declares, `None` when it declares nothing. An error when
    /// that cannot be told: the project is not on disk, or its config is not
    /// TOML.
    fn declared(repo: &Path) -> Result<Option<SpikeFiles>, String> {
        if !repo.is_dir() {
            return Err(format!("{} is not there", repo.display()));
        }
        let path = repo.join(".tugtool/config.toml");
        let text = match std::fs::read_to_string(&path) {
            Ok(text) => text,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(format!("could not read {}: {e}", path.display())),
        };
        let config: toml::Table = text
            .parse()
            .map_err(|e| format!("{} is not TOML: {e}", path.display()))?;
        let key = |k: &str| {
            let value = config.get("tugtool")?.get("spikes")?.get(k)?.as_str()?;
            Some(value.trim().to_string()).filter(|v| !v.is_empty())
        };
        Ok(key("files").map(|files| SpikeFiles {
            files,
            state: key("state").unwrap_or_else(|| "state".into()),
        }))
    }

    /// The directory of the closed spike `exit` names, the longest when it
    /// names several, and when its file last changed. `None` when it names
    /// none, or one still open.
    fn closed(&self, repo: &Path, exit: &ExitReading) -> Option<(String, String)> {
        let line = match exit.opening.is_empty() {
            true => &exit.phrase,
            false => &exit.opening,
        };
        let (dir, file) = matching(repo, &self.files)
            .into_iter()
            .filter_map(|file| {
                let dir = file
                    .strip_prefix(repo)
                    .ok()?
                    .parent()?
                    .to_str()?
                    .to_string();
                (!dir.is_empty() && names_dir(line, &dir)).then_some((dir, file))
            })
            .max_by_key(|(dir, _)| dir.len())?;
        let table: toml::Table = std::fs::read_to_string(&file).ok()?.parse().ok()?;
        if table.get(&self.state)?.as_str()?.trim() != "closed" {
            return None;
        }
        let at = std::fs::metadata(&file)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
            .map_or_else(now_iso8601, iso8601_at);
        Some((dir, at))
    }
}

/// The files under `root` that `pattern` matches, one path segment at a
/// time.
fn matching(root: &Path, pattern: &str) -> Vec<PathBuf> {
    let mut reached = vec![root.to_path_buf()];
    for segment in pattern.split('/').filter(|s| !s.is_empty() && *s != ".") {
        reached = reached
            .iter()
            .flat_map(|dir| {
                if !segment.contains(['*', '?', '[']) {
                    return vec![dir.join(segment)];
                }
                let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
                entries
                    .filter(|e| {
                        let name = e.file_name().to_string_lossy().into_owned();
                        !name.starts_with('.') && file_name_glob_matches(segment, &name)
                    })
                    .map(|e| e.path())
                    .collect()
            })
            .collect();
    }
    reached.retain(|p| p.is_file());
    reached
}

/// Whether `line` names directory `dir`: it appears with a boundary on each
/// side, so `spikes/light` is not named by `spikes/lighting`.
fn names_dir(line: &str, dir: &str) -> bool {
    line.match_indices(dir).any(|(at, _)| {
        let bounded =
            |c: Option<char>| c.is_none_or(|c| !(c.is_alphanumeric() || c == '-' || c == '_'));
        bounded(line[..at].chars().next_back()) && bounded(line[at + dir.len()..].chars().next())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::brief::settle;
    use crate::cycle::{
        self, EntryState, NewEntry, add_entry, add_sketch, create_cycle, cycle_root, cycles,
        view_cycle,
    };
    use crate::spike_record::spike_here;
    use std::fs;
    use tempfile::TempDir;

    struct Scratch {
        _temp: TempDir,
        repo: PathBuf,
        paths: Paths,
        cycle: String,
        /// The old entries' briefs, each with the Exit [`Scratch::age`] gives it.
        aged: std::cell::RefCell<Vec<(String, String)>>,
    }

    impl Scratch {
        fn new() -> Scratch {
            let temp = TempDir::new().unwrap();
            let repo = temp.path().join("repo");
            fs::create_dir_all(&repo).unwrap();
            let paths = Paths::under(&temp.path().join("state"));
            let cycle = create_cycle(&paths, &repo, "Spikes", None).unwrap().id;
            let dir = crate::ops::documents_dir(&repo, "door");
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("sketch.md"), "# Sketch\n\nx\n").unwrap();
            let sketch = crate::sketch::record_arc_sketch(
                &paths,
                &repo,
                "door",
                &By::none(),
                crate::sketch::Written::AtTheTime,
            )
            .unwrap()
            .id;
            add_sketch(&paths, &repo, &cycle, &sketch, None).unwrap();
            Scratch {
                _temp: temp,
                repo,
                paths,
                cycle,
                aged: Default::default(),
            }
        }

        fn write(&self, rel: &str, text: &str) {
            let path = self.repo.join(rel);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }

        /// A brief of an arc on the cycle.
        fn arc(&self, name: &str, waits: &[u32]) -> u32 {
            let rel = format!("briefs/{name}.md");
            self.write(&rel, &format!("# The {name}\n\n## Exit\n\n**An arc.**\n"));
            let entry = NewEntry {
                brief: rel,
                waits: waits.to_vec(),
                from: vec!["A".into()],
                note: Some(format!("about {name}")),
                ..NewEntry::default()
            };
            add_entry(&self.paths, &self.repo, &self.cycle, entry).unwrap()
        }

        /// An entry that [`Scratch::age`] makes one written before spikes
        /// were records. `settled` is its brief's outcome.
        fn old(&self, name: &str, exit: &str, settled: Option<(Outcome, Option<&str>)>) -> u32 {
            let n = self.arc(name, &[]);
            let rel = format!("briefs/{name}.md");
            let brief = crate::brief::resolve(&self.paths, &self.repo, &rel).unwrap();
            if let Some((outcome, by)) = settled {
                settle(&self.paths, &brief.id, outcome, by, &By::none()).unwrap();
            }
            self.aged.borrow_mut().push((name.into(), exit.into()));
            n
        }

        /// Give every old entry's brief its spike for an Exit, by hand and
        /// last, since the next write to the cycle converts them all.
        fn age(&self) {
            for (name, exit) in self.aged.take() {
                let rel = format!("briefs/{name}.md");
                let brief = crate::brief::resolve(&self.paths, &self.repo, &rel).unwrap();
                let text = format!("# The {name}\n\n## Exit\n\n{exit}\n");
                self.write(&rel, &text);
                let path = brief.dir.join("brief.json");
                let mut raw: serde_json::Value =
                    serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
                raw["exit"] = serde_json::to_value(crate::brief::read_exit(&text)).unwrap();
                fs::write(&path, raw.to_string()).unwrap();
            }
        }

        fn raw(&self) -> serde_json::Value {
            let path = cycle_root(&self.paths, &self.repo)
                .join(&self.cycle)
                .join("cycle.json");
            serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
        }

        fn record(&self) -> CycleRecord {
            cycles(&self.paths, &self.repo).remove(0)
        }

        fn spike(&self, n: u32) -> SpikeRecord {
            let record = self.record();
            let work = record.entry(n).unwrap().work.clone().unwrap();
            spike_here(&self.paths, &self.repo, work.id()).unwrap()
        }

        fn states(&self) -> Vec<EntryState> {
            let view = view_cycle(&self.paths, &self.record());
            view.entries.iter().map(|e| e.state).collect()
        }

        /// Every file of the store that holds a record, with its bytes.
        fn store(&self) -> Vec<(PathBuf, Vec<u8>)> {
            let mut found = Vec::new();
            let mut dirs = vec![self.paths.base_data_dir.clone()];
            while let Some(dir) = dirs.pop() {
                for e in fs::read_dir(dir).unwrap().flatten() {
                    let p = e.path();
                    if p.is_dir() {
                        dirs.push(p);
                    } else if p.extension().is_some_and(|x| x == "json") {
                        found.push((p.clone(), fs::read(&p).unwrap()));
                    }
                }
            }
            found.sort();
            found
        }
    }

    const DECLARED: &str = "[tugtool.spikes]\nfiles = \"spikes/*/spike.toml\"\n";

    #[test]
    fn each_old_spike_entry_becomes_a_spike_on_its_number_once() {
        use Outcome::{Done, Replaced, Wontfix};
        let s = Scratch::new();
        s.old("open", "**A design spike.** Drawn.", None);
        s.old("done", "**A design spike.**", Some((Done, None)));
        s.old(
            "other",
            "**A code spike.**",
            Some((Replaced, Some("arc:other-arc"))),
        );
        s.old("never", "**A design spike.**", Some((Wontfix, None)));
        s.old("hand", "**A design spike.**", None);
        s.arc("after", &[1, 2]);
        s.age();
        // The fifth was dropped by hand, and the first had waits of its own.
        let path = cycle_root(&s.paths, &s.repo)
            .join(&s.cycle)
            .join("cycle.json");
        let mut raw = s.raw();
        raw["entries"][4]["dropped"] = "2026-11-01T00:00:00Z".into();
        raw["entries"][0]["waits_on"] = serde_json::json!(["0a1b2c3d/4"]);
        fs::write(&path, raw.to_string()).unwrap();
        let before = raw["entries"].clone();
        let updated = raw["updated"].clone();

        assert_eq!(
            s.states(),
            [
                EntryState::Waiting,
                EntryState::Done,
                EntryState::Done,
                EntryState::Dropped,
                EntryState::Dropped,
                EntryState::Waiting,
            ]
        );
        let raw = s.raw();
        assert_eq!(raw["version"], WORK_VERSION);
        assert_eq!(
            raw["updated"], updated,
            "converting is not work on the cycle"
        );
        for i in 0..5 {
            let (was, is) = (&before[i], &raw["entries"][i]);
            for kept in ["n", "waits", "waits_on", "from", "note", "added"] {
                assert_eq!(was.get(kept), is.get(kept), "{kept} of {}", i + 1);
            }
            assert_eq!(is["work"]["kind"], "spike");
            assert!(is["brief"] == "" && is.get("brief_id").is_none(), "{is:#}");
            assert!(is.get("dropped").is_none(), "its record says it");
        }
        assert_eq!(raw["entries"][5], before[5], "an arc is left as it was");
        assert!(cycle::chain_breaks(&s.record()).is_empty());

        let open = s.spike(1);
        assert_eq!(open.question, "The open");
        assert_eq!(open.brief.as_deref(), Some("briefs/open.md"));
        assert_eq!(open.brief_id.as_deref(), before[0]["brief_id"].as_str());
        assert_eq!(open.effect, Effect::Blocks);
        let tried = open.tried.clone().unwrap();
        assert_eq!(
            (tried.by, tried.name.as_str()),
            (TriedBy::Mockup, "A design spike")
        );
        assert!(open.open() && open.options.is_empty());
        let answer = |n: u32| s.spike(n).chosen().unwrap().label.clone();
        assert_eq!(answer(2), "Settled in its brief");
        assert_eq!(answer(3), "Replaced by arc other-arc");
        assert_eq!(s.spike(3).tried.unwrap().by, TriedBy::Code);
        assert!(s.spike(4).dropped.is_some());
        assert_eq!(s.spike(5).dropped.as_deref(), Some("2026-11-01T00:00:00Z"));

        // A second run, by a reader and by a writer, changes nothing.
        let stored = s.store();
        s.states();
        drop(cycle::hold_cycle(&s.paths, &s.repo, &s.cycle).unwrap());
        assert_eq!(s.store(), stored);
        assert_eq!(spikes(&s.paths, &s.repo).len(), 5);
    }

    #[test]
    fn a_declared_file_carries_over_as_answered_when_it_says_closed() {
        let s = Scratch::new();
        s.write(".tugtool/config.toml", DECLARED);
        s.write("spikes/light/spike.toml", "state = \"closed\"\n");
        s.write("spikes/frames/spike.toml", "state = \"open\"\n");
        s.old(
            "light",
            "**A design spike.** A folder under `spikes/light/`.",
            None,
        );
        s.old("frames", "**A design spike, `spikes/frames/`.**", None);
        // Named by a longer name only, so it is not the closed one.
        s.old("lighting", "**A design spike, `spikes/lighting/`.**", None);
        s.arc("after", &[1]);
        s.age();
        assert_eq!(
            s.states(),
            [
                EntryState::Done,
                EntryState::Ready,
                EntryState::Ready,
                EntryState::Ready
            ]
        );
        assert_eq!(s.spike(1).chosen().unwrap().label, "Closed in spikes/light");

        // The file is not read again: the record says how the spike stands.
        s.write("spikes/frames/spike.toml", "state = \"closed\"\n");
        assert_eq!(s.states()[1], EntryState::Ready);
    }

    #[test]
    fn a_completed_cycle_stays_completed_when_its_spike_is_carried_over() {
        let s = Scratch::new();
        s.old("light", "**A design spike.**", Some((Outcome::Done, None)));
        s.age();
        let path = cycle_root(&s.paths, &s.repo)
            .join(&s.cycle)
            .join("cycle.json");
        let mut raw = s.raw();
        raw["completed"] = "2026-11-01T00:00:00Z".into();
        fs::write(&path, raw.to_string()).unwrap();
        let view = view_cycle(&s.paths, &s.record());
        assert!(view.finished && view.closed);
        assert_eq!(view.completed.as_deref(), Some("2026-11-01T00:00:00Z"));
    }

    #[test]
    fn an_entry_waits_for_a_declaration_that_cannot_be_read() {
        let s = Scratch::new();
        s.write(".tugtool/config.toml", "[tugtool.spikes\n");
        s.write("spikes/light/spike.toml", "state = \"closed\"\n");
        s.old("light", "**A design spike, `spikes/light/`.**", None);
        s.age();
        let stored = s.store();
        assert!(s.record().entries[0].work.is_none());
        assert_eq!(s.store(), stored);
        s.write(".tugtool/config.toml", DECLARED);
        assert_eq!(s.states(), [EntryState::Done]);
    }

    #[test]
    fn a_spike_an_interrupted_run_left_is_taken_up_and_not_made_again() {
        let s = Scratch::new();
        s.old(
            "light",
            "**A design spike.**",
            Some((Outcome::Wontfix, None)),
        );
        s.age();
        // As if the cycle's own write had never landed.
        let path = cycle_root(&s.paths, &s.repo)
            .join(&s.cycle)
            .join("cycle.json");
        let old = fs::read(&path).unwrap();
        let first = s.spike(1).id;
        fs::write(&path, old).unwrap();
        assert_eq!(s.spike(1).id, first);
        assert_eq!(spikes(&s.paths, &s.repo).len(), 1);
    }

    #[test]
    fn recording_a_spikes_brief_makes_its_spike_and_its_entry() {
        let s = Scratch::new();
        let by = By::none();
        s.write(
            "briefs/q.md",
            "# Which one?\n\n## Exit\n\n**A code spike.** Timed.\n",
        );
        let brief = crate::brief::record(&s.paths, &s.repo, "briefs/q.md", &[], &by).unwrap();
        let made = record(&s.paths, &s.repo, &brief.id, &by).unwrap().unwrap();
        assert_eq!(made.question, "Which one?");
        assert_eq!(made.tried.as_ref().unwrap().by, TriedBy::Code);
        let again = record(&s.paths, &s.repo, &brief.id, &by).unwrap().unwrap();
        assert_eq!(again.id, made.id);

        // Put on a cycle, the entry is that spike and never a brief's.
        let sketch = s.record().sketches[0].id.clone();
        let place = || {
            let req = cycle::PlaceBrief {
                brief: "briefs/q.md",
                sketch: Some(&sketch),
                from_brief: None,
                propose: None,
                cycle: Some(&s.cycle),
                name: None,
                waits: Vec::new(),
                waits_on: Vec::new(),
                note: None,
                entry: None,
                by: &by,
            };
            cycle::place_brief(&s.paths, &s.repo, req).unwrap()
        };
        assert_eq!(place().n, Some(1));
        assert_eq!(s.spike(1).id, made.id);
        let twice = place();
        assert_eq!((twice.n, twice.outcome), (Some(1), cycle::Outcome::Already));
        let found = cycle::find_by_brief(&s.paths, &s.repo, "briefs/q.md").unwrap();
        assert_eq!((found.id.as_str(), found.n), (s.cycle.as_str(), Some(1)));

        // The brief stands as its spike does, and is not settled beside it.
        let standing = || {
            let brief = crate::brief::brief_here(&s.paths, &s.repo, &brief.id).unwrap();
            crate::brief::standings(&s.paths, &s.repo, &[brief])[0].outcome
        };
        assert_eq!(standing(), Outcome::Open);
        let refused = settle(&s.paths, &brief.id, Outcome::Done, None, &by).unwrap_err();
        assert!(refused.to_string().contains(&made.id), "{refused}");
        crate::spike_record::change_spike(&s.paths, &made.id, |q, at| {
            let option = NewOption {
                label: "This one".into(),
                ..NewOption::default()
            };
            let n = q.add_option(&option)?;
            q.choose(n, at)
        })
        .unwrap();
        assert_eq!(standing(), Outcome::Done);

        // A brief of an arc makes none.
        s.write("briefs/a.md", "# A\n\n## Exit\n\n**An arc.**\n");
        let arc = crate::brief::record(&s.paths, &s.repo, "briefs/a.md", &[], &by).unwrap();
        assert!(record(&s.paths, &s.repo, &arc.id, &by).unwrap().is_none());
    }

    #[test]
    fn no_arc_is_put_on_a_brief_whose_exit_is_a_spike() {
        let s = Scratch::new();
        let by = By::none();
        s.write("briefs/q.md", "# Q\n\n## Exit\n\n**A design spike.**\n");
        let brief = crate::brief::ensure(&s.paths, &s.repo, "briefs/q.md", &by).unwrap();
        let tried = || {
            let queued = cycle::queue_arc(
                &s.paths,
                &s.repo,
                cycle::QueueArc {
                    arc: "q-arc",
                    brief: "briefs/q.md",
                    cycle: Some(&s.cycle),
                    label: None,
                    waits: Vec::new(),
                    after: None,
                    from: vec!["A".into()],
                    by: &by,
                },
            );
            let (statement, _) = crate::statement::parse_fence(
                r#"{"tugarcs": 1, "arcs": [{"name": "q-arc", "brief": "briefs/q.md"}]}"#,
            )
            .unwrap();
            let stated = crate::statement::held(&s.paths, &s.repo, &statement, &by);
            [queued.unwrap_err().to_string(), stated.unwrap_err()]
        };
        for why in tried() {
            assert!(why.contains("a spike for its Exit"), "{why}");
        }
        // Once it is recorded, the spike is what is named.
        let spike = record(&s.paths, &s.repo, &brief.id, &by).unwrap().unwrap();
        for why in tried() {
            assert!(why.contains(&spike.id), "{why}");
        }
        assert!(s.record().entries.is_empty());
    }

    #[test]
    fn a_stub_filled_with_a_spikes_brief_is_that_spike() {
        let s = Scratch::new();
        let by = By::none();
        s.arc("road", &[]);
        cycle::add_stubs(
            &s.paths,
            &s.repo,
            "briefs/road.md",
            &["Look".into()],
            None,
            None,
        )
        .unwrap();
        s.write(
            "briefs/look.md",
            "# Look\n\n## Exit\n\n**A design spike.**\n",
        );
        let req = cycle::PlaceBrief {
            brief: "briefs/look.md",
            sketch: None,
            from_brief: None,
            propose: None,
            cycle: Some(&s.cycle),
            name: None,
            waits: vec![1],
            waits_on: Vec::new(),
            note: None,
            entry: Some(2),
            by: &by,
        };
        cycle::place_brief(&s.paths, &s.repo, req).unwrap();
        let record = s.record();
        let e = record.entry(2).unwrap();
        assert!(e.stub.is_none() && e.brief.is_empty());
        assert_eq!(e.waits, [1]);
        assert_eq!(record.version, WORK_VERSION);
        assert_eq!(s.spike(2).question, "Look");
        assert!(cycle::chain_breaks(&record).is_empty());
    }
}
