//! The guards that keep a new probe from shipping open.
//!
//! The Diagnostics switch only holds if every door is behind it, and a door is
//! easy to add without thinking of the switch. So these tests read tugcast's
//! own sources, the deck's and the shared manifest's, and fail on:
//!
//! - a `.route("…")` literal no row of [`ROUTES`] classifies, or a row naming a
//!   route that no longer exists, with the count pinned so a scan that reads
//!   nothing cannot pass;
//! - a scripting-vocabulary entry that names no action the deck registers or
//!   tugcast dispatches, with the count of nameable actions pinned so a new one
//!   is a decision about the vocabulary;
//! - an `eval` frame sent from anywhere but the gated `/api/eval` handler;
//! - a tool in tugcast's table missing from `tugproto/src/diagnostics-tools.ts`,
//!   or the other way round, or the two disagreeing on a kind or a default.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use crate::diagnostics::{
    DIAGNOSTICS_DOMAIN, ENABLED_KEY, SCRIPTING_VOCABULARY, TOOLS, ToolKind, tool_for_route,
};

/// Whether a route is gated by the switch or answers with it off.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Class {
    /// Behind the diagnostic gate; `tool_for_route` names its tool.
    Diagnostic,
    /// Product: the app needs it with the switch off.
    Product,
}

/// Every route tugcast serves, its class, and why.
const ROUTES: &[(&str, Class, &str)] = &[
    ("/api/eval", Class::Diagnostic, "runs code in a page"),
    (
        "/api/pages",
        Class::Diagnostic,
        "lists the connected pages; read by tugtool deck pages",
    ),
    (
        "/api/host/state",
        Class::Diagnostic,
        "the host's windows and launch state, for a stall reading",
    ),
    (
        "/api/changesets",
        Class::Diagnostic,
        "the change ledger's changesets, read by tugtool host changesets",
    ),
    (
        "/api/ink-census",
        Class::Diagnostic,
        "the ink census, with no product reader",
    ),
    (
        "/auth",
        Class::Product,
        "exchanges the launch token for the deck's session cookie",
    ),
    (
        "/ws",
        Class::Product,
        "the deck's own socket; admits only the session-cookie holder",
    ),
    (
        "/api/tell",
        Class::Product,
        "the scripting door, held to the vocabulary with the switch off",
    ),
    (
        "/api/ask",
        Class::Product,
        "tugtool's questions to the user, answered in the deck",
    ),
    (
        "/api/host",
        Class::Product,
        "the host's own calls into tugcast",
    ),
    (
        "/api/diagnostics",
        Class::Product,
        "reports the switch, so a refused caller can say where it is",
    ),
    (
        "/api/call-median",
        Class::Product,
        "a command head's median, for a block's time-left",
    ),
    (
        "/api/launch-health",
        Class::Product,
        "the launch's health, read by the update and launch surfaces",
    ),
    ("/api/chart/list", Class::Product, "the chart recipes"),
    (
        "/api/chart/forms",
        Class::Product,
        "the chart and diagram forms",
    ),
    (
        "/api/chart/report",
        Class::Product,
        "a chart ref set's report pages",
    ),
    (
        "/api/chart/{recipe}",
        Class::Product,
        "runs one chart recipe",
    ),
    ("/api/draft", Class::Product, "the landing draft"),
    ("/api/arc", Class::Product, "the arc verbs"),
    ("/api/session", Class::Product, "the session verbs"),
    (
        "/api/conversation",
        Class::Product,
        "an arc's or a sketch's conversation, for the Cycles & Arcs card",
    ),
    (
        "/api/conversation/left-out",
        Class::Product,
        "what a mark in that conversation stands for",
    ),
    (
        "/api/conversation/picture",
        Class::Product,
        "one picture of that conversation",
    ),
    (
        "/api/changes-write",
        Class::Product,
        "the change ledger's write path",
    ),
    (
        "/api/client-fault",
        Class::Product,
        "a page's fault, to the fault log",
    ),
    (
        "/api/workspace/acquire",
        Class::Product,
        "a page claims its workspace",
    ),
    (
        "/api/workspace/release",
        Class::Product,
        "a page releases its workspace",
    ),
    ("/api/permissions", Class::Product, "the permission rules"),
    (
        "/api/permissions/rule",
        Class::Product,
        "one permission rule",
    ),
    (
        "/api/fs/complete",
        Class::Product,
        "path completion in the composer",
    ),
    ("/api/fs/read", Class::Product, "reads a file for a card"),
    ("/api/fs/blob", Class::Product, "a file's bytes for a card"),
    ("/api/fs/bytes", Class::Product, "a file's bytes by range"),
    (
        "/api/fs/mkdir",
        Class::Product,
        "makes a directory the user asked for",
    ),
    (
        "/api/fs/project",
        Class::Product,
        "makes a project the user named",
    ),
    (
        "/api/fs/folder",
        Class::Product,
        "whether a folder is a project or holds them",
    ),
    (
        "/api/fs/project-folders",
        Class::Product,
        "folders projects may live in, to suggest",
    ),
    ("/api/fs/stat", Class::Product, "a path's metadata"),
    ("/api/help/{name}", Class::Product, "a help document"),
    ("/api/attachments", Class::Product, "a prompt's attachments"),
    (
        "/api/fs/attach",
        Class::Product,
        "attaches a file to a prompt",
    ),
    (
        "/api/fs/attach-base",
        Class::Product,
        "the attachment store's base",
    ),
    (
        "/api/fs/attach/migrate",
        Class::Product,
        "moves attachments between stores",
    ),
    (
        "/api/fs/write",
        Class::Product,
        "writes a file the user saved",
    ),
    (
        "/api/defaults/{domain}",
        Class::Product,
        "reads a settings domain",
    ),
    (
        "/api/defaults/{domain}/{key}",
        Class::Product,
        "a setting; the diagnostics domain is write-guarded",
    ),
    ("/api/jots", Class::Product, "the jots"),
    ("/api/prompt-history", Class::Product, "the prompt history"),
    (
        "/api/prompt-history/atom-path",
        Class::Product,
        "an atom's path in the prompt history",
    ),
];

