//! The spike record: a test made to answer one question.
//!
//! ```text
//! <project_state_dir>/spikes/<id>/spike.json
//! ```
//!
//! The id is eight lowercase hex characters, minted the way every record's
//! is. A spike holds its question, what was tried, the options with what was
//! found about each, whether it blocks the work after it or only informs it,
//! and the answer. It belongs to a project; an entry on a cycle may link it
//! by id, and the record does not say which, so a question on no cycle can be
//! put on one later under the same id.
//!
//! The rules are methods over the record alone. Each says whether it changed
//! anything, so a press made twice writes once, and refuses what the record
//! does not allow:
//!
//! - A spike is **answered** when an option is chosen, and **settled**, which
//!   is what meets a wait on it, when it is answered or dropped.
//! - Options are numbered from 1 in the order added and never renumbered. They
//!   can be added while the question is open, so a spike may open with none.
//! - An answer suggests drops and makes none: [`SpikeRecord::suggested`] is
//!   the chosen option's entries, less those the user said to keep.
//! - Asking again takes the answer back, and with it what was said to its
//!   suggestions, since a new answer makes suggestions of its own. It drops
//!   and restores nothing.
//! - Nothing undrops: a dropped spike takes no further change.
//! - A session that sets out to answer it **takes** it, and may **lean** to an
//!   option. A lean is the session's word and settles nothing: the answer is
//!   the user's. Asking again clears both.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

use crate::error::ArcError;
use crate::record_store::{
    self, Stored, canonical_dir, change_stored, one_line, project_dir_of, read_stored, write_stored,
};
use crate::record_version::{BASE_VERSION, Extra, unversioned};
use crate::work_log::By;

/// The record file in each spike's directory.
pub const SPIKE_JSON: &str = "spike.json";

/// How a spike was tried.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TriedBy {
    /// Something drawn to be looked at.
    Mockup,
    /// Code run and measured.
    Code,
}

/// Where what was tried can be found.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TriedAt {
    File(String),
    Commit(String),
    Session(String),
}

/// What was made to find out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tried {
    pub by: TriedBy,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<TriedAt>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// What an open spike does to the work that waits on it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Effect {
    /// What waits on it waits until it is settled.
    #[default]
    Blocks,
    /// It holds nothing back.
    Informs,
}

impl Effect {
    /// The word every surface says.
    pub fn as_str(self) -> &'static str {
        match self {
            Effect::Blocks => "blocks",
            Effect::Informs => "informs",
        }
    }
}

/// One answer the question could have.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpikeOption {
    /// The option's number, from 1, in the order added.
    pub n: u32,
    pub label: String,
    /// What was found about it: the evidence a choice rests on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub found: Option<String>,
    /// The entries, by number on the spike's cycle, this answer would make
    /// pointless.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub drops: Vec<u32>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// The chosen option, and when it was chosen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Answer {
    pub option: u32,
    pub at: String,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// The session finding out, and when it took the question up.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpikeTaken {
    pub session: String,
    pub at: String,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// The option the session finding out would choose, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Lean {
    pub option: u32,
    pub why: String,
    pub at: String,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

/// A spike's record: its `spike.json`, and where it lies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SpikeRecord {
    /// The record's version ([`crate::record_version`]); 1 when absent.
    #[serde(default = "unversioned")]
    pub version: u32,
    pub id: String,
    pub created: String,
    /// When the record was last written; what a listing orders by.
    pub updated: String,
    /// The checkout the spike belongs to, canonical ([L29]).
    pub project_dir: String,
    /// The session that recorded it, when one is known to be public.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    /// A few words to call it by; [`SpikeRecord::title`] reads the question
    /// when there are none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub question: String,
    /// Absent until somebody says what is being tried.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tried: Option<Tried>,
    #[serde(default)]
    pub effect: Effect,
    #[serde(default)]
    pub options: Vec<SpikeOption>,
    /// Absent until a session sets out to answer it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taken: Option<SpikeTaken>,
    /// Absent until that session leans to an option.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lean: Option<Lean>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub answer: Option<Answer>,
    /// The entries the user said to keep when the answer suggested dropping
    /// them, so the suggestion is not made again.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kept: Vec<u32>,
    /// When the question was given up. Stored, because only the user knows it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dropped: Option<String>,
    /// The brief it was written up in, when it has one: a display cache of
    /// the path, as an entry's is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief: Option<String>,
    /// That brief's record id: the link.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub brief_id: Option<String>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
    /// The record's directory. Read from where it was found, never stored.
    #[serde(skip)]
    pub dir: PathBuf,
}

