//! Spike entries: an entry whose brief's Exit is a spike, read through the
//! spike reader the project declares.
//!
//! A spike is a project's own design exploration. Tug opens, draws and
//! closes none: it reads only whether one is open or closed, from where the
//! project says its spikes live (`[tugtool.spikes]` in `.tugtool/config.toml`,
//! [`tugtool_core::config::SpikesConfig`]). So the plugin and the binaries
//! name no project's layout.
//!
//! An entry is a spike entry when its brief's Exit reads as a spike
//! ([`crate::brief::ExitKind::Spike`]) and no arc carries it. Its spike is
//! the one whose directory the Exit's opening phrase names, as
//! `` **A design spike, `spikes/lighting/`,** `` names `spikes/lighting`. It
//! reads open or closed and never ready: a closed spike counts as landed, an
//! open one, or one not yet begun, as waiting. A brief settled by hand wins
//! over the reader, as a settlement wins everywhere, and a project with no
//! reader settles its spike entries that way alone; until it does, they read
//! as not checked.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tugtool_core::config::{Config, SpikesConfig, file_name_glob_matches};

use crate::brief::{BriefRecord, ExitKind, Outcome};
use crate::cycle::CycleRecord;
use tugcore::instance::Paths;

/// The key a spike's file holds its state under when the project names none.
pub const DEFAULT_STATE_KEY: &str = "state";

/// The value of the state key that closes a spike. Any other value, or none,
/// is open.
pub const CLOSED: &str = "closed";

/// One spike the reader found: its directory, relative to the project root
/// and without a trailing slash, and whether it is closed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spike {
    pub dir: String,
    pub closed: bool,
}

/// How a spike entry reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SpikeState {
    /// The spike is open, or not yet begun: its entry is waiting.
    Open,
    /// The spike is closed, or its brief was settled done or replaced: its
    /// entry counts as landed.
    Closed,
    /// Its brief was settled wontfix: its entry is dropped.
    Dropped,
    /// No reader is declared and its brief is not settled: its entry is
    /// waiting, and nothing has checked it.
    Unchecked,
}

impl SpikeState {
    pub fn as_str(self) -> &'static str {
        match self {
            SpikeState::Open => "open",
            SpikeState::Closed => "closed",
            SpikeState::Dropped => "dropped",
            SpikeState::Unchecked => "unchecked",
        }
    }
}

/// What the reader says of one spike entry: its state, and the spike's
/// directory when the Exit named one the reader found.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpikeReading {
    pub state: SpikeState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spike: Option<String>,
}

/// Every spike entry of one cycle, by entry number.
pub type SpikeEntries = BTreeMap<u32, SpikeReading>;

/// The project's declared reader, or `None` when it declares no `files`. A
/// config that does not load declares nothing.
pub fn declared(repo: &Path) -> Option<SpikesConfig> {
    let config = Config::load_from_project(repo).ok()?;
    let spikes = config.tugtool.spikes;
    spikes.files.as_ref().filter(|f| !f.trim().is_empty())?;
    Some(spikes)
}

/// Every spike the declared reader finds under `repo`, in path order. A file
/// that is not TOML, or holds no string under the state key, is open.
pub fn read_spikes(repo: &Path, config: &SpikesConfig) -> Vec<Spike> {
    let Some(pattern) = config.files.as_deref() else {
        return Vec::new();
    };
    let key = config.state.as_deref().unwrap_or(DEFAULT_STATE_KEY);
    let mut files = glob(repo, pattern);
    files.sort();
    files
        .into_iter()
        .filter_map(|file| {
            let rel = file.strip_prefix(repo).ok()?;
            let dir = rel.parent()?.to_string_lossy().replace('\\', "/");
            if dir.is_empty() {
                return None;
            }
            Some(Spike {
                dir,
                closed: state_value(&file, key).as_deref() == Some(CLOSED),
            })
        })
        .collect()
}

