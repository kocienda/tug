//! Every open item of one checkout, in the order the waits give, each with
//! what it is blocked on, and the doubts the reading has about itself.
//!
//! The items are:
//!
//! - every unsettled entry of an open cycle, an unbriefed one included, in
//!   wait order; a shelved cycle's entries are marked and come after
//!   everything else;
//! - every recorded brief whose outcome is open that no entry holds;
//! - every brief file in the briefs directory that no record holds;
//! - every arc whose generation is open in the arc log that no entry carries;
//! - every spike the declared reader finds open that no spike brief names.
//!
//! The doubts are what the reading cannot settle by itself: a note that names
//! a brief or an entry its waits do not carry, a brief whose Exit kind is
//! unknown or disagrees with its entry, a brief recorded twice, and a spike
//! entry nothing checked because the project declares no reader. Read-only:
//! nothing is minted, moved or written.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::Serialize;
use tugcore::instance::Paths;

use crate::brief::{self, BriefRecord, ExitKind, Outcome};
use crate::cycle::{CycleArc, CycleEntry, CycleRecord, EntryState, LinkStatus};
use crate::spike::{SpikeReader, SpikeState};
use crate::waits::{OutsideReader, Wait, WaitName};

/// What an open item is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    /// An entry of a cycle, holding a brief.
    Entry,
    /// An entry of a cycle with no brief yet, holding work another brief
    /// promised.
    Unbriefed,
    /// A recorded brief whose outcome is open, that no entry holds.
    Brief,
    /// A brief file no record holds.
    Unrecorded,
    /// An arc whose generation is open, that no entry carries.
    Arc,
    /// A spike the declared reader finds open, that no spike brief names.
    Spike,
}

impl ItemKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ItemKind::Entry => "entry",
            ItemKind::Unbriefed => "unbriefed",
            ItemKind::Brief => "brief",
            ItemKind::Unrecorded => "unrecorded",
            ItemKind::Arc => "arc",
            ItemKind::Spike => "spike",
        }
    }
}

/// One open item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OpenItem {
    pub kind: ItemKind,
    /// What it is, in a few words: a brief's path, promised work, an arc's
    /// name or a spike's directory.
    pub what: String,
    /// How far it has got: an entry's state, or `open`, `unrecorded` or
    /// `running` for the others.
    pub state: String,
    /// The cycle holding an entry.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cycle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cycle_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub n: Option<u32>,
    /// The brief record it is, or holds; for an unbriefed entry, the brief
    /// that promised it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub brief_id: Option<String>,
    /// The arc carrying it, or queued for it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub arc: Option<String>,
    /// Whether it lies on a shelved cycle.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub shelved: bool,
    /// What it waits on, one line each; empty when nothing blocks it.
    pub blocked_on: Vec<String>,
}

impl OpenItem {
    fn new(kind: ItemKind, what: impl Into<String>, state: &str) -> Self {
        OpenItem {
            kind,
            what: what.into(),
            state: state.to_string(),
            cycle: None,
            cycle_name: None,
            n: None,
            brief_id: None,
            arc: None,
            shelved: false,
            blocked_on: Vec::new(),
        }
    }

    /// `<cycle>/<n>` for an entry; the kind's word for anything else.
    pub fn label(&self) -> String {
        match (&self.cycle, self.n) {
            (Some(c), Some(n)) => format!("{c}/{n}"),
            _ => self.kind.as_str().to_string(),
        }
    }
}

/// What a doubt is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DoubtKind {
    /// A note names a record the entry's waits do not carry.
    Note,
    /// A brief's Exit kind is unknown, or disagrees with its entry.
    Exit,
    /// A brief is recorded twice.
    Twice,
    /// A spike entry was not checked, for want of a reader.
    Unchecked,
}

/// One line of doubt under the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Doubt {
    pub kind: DoubtKind,
    /// The item or record it is about: `<cycle>/<n>`, or a brief's path.
    pub subject: String,
    pub text: String,
}