impl Stored for SpikeRecord {
    const STORE: &'static str = "spikes";
    const FILE: &'static str = SPIKE_JSON;
    const LOCK: &'static str = "spike.json.lock";
    const NOUN: &'static str = "spike";

    fn id(&self) -> &str {
        &self.id
    }
    fn version(&self) -> u32 {
        self.version
    }
    fn dir(&self) -> &Path {
        &self.dir
    }
    fn found_in(&mut self, dir: &Path) {
        self.dir = dir.to_path_buf();
        self.project_dir = canonical_dir(Path::new(&self.project_dir));
    }
    fn touch(&mut self, at: &str) {
        self.updated = at.to_string();
    }
}

/// `entries` with nothing named twice, in number order.
fn entry_numbers(entries: &[u32]) -> Result<Vec<u32>, ArcError> {
    if entries.contains(&0) {
        return Err(ArcError::Refused("entries are numbered from 1".into()));
    }
    let set: std::collections::BTreeSet<u32> = entries.iter().copied().collect();
    Ok(set.into_iter().collect())
}

impl SpikeRecord {
    /// What to call it: its name, else its question.
    pub fn title(&self) -> &str {
        self.name.as_deref().unwrap_or(&self.question)
    }

    /// The option numbered `n`.
    pub fn option(&self, n: u32) -> Option<&SpikeOption> {
        self.options.iter().find(|o| o.n == n)
    }

    /// The option chosen, while one is.
    pub fn chosen(&self) -> Option<&SpikeOption> {
        self.option(self.answer.as_ref()?.option)
    }

    /// Whether an option is chosen.
    pub fn answered(&self) -> bool {
        self.answer.is_some()
    }