/// The files under `root` that `pattern` matches, one path segment at a
/// time: a segment with a `*`, `?` or `[` is matched against each entry of
/// the directory reached so far, any other is taken literally.
fn glob(root: &Path, pattern: &str) -> Vec<PathBuf> {
    let mut reached = vec![root.to_path_buf()];
    let segments: Vec<&str> = pattern
        .trim_start_matches("./")
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    for (i, segment) in segments.iter().enumerate() {
        let last = i + 1 == segments.len();
        let wild = segment.contains(['*', '?', '[']);
        let mut next = Vec::new();
        for dir in &reached {
            if wild {
                let Ok(entries) = std::fs::read_dir(dir) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().into_owned();
                    if !name.starts_with('.') && file_name_glob_matches(segment, &name) {
                        next.push(entry.path());
                    }
                }
            } else {
                next.push(dir.join(segment));
            }
        }
        reached = next
            .into_iter()
            .filter(|p| if last { p.is_file() } else { p.is_dir() })
            .collect();
    }
    if segments.is_empty() {
        return Vec::new();
    }
    reached
}

/// The string under `key` in the TOML file at `file`.
fn state_value(file: &Path, key: &str) -> Option<String> {
    let text = std::fs::read_to_string(file).ok()?;
    let table: toml::Table = text.parse().ok()?;
    table.get(key)?.as_str().map(|s| s.trim().to_string())
}

/// The spike whose directory `phrase` names, the longest when several do. A
/// directory is named when it appears with a boundary after it: a `/`, a
/// backtick, a space, punctuation or the end.
pub fn spike_named<'a>(spikes: &'a [Spike], phrase: &str) -> Option<&'a Spike> {
    spikes
        .iter()
        .filter(|s| names_dir(phrase, &s.dir))
        .max_by_key(|s| s.dir.len())
}

fn names_dir(phrase: &str, dir: &str) -> bool {
    phrase.match_indices(dir).any(|(at, _)| {
        let before = phrase[..at].chars().next_back();
        let after = phrase[at + dir.len()..].chars().next();
        let bounded =
            |c: Option<char>| c.is_none_or(|c| !(c.is_alphanumeric() || c == '-' || c == '_'));
        bounded(before) && bounded(after)
    })
}

/// Whether `record`'s Exit reads as a spike.
pub fn is_spike(record: &BriefRecord) -> bool {
    record
        .exit
        .as_ref()
        .is_some_and(|e| e.kind == ExitKind::Spike)
}

/// Whether the brief recorded under `id`, in any checkout, is a spike's.
pub fn brief_is_spike(paths: &Paths, id: &str) -> bool {
    crate::brief::find_brief(paths, id)
        .first()
        .is_some_and(|(_, record)| is_spike(record))
}

/// How a spike entry whose brief is `record` reads, given the reader's
/// spikes, or `None` for a project with no reader.
pub fn reading(record: &BriefRecord, spikes: Option<&[Spike]>) -> SpikeReading {
    match record.settled.as_ref().map(|s| s.outcome) {
        Some(Outcome::Wontfix) => {
            return SpikeReading {
                state: SpikeState::Dropped,
                spike: None,
            };
        }
        Some(Outcome::Done | Outcome::Replaced) => {
            return SpikeReading {
                state: SpikeState::Closed,
                spike: None,
            };
        }
        Some(Outcome::Open) | None => {}
    }
    let Some(spikes) = spikes else {
        return SpikeReading {
            state: SpikeState::Unchecked,
            spike: None,
        };
    };
    // The spike is named anywhere on the Exit's opening line: a brief writes
    // `**A design spike.** A folder under `spikes/x/`` as often as it puts
    // the folder in the bold phrase.
    let phrase = record.exit.as_ref().map_or("", |e| {
        if e.opening.is_empty() {
            e.phrase.as_str()
        } else {
            e.opening.as_str()
        }
    });
    match spike_named(spikes, phrase) {
        Some(s) => SpikeReading {
            state: if s.closed {
                SpikeState::Closed
            } else {
                SpikeState::Open
            },
            spike: Some(s.dir.clone()),
        },
        None => SpikeReading {
            state: SpikeState::Open,
            spike: None,
        },
    }
}

/// One checkout's spike reader and brief records, read once and asked of
/// each of its cycles.
#[derive(Debug, Default)]
pub struct SpikeReader {
    /// The spikes the declared reader found; `None` when none is declared.
    spikes: Option<Vec<Spike>>,
    /// This checkout's spike briefs, by record id.
    briefs: HashMap<String, BriefRecord>,
}

