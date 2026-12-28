//! The checklist record: small things to do, none of them worth a brief.
//!
//! ```text
//! <project_state_dir>/checklists/<id>/checklist.json
//! ```
//!
//! The id is eight lowercase hex characters, minted the way every record's
//! is. A checklist belongs to a project; an entry on a cycle may link it by
//! id, and the record does not say which.
//!
//! The rules are methods over the record alone. Each says whether it changed
//! anything, so a press made twice writes once, and refuses what the record
//! does not allow:
//!
//! - Items are numbered from 1 in the order added and never renumbered. One
//!   is open, done, dropped or made a sketch; one that is not open is
//!   **settled**, and can be put back.
//! - In an ordered list only the first open item can be checked. An item can
//!   be dropped or made a sketch wherever it stands.
//! - A list is **finished** when it has items and every one is settled. A
//!   standing list takes items for as long as it lives and never finishes.
//! - A list is settled, which is what meets a wait on it, when it is finished
//!   or dropped. Nothing undrops a list: a dropped one takes no further
//!   change.
//!
//! Nothing here asks whether the list is still waiting on its cycle, because
//! an item done early breaks nothing.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

use crate::error::ArcError;
use crate::record_store::{
    self, Stored, canonical_dir, change_stored, one_line, project_dir_of, read_stored, valid_id,
    write_stored,
};
use crate::record_version::{BASE_VERSION, Extra, unversioned};
use crate::work_log::By;

/// The record file in each checklist's directory.
pub const CHECKLIST_JSON: &str = "checklist.json";

/// How one item stands.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ItemState {
    #[default]
    Open,
    Done,
    Dropped,
    /// Too big for a list: a sketch was recorded for it.
    Sketched,
}

/// One thing to do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChecklistItem {
    /// The item's number, from 1, in the order added.
    pub n: u32,
    pub text: String,
    #[serde(default)]
    pub state: ItemState,
    pub added: String,
    /// When it stopped being open; absent while it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settled: Option<String>,
    /// The sketch it was made, by id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sketch: Option<String>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
}

impl ChecklistItem {
    /// Whether nothing is left to do about it.
    pub fn is_settled(&self) -> bool {
        self.state != ItemState::Open
    }
}

/// A checklist's record: its `checklist.json`, and where it lies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChecklistRecord {
    /// The record's version ([`crate::record_version`]); 1 when absent.
    #[serde(default = "unversioned")]
    pub version: u32,
    pub id: String,
    pub created: String,
    /// When the record was last written; what a listing orders by.
    pub updated: String,
    /// The checkout the list belongs to, canonical ([L29]).
    pub project_dir: String,
    /// The session that recorded it, when one is known to be public.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_by: Option<String>,
    pub name: String,
    /// Whether its items are done in order.
    #[serde(default)]
    pub ordered: bool,
    /// Whether it belongs to the project for as long as it lives.
    #[serde(default)]
    pub standing: bool,
    #[serde(default)]
    pub items: Vec<ChecklistItem>,
    /// When the list was given up. Stored, because only the user knows it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dropped: Option<String>,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
    /// The record's directory. Read from where it was found, never stored.
    #[serde(skip)]
    pub dir: PathBuf,
}

impl Stored for ChecklistRecord {
    const STORE: &'static str = "checklists";
    const FILE: &'static str = CHECKLIST_JSON;
    const LOCK: &'static str = "checklist.json.lock";
    const NOUN: &'static str = "checklist";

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

impl ChecklistRecord {
    /// The item numbered `n`.
    pub fn item(&self, n: u32) -> Option<&ChecklistItem> {
        self.items.iter().find(|i| i.n == n)
    }

    /// How many items are settled, and how many there are.
    pub fn counts(&self) -> (usize, usize) {
        let settled = self.items.iter().filter(|i| i.is_settled()).count();
        (settled, self.items.len())
    }

    /// Whether it has items and every one is settled. A standing list never
    /// is.
    pub fn finished(&self) -> bool {
        !self.standing && !self.items.is_empty() && self.items.iter().all(|i| i.is_settled())
    }