    /// How it stands: `open`, `answered` or `dropped`.
    pub fn standing(&self) -> &'static str {
        match (&self.answer, &self.dropped) {
            (Some(_), _) => "answered",
            (None, Some(_)) => "dropped",
            (None, None) => "open",
        }
    }

    /// Whether the question is still to be answered.
    pub fn open(&self) -> bool {
        self.settled_at().is_none()
    }

    /// When it was answered or dropped, which is when a wait on it was met.
    /// `None` while it is open.
    pub fn settled_at(&self) -> Option<&str> {
        self.answer
            .as_ref()
            .map(|a| a.at.as_str())
            .or(self.dropped.as_deref())
    }

    /// The entries the answer suggests dropping that the user has not said to
    /// keep. Whether each can still be dropped is the cycle's to say.
    pub fn suggested(&self) -> Vec<u32> {
        self.chosen()
            .map(|o| o.drops.as_slice())
            .unwrap_or_default()
            .iter()
            .copied()
            .filter(|n| !self.kept.contains(n))
            .collect()
    }

    /// Why no arc runs on the brief at `brief`, which this spike was written
    /// up in.
    pub fn no_arc(&self, brief: &str) -> String {
        format!(
            "{brief} is what spike {} was written up in: a question is answered, never run as an arc",
            self.id
        )
    }

    /// Refuse a change to a question that was given up.
    fn not_dropped(&self) -> Result<(), ArcError> {
        match self.dropped {
            Some(_) => Err(ArcError::Refused(format!(
                "spike {} was dropped, and nothing undrops: record the question again",
                self.id
            ))),
            None => Ok(()),
        }
    }

    /// Refuse a change that would move an answer under the user.
    fn still_open(&self) -> Result<(), ArcError> {
        self.not_dropped()?;
        match self.chosen() {
            Some(o) => Err(ArcError::Refused(format!(
                "spike {} is answered, \"{}\": ask it again first",
                self.id, o.label
            ))),
            None if self.answered() => Err(ArcError::Refused(format!(
                "spike {} is answered: ask it again first",
                self.id
            ))),
            None => Ok(()),
        }
    }

    fn option_mut(&mut self, n: u32) -> Result<&mut SpikeOption, ArcError> {
        let id = self.id.clone();
        self.options
            .iter_mut()
            .find(|o| o.n == n)
            .ok_or_else(|| ArcError::Refused(format!("spike {id} has no option {n}")))
    }

    /// Add an option to an open question, and return its number.
    pub fn add_option(&mut self, option: &NewOption) -> Result<u32, ArcError> {
        self.still_open()?;
        let label = one_line(&option.label, "an option")?;
        if let Some(same) = self.options.iter().find(|o| o.label == label) {
            return Err(ArcError::Refused(format!(
                "spike {} already has that option, as {}",
                self.id, same.n
            )));
        }
        let found = option
            .found
            .as_deref()
            .map(|f| one_line(f, "a finding"))
            .transpose()?;
        let drops = entry_numbers(&option.drops)?;
        let n = self.options.iter().map(|o| o.n).max().unwrap_or(0) + 1;
        self.options.push(SpikeOption {
            n,
            label,
            found,
            drops,
            extra: Extra::new(),
        });
        Ok(n)
    }

    /// Say what was found about option `n`, in place of what was said before.
    /// Evidence can be put right after the answer, so an answered question
    /// takes it.
    pub fn record_finding(&mut self, n: u32, found: &str) -> Result<bool, ArcError> {
        self.not_dropped()?;
        let found = Some(one_line(found, "a finding")?);
        let option = self.option_mut(n)?;
        let changed = option.found != found;
        option.found = found;
        Ok(changed)
    }

    /// Set the entries option `n` would make pointless.
    pub fn suggest_drops(&mut self, n: u32, entries: &[u32]) -> Result<bool, ArcError> {
        self.still_open()?;
        let drops = entry_numbers(entries)?;
        let option = self.option_mut(n)?;
        let changed = option.drops != drops;
        option.drops = drops;
        Ok(changed)
    }

    /// Say what is being tried, in place of what was said before.
    pub fn set_tried(&mut self, tried: Tried) -> Result<bool, ArcError> {
        self.not_dropped()?;
        let tried = Some(Tried {
            name: one_line(&tried.name, "what was tried")?,
            ..tried
        });
        let changed = self.tried != tried;
        self.tried = tried;
        Ok(changed)
    }

    /// Mark the question as being answered by `session`, in place of any
    /// session that had it before.
    pub fn take(&mut self, session: &str, at: &str) -> Result<bool, ArcError> {
        self.still_open()?;
        let session = one_line(session, "the session taking the question up")?;
        if self.taken.as_ref().is_some_and(|t| t.session == session) {
            return Ok(false);
        }
        self.taken = Some(SpikeTaken {
            session,
            at: at.to_string(),
            extra: Extra::new(),
        });
        Ok(true)
    }

    /// Say which option the findings point to, and why, in place of what was
    /// said before. It answers nothing.
    pub fn lean_to(&mut self, n: u32, why: &str, at: &str) -> Result<bool, ArcError> {
        self.still_open()?;
        self.option_mut(n)?;
        let why = one_line(why, "why the findings point there")?;
        if self
            .lean
            .as_ref()
            .is_some_and(|l| l.option == n && l.why == why)
        {
            return Ok(false);
        }
        self.lean = Some(Lean {
            option: n,
            why,
            at: at.to_string(),
            extra: Extra::new(),
        });
        Ok(true)
    }

    /// Make the spike block the work after it, or only inform it.
    pub fn set_effect(&mut self, effect: Effect) -> Result<bool, ArcError> {
        self.not_dropped()?;
        let changed = self.effect != effect;
        self.effect = effect;
        Ok(changed)
    }

    /// Answer the question with option `n`. A question already answered
    /// another way is asked again first.
    pub fn choose(&mut self, n: u32, at: &str) -> Result<bool, ArcError> {
        if self.answer.as_ref().is_some_and(|a| a.option == n) {
            return Ok(false);
        }
        self.still_open()?;
        self.option_mut(n)?;
        self.answer = Some(Answer {
            option: n,
            at: at.to_string(),
            extra: Extra::new(),
        });
        self.kept.clear();
        Ok(true)
    }

    /// Keep entry `n`, which the answer suggested dropping.
    pub fn keep(&mut self, n: u32) -> Result<bool, ArcError> {
        if self.kept.contains(&n) {
            return Ok(false);
        }
        if !self.suggested().contains(&n) {
            return Err(ArcError::Refused(format!(
                "the answer to spike {} does not suggest dropping entry {n}",
                self.id
            )));
        }
        self.kept.push(n);
        Ok(true)
    }

    /// Open the question again.
    pub fn ask_again(&mut self) -> Result<bool, ArcError> {
        self.not_dropped()?;
        self.kept.clear();
        if self.answer.take().is_none() {
            return Ok(false);
        }
        // Whoever finds out this time starts afresh.
        self.taken = None;
        self.lean = None;
        Ok(true)
    }

    /// Give the question up. One that is answered has nothing left to give up.
    pub fn give_up(&mut self, at: &str) -> Result<bool, ArcError> {
        if self.dropped.is_some() {
            return Ok(false);
        }
        self.still_open()?;
        self.dropped = Some(at.to_string());
        Ok(true)
    }
}