impl SpikeReader {
    /// Read the reader `repo` declares and its spike briefs.
    pub fn for_checkout(paths: &Paths, repo: &Path) -> Self {
        let spikes = declared(repo).map(|config| read_spikes(repo, &config));
        let root = crate::ops::main_repo_root(repo);
        let briefs = crate::brief::briefs(paths, repo)
            .into_iter()
            .map(|mut r| {
                // A record read before the opening line was kept, or before
                // Exits were read at all, reads its Exit from the file.
                if r.exit.as_ref().is_none_or(|e| e.opening.is_empty()) {
                    if let Ok(text) = std::fs::read_to_string(root.join(&r.path)) {
                        r.exit = Some(crate::brief::read_exit(&text));
                    }
                }
                r
            })
            .filter(is_spike)
            .map(|r| (r.id.clone(), r))
            .collect();
        SpikeReader { spikes, briefs }
    }

    /// Whether the project declares a reader.
    pub fn declared(&self) -> bool {
        self.spikes.is_some()
    }

    /// The spikes the declared reader found; `None` when none is declared.
    pub fn spikes(&self) -> Option<&[Spike]> {
        self.spikes.as_deref()
    }

    /// This checkout's spike briefs.
    pub fn briefs(&self) -> impl Iterator<Item = &BriefRecord> {
        self.briefs.values()
    }

    /// The spike entries of `record`: every entry no arc carries and that
    /// is not unbriefed, whose brief is a spike's.
    pub fn entries(&self, record: &CycleRecord) -> SpikeEntries {
        record
            .entries
            .iter()
            .filter(|e| e.arc.is_none() && e.promise.is_none())
            .filter_map(|e| {
                let brief = self.briefs.get(&e.brief_id)?;
                Some((e.n, reading(brief, self.spikes.as_deref())))
            })
            .collect()
    }
}