/// The whole reading.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OpenWork {
    pub items: Vec<OpenItem>,
    pub doubts: Vec<Doubt>,
    /// Whether the project declares a spike reader.
    pub spikes_declared: bool,
}

/// Read every open item of the checkout at `repo`, whose brief files lie in
/// `briefs_dir`.
pub fn open_work(paths: &Paths, repo: &Path, briefs_dir: &Path) -> OpenWork {
    let reader = OutsideReader::for_checkout(paths, repo);
    let spikes = SpikeReader::for_checkout(paths, repo);
    let log = crate::cycle::arc_log_text(paths, repo);
    let records = brief::briefs(paths, repo);
    let by_id: BTreeMap<&str, &BriefRecord> = records.iter().map(|r| (r.id.as_str(), r)).collect();

    let mut doubts = Vec::new();
    let (mut entries, mut shelved) = (Vec::new(), Vec::new());
    let mut cycles: Vec<&CycleRecord> = reader.landed().iter().map(|(c, _)| c).collect();
    cycles.sort_by(|a, b| a.created.cmp(&b.created).then_with(|| a.id.cmp(&b.id)));

    for record in &cycles {
        let outside = reader.outside(record);
        let states = crate::cycle::entry_states_with(&log, record, &outside);
        if record.moved_to.is_some() || crate::cycle::cycle_closed(&log, record, &states) {
            continue;
        }
        let state_of: BTreeMap<u32, EntryState> = states.iter().copied().collect();
        for (e, &(_, state)) in record.entries.iter().zip(&states) {
            if state.is_settled() {
                continue;
            }
            let mut item = entry_item(record, e, state);
            let reading = outside.spikes.get(&e.n).filter(|_| e.arc.is_none());
            // Why it is not ready, when it is not.
            for w in &e.waits {
                let s = state_of.get(w).copied();
                if s != Some(EntryState::Joined) {
                    let brief = record.entry(*w).map_or("", |x| x.brief.as_str());
                    let s = s.map_or("missing", EntryState::as_str);
                    item.blocked_on
                        .push(format!("waits on entry {w} {brief} ({s})"));
                }
            }
            for w in e.waits_on.iter().filter(|w| !outside.met.contains(w)) {
                item.blocked_on
                    .push(format!("waits on {}, not landed", wait_words(paths, w)));
            }
            if let Some(p) = &e.promise {
                item.blocked_on.push(format!(
                    "promised by {}: no brief is written for it yet",
                    p.brief
                ));
                item.blocked_on
                    .push(format!("brief it: /brief {}/{}", record.id, e.n));
            }
            if let Some(r) = reading {
                let at = r
                    .spike
                    .as_deref()
                    .map(|d| format!(" {d}"))
                    .unwrap_or_default();
                match r.state {
                    SpikeState::Open => item
                        .blocked_on
                        .push(format!("waits on its spike{at}, open")),
                    SpikeState::Unchecked => {
                        item.blocked_on
                            .push("waits on its spike, which nothing checked".to_string());
                        doubts.push(Doubt {
                            kind: DoubtKind::Unchecked,
                            subject: item.label(),
                            text: format!(
                                "spike entry {} {} was not checked: the project declares no spike reader ([tugtool.spikes])",
                                item.label(),
                                e.brief
                            ),
                        });
                    }
                    SpikeState::Closed | SpikeState::Dropped => {}
                }
            }
            if let Some(note) = e.note.as_deref() {
                item.blocked_on.push(format!("note: {note}"));
                note_doubts(paths, repo, record, e, note, &item.label(), &mut doubts);
            }
            if let Some(b) = by_id
                .get(e.brief_id.as_str())
                .filter(|_| e.promise.is_none())
            {
                exit_doubt(repo, b, Some((&item.label(), e)), &mut doubts);
            }
            if record.shelved.is_some() {
                item.shelved = true;
                shelved.push(item);
            } else {
                entries.push(item);
            }
        }
    }

    let mut items = in_wait_order(entries, &cycles);

    // Briefs: open, recorded, and held by no entry.
    let held: BTreeSet<&str> = cycles
        .iter()
        .flat_map(|c| &c.entries)
        .map(|e| e.brief_id.as_str())
        .collect();
    // A record made under an arc worktree's path is the same brief as its
    // twin, which stands for it; one with no twin is read at its real path.
    let strays = brief::strays_of(paths, repo);
    let real_path: BTreeMap<&str, &str> = strays
        .iter()
        .map(|s| (s.id.as_str(), s.real_path.as_str()))
        .collect();
    let twinned: BTreeSet<&str> = strays
        .iter()
        .filter(|s| s.twin.is_some())
        .map(|s| s.id.as_str())
        .collect();
    let mut listed: BTreeSet<&str> = BTreeSet::new();
    for r in &records {
        // A brief recorded twice is listed once; the doubts name the twin.
        let path = real_path.get(r.id.as_str()).copied().unwrap_or(&r.path);
        if held.contains(r.id.as_str()) || twinned.contains(r.id.as_str()) || !listed.insert(path) {
            continue;
        }
        if brief::standing(r, reader.landed()).outcome != Outcome::Open {
            continue;
        }
        let mut item = OpenItem::new(ItemKind::Brief, r.path.clone(), "open");
        item.brief_id = Some(r.id.clone());
        item.blocked_on.push("no cycle entry holds it".to_string());
        exit_doubt(repo, r, None, &mut doubts);
        items.push(item);
    }

    for path in brief::unrecorded(paths, repo, briefs_dir) {
        let mut item = OpenItem::new(ItemKind::Unrecorded, path, "unrecorded");
        item.blocked_on.push("no record holds it".to_string());
        items.push(item);
    }

    // Arcs whose generation is open and that no entry carries.
    let carried: BTreeSet<&str> = cycles
        .iter()
        .flat_map(|c| &c.entries)
        .filter_map(|e| e.arc.as_ref().map(|a| a.name.as_str()))
        .collect();
    for name in open_arcs(&log) {
        if !carried.contains(name.as_str()) {
            let mut item = OpenItem::new(ItemKind::Arc, name.clone(), "running");
            item.arc = Some(name);
            items.push(item);
        }
    }

    // Spikes the reader finds open that no spike brief names.
    if let Some(found) = spikes.spikes() {
        let named: BTreeSet<String> = spikes
            .briefs()
            .filter_map(|b| crate::spike::reading(b, Some(found)).spike)
            .collect();
        for s in found
            .iter()
            .filter(|s| !s.closed && !named.contains(&s.dir))
        {
            let mut item = OpenItem::new(ItemKind::Spike, s.dir.clone(), "open");
            item.blocked_on.push("no brief names it".to_string());
            items.push(item);
        }
    }

    items.extend(in_wait_order(shelved, &cycles));
    twice_doubts(paths, repo, &records, &mut doubts);
    OpenWork {
        items,
        doubts,
        spikes_declared: spikes.declared(),
    }
}