/// An option before it is numbered.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NewOption {
    pub label: String,
    pub found: Option<String>,
    pub drops: Vec<u32>,
}

/// What a new spike carries, before it is given an id.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NewSpike {
    pub name: Option<String>,
    pub question: String,
    pub tried: Option<Tried>,
    pub effect: Effect,
    pub options: Vec<NewOption>,
    /// The brief it was written up in: its path, and its record id.
    pub brief: Option<(String, String)>,
}

/// `<project_state_dir>/spikes`.
pub fn spike_root(paths: &Paths, repo: &Path) -> PathBuf {
    project_state_dir_at(paths, repo).join(SpikeRecord::STORE)
}

/// Record a question for this checkout.
pub fn create_spike(
    paths: &Paths,
    repo: &Path,
    new: &NewSpike,
    by: &By,
) -> Result<SpikeRecord, ArcError> {
    create_spike_as(paths, repo, new, by, |_| Ok(()))
}

/// [`create_spike`], with `then` run on the record before it is first
/// written, for one that is already answered or dropped.
pub(crate) fn create_spike_as(
    paths: &Paths,
    repo: &Path,
    new: &NewSpike,
    by: &By,
    then: impl FnOnce(&mut SpikeRecord) -> Result<(), ArcError>,
) -> Result<SpikeRecord, ArcError> {
    let record = draft_spike(paths, repo, new, by, then)?;
    write_spike(paths, repo, &record)?;
    Ok(record)
}

/// Write a spike [`draft_spike`] made.
pub(crate) fn write_spike(
    paths: &Paths,
    repo: &Path,
    record: &SpikeRecord,
) -> Result<(), ArcError> {
    crate::log::refuse_unredirected_temp_repo(paths, repo);
    write_stored(record)
}

/// The spike [`create_spike_as`] would record, refused as it would be, and
/// not yet written.
pub(crate) fn draft_spike(
    paths: &Paths,
    repo: &Path,
    new: &NewSpike,
    by: &By,
    then: impl FnOnce(&mut SpikeRecord) -> Result<(), ArcError>,
) -> Result<SpikeRecord, ArcError> {
    let id = record_store::mint_id(|id| !find_spike(paths, id).is_empty());
    let now = now_iso8601();
    let (brief, brief_id) = new.brief.clone().unzip();
    let mut record = SpikeRecord {
        version: BASE_VERSION,
        dir: spike_root(paths, repo).join(&id),
        id,
        created: now.clone(),
        updated: now,
        project_dir: project_dir_of(repo),
        created_by: by.public_session().map(String::from),
        name: new
            .name
            .as_deref()
            .map(|n| one_line(n, "a spike's name"))
            .transpose()?,
        question: one_line(&new.question, "a spike's question")?,
        tried: None,
        effect: new.effect,
        options: Vec::new(),
        taken: None,
        lean: None,
        answer: None,
        kept: Vec::new(),
        dropped: None,
        brief,
        brief_id,
        extra: Extra::new(),
    };
    if let Some(tried) = &new.tried {
        record.set_tried(tried.clone())?;
    }
    for option in &new.options {
        record.add_option(option)?;
    }
    then(&mut record)?;
    Ok(record)
}