    /// How it stands: `open`, `standing`, `settled` or `dropped`.
    pub fn stands(&self) -> &'static str {
        if self.dropped.is_some() {
            "dropped"
        } else if self.finished() {
            "settled"
        } else if self.standing {
            "standing"
        } else {
            "open"
        }
    }

    /// Whether anything is left to do about the list.
    pub fn open(&self) -> bool {
        self.dropped.is_none() && !self.finished()
    }

    /// When it was finished, by its last settled item, or dropped, which is
    /// when a wait on it was met. `None` while it is open.
    pub fn settled_at(&self) -> Option<&str> {
        if let Some(at) = &self.dropped {
            return Some(at);
        }
        if !self.finished() {
            return None;
        }
        self.items.iter().filter_map(|i| i.settled.as_deref()).max()
    }

    /// Whether item `n` can be checked now: it is open, and in an ordered
    /// list it is the first that is.
    pub fn can_check(&self, n: u32) -> bool {
        let mut open = self.items.iter().filter(|i| !i.is_settled());
        self.dropped.is_none()
            && if self.ordered {
                open.next().is_some_and(|i| i.n == n)
            } else {
                open.any(|i| i.n == n)
            }
    }

    /// Refuse a change to a list that was given up.
    fn not_dropped(&self) -> Result<(), ArcError> {
        match self.dropped {
            Some(_) => Err(ArcError::Refused(format!(
                "checklist {} was dropped, and nothing undrops: record a new list",
                self.id
            ))),
            None => Ok(()),
        }
    }

    fn item_mut(&mut self, n: u32) -> Result<&mut ChecklistItem, ArcError> {
        let id = self.id.clone();
        self.items
            .iter_mut()
            .find(|i| i.n == n)
            .ok_or_else(|| ArcError::Refused(format!("checklist {id} has no item {n}")))
    }

    /// Add an item at the end, and return its number. A finished list that
    /// takes one is open again.
    pub fn add_item(&mut self, text: &str, at: &str) -> Result<u32, ArcError> {
        self.not_dropped()?;
        let text = one_line(text, "an item")?;
        let n = self.items.iter().map(|i| i.n).max().unwrap_or(0) + 1;
        self.items.push(ChecklistItem {
            n,
            text,
            state: ItemState::Open,
            added: at.to_string(),
            settled: None,
            sketch: None,
            extra: Extra::new(),
        });
        Ok(n)
    }

    /// Settle open item `n` as `state`; one already settled so is left alone,
    /// and one settled another way is put back first.
    fn settle(&mut self, n: u32, state: ItemState, at: &str) -> Result<bool, ArcError> {
        self.not_dropped()?;
        let item = self.item_mut(n)?;
        if item.state == state {
            return Ok(false);
        }
        let was = match item.state {
            ItemState::Open => {
                item.state = state;
                item.settled = Some(at.to_string());
                return Ok(true);
            }
            ItemState::Done => "done",
            ItemState::Dropped => "dropped",
            ItemState::Sketched => "a sketch",
        };
        Err(ArcError::Refused(format!(
            "item {n} is already {was}: put it back first"
        )))
    }

    /// Check item `n`.
    pub fn check(&mut self, n: u32, at: &str) -> Result<bool, ArcError> {
        self.not_dropped()?;
        let open = !self.item_mut(n)?.is_settled();
        if open && !self.can_check(n) {
            let first = self
                .items
                .iter()
                .find(|i| !i.is_settled())
                .map_or(0, |i| i.n);
            return Err(ArcError::Refused(format!(
                "checklist {} is done in order, and item {first} comes first",
                self.id
            )));
        }
        self.settle(n, ItemState::Done, at)
    }

    /// Drop item `n`, as one that will not be done.
    pub fn drop_item(&mut self, n: u32, at: &str) -> Result<bool, ArcError> {
        self.settle(n, ItemState::Dropped, at)
    }