/// The refusal for running a spike's brief as an arc.
pub fn refusal(brief: &str) -> String {
    format!(
        "{brief} has a spike for its Exit, and a spike is not run as an arc: its entry reads open or closed from the project's spikes (`[tugtool.spikes]`), or by `brief settle` where none is declared"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::brief::{ExitReading, Settlement};

    fn write(root: &Path, rel: &str, text: &str) {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    /// A project laid out as Liven's: `spikes/<name>/spike.toml` with a
    /// `state` key, beside a README the glob must not take.
    fn liven_spikes() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(root, "spikes/README.md", "# Spikes\n");
        write(
            root,
            "spikes/lighting/spike.toml",
            "question = \"Does the plan read as one light?\"\nstate = \"closed\"\nround = 3\n",
        );
        write(
            root,
            "spikes/target-frames/spike.toml",
            "question = \"How must Neomod grow?\"\nstate = \"open\"\nround = 9\n",
        );
        write(root, "spikes/no-state/spike.toml", "question = \"?\"\n");
        write(root, "spikes/not-toml/spike.toml", "state = \n");
        write(root, "spikes/empty/notes.md", "nothing\n");
        dir
    }

    fn config(files: &str, state: Option<&str>) -> SpikesConfig {
        SpikesConfig {
            files: Some(files.to_string()),
            state: state.map(str::to_string),
        }
    }

    fn brief(phrase: &str, kind: ExitKind) -> BriefRecord {
        let mut record: BriefRecord = serde_json::from_value(serde_json::json!({
            "version": 1,
            "id": "0a1b2c3d",
            "path": "briefs/x-brief.md",
            "project_dir": "/p",
            "title": "X",
            "created": "2026-12-05T00:00:00Z",
        }))
        .expect("a minimal brief record parses");
        record.exit = Some(ExitReading {
            kind,
            several: false,
            phrase: phrase.to_string(),
            opening: String::new(),
        });
        record
    }

    #[test]
    fn a_spike_named_after_its_phrase_is_found_on_the_exit_s_opening_line() {
        let spikes = vec![Spike {
            dir: "spikes/drawing-manner".into(),
            closed: true,
        }];
        let mut record = brief("A design spike", ExitKind::Spike);
        assert_eq!(reading(&record, Some(&spikes)).spike, None);
        record.exit.as_mut().unwrap().opening =
            "**A design spike.** A folder under `spikes/drawing-manner/` with the sheet.".into();
        assert_eq!(
            reading(&record, Some(&spikes)),
            SpikeReading {
                state: SpikeState::Closed,
                spike: Some("spikes/drawing-manner".into()),
            }
        );
        let read = crate::brief::read_exit(
            "# X\n\n## Exit\n\n**A design spike.** A folder under `spikes/drawing-manner/`.\n",
        );
        assert_eq!(read.phrase, "A design spike");
        assert!(read.opening.contains("spikes/drawing-manner/"), "{read:?}");
    }

    #[test]
    fn the_reader_finds_each_spike_and_its_state_from_the_declared_glob_and_key() {
        let dir = liven_spikes();
        let spikes = read_spikes(dir.path(), &config("spikes/*/spike.toml", None));
        let read: Vec<(&str, bool)> = spikes.iter().map(|s| (s.dir.as_str(), s.closed)).collect();
        assert_eq!(
            read,
            vec![
                ("spikes/lighting", true),
                ("spikes/no-state", false),
                ("spikes/not-toml", false),
                ("spikes/target-frames", false),
            ]
        );
        // Another key is another reading: none of these files holds `phase`.
        let by_phase = read_spikes(dir.path(), &config("spikes/*/spike.toml", Some("phase")));
        assert!(by_phase.iter().all(|s| !s.closed));
        // A glob that matches nothing finds nothing.
        assert!(read_spikes(dir.path(), &config("experiments/*/spike.toml", None)).is_empty());
    }

    #[test]
    fn the_declaration_is_read_from_the_projects_config() {
        let dir = liven_spikes();
        assert_eq!(declared(dir.path()), None, "no config declares no reader");
        write(
            dir.path(),
            ".tugtool/config.toml",
            "[tugtool.spikes]\nfiles = \"spikes/*/spike.toml\"\nstate = \"state\"\n",
        );
        assert_eq!(
            declared(dir.path()),
            Some(config("spikes/*/spike.toml", Some("state")))
        );
        write(
            dir.path(),
            ".tugtool/config.toml",
            "[tugtool.spikes]\nstate = \"state\"\n",
        );
        assert_eq!(
            declared(dir.path()),
            None,
            "a key with no files declares no reader"
        );
    }

    #[test]
    fn an_entry_reads_the_spike_its_exit_names_and_a_settlement_wins() {
        let dir = liven_spikes();
        let spikes = read_spikes(dir.path(), &config("spikes/*/spike.toml", None));
        let at = |phrase: &str| reading(&brief(phrase, ExitKind::Spike), Some(&spikes));

        let closed = at("A design spike, `spikes/lighting/`,");
        assert_eq!(closed.state, SpikeState::Closed);
        assert_eq!(closed.spike.as_deref(), Some("spikes/lighting"));

        let open = at("A design spike: more rounds of `spikes/target-frames/`,");
        assert_eq!(open.state, SpikeState::Open);
        assert_eq!(open.spike.as_deref(), Some("spikes/target-frames"));

        // A spike not begun, or one named by a longer name only, is open
        // with no spike: never ready, and never closed by a neighbour.
        let unbegun = at("A design spike, `spikes/lighting-two/`");
        assert_eq!(unbegun.state, SpikeState::Open);
        assert_eq!(unbegun.spike, None);

        // With no reader, the entry is not checked until it is settled.
        let mut record = brief("A design spike, `spikes/lighting/`", ExitKind::Spike);
        assert_eq!(reading(&record, None).state, SpikeState::Unchecked);
        let settle = |outcome| Settlement {
            outcome,
            replaced_by: None,
            at: "2026-12-05T00:00:00Z".to_string(),
        };
        record.settled = Some(settle(Outcome::Done));
        assert_eq!(reading(&record, None).state, SpikeState::Closed);
        record.settled = Some(settle(Outcome::Wontfix));
        assert_eq!(reading(&record, Some(&spikes)).state, SpikeState::Dropped);
        record.settled = Some(settle(Outcome::Open));
        assert_eq!(reading(&record, Some(&spikes)).state, SpikeState::Closed);
    }
}
