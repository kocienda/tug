//! The sketch record: a sketch's own id, and every version of its text.
//!
//! An arc's `sketch.md` is the working copy the panels read. Each time a stage
//! writes it, `tugtool sketch record <arc>` keeps the text as a version under
//! the sketch's id, so a sketch can be named and read back after its arc has
//! gone:
//!
//! ```text
//! <project_state_dir>/sketches/<id>/
//!     sketch.json
//!     v1.md  v2.md  …
//! ```
//!
//! The id is eight lowercase hex characters, unique across every checkout's
//! store under the data root, and it belongs to the sketch rather than to any
//! arc. A sketch recorded for an arc is tied to it twice: an `arc-sketch <id>`
//! line in the arc log, written while the generation is open, and the store's
//! `arc` link (the arc's name and its generation's start), which is the whole
//! of the tie once the generation has ended. A sketch a conversation settled
//! before any arc opened is recorded with no arc at all, by
//! [`record_free_sketch`]. The text is stored whole and is
//! never given an id line or a header; the id lives outside the file.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::paths::project_state_dir_at;
use tugtool_core::session::now_iso8601;

use crate::error::ArcError;
use crate::log::{
    append_arc_log, arc_has_ended, generation_sketch_id, generation_started_at, validate_arc_name,
};
use crate::ops::{documents_dir, record_body};
use crate::record_store::{self, canonical_dir, project_dir_of, valid_id, write_atomically};
use crate::record_version::{BASE_VERSION, Extra, refuse_newer, unversioned};
use crate::work_log::{self, By, Privacy, WorkKind, WorkObject};

/// The record file beside the versions.
pub const SKETCH_JSON: &str = "sketch.json";

/// The file a writer of one sketch's record locks.
const SKETCH_LOCK: &str = "sketch.json.lock";

/// The file in the store's root an arc sketch's id is minted under.
const MINT_LOCK: &str = "mint.lock";

/// The arc a sketch was recorded for: its name and its generation's start.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SketchArc {
    pub name: String,
    /// The generation's start in the arc log's ISO form; `None` when the log
    /// never recorded the arc.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created: Option<String>,
    /// The checkout whose arc log holds the arc, canonical ([L29]), when
    /// that is not the checkout of the record that links it: an arc opened
    /// in one project on a brief whose cycle is in another. `None` is the
    /// record's own checkout, which is every link written before this field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    /// The arc log of `project`, split by name ([`crate::log::ArcLogIndex`])
    /// when the record holding the link was
    /// read, so a reader deriving the link's state from its own checkout's
    /// log reads this one instead ([`crate::cycle::link_status`]). Never
    /// stored, and never part of the link's identity.
    #[serde(skip)]
    pub log: ElsewhereLog,
}

/// An arc log read from another checkout for one link, split by name once
/// per checkout and shared by every link into it. Two links are the same
/// link whatever was read for them, so this compares equal always.
#[derive(Debug, Clone, Default)]
pub struct ElsewhereLog(pub Option<std::sync::Arc<crate::log::ArcLogIndex>>);

impl PartialEq for ElsewhereLog {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

impl Eq for ElsewhereLog {}

/// One kept version of a sketch's text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SketchVersion {
    pub n: u32,
    pub at: String,
}

/// Whether a sketch was written while its conversation was going on, or
/// filled in afterwards from what was left of it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Written {
    #[default]
    AtTheTime,
    Afterwards,
}

impl Written {
    fn is_at_the_time(&self) -> bool {
        *self == Written::AtTheTime
    }
}

/// One turn of a session the sketch came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SketchSource {
    pub session: String,
    pub turn: u32,
    /// What the user said in that turn, when it could be read and the session
    /// is one whose words may be kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub words: Option<String>,
    pub read_at: String,
}

/// What a sketch's `Source:` line names: a session and some of its turns, or
/// a brief.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ParsedSource {
    pub session: Option<String>,
    pub turns: Vec<u32>,
    pub brief: Option<String>,
}

/// The most of a turn's words a source keeps.
const WORDS_LIMIT: usize = 500;

/// A sketch's record: its `sketch.json`, and where it lies.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SketchRecord {
    /// The record's version ([`crate::record_version`]); 1 when absent.
    #[serde(default = "unversioned")]
    pub version: u32,
    pub id: String,
    pub created: String,
    /// The checkout the sketch belongs to. Stored because a state dir's name
    /// cannot be turned back into a path.
    pub project_dir: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arc: Option<SketchArc>,
    #[serde(default)]
    pub versions: Vec<SketchVersion>,
    /// The turns the sketch came from. `None` until they were read; an empty
    /// list when the sketch names none, or came from a private session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sources: Option<Vec<SketchSource>>,
    /// The brief the sketch was written from, by id, when its `Source:` line
    /// names a brief rather than a session.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from_brief: Option<String>,
    #[serde(default, skip_serializing_if = "Written::is_at_the_time")]
    pub written: Written,
    /// Fields this binary does not know, kept across a save.
    #[serde(flatten)]
    pub extra: Extra,
    /// The record's directory. Read from where it was found, never stored.
    #[serde(skip)]
    pub dir: PathBuf,
}

impl SketchRecord {
    /// The newest version's number; 0 for a record with none.
    pub fn latest(&self) -> u32 {
        self.versions.iter().map(|v| v.n).max().unwrap_or(0)
    }

    /// When the newest version was written; the record's own creation for a
    /// record with none.
    pub fn updated(&self) -> &str {
        self.versions
            .iter()
            .max_by_key(|v| v.n)
            .map(|v| v.at.as_str())
            .unwrap_or(&self.created)
    }
}

/// What [`record_arc_sketch`] did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RecordOutcome {
    pub id: String,
    /// The version the text now is.
    pub version: u32,
    /// Whether this call minted the id.
    pub minted: bool,
    /// Whether this call wrote a new version; `false` when the text was
    /// byte-identical to the latest.
    pub appended: bool,
}

/// `<project_state_dir>/sketches`.
pub fn sketch_root(paths: &Paths, repo: &Path) -> PathBuf {
    project_state_dir_at(paths, repo).join("sketches")
}

/// Keep `.tug/arcs/<arc>/sketch.md` as the newest version of the arc's sketch.
///
/// The id is the newest generation's: the log's `arc-sketch` line for that
/// generation, else the store entry linked to this name and this generation's
/// start. When neither holds one, an id is minted, and while the generation
/// is still open its `arc-sketch` line is appended to the log. The text is
/// appended as a new version unless it is byte-identical to the latest.
///
/// `by` is the session recording it, and decides which of its sources keep
/// their words; `written` says whether the sketch was written at the time.
pub fn record_arc_sketch(
    paths: &Paths,
    repo: &Path,
    arc: &str,
    by: &By,
    written: Written,
) -> Result<RecordOutcome, ArcError> {
    record_arc_sketch_in(paths, repo, arc, by, written, &process_words)
}

