//! EmblemRotation — the machine-wide record of how often each emblem has
//! been given.
//!
//! One mark count per emblem. Every giving adds a mark, whether the giver
//! chose it or a person picked it, and only the emblems with the fewest marks
//! are eligible to be given automatically. So no emblem is handed out again
//! until every one has been handed out once, and when all hundred carry the
//! same count a new round begins. Within the eligible set,
//! [`crate::emblems::choose_emblem`]'s own preferences still order the choice.
//!
//! **Machine-global**, beside `session_index.db`
//! (`tugcore::instance::emblem_rotation_db_path`), because emblems are worn by
//! cycles and lines across every instance and every project, and a rotation
//! kept per instance would hand the same emblem out in two places at once.
//!
//! It lives in tugcore because tugtool writes it as well as tugcast: setting a
//! cycle's emblem from the command line marks the rotation the same way a pick
//! in the app does.
//!
//! The record is an aid and never a dependency. A missing or unreadable file
//! leaves a giver choosing by what is held open, exactly as before the record
//! existed, and a mark that fails to write is logged by its caller and never
//! fails the birth or the projection it rides.
//!
//! The schema is gated on `PRAGMA user_version` with a registered migration
//! list, through [`crate::ledger_db::migrate`]: a schema change adds a
//! migration and bumps [`EMBLEM_ROTATION_SCHEMA_VERSION`], never edits the DDL
//! alone.

use parking_lot::Mutex;
use std::path::Path;

use rusqlite::{Connection, params};

use crate::emblems::{EmblemHolder, choose_emblem_among, emblem_ids, is_emblem};

/// Current on-disk schema version, stamped into `PRAGMA user_version`.
pub const EMBLEM_ROTATION_SCHEMA_VERSION: i64 = 1;

/// Registered migrations, each keyed by the on-disk version it upgrades from.
const EMBLEM_ROTATION_MIGRATIONS: &[(i64, &str)] = &[];

const CREATE_EMBLEM_ROTATION_SQL: &str = "
    CREATE TABLE IF NOT EXISTS emblem_marks (
        emblem        TEXT PRIMARY KEY,
        marks         INTEGER NOT NULL DEFAULT 0,
        last_given_ms INTEGER NOT NULL DEFAULT 0
    );
";

#[derive(Debug, thiserror::Error)]
pub enum EmblemRotationError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("emblem rotation schema on disk is v{on_disk}, newer than this build's v{supported}")]
    SchemaTooNew { on_disk: i64, supported: i64 },
    #[error("`{0}` is not one of the hundred emblems")]
    NotAnEmblem(String),
}

/// Each emblem's mark count, in the emblems' giving-out order.
pub type Marks = [u64; 100];

/// A writable handle on the rotation record.
#[derive(Debug)]
pub struct EmblemRotation {
    db: Mutex<Connection>,
}

impl EmblemRotation {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, EmblemRotationError> {
        if let Some(dir) = path.as_ref().parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let conn = crate::ledger_db::open(path)?;
        Self::from_conn(conn)
    }

    /// An in-memory record, for tests.
    pub fn open_in_memory() -> Result<Self, EmblemRotationError> {
        let conn = Connection::open_in_memory()?;
        Self::from_conn(conn)
    }

    fn from_conn(conn: Connection) -> Result<Self, EmblemRotationError> {
        crate::ledger_db::apply_pragmas(&conn)?;
        let schema = crate::ledger_db::LedgerSchema {
            db: rusqlite::DatabaseName::Main,
            version: EMBLEM_ROTATION_SCHEMA_VERSION,
            migrations: EMBLEM_ROTATION_MIGRATIONS,
            already_applied: crate::ledger_db::no_migration_error_absorbed,
        };
        let migrated = crate::ledger_db::migrate(&conn, &schema, |conn| {
            conn.execute_batch(CREATE_EMBLEM_ROTATION_SQL)
        })?;
        if let crate::ledger_db::Migrated::TooNew { on_disk } = migrated {
            return Err(EmblemRotationError::SchemaTooNew {
                on_disk,
                supported: EMBLEM_ROTATION_SCHEMA_VERSION,
            });
        }
        Ok(Self {
            db: Mutex::new(conn),
        })
    }