/// Every record of `id` under the data root, each with the project state dir
/// it was found in.
pub fn find_spike(paths: &Paths, id: &str) -> Vec<(PathBuf, SpikeRecord)> {
    record_store::find_in_projects(paths, SpikeRecord::STORE, id, read_stored)
}

/// Every project's spike ids, listed once, for a reader that will find many
/// spikes ([`find_spike_in`]).
pub fn spike_ids(paths: &Paths) -> record_store::StoreIds {
    record_store::StoreIds::list(paths, SpikeRecord::STORE)
}

/// [`find_spike`] over a listing from [`spike_ids`].
pub fn find_spike_in(ids: &record_store::StoreIds, id: &str) -> Vec<(PathBuf, SpikeRecord)> {
    ids.find(id, read_stored)
}

/// This checkout's spikes, the most recently changed first.
pub fn spikes(paths: &Paths, repo: &Path) -> Vec<SpikeRecord> {
    let mut all: Vec<SpikeRecord> = record_store::records_in(&spike_root(paths, repo), read_stored);
    all.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.id.cmp(&b.id)));
    all
}

/// Spike `id` when this checkout's store holds it.
pub fn spike_here(paths: &Paths, repo: &Path, id: &str) -> Option<SpikeRecord> {
    record_store::valid_id(id)
        .then(|| read_stored(&spike_root(paths, repo).join(id)))
        .flatten()
}

/// The spike of this checkout written up in brief `brief_id`, when there is
/// one: such a brief is carried by its spike and never by an arc.
pub fn spike_on_brief(paths: &Paths, repo: &Path, brief_id: &str) -> Option<SpikeRecord> {
    on_brief(&spikes(paths, repo), brief_id).cloned()
}

/// The one of `spikes` written up in brief `brief_id`: one still wanted
/// before one that was dropped, since a question given up may be asked again
/// from the same brief.
pub fn on_brief<'a>(spikes: &'a [SpikeRecord], brief_id: &str) -> Option<&'a SpikeRecord> {
    let on = |s: &&SpikeRecord| s.brief_id.as_deref() == Some(brief_id);
    spikes
        .iter()
        .filter(on)
        .find(|s| s.dropped.is_none())
        .or_else(|| spikes.iter().find(on))
}