/// [`record_arc_sketch`], reading turns' words through `words`.
pub(crate) fn record_arc_sketch_in(
    paths: &Paths,
    repo: &Path,
    arc: &str,
    by: &By,
    written: Written,
    words: &Words,
) -> Result<RecordOutcome, ArcError> {
    validate_arc_name(arc).map_err(ArcError::InvalidName)?;
    let source = documents_dir(repo, arc).join("sketch.md");
    let text = fs::read_to_string(&source).map_err(|_| {
        ArcError::Refused(format!(
            "no sketch to record: .tug/arcs/{arc}/sketch.md does not exist"
        ))
    })?;
    crate::log::refuse_unredirected_temp_repo(paths, repo);

    // Two sessions recording the same arc's sketch at once would each find
    // no id and each mint one, so the id is decided, minted and written under
    // the store's minting lock, held until the record is on disk.
    let root = sketch_root(paths, repo);
    fs::create_dir_all(&root)
        .map_err(|e| ArcError::io("could not create the sketches", &root, e))?;
    let _minting = crate::record_lock::hold(&root, MINT_LOCK, crate::record_lock::LockMode::Wait)?;
    let log_path = tugtool_core::paths::arc_log_path_at(paths, repo);
    let log = fs::read_to_string(&log_path).unwrap_or_default();
    let start = generation_started_at(&log, arc);
    let link = SketchArc {
        name: arc.to_string(),
        created: start.clone(),
        ..Default::default()
    };

    let known = generation_sketch_id(&log, arc).or_else(|| {
        records_in(&root)
            .into_iter()
            .find(|r| r.arc.as_ref() == Some(&link))
            .map(|r| r.id)
    });
    let (id, minted) = match known {
        Some(id) if valid_id(&id) => (id, false),
        _ => (mint_id(paths), true),
    };

    let dir = root.join(&id);
    let mut record = match read_record(&dir) {
        Some(record) => record,
        None => SketchRecord {
            version: BASE_VERSION,
            extra: Extra::new(),
            id: id.clone(),
            created: now_iso8601(),
            project_dir: project_dir_of(repo),
            arc: Some(link),
            versions: Vec::new(),
            sources: None,
            from_brief: None,
            written,
            dir: dir.clone(),
        },
    };

    if minted && !arc_has_ended(paths, repo, arc) {
        append_arc_log(paths, repo, arc, "arc-sketch", &id).map_err(|e| {
            ArcError::Refused(format!("could not record the sketch in the arc log: {e}"))
        })?;
    }

    let keep = Keep {
        paths,
        repo,
        by,
        written,
        words,
    };
    let (version, appended) = keep_version(&mut record, &text, &keep)?;
    Ok(RecordOutcome {
        id,
        version,
        minted,
        appended,
    })
}

/// Keep `text` as a sketch tied to no arc, as a conversation with no arc
/// records the sketch it settled.
///
/// With no `id`, a fresh id is minted. With one, the text is kept as the
/// newest version of that sketch, which must be in this checkout's store and
/// tied to no arc: an arc's sketch is kept through its arc. Either way the
/// text is appended unless it is byte-identical to the latest, and empty text
/// is refused.
pub fn record_free_sketch(
    paths: &Paths,
    repo: &Path,
    text: &str,
    id: Option<&str>,
    by: &By,
    written: Written,
) -> Result<RecordOutcome, ArcError> {
    record_free_sketch_in(paths, repo, text, id, by, written, &process_words)
}

/// [`record_free_sketch`], reading turns' words through `words`.
pub(crate) fn record_free_sketch_in(
    paths: &Paths,
    repo: &Path,
    text: &str,
    id: Option<&str>,
    by: &By,
    written: Written,
    words: &Words,
) -> Result<RecordOutcome, ArcError> {
    if text.trim().is_empty() {
        return Err(ArcError::Refused(
            "no sketch to record: the text is empty".into(),
        ));
    }
    crate::log::refuse_unredirected_temp_repo(paths, repo);
    let root = sketch_root(paths, repo);
    let (mut record, minted) = match id {
        Some(id) => {
            let record = valid_id(id)
                .then(|| read_record(&root.join(id)))
                .flatten()
                .ok_or_else(|| {
                    ArcError::Refused(format!("sketch {id} is not in this checkout's store"))
                })?;
            if let Some(arc) = &record.arc {
                return Err(ArcError::Refused(format!(
                    "sketch {id} belongs to arc {}; record it through the arc",
                    arc.name
                )));
            }
            (record, false)
        }
        None => {
            let id = mint_id(paths);
            let record = SketchRecord {
                version: BASE_VERSION,
                extra: Extra::new(),
                dir: root.join(&id),
                id,
                created: now_iso8601(),
                project_dir: project_dir_of(repo),
                arc: None,
                versions: Vec::new(),
                sources: None,
                from_brief: None,
                written,
            };
            (record, true)
        }
    };
    let keep = Keep {
        paths,
        repo,
        by,
        written,
        words,
    };
    let (version, appended) = keep_version(&mut record, text, &keep)?;
    Ok(RecordOutcome {
        id: record.id,
        version,
        minted,
        appended,
    })
}

/// Append `text` to `record` as its newest version and write the record,
/// unless the text is byte-identical to the latest. Returns the version the
/// text now is and whether it was appended.
///
/// The read, the compare and the write are held under the sketch's lock, and
/// the record is read again under it, so a version another writer appended
/// between this caller's read and its write is kept rather than overwritten.
///
/// An appended version sets the record's sources from the new text's
/// `Source:` line, per [`sources_of`], and writes a `sketch.recorded` line.
fn keep_version(
    record: &mut SketchRecord,
    text: &str,
    keep: &Keep,
) -> Result<(u32, bool), ArcError> {
    append_version(record, text, keep.paths, keep.repo, keep.by, |record| {
        let parsed = parse_source_line(text);
        record.sources = Some(sources_of(&parsed, keep.by, keep.words));
        record.written = keep.written;
        record.from_brief = parsed.brief.as_deref().and_then(|path| {
            crate::brief::ensure(keep.paths, keep.repo, path, keep.by)
                .map_err(|e| eprintln!("could not record the sketch's brief {path}: {e}"))
                .ok()
                .map(|o| o.id)
        });
    })
}

/// The tail every writer of a version shares: under the sketch's lock, read
/// the record again, append `text` unless it is byte-identical to the latest,
/// let `settle` set what the version says about where it came from, write the
/// record, and append `sketch.recorded`.
fn append_version(
    record: &mut SketchRecord,
    text: &str,
    paths: &Paths,
    repo: &Path,
    by: &By,
    settle: impl FnOnce(&mut SketchRecord),
) -> Result<(u32, bool), ArcError> {
    let dir = record.dir.clone();
    fs::create_dir_all(&dir).map_err(|e| ArcError::io("could not create the sketch", &dir, e))?;
    let _held = crate::record_lock::hold(&dir, SKETCH_LOCK, crate::record_lock::LockMode::Wait)?;
    if let Some(current) = read_record(&dir) {
        *record = current;
    }
    // Refused before the version's text is written, so a binary too old to
    // save the record leaves no orphaned version behind.
    refuse_newer("sketch", &record.id, record.version)?;
    let latest = record.latest();
    if latest > 0 && read_version(record, Some(latest)).is_ok_and(|t| t == text) {
        return Ok((latest, false));
    }
    let n = latest + 1;
    write_atomically(&dir.join(format!("v{n}.md")), text.as_bytes(), "sketch")?;
    record.versions.push(SketchVersion {
        n,
        at: now_iso8601(),
    });
    settle(record);
    let json = serde_json::to_string_pretty(&*record)
        .map_err(|e| ArcError::Refused(format!("could not serialize {SKETCH_JSON}: {e}")))?;
    write_atomically(&dir.join(SKETCH_JSON), (json + "\n").as_bytes(), "sketch")?;
    let detail = match &record.arc {
        Some(arc) => serde_json::json!({ "version": n, "arc": arc.name }),
        None => serde_json::json!({ "version": n }),
    };
    let object = WorkObject::Sketch {
        sketch: record.id.clone(),
    };
    if let Err(e) = work_log::append(paths, repo, WorkKind::SketchRecorded, object, detail, by) {
        eprintln!("could not append sketch.recorded to the work log: {e}");
    }
    Ok((n, true))
}