    /// Settle item `n` as the sketch `sketch` recorded for it.
    pub fn make_sketch(&mut self, n: u32, sketch: &str, at: &str) -> Result<bool, ArcError> {
        if !valid_id(sketch) {
            return Err(ArcError::Refused(format!("{sketch} is not a sketch's id")));
        }
        if let Some(other) = self.item(n).and_then(|i| i.sketch.as_deref())
            && other != sketch
        {
            return Err(ArcError::Refused(format!(
                "item {n} is already sketch {other}: put it back first"
            )));
        }
        let changed = self.settle(n, ItemState::Sketched, at)?;
        self.item_mut(n)?.sketch = Some(sketch.to_string());
        Ok(changed)
    }

    /// Refuse what [`Self::make_sketch`] would, before the sketch is
    /// recorded, so a sketch is never written for an item that cannot take
    /// it. `sketch` is its id when that is known.
    pub fn takes_sketch(&self, n: u32, sketch: Option<&str>) -> Result<(), ArcError> {
        let held = self.item(n).and_then(|i| i.sketch.clone());
        let id = sketch.map(String::from).or(held);
        let id = id.as_deref().unwrap_or("00000000");
        self.clone().make_sketch(n, id, "").map(|_| ())
    }

    /// Put item `n` back on the list as open. The sketch it was made, if any,
    /// is a record of its own and stays.
    pub fn put_back(&mut self, n: u32) -> Result<bool, ArcError> {
        self.not_dropped()?;
        let item = self.item_mut(n)?;
        let changed = item.is_settled();
        item.state = ItemState::Open;
        item.settled = None;
        item.sketch = None;
        Ok(changed)
    }

    /// Have the items done in order, or in any order.
    pub fn set_ordered(&mut self, ordered: bool) -> Result<bool, ArcError> {
        self.not_dropped()?;
        let changed = self.ordered != ordered;
        self.ordered = ordered;
        Ok(changed)
    }

    /// Give the list up. One that is finished has nothing left to give up.
    pub fn give_up(&mut self, at: &str) -> Result<bool, ArcError> {
        if self.dropped.is_some() {
            return Ok(false);
        }
        if self.finished() {
            return Err(ArcError::Refused(format!(
                "checklist {} is finished: every item is settled",
                self.id
            )));
        }
        self.dropped = Some(at.to_string());
        Ok(true)
    }
}

/// What a new checklist carries, before it is given an id.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct NewChecklist {
    pub name: String,
    pub ordered: bool,
    pub standing: bool,
    pub items: Vec<String>,
}

/// `<project_state_dir>/checklists`.
pub fn checklist_root(paths: &Paths, repo: &Path) -> PathBuf {
    project_state_dir_at(paths, repo).join(ChecklistRecord::STORE)
}

/// Record a list for this checkout.
pub fn create_checklist(
    paths: &Paths,
    repo: &Path,
    new: &NewChecklist,
    by: &By,
) -> Result<ChecklistRecord, ArcError> {
    crate::log::refuse_unredirected_temp_repo(paths, repo);
    let id = record_store::mint_id(|id| !find_checklist(paths, id).is_empty());
    let now = now_iso8601();
    let mut record = ChecklistRecord {
        version: BASE_VERSION,
        dir: checklist_root(paths, repo).join(&id),
        id,
        created: now.clone(),
        updated: now.clone(),
        project_dir: project_dir_of(repo),
        created_by: by.public_session().map(String::from),
        name: one_line(&new.name, "a checklist's name")?,
        ordered: new.ordered,
        standing: new.standing,
        items: Vec::new(),
        dropped: None,
        extra: Extra::new(),
    };
    for item in &new.items {
        record.add_item(item, &now)?;
    }
    write_stored(&record)?;
    Ok(record)
}

/// Every record of `id` under the data root, each with the project state dir
/// it was found in.
pub fn find_checklist(paths: &Paths, id: &str) -> Vec<(PathBuf, ChecklistRecord)> {
    record_store::find_in_projects(paths, ChecklistRecord::STORE, id, read_stored)
}

/// Every project's checklist ids, listed once, for a reader that will find
/// many lists ([`find_checklist_in`]).
pub fn checklist_ids(paths: &Paths) -> record_store::StoreIds {
    record_store::StoreIds::list(paths, ChecklistRecord::STORE)
}