/// The number of routes tugcast serves. A scan that read nothing would
/// otherwise pass with an empty table.
const ROUTE_COUNT: usize = 49;

/// The number of action names a tell can reach: the deck's registered
/// actions and tugcast's own. A new one is a decision about whether it joins
/// `SCRIPTING_VOCABULARY`; with no decision it is refused with the switch off,
/// which is the safe answer, and this count is where the decision is made.
///
/// At 225: `codex_version_result`, `openai_auth_result`,
/// `openai_models_result` and `engine_turn_retry_offer` are answers tugcast
/// sends the deck, as `claude_version_result` and `claude_auth_result` are,
/// and none joins the vocabulary.
///
/// At 226: `openai_sign_in_cancel` ends a waiting ChatGPT sign-in, a press
/// on the sign-in row as `openai_sign_in` is, and does not join it either.
///
/// At 227: `set-session-engine` moves the focused session onto another
/// engine, which respawns it, so like `configure-tug` it stays a diagnostic.
///
/// At 230: `openai_add_key`, `openai_remove_key` and `openai_choose_account`
/// change what a Codex session spends, which is a person's to do and never a
/// script's, so none joins the vocabulary.
///
/// At 231: `openai_account_result` is tugcast's answer to those three, and
/// does not join it either.
///
/// At 232: `open-cycles-card` raises a cycle in a full-size Cycles & Arcs
/// card. It is dispatched from inside the deck, as `open-commit`, `open-diff`
/// and `open-help` are, and stays out with them.
///
/// At 234: `check_gh` asks whether GitHub's `gh` is here and signed in, and
/// `gh_result` is tugcast's answer. Neither joins, as Codex's pair does not.
///
/// At 235: `bring-session-card` brings an arc's session forward, or to the
/// center in Bullseye, when the arc is opened in the sidebar. It is that
/// card's own act and stays out: a script raises a session with
/// `focus-session-card`.
///
/// At 236: `cycle_stop_brief` stops the session writing an entry's brief. It
/// ends somebody's work, and stays out as the other `cycle_*` writes do.
///
/// At 249: the six `spike_*` and seven `checklist_*` presses. Each answers,
/// drops or edits a record of the user's, and all stay out for that reason.
///
/// At 251: `check_glab` and `glab_result` are the setup wizard's question about
/// `glab` and its answer, and stay out as `check_gh` and `gh_result` do.
///
/// At 252: `write_work_summary` is a card asking for a line about its own
/// finished work. It spends a side model's turn and writes to the session's
/// ledger, so it stays out.
const NAMEABLE_ACTION_COUNT: usize = 252;