/// Keep `body` as the newest version of sketch `id`, filled in afterwards
/// from the turns in `sources`.
///
/// The id stays the sketch's, because the cycle's letter and the brief record
/// both name it. The text kept is `body`, then a `Source:` line naming the
/// first source's session and the span of its turns; the record's `sources`
/// is the whole list, which is what holds a second session. `written` becomes
/// [`Written::Afterwards`] and `from_brief` is left as the memory of what the
/// sketch was first written from.
///
/// When the sketch's arc generation is still open, the same text is written
/// to the arc's working copy first, so a later stage's `sketch record` keeps
/// it rather than the text it replaced. A body that fails [`shape_problems`]
/// is refused, as is an empty list of sources.
///
/// With no `id`, a fresh id is minted for a sketch tied to no arc, which is
/// how a held list that never had a sketch is given one.
pub fn record_grounded(
    paths: &Paths,
    repo: &Path,
    id: Option<&str>,
    body: &str,
    sources: Vec<SketchSource>,
    by: &By,
) -> Result<RecordOutcome, ArcError> {
    let problems = shape_problems(body);
    if !problems.is_empty() {
        return Err(ArcError::Refused(format!(
            "the sketch is not in its shape: {}",
            problems.join("; ")
        )));
    }
    let Some(first) = sources.first() else {
        return Err(ArcError::Refused(
            "a sketch filled in afterwards needs the turns it came from".into(),
        ));
    };
    let session = first.session.clone();
    let turns: Vec<u32> = sources
        .iter()
        .filter(|s| s.session == session)
        .map(|s| s.turn)
        .collect();
    let (lo, hi) = (
        turns.iter().copied().min().unwrap_or(first.turn),
        turns.iter().copied().max().unwrap_or(first.turn),
    );
    let line = if lo == hi {
        format!("Source: session {session}, turn {lo}")
    } else {
        format!("Source: session {session}, turns {lo}–{hi}")
    };
    let text = format!("{}\n\n{line}\n", body.trim_end());

    crate::log::refuse_unredirected_temp_repo(paths, repo);
    let root = sketch_root(paths, repo);
    let (mut record, minted) = match id {
        Some(id) => (
            valid_id(id)
                .then(|| read_record(&root.join(id)))
                .flatten()
                .ok_or_else(|| {
                    ArcError::Refused(format!("sketch {id} is not in this checkout's store"))
                })?,
            false,
        ),
        None => {
            let id = mint_id(paths);
            let record = SketchRecord {
                version: BASE_VERSION,
                extra: Extra::new(),
                dir: root.join(&id),
                id,
                created: now_iso8601(),
                project_dir: project_dir_of(repo),
                arc: None,
                versions: Vec::new(),
                sources: None,
                from_brief: None,
                written: Written::Afterwards,
            };
            (record, true)
        }
    };

    if let Some(arc) = &record.arc {
        let log_path = tugtool_core::paths::arc_log_path_at(paths, repo);
        let log = fs::read_to_string(&log_path).unwrap_or_default();
        let open = arc.created.is_some()
            && generation_started_at(&log, &arc.name) == arc.created
            && !arc_has_ended(paths, repo, &arc.name);
        if open {
            let dir = documents_dir(repo, &arc.name);
            fs::create_dir_all(&dir)
                .map_err(|e| ArcError::io("could not create the arc's documents", &dir, e))?;
            write_atomically(&dir.join("sketch.md"), text.as_bytes(), "sketch")?;
        }
    }

    let (version, appended) = append_version(&mut record, &text, paths, repo, by, |record| {
        record.sources = Some(sources);
        record.written = Written::Afterwards;
    })?;
    Ok(RecordOutcome {
        id: record.id,
        version,
        minted,
        appended,
    })
}

/// The most words the want may run to.
const WANT_WORDS: usize = 40;

/// The most words a bullet may run to. The doctrine says fifteen, and its own
/// worked example has a bullet of sixteen; the check passes the example the
/// keeper is shown, so it allows the one word.
const BULLET_WORDS: usize = 16;

/// What keeps `text` from being a sketch in the doctrine's shape, with no
/// `Source:` line (the writer adds that): the heading `# Sketch`; the want,
/// one paragraph of one or two sentences and at most 40 words; the approach,
/// one paragraph of one sentence; then three to six `- ` bullets, each short.
/// A backtick, a decision label such as `[B03]`, and a path with a file
/// extension are each a problem too, since the sketch is in the user's words.
/// An empty list means the text is in shape.
pub fn shape_problems(text: &str) -> Vec<String> {
    let mut problems = Vec::new();
    let mut blocks: Vec<Vec<&str>> = Vec::new();
    let mut current: Vec<&str> = Vec::new();
    for line in text.lines().map(str::trim_end) {
        if line.trim().is_empty() {
            if !current.is_empty() {
                blocks.push(std::mem::take(&mut current));
            }
        } else {
            current.push(line);
        }
    }
    if !current.is_empty() {
        blocks.push(current);
    }

    let mut blocks = blocks.into_iter();
    match blocks.next() {
        Some(heading) if heading == ["# Sketch"] => {}
        _ => problems.push("it does not open with the heading `# Sketch`".into()),
    }
    match blocks.next() {
        Some(want) if !is_bullets(&want) => {
            let want = want.join(" ");
            let sentences = sentence_count(&want);
            if !(1..=2).contains(&sentences) {
                problems.push(format!("the want is {sentences} sentences, not one or two"));
            }
            let words = want.split_whitespace().count();
            if words > WANT_WORDS {
                problems.push(format!("the want is {words} words, more than {WANT_WORDS}"));
            }
        }
        _ => problems.push("it has no want after the heading".into()),
    }
    match blocks.next() {
        Some(approach) if !is_bullets(&approach) => {
            let sentences = sentence_count(&approach.join(" "));
            if sentences != 1 {
                problems.push(format!("the approach is {sentences} sentences, not one"));
            }
        }
        _ => problems.push("it has no approach after the want".into()),
    }
    match blocks.next() {
        Some(bullets) if is_bullets(&bullets) => {
            if !(3..=6).contains(&bullets.len()) {
                problems.push(format!(
                    "it has {} bullets, not three to six",
                    bullets.len()
                ));
            }
            for bullet in &bullets {
                let words = bullet.trim_start()[2..].split_whitespace().count();
                if words > BULLET_WORDS {
                    problems.push(format!(
                        "a bullet is {words} words, more than {BULLET_WORDS}"
                    ));
                }
            }
        }
        _ => problems.push("it has no bullets after the approach".into()),
    }
    if blocks.next().is_some() {
        problems.push("it goes on after the bullets".into());
    }

    if text.contains('`') {
        problems.push("it holds a backtick".into());
    }
    if has_label(text) {
        problems.push("it holds a label such as [B01]".into());
    }
    if let Some(path) = text.split_whitespace().find(|t| is_path_token(t)) {
        problems.push(format!("it names a file: {path}"));
    }
    problems
}

/// Whether every line of a block is a `- ` bullet.
fn is_bullets(block: &[&str]) -> bool {
    block.iter().all(|l| l.trim_start().starts_with("- "))
}

/// How many sentences `text` holds: each `.`, `!` or `?` at the end of a word
/// ends one, and text after the last of them is one more.
fn sentence_count(text: &str) -> usize {
    let words: Vec<&str> = text.split_whitespace().collect();
    let ends = |w: &str| {
        w.trim_end_matches(['"', '\'', ')', '’', '”'])
            .ends_with(['.', '!', '?'])
    };
    let ended = words.iter().filter(|w| ends(w)).count();
    let trailing = words.last().is_some_and(|w| !ends(w));
    ended + usize::from(trailing)
}

/// Whether `text` holds a label in the documents' form: `[`, one capital
/// letter, two or more digits, `]`.
fn has_label(text: &str) -> bool {
    text.match_indices('[').any(|(i, _)| {
        let rest = &text[i + 1..];
        let mut chars = rest.chars();
        let Some(letter) = chars.next() else {
            return false;
        };
        let digits: String = chars.clone().take_while(char::is_ascii_digit).collect();
        letter.is_ascii_uppercase()
            && digits.len() >= 2
            && rest[1 + digits.len()..].starts_with(']')
    })
}