fn entry_item(record: &CycleRecord, e: &CycleEntry, state: EntryState) -> OpenItem {
    let (kind, what) = match &e.promise {
        Some(p) => (ItemKind::Unbriefed, p.text.clone()),
        None => (ItemKind::Entry, e.brief.clone()),
    };
    let mut item = OpenItem::new(kind, what, state.as_str());
    item.cycle = Some(record.id.clone());
    item.cycle_name = Some(record.name.clone());
    item.n = Some(e.n);
    item.brief_id = match &e.promise {
        Some(p) => Some(p.brief_id.clone()),
        None => Some(e.brief_id.clone()).filter(|id| !id.is_empty()),
    };
    item.arc = e
        .arc
        .as_ref()
        .map(|a| a.name.clone())
        .or_else(|| e.arc_name.clone());
    item
}

/// A record a wait names, in words a reader knows it by.
fn wait_words(paths: &Paths, wait: &Wait) -> String {
    match wait {
        Wait::Brief(id) => brief::find_brief(paths, id).into_iter().next().map_or_else(
            || format!("brief:{id}"),
            |(_, r)| format!("brief {}", r.path),
        ),
        other => other.to_string(),
    }
}

/// `entries` in the order their waits give: an entry after every listed
/// entry it waits on, and otherwise in cycle order (oldest cycle first) and
/// entry order.
fn in_wait_order(entries: Vec<OpenItem>, cycles: &[&CycleRecord]) -> Vec<OpenItem> {
    let key = |i: &OpenItem| (i.cycle.clone().unwrap_or_default(), i.n.unwrap_or(0));
    let entry_of = |i: &OpenItem| -> Option<&CycleEntry> {
        let c = cycles.iter().find(|c| Some(&c.id) == i.cycle.as_ref())?;
        c.entry(i.n?)
    };
    let mut deps: Vec<BTreeSet<(String, u32)>> = Vec::new();
    for item in &entries {
        let mut d = BTreeSet::new();
        if let Some(e) = entry_of(item) {
            let own = item.cycle.clone().unwrap_or_default();
            for w in &e.waits {
                d.insert((own.clone(), *w));
            }
            for w in &e.waits_on {
                match w {
                    Wait::Entry(c, n) => {
                        d.insert((c.clone(), *n));
                    }
                    Wait::Brief(id) => {
                        for other in entries.iter().filter(|o| o.brief_id.as_deref() == Some(id)) {
                            if other.kind == ItemKind::Entry {
                                d.insert(key(other));
                            }
                        }
                    }
                    Wait::Sketch(_) => {}
                }
            }
        }
        deps.push(d);
    }
    let present: BTreeSet<(String, u32)> = entries.iter().map(key).collect();
    let mut placed: BTreeSet<(String, u32)> = BTreeSet::new();
    let mut left: Vec<Option<OpenItem>> = entries.into_iter().map(Some).collect();
    let mut out = Vec::new();
    while out.len() < left.len() {
        // The first entry whose listed waits are all placed; a loop, which
        // the waits refuse, would otherwise stall, so the first left breaks it.
        let ready = (0..left.len()).find(|&i| {
            left[i].is_some()
                && deps[i]
                    .iter()
                    .all(|d| !present.contains(d) || placed.contains(d))
        });
        let i = ready.unwrap_or_else(|| (0..left.len()).find(|&i| left[i].is_some()).unwrap());
        let item = left[i].take().unwrap();
        placed.insert(key(&item));
        out.push(item);
    }
    out
}

