//! The engines a session can run on.
//!
//! A session is a line of segments, and the engine is a property of a
//! segment: a segment's `session_id` is the thread id on that segment's
//! engine, so a line that moved between engines is a line with segments on
//! each. There are two: Claude Code and OpenAI Codex.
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
    /// OpenAI Codex, run through tugcode over `codex app-server`.
    Codex,
}

impl Engine {
    /// Every engine this build knows.
    /// Claude is first: the first engine is the default one.
    pub const ALL: &'static [Engine] = &[Engine::Claude, Engine::Codex];

    /// The name stored in the ledgers and passed on the wire.
    pub fn as_str(self) -> &'static str {
        match self {
            Engine::Claude => "claude",
            Engine::Codex => "codex",
        }
    }

    /// What Tug calls the engine where a person reads its name. The deck's
    /// `ENGINES` holds the same words, pinned by `engine_lists_are_mirrored`.
    pub fn display_name(self) -> &'static str {
        match self {
            Engine::Claude => "Claude Code",
            Engine::Codex => "OpenAI Codex",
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

/// [`Engine::display_name`] for a stored name, or the name itself when this
/// build does not know the engine.
pub fn display_name_of(name: &str) -> &str {
    Engine::parse(name).map_or(name, |engine| engine.display_name())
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
            Engine::parse("gemini"),
            Err(UnknownEngine("gemini".to_string()))
        );
        assert!(Engine::parse("Claude").is_err(), "names are exact");
        assert!(Engine::parse("").is_err());
        let message = UnknownEngine("gemini".to_string()).to_string();
        assert!(message.contains("`gemini`"), "{message}");
    }

    /// The quoted string that follows `before` on a line of source.
    fn quoted_after<'a>(line: &'a str, before: &str) -> Option<&'a str> {
        let (_, rest) = line.split_once(&format!("{before}\""))?;
        rest.split_once('"').map(|(text, _)| text)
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

    /// The engine list is written four times — here, in tugcode's
    /// `ENGINE_NAMES`, in the deck's `ENGINES` and in the app's Session ▸ AI
    /// Engine menu — and this holds the three mirrors to `Engine::ALL`, names
    /// and order both, and the menu's titles to the deck's. The deck's first
    /// engine is its default, so the default is first here too.
    #[test]
    fn engine_lists_are_mirrored() {
        let repo = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .ancestors()
            .nth(3)
            .expect("repo root")
            .to_path_buf();
        let read = |file: &str| {
            let path = repo.join(file);
            std::fs::read_to_string(&path)
                .unwrap_or_else(|e| panic!("cannot read mirror {}: {e}", path.display()))
        };
        let names: Vec<&str> = Engine::ALL.iter().map(|engine| engine.as_str()).collect();
        assert_eq!(Engine::ALL.first(), Some(&Engine::default()));

        let quoted: Vec<String> = names.iter().map(|name| format!("\"{name}\"")).collect();
        let tugcode = format!(
            "export const ENGINE_NAMES = [{}] as const;",
            quoted.join(", ")
        );
        assert!(
            read("tugcode/src/spawn-config.ts").contains(&tugcode),
            "tugcode/src/spawn-config.ts has drifted from Engine::ALL — expected:\n  {tugcode}"
        );

        let deck = read("tugdeck/src/lib/engines.ts");
        let list = deck
            .split_once("export const ENGINES = [")
            .and_then(|(_, rest)| rest.split_once("] as const;"))
            .map(|(list, _)| list)
            .expect("tugdeck/src/lib/engines.ts declares ENGINES");
        let deck_names: Vec<&str> = list
            .lines()
            .filter_map(|line| line.split_once("name: \""))
            .filter_map(|(_, rest)| rest.split_once('"'))
            .map(|(name, _)| name)
            .collect();
        assert_eq!(
            deck_names, names,
            "tugdeck's ENGINES has drifted from Engine::ALL"
        );

        // The menu is drawn before the deck has pushed a title, and a row the
        // builder never made is one no push can add.
        let deck_rows: Vec<(&str, &str)> = list
            .lines()
            .filter_map(|line| Some((quoted_after(line, "name: ")?, line)))
            .filter_map(|(name, line)| Some((name, quoted_after(line, "displayName: ")?)))
            .collect();
        let menu = read("tugapp/Sources/MenuBarBuilder.swift");
        let own_rows: Vec<(&str, &str)> = Engine::ALL
            .iter()
            .map(|engine| (engine.as_str(), engine.display_name()))
            .collect();
        assert_eq!(
            deck_rows, own_rows,
            "tugdeck's engine names have drifted from Engine::display_name"
        );
        let menu_rows: Vec<(&str, &str)> = menu
            .split_once("static let sessionEngines: [(name: String, title: String)] = [\n")
            .and_then(|(_, rest)| rest.split_once("\n    ]\n"))
            .map(|(rows, _)| rows)
            .expect("tugapp/Sources/MenuBarBuilder.swift declares sessionEngines")
            .lines()
            .filter_map(|line| Some((quoted_after(line, "(")?, quoted_after(line, ", ")?)))
            .collect();
        assert_eq!(
            menu_rows, deck_rows,
            "the app's Session ▸ AI Engine rows have drifted from tugdeck's ENGINES"
        );
    }
}