/// The deck's sources, which the vocabulary test walks whole. Each read out
/// of the crate is spelled as a climb from it, so the `rust` surface's input
/// guard (`tugtool-core/tests/rust_surface_reads.rs`) sees what these tests
/// read.
fn deck_src() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tugdeck/src")
}

/// The shared tool manifest.
fn manifest_path() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tugproto/src/diagnostics-tools.ts")
}

fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()))
}

/// The part of a Rust source before its test module.
fn production_part(text: &str) -> &str {
    let mut from = 0;
    while let Some(rel) = text[from..].find("#[cfg(test)]") {
        let at = from + rel;
        let after = &text[at + "#[cfg(test)]".len()..];
        let next = after
            .lines()
            .map(str::trim_start)
            .find(|l| !l.is_empty() && !l.starts_with("#["));
        if next.is_some_and(|l| l.starts_with("mod ") || l.starts_with("pub mod ")) {
            return &text[..at];
        }
        from = at + "#[cfg(test)]".len();
    }
    text
}

/// Every production source of tugcast, by path relative to `src/`.
fn tugcast_sources() -> Vec<(String, String)> {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut out = Vec::new();
    let mut stack = vec![src.clone()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).expect("read_dir") {
            let path = entry.expect("dir entry").path();
            if path.is_dir() {
                stack.push(path);
                continue;
            }
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            if !name.ends_with(".rs") || name.ends_with("tests.rs") {
                continue;
            }
            let text = read(&path);
            let rel = path
                .strip_prefix(&src)
                .unwrap()
                .to_string_lossy()
                .into_owned();
            out.push((rel, production_part(&text).to_owned()));
        }
    }
    out
}

/// The string literal opening `rest`, after whitespace.
fn leading_literal(rest: &str) -> Option<&str> {
    let rest = rest.trim_start().strip_prefix('"')?;
    Some(&rest[..rest.find('"')?])
}

fn served_routes() -> BTreeSet<String> {
    let mut routes = BTreeSet::new();
    for (_, text) in tugcast_sources() {
        for (at, _) in text.match_indices(".route(") {
            if let Some(path) = leading_literal(&text[at + ".route(".len()..]) {
                routes.insert(path.to_owned());
            }
        }
    }
    routes
}

#[test]
fn every_route_is_classified() {
    let served = served_routes();
    let table: BTreeMap<&str, Class> = ROUTES.iter().map(|(p, c, _)| (*p, *c)).collect();
    assert_eq!(table.len(), ROUTES.len(), "a route is classified twice");

    let unclassified: Vec<&str> = served
        .iter()
        .map(String::as_str)
        .filter(|p| !table.contains_key(p))
        .collect();
    let stale: Vec<&str> = table
        .keys()
        .copied()
        .filter(|p| !served.contains(*p))
        .collect();
    assert!(
        unclassified.is_empty() && stale.is_empty(),
        "route classification drift.\n  served, unclassified (add a ROUTES row with a class and a reason; a diagnostic route also goes under the gate): {unclassified:?}\n  classified, no longer served (remove the row): {stale:?}"
    );
    assert_eq!(
        served.len(),
        ROUTE_COUNT,
        "the route count moved: {served:?}"
    );

    for (path, class, reason) in ROUTES {
        assert!(!reason.is_empty(), "{path} has no reason");
        assert_eq!(
            tool_for_route(path).is_some(),
            *class == Class::Diagnostic,
            "{path} is classified {class:?} but the gate {} it",
            if tool_for_route(path).is_some() {
                "names a tool for"
            } else {
                "names no tool for"
            }
        );
    }
}