/// The arcs whose newest generation the log reads as open.
fn open_arcs(log: &str) -> Vec<String> {
    // One split of the log by name, each name's walks over its own lines:
    // walking the whole log once per name is quadratic in a long-lived log.
    crate::log::arc_logs(log)
        .into_iter()
        .filter(|(name, own_log)| {
            let link = CycleArc {
                name: name.to_string(),
                created: crate::log::generation_started_at(own_log, name),
                ..Default::default()
            };
            crate::cycle::link_status(own_log, &link) == LinkStatus::Open
        })
        .map(|(name, _)| name.to_string())
        .collect()
}

/// The doubts of a note on entry `e` that names a record: a brief by path or
/// `brief:`, another entry, or a sketch, that the entry's waits do not carry.
fn note_doubts(
    paths: &Paths,
    repo: &Path,
    record: &CycleRecord,
    e: &CycleEntry,
    note: &str,
    label: &str,
    doubts: &mut Vec<Doubt>,
) {
    let mut seen = BTreeSet::new();
    for word in note.split_whitespace() {
        let word = word
            .trim_start_matches(['`', '"', '\'', '(', '['])
            .trim_end_matches(['`', '"', '\'', ')', ']', ',', ';', ':', '.']);
        if word.is_empty() || !seen.insert(word.to_string()) {
            continue;
        }
        let carried = if word.ends_with(".md") && !word.starts_with("brief:") {
            match brief::resolve(paths, repo, word) {
                Some(r) if r.id == e.brief_id => continue,
                Some(r) => e.waits_on.contains(&Wait::Brief(r.id)),
                None => continue,
            }
        } else if crate::waits::names_a_record(word) {
            match crate::waits::resolve(paths, repo, &record.id, word) {
                Ok(WaitName::Number(n)) => e.waits.contains(&n),
                Ok(WaitName::Record(w)) => e.waits_on.contains(&w),
                Err(_) => continue,
            }
        } else {
            continue;
        };
        if !carried {
            doubts.push(Doubt {
                kind: DoubtKind::Note,
                subject: label.to_string(),
                text: format!(
                    "{label}'s note names {word}, which its waits do not carry: `tugtool cycle wait {} {} {word}` makes it one",
                    record.id, e.n
                ),
            });
        }
    }
}