    /// Every emblem's mark count. An emblem never given has none; a row for
    /// an id that is not one of the hundred (a retired emblem) is ignored.
    pub fn marks(&self) -> Result<Marks, EmblemRotationError> {
        let conn = self.db.lock();
        let mut stmt = conn.prepare("SELECT emblem, marks FROM emblem_marks")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
        let mut marks = [0u64; 100];
        for row in rows {
            let (emblem, count) = row?;
            if let Some(i) = emblem_ids().position(|id| id == emblem) {
                marks[i] = u64::try_from(count).unwrap_or(0);
            }
        }
        Ok(marks)
    }

    /// Add a mark to `emblem`: it has been given, by a giver or by a pick.
    pub fn mark(&self, emblem: &str) -> Result<(), EmblemRotationError> {
        if !is_emblem(emblem) {
            return Err(EmblemRotationError::NotAnEmblem(emblem.to_owned()));
        }
        let now = chrono::Utc::now().timestamp_millis();
        self.db.lock().execute(
            "INSERT INTO emblem_marks (emblem, marks, last_given_ms) VALUES (?1, 1, ?2)
             ON CONFLICT(emblem) DO UPDATE SET marks = marks + 1, last_given_ms = ?2",
            params![emblem, now],
        )?;
        Ok(())
    }

    /// Choose the emblem to give a newcomer in `workspace` and mark it.
    ///
    /// When the marks cannot be read the choice falls back to what is held
    /// open alone ([`crate::emblems::choose_emblem`]); a mark that fails to
    /// write is returned beside the choice for the caller to log, because the
    /// giving goes ahead either way.
    pub fn give(
        &self,
        holders: &[EmblemHolder],
        workspace: &str,
    ) -> (&'static str, Option<EmblemRotationError>) {
        let marks = self.marks();
        let chosen = choose_emblem_by_rotation(holders, workspace, marks.as_ref().ok());
        let failure = match marks {
            Err(error) => Some(error),
            Ok(_) => self.mark(chosen).err(),
        };
        (chosen, failure)
    }
}

/// The emblems used this round: each one that bears more marks than the
/// fewest any emblem bears. When every emblem bears the same count a round has
/// just ended and none is used, which is the rotation's own reading of a round
/// ([`choose_emblem_by_rotation`]).
pub fn used_this_round(marks: &Marks) -> Vec<&'static str> {
    let fewest = marks.iter().copied().min().unwrap_or(0);
    emblem_ids()
        .zip(marks.iter())
        .filter(|(_, count)| **count > fewest)
        .map(|(id, _)| id)
        .collect()
}