/// The deck's `TUG_ACTIONS` constants, by key.
fn tug_action_constants() -> BTreeMap<String, String> {
    let text = read(&deck_src().join("lib/action-vocabulary.ts"));
    let start = text
        .find("export const TUG_ACTIONS = {")
        .expect("TUG_ACTIONS");
    let body = &text[start..];
    let body = &body[..body
        .find("} as const")
        .expect("TUG_ACTIONS closes with `} as const`")];
    body.lines()
        .filter_map(|line| {
            let (key, rest) = line.trim().split_once(':')?;
            if key.is_empty() || !key.chars().all(|c| c.is_ascii_uppercase() || c == '_') {
                return None;
            }
            Some((key.to_owned(), leading_literal(rest)?.to_owned()))
        })
        .collect()
}

/// Every action the deck registers by a literal or a `TUG_ACTIONS` key.
fn deck_registered_actions() -> BTreeSet<String> {
    let constants = tug_action_constants();
    assert!(!constants.is_empty(), "no TUG_ACTIONS read");
    let mut actions = BTreeSet::new();
    let mut stack = vec![deck_src()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).expect("read_dir") {
            let path = entry.expect("dir entry").path();
            let name = path.file_name().unwrap().to_string_lossy().into_owned();
            if path.is_dir() {
                if name != "__tests__" && name != "node_modules" {
                    stack.push(path);
                }
                continue;
            }
            if !(name.ends_with(".ts") || name.ends_with(".tsx")) || name.contains(".test.") {
                continue;
            }
            let text = read(&path);
            for (at, _) in text.match_indices("registerAction(") {
                let rest = &text[at + "registerAction(".len()..];
                if let Some(literal) = leading_literal(rest) {
                    actions.insert(literal.to_owned());
                } else if let Some(key) = rest.trim_start().strip_prefix("TUG_ACTIONS.") {
                    let key: String = key
                        .chars()
                        .take_while(|c| c.is_ascii_uppercase() || *c == '_')
                        .collect();
                    if let Some(value) = constants.get(&key) {
                        actions.insert(value.clone());
                    }
                }
            }
        }
    }
    actions
}

#[test]
fn the_scripting_vocabulary_names_real_actions() {
    let deck = deck_registered_actions();
    let tugcast: BTreeSet<String> = tugcast_core::ControlAction::ALL
        .iter()
        .map(|a| a.as_str().to_owned())
        .collect();
    let nameable: BTreeSet<&String> = deck.iter().chain(tugcast.iter()).collect();

    let unknown: Vec<&str> = SCRIPTING_VOCABULARY
        .iter()
        .copied()
        .filter(|a| !nameable.iter().any(|n| n.as_str() == *a))
        .collect();
    assert!(
        unknown.is_empty(),
        "SCRIPTING_VOCABULARY names actions nobody answers (a typo or a removed action): {unknown:?}"
    );
    let unique: BTreeSet<&str> = SCRIPTING_VOCABULARY.iter().copied().collect();
    assert_eq!(
        unique.len(),
        SCRIPTING_VOCABULARY.len(),
        "a vocabulary entry is listed twice"
    );
    assert!(
        !SCRIPTING_VOCABULARY.contains(&crate::diagnostics::EVAL_ACTION),
        "eval is never a scripting action"
    );
    assert_eq!(
        nameable.len(),
        NAMEABLE_ACTION_COUNT,
        "the actions a tell can name changed; decide whether each new one belongs in SCRIPTING_VOCABULARY, then move the count. Nameable: {nameable:?}"
    );
}