/// The doubt about `record`'s Exit, read beside the entry holding it when
/// one does (its label and the entry). A record made before Exits were read
/// has its Exit read from the file.
fn exit_doubt(
    repo: &Path,
    record: &BriefRecord,
    entry: Option<(&str, &CycleEntry)>,
    doubts: &mut Vec<Doubt>,
) {
    let exit = record.exit.clone().unwrap_or_else(|| {
        let root = crate::ops::main_repo_root(repo);
        brief::read_exit(&std::fs::read_to_string(root.join(&record.path)).unwrap_or_default())
    });
    let kind = exit.kind;
    let text = match (kind, entry) {
        (ExitKind::Unknown, _) => {
            let phrase = exit.phrase.as_str();
            if phrase.is_empty() {
                format!("{}: its Exit names no kind that can be read", record.path)
            } else {
                format!(
                    "{}: its Exit (\"{phrase}\") names no kind that can be read",
                    record.path
                )
            }
        }
        (ExitKind::Spike, Some((label, e))) if e.arc.is_some() => format!(
            "{}: its Exit is a spike, but {label} is carried by arc {}",
            record.path,
            e.arc.as_ref().map_or("", |a| a.name.as_str())
        ),
        (ExitKind::Wontfix, Some((label, _))) => format!(
            "{}: its Exit is a wontfix, but {label} is open work",
            record.path
        ),
        (ExitKind::Briefs, Some((label, _))) => format!(
            "{}: its Exit is the briefs written from it, but {label} holds it as work of its own",
            record.path
        ),
        _ => return,
    };
    doubts.push(Doubt {
        kind: DoubtKind::Exit,
        subject: record.path.clone(),
        text,
    });
}

/// A brief recorded twice: a record under a worktree path, and two records
/// of one path.
fn twice_doubts(paths: &Paths, repo: &Path, records: &[BriefRecord], doubts: &mut Vec<Doubt>) {
    for s in brief::strays_of(paths, repo) {
        let text = match &s.twin {
            Some(twin) => format!(
                "brief {} is recorded twice, as {} under a worktree and as {twin}: `{}`",
                s.real_path, s.id, s.repair
            ),
            None => format!(
                "brief {} is recorded under a worktree path as {}: `{}`",
                s.real_path, s.id, s.repair
            ),
        };
        doubts.push(Doubt {
            kind: DoubtKind::Twice,
            subject: s.real_path.clone(),
            text,
        });
    }
    let mut by_path: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for r in records {
        by_path
            .entry(r.path.as_str())
            .or_default()
            .push(r.id.as_str());
    }
    for (path, ids) in by_path.into_iter().filter(|(_, ids)| ids.len() > 1) {
        let mut ids = ids;
        ids.sort();
        doubts.push(Doubt {
            kind: DoubtKind::Twice,
            subject: path.to_string(),
            text: format!(
                "brief {path} is recorded twice, as {}: `tugtool brief merge {} {}`",
                ids.join(" and "),
                ids[1],
                ids[0]
            ),
        });
    }
}