/// Whether a token is a path with a file extension, such as `src/app.ts`.
fn is_path_token(token: &str) -> bool {
    let token = token.trim_matches(|c: char| {
        !c.is_alphanumeric() && c != '/' && c != '.' && c != '_' && c != '-'
    });
    let token = token.trim_end_matches('.');
    let Some(slash) = token.rfind('/') else {
        return false;
    };
    let name = &token[slash + 1..];
    let Some(dot) = name.rfind('.') else {
        return false;
    };
    let ext = &name[dot + 1..];
    dot > 0 && (1..=6).contains(&ext.len()) && ext.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Reads the words a session said in one turn: `(session, turn)` to the
/// user's text, or `None` when it cannot be read.
pub type Words = dyn Fn(&str, u32) -> Option<String>;

/// What a version is kept with: where, by whom, how, and how words are read.
struct Keep<'a> {
    paths: &'a Paths,
    repo: &'a Path,
    by: &'a By,
    written: Written,
    words: &'a Words,
}

/// Words read through the transcript this process's finder locates.
fn process_words(session: &str, turn: u32) -> Option<String> {
    turn_words(
        session,
        turn,
        &tugcore::session_finder::FinderEnv::from_process(),
    )
}

/// What the user said in `turn` of `session`, cut to [`WORDS_LIMIT`]
/// characters with an ellipsis; `None` when the finder cannot locate the
/// session's transcript or it has no such turn.
pub fn turn_words(
    session: &str,
    turn: u32,
    env: &tugcore::session_finder::FinderEnv,
) -> Option<String> {
    let tugcore::session_finder::Finding::Found(found) =
        tugcore::session_finder::find(session, env)
    else {
        return None;
    };
    let transcript = tugcore::session_transcript::read(&found.transcript?);
    let text = transcript
        .turns
        .iter()
        .find(|t| t.number == turn as usize)?
        .user
        .trim()
        .to_string();
    if text.chars().count() <= WORDS_LIMIT {
        return Some(text);
    }
    let cut: String = text.chars().take(WORDS_LIMIT).collect();
    Some(format!("{}…", cut.trim_end()))
}

/// The sources a parsed `Source:` line yields for a writer `by`: none for a
/// writer not known to be public, private or unanswered alike; each named
/// turn otherwise, with its words only when the turn is in the writer's own
/// session, since a writer can know only its own session's privacy.
fn sources_of(parsed: &ParsedSource, by: &By, words: &Words) -> Vec<SketchSource> {
    if by.privacy != Privacy::Public {
        return Vec::new();
    }
    turns_named(parsed, &|session, turn| {
        if by.is_own(session) {
            words(session, turn)
        } else {
            None
        }
    })
}

/// The turns `sketch` came from: those its record keeps, or where it keeps
/// none, as when nobody could vouch for the session, the ones the `Source:`
/// line of its newest version names, with no words.
pub fn source_turns(sketch: &SketchRecord) -> Vec<SketchSource> {
    let kept = sketch.sources.clone().unwrap_or_default();
    if !kept.is_empty() {
        return kept;
    }
    read_version(sketch, None)
        .map(|text| turns_named(&parse_source_line(&text), &|_, _| None))
        .unwrap_or_default()
}

/// Each turn a parsed `Source:` line names, with the words `words` gives.
fn turns_named(
    parsed: &ParsedSource,
    words: &dyn Fn(&str, u32) -> Option<String>,
) -> Vec<SketchSource> {
    let Some(session) = &parsed.session else {
        return Vec::new();
    };
    let read_at = now_iso8601();
    parsed
        .turns
        .iter()
        .map(|&turn| SketchSource {
            session: session.clone(),
            turn,
            words: words(session, turn),
            read_at: read_at.clone(),
        })
        .collect()
}

/// Read a sketch's last `Source:` line: `session <uuid>, turn N`,
/// `session <uuid>, turns A–B` (an en dash or a hyphen), or `brief <path>`.
/// Anything else names nothing.
pub fn parse_source_line(text: &str) -> ParsedSource {
    let Some(line) = text
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| l.starts_with("Source:"))
    else {
        return ParsedSource::default();
    };
    let rest = line["Source:".len()..].trim().trim_end_matches('.');
    if let Some(path) = rest.strip_prefix("brief ") {
        let path = path.trim();
        return ParsedSource {
            brief: (!path.is_empty()).then(|| path.to_string()),
            ..ParsedSource::default()
        };
    }
    let Some(named) = rest.strip_prefix("session ") else {
        return ParsedSource::default();
    };
    let Some((session, turns)) = named.split_once(',') else {
        return ParsedSource::default();
    };
    let session = session.trim();
    let turns = turns.trim();
    let numbers = if let Some(range) = turns.strip_prefix("turns ") {
        let (a, b) = range
            .split_once('–')
            .or_else(|| range.split_once('-'))
            .unwrap_or((range, range));
        match (a.trim().parse::<u32>(), b.trim().parse::<u32>()) {
            (Ok(a), Ok(b)) if a >= 1 && a <= b => (a..=b).collect(),
            _ => Vec::new(),
        }
    } else if let Some(n) = turns.strip_prefix("turn ") {
        n.trim()
            .parse::<u32>()
            .ok()
            .filter(|&n| n >= 1)
            .into_iter()
            .collect()
    } else {
        Vec::new()
    };
    if session.is_empty() || numbers.is_empty() {
        return ParsedSource::default();
    }
    ParsedSource {
        session: Some(session.to_string()),
        turns: numbers,
        brief: None,
    }
}

/// Whether a sketch came from a brief alone: it holds no sources and its
/// newest text's `Source:` line names a brief. Read from the line rather than
/// from `from_brief`, which a record brought forward on read has not filled.
pub fn brief_sourced(record: &SketchRecord) -> bool {
    if record.sources.as_ref().is_some_and(|s| !s.is_empty()) {
        return false;
    }
    read_version(record, None).is_ok_and(|text| parse_source_line(&text).brief.is_some())
}

/// Every record of `id` under the data root, each with the project state dir
/// it was found in. More than one is an ambiguity the caller reports.
pub fn find_sketch(paths: &Paths, id: &str) -> Vec<(PathBuf, SketchRecord)> {
    record_store::find_in_projects(paths, "sketches", id, read_record)
}

/// Every project's sketch ids, listed once, for a reader that will find many
/// sketches ([`find_sketch_in`]).
pub fn sketch_ids(paths: &Paths) -> record_store::StoreIds {
    record_store::StoreIds::list(paths, "sketches")
}

/// [`find_sketch`] over a listing from [`sketch_ids`].
pub fn find_sketch_in(ids: &record_store::StoreIds, id: &str) -> Vec<(PathBuf, SketchRecord)> {
    ids.find(id, read_record)
}

/// One version's text, verbatim; `None` reads the latest.
pub fn read_version(record: &SketchRecord, n: Option<u32>) -> Result<String, ArcError> {
    let n = n.unwrap_or_else(|| record.latest());
    if !record.versions.iter().any(|v| v.n == n) {
        return Err(ArcError::Refused(format!(
            "sketch {} has no version {n}",
            record.id
        )));
    }
    let path = record.dir.join(format!("v{n}.md"));
    fs::read_to_string(&path).map_err(|e| ArcError::io("could not read the sketch", &path, e))
}

/// This checkout's sketches, the most recently written first.
pub fn sketches(paths: &Paths, repo: &Path) -> Vec<SketchRecord> {
    let mut all = records_in(&sketch_root(paths, repo));
    all.sort_by(|a, b| b.updated().cmp(a.updated()));
    all
}

/// The newest text of sketch `id`, verbatim: from this checkout's store, else
/// from the first other checkout's under the data root that holds it, since a
/// cycle may name a sketch from either. `None` when no store holds the id or
/// the record has no version to read.
pub fn latest_text(paths: &Paths, repo: &Path, id: &str) -> Option<String> {
    if !valid_id(id) {
        return None;
    }
    let record = read_record(&sketch_root(paths, repo).join(id))
        .or_else(|| find_sketch(paths, id).into_iter().next().map(|(_, r)| r))?;
    read_version(&record, None).ok()
}