/// The emblem to give a newcomer in `workspace`, given what the open already
/// hold and, when the record could be read, each emblem's marks.
///
/// What is free comes first, as it always has: while any emblem is held by
/// nothing open, only free ones are given. Among those, only the ones with the
/// fewest marks are eligible, which is the rotation: none is given again until
/// every one has been given. Within the eligible set
/// [`crate::emblems::choose_emblem`]'s order decides. With no marks the choice
/// is that function's own.
pub fn choose_emblem_by_rotation(
    holders: &[EmblemHolder],
    workspace: &str,
    marks: Option<&Marks>,
) -> &'static str {
    let Some(marks) = marks else {
        return crate::emblems::choose_emblem(holders, workspace);
    };
    let held: Vec<bool> = emblem_ids()
        .map(|id| holders.iter().any(|h| h.emblem == id))
        .collect();
    let any_free = held.iter().any(|h| !h);
    let candidates = |i: usize| !any_free || !held[i];
    let fewest = (0..100)
        .filter(|&i| candidates(i))
        .map(|i| marks[i])
        .min()
        .unwrap_or(0);
    let eligible: Vec<bool> = (0..100)
        .map(|i| candidates(i) && marks[i] == fewest)
        .collect();
    choose_emblem_among(holders, workspace, &eligible)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn the_emblems_used_this_round_are_those_past_the_fewest_marks() {
        let rotation = EmblemRotation::open_in_memory().unwrap();
        assert!(used_this_round(&rotation.marks().unwrap()).is_empty());
        rotation.mark("anchor").unwrap();
        rotation.mark("boat").unwrap();
        assert_eq!(
            used_this_round(&rotation.marks().unwrap()),
            vec!["anchor", "boat"]
        );
        // Every emblem marked once: the round is over and none is used.
        for id in emblem_ids().filter(|id| *id != "anchor" && *id != "boat") {
            rotation.mark(id).unwrap();
        }
        assert!(used_this_round(&rotation.marks().unwrap()).is_empty());
    }

    #[test]
    fn a_full_round_is_given_before_any_emblem_repeats() {
        let rotation = EmblemRotation::open_in_memory().unwrap();
        // Each newcomer closes before the next arrives, so nothing is held
        // open: without the record the first emblem would be given every time.
        let first_round: Vec<&str> = (0..100).map(|_| rotation.give(&[], "/w").0).collect();
        let distinct: HashSet<&str> = first_round.iter().copied().collect();
        assert_eq!(
            distinct.len(),
            100,
            "a hundred givings wear a hundred emblems"
        );
        assert_eq!(rotation.marks().unwrap(), [1u64; 100]);
        // Every emblem bears one mark, so a new round begins with the first.
        assert_eq!(rotation.give(&[], "/w").0, "anchor");
        assert_eq!(rotation.give(&[], "/w").0, "boat");
    }

    #[test]
    fn a_pick_counts_toward_the_round() {
        let rotation = EmblemRotation::open_in_memory().unwrap();
        rotation.mark("anchor").unwrap();
        // Anchor was picked, so the giver passes it over while nothing is held.
        assert_eq!(rotation.give(&[], "/w").0, "boat");
        assert!(matches!(
            rotation.mark("nonesuch"),
            Err(EmblemRotationError::NotAnEmblem(_))
        ));
    }

    #[test]
    fn what_is_free_comes_before_the_round() {
        // Every emblem has been given once except anchor, which is worn now.
        let mut marks = [1u64; 100];
        marks[0] = 0;
        let open = vec![EmblemHolder::new("anchor", "/w")];
        // Anchor has the fewest marks but is held, so a free emblem is given.
        let given = choose_emblem_by_rotation(&open, "/w", Some(&marks));
        assert_ne!(given, "anchor");
    }

    #[test]
    fn with_no_record_the_least_held_emblem_is_given() {
        let open = vec![EmblemHolder::new("anchor", "/w")];
        assert_eq!(
            choose_emblem_by_rotation(&open, "/w", None),
            crate::emblems::choose_emblem(&open, "/w")
        );
    }

    #[test]
    fn an_unreadable_record_falls_back_and_still_gives() {
        let rotation = EmblemRotation::open_in_memory().unwrap();
        rotation
            .db
            .lock()
            .execute_batch("DROP TABLE emblem_marks")
            .unwrap();
        let (given, failure) = rotation.give(&[], "/w");
        assert_eq!(given, "anchor");
        assert!(failure.is_some(), "the failure is handed back to be logged");
    }

    #[test]
    fn the_record_is_created_on_a_fresh_file_and_kept_across_opens() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested").join("emblem_rotation.db");
        {
            let rotation = EmblemRotation::open(&path).unwrap();
            rotation.mark("sun").unwrap();
        }
        let conn = Connection::open(&path).unwrap();
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, EMBLEM_ROTATION_SCHEMA_VERSION);
        drop(conn);
        let rotation = EmblemRotation::open(&path).unwrap();
        let sun = emblem_ids().position(|id| id == "sun").unwrap();
        assert_eq!(rotation.marks().unwrap()[sun], 1);
    }

    #[test]
    fn a_record_from_a_newer_build_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("emblem_rotation.db");
        drop(EmblemRotation::open(&path).unwrap());
        Connection::open(&path)
            .unwrap()
            .pragma_update(None, "user_version", 99i64)
            .unwrap();
        assert!(matches!(
            EmblemRotation::open(&path),
            Err(EmblemRotationError::SchemaTooNew { on_disk: 99, .. })
        ));
    }
}