#[test]
fn only_the_gated_handler_sends_an_eval_frame() {
    let mut sends = Vec::new();
    for (path, text) in tugcast_sources() {
        for (n, line) in text.lines().enumerate() {
            let code = line.split("//").next().unwrap_or("");
            if code.contains("\"eval\"") && !code.contains("const EVAL_ACTION") {
                panic!(
                    "{path}:{}: the eval action is spelled as a literal; use EVAL_ACTION",
                    n + 1
                );
            }
            if code.contains("EVAL_ACTION")
                && !code.contains("== crate::diagnostics::EVAL_ACTION")
                && !code.contains("== EVAL_ACTION")
                && !code.contains("const EVAL_ACTION")
            {
                sends.push(format!("{path}:{}", n + 1));
            }
        }
    }
    assert_eq!(
        sends.len(),
        1,
        "an eval frame is built in more than one place: {sends:?}"
    );
    assert!(
        sends[0].starts_with("server.rs:"),
        "the eval sender left server.rs: {sends:?}"
    );
    let server = read(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src/server.rs"));
    let line: usize = sends[0]["server.rs:".len()..].parse().unwrap();
    let handler = server
        .find("async fn eval_handler")
        .map(|at| server[..at].lines().count())
        .expect("eval_handler");
    let after = server
        .lines()
        .skip(handler)
        .position(|l| l.starts_with('}'))
        .unwrap()
        + handler;
    assert!(
        line > handler && line <= after + 1,
        "the eval frame is built at server.rs:{line}, outside eval_handler (lines {handler}..{after})"
    );
}

/// The manifest's tools: id, kind and default, in order.
fn manifest_tools() -> Vec<(String, String, bool)> {
    let text = read(&manifest_path());
    let start = text
        .find("export const DIAGNOSTIC_TOOLS")
        .expect("diagnostics-tools.ts declares DIAGNOSTIC_TOOLS");
    let body = &text[start..];
    let mut tools = Vec::new();
    let (mut id, mut kind) = (None, None);
    for line in body.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("id:") {
            id = leading_literal(rest).map(str::to_owned);
        } else if let Some(rest) = line.strip_prefix("kind:") {
            kind = leading_literal(rest).map(str::to_owned);
        } else if let Some(rest) = line.strip_prefix("defaultOn:") {
            let on = rest.trim().trim_end_matches(',') == "true";
            tools.push((
                id.take().expect("an entry's id comes before its default"),
                kind.take()
                    .expect("an entry's kind comes before its default"),
                on,
            ));
        } else if line.starts_with("];") {
            break;
        }
    }
    tools
}

/// A literal `export const <name> = "<value>";` in the manifest.
fn manifest_const(name: &str) -> String {
    let text = read(&manifest_path());
    let marker = format!("export const {name} = ");
    let at = text
        .find(&marker)
        .unwrap_or_else(|| panic!("manifest declares {name}"));
    leading_literal(&text[at + marker.len()..])
        .expect("a string")
        .to_owned()
}

#[test]
fn the_tool_manifest_matches_tugcast() {
    assert_eq!(manifest_const("DIAGNOSTICS_DOMAIN"), DIAGNOSTICS_DOMAIN);
    assert_eq!(manifest_const("DIAGNOSTICS_ENABLED_KEY"), ENABLED_KEY);

    let manifest = manifest_tools();
    let tugcast: Vec<(String, String, bool)> = TOOLS
        .iter()
        .map(|t| {
            let kind = match t.kind {
                ToolKind::Switch => "switch",
                ToolKind::State => "state",
                ToolKind::Button => "button",
            };
            (
                t.id.to_owned(),
                kind.to_owned(),
                t.kind == ToolKind::Switch && t.default_on,
            )
        })
        .collect();
    assert_eq!(
        manifest, tugcast,
        "tugproto/src/diagnostics-tools.ts and tugcast's TOOLS disagree; a tool needs both a row and a gate, with one kind and one default"
    );
}