/// [`find_checklist`] over a listing from [`checklist_ids`].
pub fn find_checklist_in(
    ids: &record_store::StoreIds,
    id: &str,
) -> Vec<(PathBuf, ChecklistRecord)> {
    ids.find(id, read_stored)
}

/// This checkout's checklists, the most recently changed first.
pub fn checklists(paths: &Paths, repo: &Path) -> Vec<ChecklistRecord> {
    let mut all: Vec<ChecklistRecord> =
        record_store::records_in(&checklist_root(paths, repo), read_stored);
    all.sort_by(|a, b| b.updated.cmp(&a.updated).then_with(|| a.id.cmp(&b.id)));
    all
}

/// Checklist `id` when this checkout's store holds it.
pub fn checklist_here(paths: &Paths, repo: &Path, id: &str) -> Option<ChecklistRecord> {
    valid_id(id)
        .then(|| read_stored(&checklist_root(paths, repo).join(id)))
        .flatten()
}

/// Change checklist `id`, in whichever checkout's store holds it, under its
/// lock. `change` is one of the record's own rules, handed the time of the
/// write; the record comes back as it now stands, with whether it was
/// written.
pub fn change_checklist(
    paths: &Paths,
    id: &str,
    change: impl FnOnce(&mut ChecklistRecord, &str) -> Result<bool, ArcError>,
) -> Result<(ChecklistRecord, bool), ArcError> {
    change_stored(paths, id, change)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    fn scratch() -> (TempDir, PathBuf, Paths) {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        let paths = Paths::under(&temp.path().join("state"));
        (temp, repo, paths)
    }

    fn beta(ordered: bool, standing: bool) -> NewChecklist {
        NewChecklist {
            name: "Before the beta".into(),
            ordered,
            standing,
            items: ["Import a library", "Read offline", "Write the notes"]
                .map(String::from)
                .to_vec(),
        }
    }

    /// A list as [`beta`] makes it, for the rules that need no store.
    fn list(ordered: bool, standing: bool) -> ChecklistRecord {
        let (_t, repo, paths) = scratch();
        create_checklist(&paths, &repo, &beta(ordered, standing), &By::none()).unwrap()
    }

    #[test]
    fn a_checklist_reads_back_as_it_was_recorded_and_changed() {
        let (_t, repo, paths) = scratch();
        let made = create_checklist(&paths, &repo, &beta(true, false), &By::none()).unwrap();
        assert_eq!(made.version, BASE_VERSION);
        assert_eq!(find_checklist(&paths, &made.id)[0].1, made);
        assert_eq!(
            find_checklist_in(&checklist_ids(&paths), &made.id)[0].1,
            made
        );

        let (after, wrote) = change_checklist(&paths, &made.id, |l, at| l.check(1, at)).unwrap();
        assert!(wrote);
        assert_eq!(after.counts(), (1, 3));
        assert_eq!(checklists(&paths, &repo), [after]);
        let (_, wrote) = change_checklist(&paths, &made.id, |l, at| l.check(1, at)).unwrap();
        assert!(!wrote, "checking it again writes nothing");
    }

    #[test]
    fn writers_at_once_each_keep_their_item() {
        let (_t, repo, paths) = scratch();
        let made = create_checklist(&paths, &repo, &beta(false, true), &By::none()).unwrap();
        std::thread::scope(|scope| {
            for t in 0..8 {
                let (paths, id) = (&paths, &made.id);
                scope.spawn(move || {
                    change_checklist(paths, id, |l, at| {
                        l.add_item(&format!("Bug {t}"), at).map(|_| true)
                    })
                    .unwrap();
                });
            }
        });
        let after = &find_checklist(&paths, &made.id)[0].1;
        let numbers: Vec<u32> = after.items.iter().map(|i| i.n).collect();
        assert_eq!(numbers, (1..=11).collect::<Vec<_>>());
    }

    #[test]
    fn a_list_with_no_name_or_an_empty_item_is_not_recorded() {
        let (_t, repo, paths) = scratch();
        let unnamed = NewChecklist::default();
        assert!(create_checklist(&paths, &repo, &unnamed, &By::none()).is_err());
        let mut blank = beta(false, false);
        blank.items.push("  ".into());
        assert!(create_checklist(&paths, &repo, &blank, &By::none()).is_err());
        assert!(checklists(&paths, &repo).is_empty());
    }

    #[test]
    fn an_ordered_list_is_checked_from_the_top() {
        let mut l = list(true, false);
        assert!(l.can_check(1) && !l.can_check(2));
        let err = l.check(2, "t1").unwrap_err();
        assert!(err.to_string().contains("item 1 comes first"), "{err}");
        l.drop_item(1, "t1").unwrap();
        assert!(l.can_check(2), "a settled item is out of the way");
        assert!(l.check(2, "t2").unwrap());
        l.put_back(1).unwrap();
        assert!(l.can_check(1) && !l.can_check(3));

        l.set_ordered(false).unwrap();
        assert!(l.can_check(3));
    }

    #[test]
    fn a_later_item_of_an_ordered_list_can_be_dropped_or_made_a_sketch() {
        let mut l = list(true, false);
        assert!(l.drop_item(3, "t1").unwrap());
        assert!(l.make_sketch(2, "0a1b2c3d", "t1").unwrap());
        assert_eq!(l.counts(), (2, 3));
    }

    #[test]
    fn a_list_finishes_with_its_last_item_and_opens_again_with_a_new_one() {
        let mut l = list(false, false);
        l.check(3, "t1").unwrap();
        l.check(1, "t3").unwrap();
        assert!(l.open());
        assert_eq!(l.settled_at(), None);
        l.drop_item(2, "t2").unwrap();
        assert!(l.finished());
        assert_eq!(l.settled_at(), Some("t3"));
        assert_eq!(l.add_item("One more", "t4").unwrap(), 4);
        assert!(!l.finished());
    }

    #[test]
    fn an_empty_list_and_a_standing_one_are_never_finished() {
        let mut empty = list(false, false);
        empty.items.clear();
        assert!(!empty.finished());
        let mut bugs = list(false, true);
        for n in 1..=3 {
            bugs.check(n, "t1").unwrap();
        }
        assert_eq!(bugs.counts(), (3, 3));
        assert!(!bugs.finished() && bugs.open());
    }

    #[test]
    fn a_settled_item_is_put_back_before_it_is_settled_another_way() {
        let mut l = list(false, false);
        l.check(1, "t1").unwrap();
        assert!(l.drop_item(1, "t2").is_err());
        assert!(l.put_back(1).unwrap());
        assert!(!l.put_back(1).unwrap());
        assert_eq!(l.item(1).unwrap().settled, None);
        assert!(l.drop_item(1, "t3").unwrap());
        assert!(l.check(1, "t4").is_err());
        assert!(l.check(9, "t4").is_err(), "no such item");
    }

    #[test]
    fn an_item_made_a_sketch_names_it_until_it_is_put_back() {
        let mut l = list(false, false);
        assert!(l.make_sketch(1, "not-an-id", "t1").is_err());
        assert!(l.make_sketch(1, "0a1b2c3d", "t1").unwrap());
        assert!(!l.make_sketch(1, "0a1b2c3d", "t2").unwrap());
        assert!(l.make_sketch(1, "ffffffff", "t2").is_err());
        assert_eq!(l.item(1).unwrap().sketch.as_deref(), Some("0a1b2c3d"));
        l.put_back(1).unwrap();
        assert_eq!(l.item(1).unwrap().sketch, None);
    }

    #[test]
    fn a_dropped_list_is_settled_and_takes_no_change() {
        let mut l = list(false, false);
        l.check(1, "t1").unwrap();
        assert!(l.give_up("t2").unwrap());
        assert!(!l.give_up("t3").unwrap());
        assert_eq!(l.settled_at(), Some("t2"));
        assert!(!l.can_check(2));
        assert!(l.check(2, "t3").is_err());
        assert!(l.put_back(1).is_err());
        assert!(l.add_item("More", "t3").is_err());

        let mut done = list(false, false);
        for n in 1..=3 {
            done.check(n, "t1").unwrap();
        }
        assert!(done.give_up("t2").is_err());
    }
}