/// [`latest_text`], finding a sketch elsewhere through a listing from
/// [`sketch_ids`].
pub fn latest_text_in(
    paths: &Paths,
    repo: &Path,
    ids: &record_store::StoreIds,
    id: &str,
) -> Option<String> {
    if !valid_id(id) {
        return None;
    }
    let record = read_record(&sketch_root(paths, repo).join(id))
        .or_else(|| find_sketch_in(ids, id).into_iter().next().map(|(_, r)| r))?;
    read_version(&record, None).ok()
}

/// What a sketch says is wanted: the first paragraph of its body, with the
/// `# Sketch` heading and the `Source:` line taken off.
pub fn want_of(text: &str) -> Option<String> {
    let body = record_body(text)?;
    let first = body.split("\n\n").next()?.trim();
    (!first.is_empty()).then(|| first.to_string())
}

/// A fresh id no checkout's store under the data root already holds.
fn mint_id(paths: &Paths) -> String {
    record_store::mint_id(|id| !find_sketch(paths, id).is_empty())
}

fn read_record(dir: &Path) -> Option<SketchRecord> {
    let text = fs::read_to_string(dir.join(SKETCH_JSON)).ok()?;
    let mut record: SketchRecord = serde_json::from_str(&text).ok()?;
    record.dir = dir.to_path_buf();
    // A record written under another spelling of its checkout reads back in
    // the gateway's, so every comparison against it is canonical to canonical.
    record.project_dir = canonical_dir(Path::new(&record.project_dir));
    // A record written before sources were kept has them derived from its
    // newest text, in memory only: no words, no git, no brief resolved. The
    // next version persists what that write reads. No writer is involved, so
    // this names only what the stored text already names.
    if record.sources.is_none() {
        let parsed = read_version(&record, None)
            .map(|t| parse_source_line(&t))
            .unwrap_or_default();
        let no_words: &Words = &|_, _| None;
        record.sources = Some(turns_named(&parsed, no_words));
    }
    Some(record)
}