/// Change spike `id`, in whichever checkout's store holds it, under its lock.
/// `change` is one of the record's own rules, handed the time of the write;
/// the record comes back as it now stands, with whether it was written.
pub fn change_spike(
    paths: &Paths,
    id: &str,
    change: impl FnOnce(&mut SpikeRecord, &str) -> Result<bool, ArcError>,
) -> Result<(SpikeRecord, bool), ArcError> {
    change_stored(paths, id, change)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::record_version::RECORD_VERSION;
    use crate::work_log::Privacy;
    use std::fs;
    use tempfile::TempDir;

    fn scratch() -> (TempDir, PathBuf, Paths) {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        let paths = Paths::under(&temp.path().join("state"));
        (temp, repo, paths)
    }

    fn option(label: &str, drops: &[u32]) -> NewOption {
        NewOption {
            label: label.into(),
            found: None,
            drops: drops.to_vec(),
        }
    }

    fn storage() -> NewSpike {
        NewSpike {
            name: Some("Database or flat files".into()),
            question: "Which opens 5,000 articles\n  fast enough?".into(),
            tried: Some(Tried {
                by: TriedBy::Code,
                name: "Open them both ways, timed".into(),
                at: Some(TriedAt::Commit("63de5762a".into())),
                extra: Extra::new(),
            }),
            options: vec![
                option("One database", &[]),
                option("A file each", &[4, 6, 4]),
            ],
            ..Default::default()
        }
    }

    #[test]
    fn a_spike_reads_back_as_it_was_recorded() {
        let (_t, repo, paths) = scratch();
        let by = By {
            session: Some("s1".into()),
            privacy: Privacy::Public,
            ..By::none()
        };
        let made = create_spike(&paths, &repo, &storage(), &by).unwrap();
        assert_eq!(made.version, BASE_VERSION);
        assert_eq!(made.question, "Which opens 5,000 articles fast enough?");
        assert_eq!(made.title(), "Database or flat files");
        assert_eq!(made.created_by.as_deref(), Some("s1"));
        assert_eq!(made.effect, Effect::Blocks);
        assert_eq!(made.option(2).unwrap().drops, [4, 6]);
        assert!(made.open());

        let found = find_spike(&paths, &made.id);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].1, made);
        assert_eq!(find_spike_in(&spike_ids(&paths), &made.id), found);
        assert_eq!(spikes(&paths, &repo), [made]);
    }

    #[test]
    fn a_private_session_is_kept_off_the_record() {
        let (_t, repo, paths) = scratch();
        let by = By {
            session: Some("s1".into()),
            privacy: Privacy::Private,
            ..By::none()
        };
        let made = create_spike(&paths, &repo, &storage(), &by).unwrap();
        assert_eq!(made.created_by, None);
    }

    #[test]
    fn a_question_with_no_words_is_not_recorded() {
        let (_t, repo, paths) = scratch();
        let new = NewSpike {
            question: " \n ".into(),
            ..Default::default()
        };
        assert!(create_spike(&paths, &repo, &new, &By::none()).is_err());
        assert!(spikes(&paths, &repo).is_empty());
    }

    #[test]
    fn a_change_is_written_once_and_keeps_fields_this_binary_does_not_know() {
        let (_t, repo, paths) = scratch();
        let made = create_spike(&paths, &repo, &storage(), &By::none()).unwrap();
        let file = made.dir.join(SPIKE_JSON);
        let mut raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        raw["later"] = serde_json::json!({ "kept": true });
        raw["options"][0]["weight"] = serde_json::json!(3);
        fs::write(&file, raw.to_string()).unwrap();

        let (after, wrote) = change_spike(&paths, &made.id, |s, at| s.choose(1, at)).unwrap();
        assert!(wrote);
        assert_eq!(after.chosen().unwrap().label, "One database");
        let raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(raw["later"]["kept"], true);
        assert_eq!(raw["options"][0]["weight"], 3);

        let (_, wrote) = change_spike(&paths, &made.id, |s, at| s.choose(1, at)).unwrap();
        assert!(!wrote, "the same answer again writes nothing");
    }

    #[test]
    fn a_record_newer_than_this_binary_is_read_and_not_saved() {
        let (_t, repo, paths) = scratch();
        let made = create_spike(&paths, &repo, &storage(), &By::none()).unwrap();
        let file = made.dir.join(SPIKE_JSON);
        let mut raw: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        raw["version"] = serde_json::json!(RECORD_VERSION + 1);
        let newer = raw.to_string();
        fs::write(&file, &newer).unwrap();
        assert_eq!(find_spike(&paths, &made.id).len(), 1);
        let err = change_spike(&paths, &made.id, |s, at| s.choose(1, at)).unwrap_err();
        assert!(err.to_string().contains("too old"), "{err}");
        assert_eq!(fs::read_to_string(&file).unwrap(), newer);
    }

    #[test]
    fn a_change_to_a_spike_that_is_not_there_is_refused() {
        let (_t, _repo, paths) = scratch();
        let err = change_spike(&paths, "00ff00ff", |s, _| s.ask_again()).unwrap_err();
        assert!(err.to_string().contains("not on this machine"), "{err}");
    }

    /// The record as [`storage`] makes it, for the rules that need no store.
    fn asked() -> SpikeRecord {
        let (_t, repo, paths) = scratch();
        create_spike(&paths, &repo, &storage(), &By::none()).unwrap()
    }

    #[test]
    fn an_option_can_be_added_until_the_question_is_answered() {
        let mut s = asked();
        assert_eq!(s.add_option(&option("Both", &[])).unwrap(), 3);
        assert!(s.add_option(&option("Both", &[])).is_err());
        s.choose(3, "t1").unwrap();
        assert!(s.add_option(&option("Neither", &[])).is_err());
        s.ask_again().unwrap();
        assert_eq!(s.add_option(&option("Neither", &[])).unwrap(), 4);
    }

    #[test]
    fn a_finding_can_be_put_right_after_the_answer_and_a_suggestion_cannot() {
        let mut s = asked();
        s.choose(1, "t1").unwrap();
        assert!(s.record_finding(1, "Opens in 40 ms.").unwrap());
        assert!(!s.record_finding(1, "Opens in 40 ms.").unwrap());
        assert!(s.record_finding(9, "Nothing.").is_err());
        assert!(s.suggest_drops(1, &[3]).is_err());
    }

    #[test]
    fn an_answer_settles_it_and_another_needs_asking_again() {
        let mut s = asked();
        assert!(s.choose(7, "t0").is_err(), "no such option");
        assert!(s.open());
        assert!(s.choose(2, "t1").unwrap());
        assert!(s.answered());
        assert_eq!(s.settled_at(), Some("t1"));
        assert!(s.choose(1, "t2").is_err());
        assert!(s.ask_again().unwrap());
        assert!(!s.ask_again().unwrap());
        assert_eq!(s.settled_at(), None);
        assert!(s.choose(1, "t3").unwrap());
    }

    #[test]
    fn a_session_takes_it_and_leans_and_the_answer_stays_the_users() {
        let mut s = asked();
        assert!(s.take("s1", "t1").unwrap());
        assert!(!s.take("s1", "t2").unwrap());
        assert!(s.take("s2", "t3").unwrap(), "another session takes it over");
        assert!(s.lean_to(9, "Faster.", "t4").is_err(), "no such option");
        assert!(s.lean_to(1, " ", "t4").is_err(), "a lean says why");
        assert!(s.lean_to(1, "Opens in 40 ms.", "t4").unwrap());
        assert!(!s.lean_to(1, "Opens in 40 ms.", "t5").unwrap());
        assert!(s.open(), "leaning answers nothing");

        s.choose(2, "t6").unwrap();
        assert!(s.lean_to(2, "Simpler.", "t7").is_err());
        assert!(s.take("s1", "t7").is_err());
        assert_eq!(s.taken.as_ref().unwrap().session, "s2", "it is kept");
        s.ask_again().unwrap();
        assert_eq!((&s.taken, &s.lean), (&None, &None));
    }

    #[test]
    fn an_answer_suggests_drops_until_each_is_kept() {
        let mut s = asked();
        assert!(s.suggested().is_empty());
        assert!(s.keep(4).is_err(), "nothing is suggested yet");
        s.choose(2, "t1").unwrap();
        assert_eq!(s.suggested(), [4, 6]);
        assert!(s.keep(4).unwrap());
        assert!(!s.keep(4).unwrap());
        assert_eq!(s.suggested(), [6]);
        assert!(s.keep(5).is_err());

        s.ask_again().unwrap();
        assert!(s.suggested().is_empty());
        s.choose(2, "t2").unwrap();
        assert_eq!(s.suggested(), [4, 6], "a new answer suggests afresh");
    }

    #[test]
    fn a_dropped_spike_is_settled_and_takes_no_change() {
        let mut s = asked();
        assert!(s.give_up("t1").unwrap());
        assert!(!s.give_up("t2").unwrap());
        assert_eq!(s.settled_at(), Some("t1"));
        assert!(!s.answered());
        assert!(s.choose(1, "t2").is_err());
        assert!(s.ask_again().is_err());
        assert!(s.set_effect(Effect::Informs).is_err());

        let mut answered = asked();
        answered.choose(1, "t1").unwrap();
        assert!(answered.give_up("t2").is_err());
    }

    #[test]
    fn a_spike_with_no_name_is_called_by_its_question() {
        let mut s = asked();
        s.name = None;
        assert_eq!(s.title(), "Which opens 5,000 articles fast enough?");
        assert!(s.set_effect(Effect::Informs).unwrap());
        assert!(!s.set_effect(Effect::Informs).unwrap());
    }
}
