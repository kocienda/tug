//! The engines a session can run on.
//!
//! A session is a line of segments, and the engine is a property of a
//! segment: a segment's `session_id` is the thread id on that segment's
//! engine, so a line that moved between engines is a line with segments on
//! each. Claude Code is the one engine today.
//!
//! The name is stored as text, in `sessions.engine` and `session_index.engine`.
//! A row written before the column existed reads as Claude, because Claude
//! was the only engine there was. A name this build does not know is a
//! session a newer build recorded: it is listed like any other, and a spawn
//! of it is refused with [`UnknownEngine`], never defaulted to Claude.

use std::fmt;
use std::str::FromStr;

/// One engine a session can run on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum Engine {
    /// Claude Code, run through tugcode.
    #[default]
    Claude,
}

impl Engine {
    /// Every engine this build knows.
    pub const ALL: &'static [Engine] = &[Engine::Claude];

    /// The name stored in the ledgers and passed on the wire.
    pub fn as_str(self) -> &'static str {
        match self {
            Engine::Claude => "claude",
        }
    }

    /// The engine a stored name names, or [`UnknownEngine`] for a name this
    /// build does not know. Exact: no case folding and no trimming, because
    /// the names are written by Tug and never typed.
    pub fn parse(name: &str) -> Result<Engine, UnknownEngine> {
        Engine::ALL
            .iter()
            .copied()
            .find(|engine| engine.as_str() == name)
            .ok_or_else(|| UnknownEngine(name.to_string()))
    }
}

impl fmt::Display for Engine {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for Engine {
    type Err = UnknownEngine;

    fn from_str(name: &str) -> Result<Self, Self::Err> {
        Engine::parse(name)
    }
}

/// A stored engine name this build does not know: a session a newer build
/// of Tug recorded.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("this session runs on the engine `{0}`, which this build of Tug does not know")]
pub struct UnknownEngine(pub String);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_engine_reads_back_from_its_name() {
        for engine in Engine::ALL {
            assert_eq!(Engine::parse(engine.as_str()), Ok(*engine));
            assert_eq!(engine.as_str().parse::<Engine>(), Ok(*engine));
        }
    }

    #[test]
    fn an_unknown_name_is_refused_and_never_read_as_claude() {
        assert_eq!(
            Engine::parse("codex"),
            Err(UnknownEngine("codex".to_string()))
        );
        assert!(Engine::parse("Claude").is_err(), "names are exact");
        assert!(Engine::parse("").is_err());
        let message = UnknownEngine("codex".to_string()).to_string();
        assert!(message.contains("`codex`"), "{message}");
    }

    /// The ledgers' column default is written as a literal in their DDL, so it
    /// is pinned to the name here.
    #[test]
    fn the_default_engine_is_the_column_default() {
        assert_eq!(Engine::default().as_str(), "claude");
        assert!(
            crate::session_schema::CREATE_SESSIONS_SQL
                .contains("engine            TEXT NOT NULL DEFAULT 'claude'")
        );
    }
}