fn records_in(root: &Path) -> Vec<SketchRecord> {
    record_store::records_in(root, read_record)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn scratch() -> (TempDir, PathBuf, Paths) {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        let paths = Paths::under(&temp.path().join("state"));
        (temp, repo, paths)
    }

    fn write_sketch(repo: &Path, arc: &str, text: &str) {
        let dir = documents_dir(repo, arc);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("sketch.md"), text).unwrap();
    }

    fn log_append(paths: &Paths, repo: &Path, line: &str) {
        let log = tugtool_core::paths::arc_log_path_at(paths, repo);
        fs::create_dir_all(log.parent().unwrap()).unwrap();
        let mut text = fs::read_to_string(&log).unwrap_or_default();
        text.push_str(line);
        text.push('\n');
        fs::write(log, text).unwrap();
    }

    fn log_text(paths: &Paths, repo: &Path) -> String {
        fs::read_to_string(tugtool_core::paths::arc_log_path_at(paths, repo)).unwrap_or_default()
    }

    fn sketch_lines(paths: &Paths, repo: &Path) -> usize {
        log_text(paths, repo)
            .lines()
            .filter(|l| l.contains("  arc-sketch  "))
            .count()
    }

    const V1: &str = "# Sketch\n\nWant the archive.\n\nSource: session abc, turns 1–3\n";
    const V2: &str =
        "# Sketch\n\nWant the archive, and the atoms.\n\nSource: session abc, turns 1–5\n";

    #[test]
    fn two_sessions_recording_one_arcs_sketch_at_once_mint_one_id() {
        let (_t, repo, paths) = scratch();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  race  arc-start  brief.md",
        );
        write_sketch(&repo, "race", V1);
        let start = std::sync::Barrier::new(2);
        let ids: Vec<String> = std::thread::scope(|scope| {
            let runs: Vec<_> = (0..2)
                .map(|_| {
                    scope.spawn(|| {
                        start.wait();
                        record_arc_sketch(&paths, &repo, "race", &By::none(), Written::AtTheTime)
                            .unwrap()
                            .id
                    })
                })
                .collect();
            runs.into_iter().map(|r| r.join().unwrap()).collect()
        });
        assert_eq!(ids[0], ids[1], "one id for the arc's sketch");
        assert_eq!(sketch_lines(&paths, &repo), 1, "one arc-sketch line");
        assert_eq!(records_in(&sketch_root(&paths, &repo)).len(), 1);
    }

    #[test]
    fn record_arc_sketch_mints_once_then_appends_only_changed_text() {
        let (_t, repo, paths) = scratch();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  sk  arc-start  brief.md",
        );
        write_sketch(&repo, "sk", V1);

        let first =
            record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        assert!(first.minted && first.appended && first.version == 1);
        assert!(valid_id(&first.id));
        assert_eq!(sketch_lines(&paths, &repo), 1, "one arc-sketch line");

        let again =
            record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        assert_eq!(again.id, first.id);
        assert!(!again.minted && !again.appended && again.version == 1);

        write_sketch(&repo, "sk", V2);
        let second =
            record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        assert_eq!(second.id, first.id);
        assert!(second.appended && second.version == 2);
        assert_eq!(sketch_lines(&paths, &repo), 1);

        let found = find_sketch(&paths, &first.id);
        assert_eq!(found.len(), 1);
        let record = &found[0].1;
        assert_eq!(read_version(record, Some(1)).unwrap(), V1, "whole file");
        assert_eq!(read_version(record, None).unwrap(), V2);
        assert_eq!(
            record.arc,
            Some(SketchArc {
                name: "sk".into(),
                created: Some("2026-11-01T00:00:00Z".into()),
                ..Default::default()
            })
        );
        assert_eq!(
            want_of(V2).as_deref(),
            Some("Want the archive, and the atoms.")
        );
    }

    #[test]
    fn a_reused_name_after_a_discard_mints_a_new_sketch() {
        let (_t, repo, paths) = scratch();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  sk  arc-start  brief.md",
        );
        write_sketch(&repo, "sk", V1);
        let first =
            record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        log_append(&paths, &repo, "2026-11-01T01:00:00Z  sk  discarded");
        log_append(
            &paths,
            &repo,
            "2026-11-02T00:00:00Z  sk  arc-start  brief.md",
        );

        let reused =
            record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        assert!(reused.minted);
        assert_ne!(reused.id, first.id);
        assert_eq!(sketch_lines(&paths, &repo), 2);
    }

    #[test]
    fn the_id_survives_a_terminal_line_and_nothing_is_written_after_it() {
        for ending in [
            vec!["2026-11-01T01:00:00Z  sk  discarded"],
            vec![
                "2026-11-01T01:00:00Z  sk  302d43b5d1  joined",
                "2026-11-01T02:00:00Z  sk  undone  join 302d43b5d1",
            ],
        ] {
            let (_t, repo, paths) = scratch();
            log_append(
                &paths,
                &repo,
                "2026-11-01T00:00:00Z  sk  arc-start  brief.md",
            );
            write_sketch(&repo, "sk", V1);
            let first =
                record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
            for line in &ending {
                log_append(&paths, &repo, line);
            }
            write_sketch(&repo, "sk", V2);
            let after =
                record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
            assert_eq!(after.id, first.id, "{ending:?}");
            assert!(!after.minted && after.version == 2);
            let log = log_text(&paths, &repo);
            let last = log.lines().last().unwrap();
            assert!(
                !last.contains("arc-sketch"),
                "nothing after the terminal line: {log}"
            );
        }
    }

    #[test]
    fn a_sketch_minted_after_its_generation_ended_is_found_by_its_arc_link() {
        let (_t, repo, paths) = scratch();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  sk  arc-start  brief.md",
        );
        log_append(&paths, &repo, "2026-11-01T01:00:00Z  sk  discarded");
        write_sketch(&repo, "sk", V1);

        let first =
            record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        assert!(first.minted);
        assert_eq!(sketch_lines(&paths, &repo), 0, "no line after the end");
        write_sketch(&repo, "sk", V2);
        let again =
            record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        assert_eq!(again.id, first.id);
        assert!(!again.minted && again.version == 2);
    }

    #[test]
    fn find_sketch_reports_another_checkouts_project_dir() {
        let temp = TempDir::new().unwrap();
        let paths = Paths::under(&temp.path().join("state"));
        let repo = temp.path().join("src").join("my-tool");
        fs::create_dir_all(&repo).unwrap();
        let other = temp.path().join("src").join("other");
        fs::create_dir_all(&other).unwrap();
        write_sketch(&repo, "sk", V1);

        let made = record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        let found = find_sketch(&paths, &made.id);
        assert_eq!(found.len(), 1);
        assert_eq!(
            PathBuf::from(&found[0].1.project_dir),
            tugcore::pathform::resolve_to_claude_form(&repo),
            "the hyphenated checkout path, read from the record"
        );
        assert!(
            sketches(&paths, &other).is_empty(),
            "the other checkout holds none"
        );
        assert_eq!(sketches(&paths, &repo).len(), 1);
        assert!(find_sketch(&paths, "../etc").is_empty());
    }

    #[test]
    fn record_without_a_sketch_file_is_refused() {
        let (_t, repo, paths) = scratch();
        let err =
            record_arc_sketch(&paths, &repo, "none", &By::none(), Written::AtTheTime).unwrap_err();
        assert!(matches!(err, ArcError::Refused(_)), "{err:?}");
    }

    #[test]
    fn a_free_sketch_mints_then_keeps_versions_under_its_id() {
        let (_t, repo, paths) = scratch();
        let first =
            record_free_sketch(&paths, &repo, V1, None, &By::none(), Written::AtTheTime).unwrap();
        assert!(first.minted && first.appended && first.version == 1);
        assert!(valid_id(&first.id));
        assert_eq!(sketch_lines(&paths, &repo), 0, "no arc, no log line");

        let same = record_free_sketch(
            &paths,
            &repo,
            V1,
            Some(&first.id),
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap();
        assert!(!same.minted && !same.appended && same.version == 1);
        let next = record_free_sketch(
            &paths,
            &repo,
            V2,
            Some(&first.id),
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap();
        assert_eq!(next.id, first.id);
        assert!(next.appended && next.version == 2);

        let found = find_sketch(&paths, &first.id);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].1.arc, None);
        assert_eq!(read_version(&found[0].1, Some(1)).unwrap(), V1);
        assert_eq!(read_version(&found[0].1, None).unwrap(), V2);

        let other =
            record_free_sketch(&paths, &repo, V1, None, &By::none(), Written::AtTheTime).unwrap();
        assert_ne!(other.id, first.id, "no id means a new sketch");
    }

    #[test]
    fn writers_at_once_each_keep_their_version() {
        let (_t, repo, paths) = scratch();
        let first =
            record_free_sketch(&paths, &repo, V1, None, &By::none(), Written::AtTheTime).unwrap();
        std::thread::scope(|scope| {
            for i in 0..8 {
                let (paths, repo, id) = (&paths, &repo, &first.id);
                scope.spawn(move || {
                    let text = format!("# Sketch\n\nWant number {i}.\n");
                    record_free_sketch(
                        paths,
                        repo,
                        &text,
                        Some(id),
                        &By::none(),
                        Written::AtTheTime,
                    )
                    .unwrap();
                });
            }
        });
        let record = find_sketch(&paths, &first.id).remove(0).1;
        assert_eq!(record.versions.len(), 9, "no writer's version was lost");
        let texts: std::collections::BTreeSet<String> = (1..=9)
            .map(|n| read_version(&record, Some(n)).unwrap())
            .collect();
        assert_eq!(texts.len(), 9, "every version holds its own text");
        for i in 0..8 {
            assert!(texts.contains(&format!("# Sketch\n\nWant number {i}.\n")));
        }
    }

    const UUID: &str = "048e4155-f644-46f7-a839-d22ac02a564f";

    fn sourced(line: &str) -> String {
        format!("# Sketch\n\nWant the archive.\n\n{line}\n")
    }

    #[test]
    fn a_source_line_names_turns_or_a_brief() {
        let four = parse_source_line(&sourced(&format!("Source: session {UUID}, turns 1–4")));
        assert_eq!(four.session.as_deref(), Some(UUID));
        assert_eq!(four.turns, [1, 2, 3, 4]);
        let hyphen = parse_source_line(&sourced(&format!("Source: session {UUID}, turns 2-3")));
        assert_eq!(hyphen.turns, [2, 3]);
        let one = parse_source_line(&sourced(&format!("Source: session {UUID}, turn 7")));
        assert_eq!(one.turns, [7]);
        let brief = parse_source_line(&sourced("Source: brief briefs/x.md"));
        assert_eq!(brief.brief.as_deref(), Some("briefs/x.md"));
        assert!(brief.session.is_none() && brief.turns.is_empty());
        assert_eq!(
            parse_source_line(&sourced("Source: x")),
            ParsedSource::default()
        );
        assert_eq!(
            parse_source_line("# Sketch\n\nNo line.\n"),
            ParsedSource::default()
        );
    }

    fn work_lines(paths: &Paths, repo: &Path) -> Vec<work_log::WorkLine> {
        work_log::read_lines(
            &fs::read_to_string(work_log::work_log_path(paths, repo)).unwrap_or_default(),
        )
    }

    /// Words that name the turn they were asked for.
    fn said(session: &str, turn: u32) -> Option<String> {
        Some(format!("{session} said {turn}"))
    }

    fn by(session: &str, privacy: Privacy) -> By {
        By {
            session: Some(session.into()),
            turn: Some(5),
            privacy,
            segments: Vec::new(),
        }
    }

    #[test]
    fn privacy_decides_what_a_source_keeps() {
        let (_t, repo, paths) = scratch();
        let text = sourced(&format!("Source: session {UUID}, turns 1–2"));
        let record_by = |by: &By| {
            let out =
                record_free_sketch_in(&paths, &repo, &text, None, by, Written::AtTheTime, &said)
                    .unwrap();
            find_sketch(&paths, &out.id).remove(0).1
        };

        let own = record_by(&by(UUID, Privacy::Public));
        let sources = own.sources.unwrap();
        assert_eq!(sources.len(), 2);
        assert_eq!(
            sources[1].words.as_deref(),
            Some(&*format!("{UUID} said 2"))
        );

        let private = record_by(&by(UUID, Privacy::Private));
        assert_eq!(private.sources, Some(Vec::new()));
        let line = work_lines(&paths, &repo)
            .into_iter()
            .find(|l| {
                l.object
                    == WorkObject::Sketch {
                        sketch: private.id.clone(),
                    }
            })
            .unwrap();
        assert_eq!(line.kind, WorkKind::SketchRecorded);
        assert_eq!(
            line.session.as_deref(),
            Some(UUID),
            "the line names the session"
        );

        // Reversed, 2026-11-28: a writer whose privacy nobody answered for
        // once kept its turns without their words. Unknown is now private,
        // so it keeps nothing, as a private writer does.
        let unknown = record_by(&by(UUID, Privacy::Unknown));
        assert_eq!(unknown.sources, Some(Vec::new()));

        let other = record_by(&by("another-session", Privacy::Public));
        let sources = other.sources.unwrap();
        assert_eq!(sources[0].session, UUID);
        assert!(
            sources.iter().all(|s| s.words.is_none()),
            "not the caller's turns"
        );

        // A session that rotated since it wrote the line is still its own.
        let rotated = record_by(&By {
            segments: vec![UUID.into()],
            ..by("the-live-segment", Privacy::Public)
        });
        let sources = rotated.sources.unwrap();
        assert_eq!(
            sources[0].words.as_deref(),
            Some(&*format!("{UUID} said 1"))
        );
    }

    /// A record as it was written before sources were kept.
    fn old_record(paths: &Paths, repo: &Path, id: &str, text: &str) -> PathBuf {
        let dir = sketch_root(paths, repo).join(id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("v1.md"), text).unwrap();
        let json = format!(
            "{{\n  \"id\": \"{id}\",\n  \"created\": \"2026-11-01T00:00:00Z\",\n  \
             \"project_dir\": \"{}\",\n  \"versions\": [\n    {{\n      \"n\": 1,\n      \
             \"at\": \"2026-11-01T00:00:00Z\"\n    }}\n  ]\n}}\n",
            repo.display()
        );
        fs::write(dir.join(SKETCH_JSON), json).unwrap();
        dir
    }

    #[test]
    fn an_old_record_reads_with_its_sources_and_is_not_rewritten() {
        let (_t, repo, paths) = scratch();
        let dir = old_record(
            &paths,
            &repo,
            "1234abcd",
            &sourced(&format!("Source: session {UUID}, turns 1–3")),
        );
        let before = fs::read(dir.join(SKETCH_JSON)).unwrap();
        let record = find_sketch(&paths, "1234abcd").remove(0).1;
        let sources = record.sources.unwrap();
        assert_eq!(
            sources.iter().map(|s| s.turn).collect::<Vec<_>>(),
            [1, 2, 3]
        );
        assert!(sources.iter().all(|s| s.words.is_none()));
        assert_eq!(record.written, Written::AtTheTime);
        assert_eq!(
            fs::read(dir.join(SKETCH_JSON)).unwrap(),
            before,
            "a read writes nothing"
        );

        let next = sourced(&format!("Source: session {UUID}, turns 1–4"));
        record_free_sketch(
            &paths,
            &repo,
            &next,
            Some("1234abcd"),
            &By::none(),
            Written::Afterwards,
        )
        .unwrap();
        let after = fs::read_to_string(dir.join(SKETCH_JSON)).unwrap();
        assert!(
            after.contains("\"sources\"") && after.contains("\"afterwards\""),
            "{after}"
        );
    }

    #[test]
    fn a_field_this_binary_does_not_know_survives_a_new_version() {
        let (_t, repo, paths) = scratch();
        let dir = old_record(
            &paths,
            &repo,
            "2468abcd",
            &sourced("Source: brief briefs/x.md"),
        );
        let json = fs::read_to_string(dir.join(SKETCH_JSON)).unwrap();
        let json = json.replacen("{\n", "{\n  \"later\": {\"kept\": true},\n", 1);
        fs::write(dir.join(SKETCH_JSON), json).unwrap();

        let record = find_sketch(&paths, "2468abcd").remove(0).1;
        assert_eq!(record.version, 1, "a record with no version is version 1");
        let next = sourced("Source: brief briefs/y.md");
        record_free_sketch(
            &paths,
            &repo,
            &next,
            Some("2468abcd"),
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap();
        let after: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(dir.join(SKETCH_JSON)).unwrap()).unwrap();
        assert_eq!(after["later"], serde_json::json!({"kept": true}));
        assert_eq!(after["version"], 1);
    }

    #[test]
    fn a_newer_record_is_read_and_never_saved() {
        let (_t, repo, paths) = scratch();
        let dir = old_record(
            &paths,
            &repo,
            "1357abcd",
            &sourced("Source: brief briefs/x.md"),
        );
        let json = fs::read_to_string(dir.join(SKETCH_JSON)).unwrap();
        let newer = crate::record_version::RECORD_VERSION + 1;
        fs::write(
            dir.join(SKETCH_JSON),
            json.replacen("{\n", &format!("{{\n  \"version\": {newer},\n"), 1),
        )
        .unwrap();
        let before = fs::read(dir.join(SKETCH_JSON)).unwrap();

        assert_eq!(find_sketch(&paths, "1357abcd").remove(0).1.version, newer);
        let next = sourced("Source: brief briefs/y.md");
        let err = record_free_sketch(
            &paths,
            &repo,
            &next,
            Some("1357abcd"),
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap_err();
        assert!(err.to_string().contains("too old"), "{err}");
        assert_eq!(fs::read(dir.join(SKETCH_JSON)).unwrap(), before);
        assert!(
            !dir.join("v2.md").exists(),
            "no version's text is left behind"
        );
    }

    #[test]
    fn a_brief_sourced_sketch_is_found_before_its_brief_is_recorded() {
        let (_t, repo, paths) = scratch();
        old_record(
            &paths,
            &repo,
            "5678abcd",
            &sourced("Source: brief briefs/x.md"),
        );
        old_record(
            &paths,
            &repo,
            "9abcdef0",
            &sourced(&format!("Source: session {UUID}, turn 1")),
        );
        let sourced_ids: Vec<String> = sketches(&paths, &repo)
            .into_iter()
            .filter(brief_sourced)
            .map(|r| r.id)
            .collect();
        assert_eq!(sourced_ids, ["5678abcd"]);
        assert!(
            crate::brief::briefs(&paths, &repo).is_empty(),
            "no brief record was made"
        );
        assert_eq!(find_sketch(&paths, "5678abcd")[0].1.from_brief, None);
    }

    #[test]
    fn recording_a_brief_sourced_sketch_links_the_brief_record() {
        let (_t, repo, paths) = scratch();
        let out = record_free_sketch(
            &paths,
            &repo,
            &sourced("Source: brief briefs/x.md"),
            None,
            &By::none(),
            Written::Afterwards,
        )
        .unwrap();
        let record = find_sketch(&paths, &out.id).remove(0).1;
        let brief = crate::brief::resolve(&paths, &repo, "briefs/x.md").expect("recorded");
        assert_eq!(record.from_brief.as_deref(), Some(brief.id.as_str()));
        assert_eq!(record.sources, Some(Vec::new()));
        assert!(brief_sourced(&record));
    }

    #[test]
    fn a_turns_words_come_from_its_transcript() {
        let temp = TempDir::new().unwrap();
        let claude = temp.path().join("claude");
        let project = claude.join("projects").join("-scratch-project");
        fs::create_dir_all(&project).unwrap();
        let user = |text: &str| {
            serde_json::json!({ "type": "user", "message": { "role": "user", "content": text } })
                .to_string()
        };
        let long = "x".repeat(600);
        let transcript = [user("First, the archive."), user(&long)].join("\n");
        fs::write(project.join(format!("{UUID}.jsonl")), transcript + "\n").unwrap();
        let env = tugcore::session_finder::FinderEnv {
            sessions_db: None,
            index_db: temp.path().join("no-index.db"),
            history_roots: tugcore::claude_home::ClaudeHome::at(&claude).into(),
            instance: String::new(),
        };
        assert_eq!(
            turn_words(UUID, 1, &env).as_deref(),
            Some("First, the archive.")
        );
        let cut = turn_words(UUID, 2, &env).unwrap();
        assert_eq!(cut.chars().count(), WORDS_LIMIT + 1);
        assert!(cut.ends_with('…'));
        assert_eq!(turn_words(UUID, 3, &env), None);
        assert_eq!(
            turn_words("0f3c1e5a-9b27-4c1d-8e36-5a7f2d4b6c90", 1, &env),
            None
        );
    }

    /// The arc doctrine's worked example, without its `Source:` line.
    const EXAMPLE: &str = "# Sketch\n\n\
        Let a drawing take on a chosen look, and let any moment of it be saved as a picture.\n\n\
        A look is a file the drawing points at, and a picture is one moment of the drawing, saved.\n\n\
        - A menu chooses the look, and the drawing redraws in it at once\n\
        - An editor changes colours, shadows, timing and typeface, and saves the result as a new look\n\
        - A drawing with no motion is a still, and shows no timeline\n\
        - Any moment can be given a name and returned to\n\
        - A picture is saved at a chosen size, with or without its background\n";

    fn with_bullets(bullets: &[&str]) -> String {
        let list: String = bullets.iter().map(|b| format!("- {b}\n")).collect();
        format!("# Sketch\n\nWant a look.\n\nA look is a file.\n\n{list}")
    }

    #[test]
    fn the_shape_check_passes_the_doctrine_example_and_names_each_fault() {
        assert_eq!(shape_problems(EXAMPLE), Vec::<String>::new());
        let has = |text: &str, needle: &str| {
            let problems = shape_problems(text);
            assert!(
                problems.iter().any(|p| p.contains(needle)),
                "{needle:?} not in {problems:?}"
            );
        };
        has(&EXAMPLE.replacen("# Sketch\n\n", "", 1), "heading");
        has(&with_bullets(&["one", "two"]), "2 bullets");
        has(
            &with_bullets(&["a", "b", "c", "d", "e", "f", "g"]),
            "7 bullets",
        );
        let long = vec!["word"; 17].join(" ");
        has(&with_bullets(&["a", "b", &long]), "17 words");
        has(&with_bullets(&["a", "b", "the `look` file"]), "backtick");
        has(&with_bullets(&["a", "b", "as [B03] says"]), "label");
        has(
            &with_bullets(&["a", "b", "the src/app.ts file"]),
            "names a file",
        );
        has(
            &EXAMPLE.replace("saved as a picture.", "saved. As a picture. Or not."),
            "3 sentences",
        );
        has(
            &format!("{EXAMPLE}\nSource: brief briefs/x.md\n"),
            "goes on",
        );
        assert!(shape_problems(&with_bullets(&["a", "b", "and/or so"])).is_empty());
    }

    fn source(session: &str, turn: u32) -> SketchSource {
        SketchSource {
            session: session.into(),
            turn,
            words: Some(format!("said {turn}")),
            read_at: "2026-11-27T00:00:00Z".into(),
        }
    }

    #[test]
    fn a_brief_sourced_sketch_is_filled_in_under_its_own_id() {
        let (_t, repo, paths) = scratch();
        let first = record_free_sketch(
            &paths,
            &repo,
            &sourced("Source: brief briefs/x.md"),
            None,
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap();
        let before = find_sketch(&paths, &first.id).remove(0).1;
        assert!(brief_sourced(&before));

        let sources = vec![
            source(UUID, 3),
            source(UUID, 1),
            source("0f3c1e5a-9b27-4c1d-8e36-5a7f2d4b6c90", 2),
        ];
        let out = record_grounded(
            &paths,
            &repo,
            Some(&first.id),
            EXAMPLE,
            sources.clone(),
            &By::none(),
        )
        .unwrap();
        assert_eq!(out.id, first.id);
        assert!(out.appended && !out.minted);

        let after = find_sketch(&paths, &first.id).remove(0).1;
        assert_eq!(after.versions.len(), before.versions.len() + 1);
        assert_eq!(after.sources, Some(sources));
        assert_eq!(after.written, Written::Afterwards);
        assert_eq!(after.from_brief, before.from_brief);
        assert!(after.from_brief.is_some());
        assert!(!brief_sourced(&after));
        let text = read_version(&after, None).unwrap();
        assert!(text.starts_with(EXAMPLE.trim_end()));
        assert!(
            text.ends_with(&format!("\n\nSource: session {UUID}, turns 1–3\n")),
            "{text}"
        );

        let one = record_grounded(
            &paths,
            &repo,
            Some(&first.id),
            EXAMPLE,
            vec![source(UUID, 4)],
            &By::none(),
        )
        .unwrap();
        let text = read_version(&find_sketch(&paths, &one.id).remove(0).1, None).unwrap();
        assert!(
            text.ends_with(&format!("Source: session {UUID}, turn 4\n")),
            "{text}"
        );
    }

    #[test]
    fn a_grounded_sketch_refuses_a_bad_shape_no_source_and_an_unknown_id() {
        let (_t, repo, paths) = scratch();
        let first =
            record_free_sketch(&paths, &repo, V1, None, &By::none(), Written::AtTheTime).unwrap();
        let dir = find_sketch(&paths, &first.id).remove(0).1.dir;
        let before = fs::read(dir.join(SKETCH_JSON)).unwrap();
        for result in [
            record_grounded(
                &paths,
                &repo,
                Some(&first.id),
                "# Sketch\n\nWant.\n",
                vec![source(UUID, 1)],
                &By::none(),
            ),
            record_grounded(
                &paths,
                &repo,
                Some(&first.id),
                EXAMPLE,
                Vec::new(),
                &By::none(),
            ),
            record_grounded(
                &paths,
                &repo,
                Some("0000beef"),
                EXAMPLE,
                vec![source(UUID, 1)],
                &By::none(),
            ),
        ] {
            assert!(matches!(result, Err(ArcError::Refused(_))), "{result:?}");
        }
        assert_eq!(fs::read(dir.join(SKETCH_JSON)).unwrap(), before);
    }

    #[test]
    fn the_working_copy_is_written_only_while_the_arc_is_open() {
        let (_t, repo, paths) = scratch();
        log_append(
            &paths,
            &repo,
            "2026-11-01T00:00:00Z  sk  arc-start  brief.md",
        );
        let brief_text = sourced("Source: brief briefs/x.md");
        write_sketch(&repo, "sk", &brief_text);
        let made = record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        let working = documents_dir(&repo, "sk").join("sketch.md");

        let out = record_grounded(
            &paths,
            &repo,
            Some(&made.id),
            EXAMPLE,
            vec![source(UUID, 1)],
            &By::none(),
        )
        .unwrap();
        let kept = read_version(&find_sketch(&paths, &out.id).remove(0).1, None).unwrap();
        assert_eq!(
            fs::read_to_string(&working).unwrap(),
            kept,
            "the open arc's copy is the new text"
        );

        log_append(
            &paths,
            &repo,
            "2026-11-01T01:00:00Z  sk  302d43b5d1  joined",
        );
        fs::write(&working, &brief_text).unwrap();
        record_grounded(
            &paths,
            &repo,
            Some(&made.id),
            EXAMPLE,
            vec![source(UUID, 2)],
            &By::none(),
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(&working).unwrap(),
            brief_text,
            "a joined arc's copy is left alone"
        );
    }

    #[test]
    fn a_free_sketch_refuses_empty_text_an_unknown_id_and_an_arcs_sketch() {
        let (temp, repo, paths) = scratch();
        assert!(matches!(
            record_free_sketch(&paths, &repo, " \n", None, &By::none(), Written::AtTheTime),
            Err(ArcError::Refused(_))
        ));
        assert!(
            record_free_sketch(
                &paths,
                &repo,
                V1,
                Some("0000beef"),
                &By::none(),
                Written::AtTheTime
            )
            .is_err()
        );
        assert!(
            record_free_sketch(
                &paths,
                &repo,
                V1,
                Some("../etc"),
                &By::none(),
                Written::AtTheTime
            )
            .is_err()
        );

        write_sketch(&repo, "sk", V1);
        let arcs = record_arc_sketch(&paths, &repo, "sk", &By::none(), Written::AtTheTime).unwrap();
        let err = record_free_sketch(
            &paths,
            &repo,
            V2,
            Some(&arcs.id),
            &By::none(),
            Written::AtTheTime,
        )
        .unwrap_err();
        assert!(err.to_string().contains("arc sk"), "{err}");

        let other = temp.path().join("other");
        fs::create_dir_all(&other).unwrap();
        let elsewhere =
            record_free_sketch(&paths, &other, V1, None, &By::none(), Written::AtTheTime).unwrap();
        assert!(
            record_free_sketch(
                &paths,
                &repo,
                V2,
                Some(&elsewhere.id),
                &By::none(),
                Written::AtTheTime
            )
            .is_err(),
            "another checkout's sketch is not versioned here"
        );
    }
}
