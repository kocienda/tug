//! Reading a statement out of an answer: the `tugarcs` fence, the arc
//! command lines of top-level prose, and the checks every reader shares.
//! The fixture the TypeScript twin runs is read by this module's tests.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use tugcore::instance::Paths;

use crate::cycle::{
    CycleEntry, EntryState, arc_log_text, brief_holder, cycles, entry_states, held_elsewhere,
    is_carried, normal_brief,
};
use crate::error::ArcError;
use crate::log::validate_arc_name;
use crate::ops::main_repo_root;
use crate::work_log::By;

/// The fence language a statement is written under.
pub const FENCE_LANG: &str = "tugarcs";

/// The most arcs a statement holds; arcs past it are left out.
pub const MAX_ARCS: usize = 40;

/// The longest label a statement's arc should carry, in characters.
pub const MAX_LABEL: usize = 60;

/// Where a statement was read from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// A `tugarcs` fence.
    Fence,
    /// Whole command lines of the answer's prose.
    Prose,
}

/// One arc of a statement.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StatedArc {
    /// The arc's name.
    pub name: String,
    /// The brief's path, relative to the project root, or absolute for a
    /// brief in another project.
    pub brief: String,
    /// A short label for the arc's entry; absent, the brief's title heads it.
    #[serde(default)]
    pub label: Option<String>,
    /// The arcs this one waits on. `None` waits on the arc before it in the
    /// statement; an empty list waits on nothing.
    #[serde(default)]
    pub after: Option<Vec<String>>,
}

/// A session's declared run of arcs, in the order they are meant to run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Statement {
    pub arcs: Vec<StatedArc>,
    pub source: Source,
}

/// Parse a `tugarcs` fence's body.
///
/// The error is `<path>: <reason>`, the path naming the field at fault
/// (`$` for the whole spec, `arcs[2].name` for one field). Everything the
/// spec can be repaired from is repaired, and each repair is one warning.
pub fn parse_fence(body: &str) -> Result<(Statement, Vec<String>), String> {
    let (arcs, mut warnings) = parse_spec(body)?;
    let (arcs, vetted) = vet(arcs)?;
    warnings.extend(vetted);
    Ok((
        Statement {
            arcs,
            source: Source::Fence,
        },
        warnings,
    ))
}

/// A fence body's arcs as its spec gives them, before [`vet`].
fn parse_spec(body: &str) -> Result<(Vec<StatedArc>, Vec<String>), String> {
    let value: Value = serde_json::from_str(body).map_err(|e| format!("$: not JSON: {e}"))?;
    let Value::Object(root) = value else {
        return Err("$: not an object".into());
    };
    let mut warnings = Vec::new();
    match root.get("tugarcs") {
        None => return Err("tugarcs: missing".into()),
        // The number one in any spelling, `1.0` included, as JSON reads it.
        Some(v) if v.is_number() && v.as_f64() == Some(1.0) => {}
        Some(_) => return Err("tugarcs: must be 1".into()),
    }
    let arcs = match root.get("arcs") {
        None => return Err("arcs: missing".into()),
        Some(Value::Array(a)) => a,
        Some(_) => return Err("arcs: not an array".into()),
    };
    if arcs.is_empty() {
        return Err("arcs: empty".into());
    }
    for key in root.keys() {
        if key != "tugarcs" && key != "arcs" {
            warnings.push(format!("{key}: unknown key, ignored"));
        }
    }

    // Every arc is checked for drawability before any is repaired, so a
    // spec with an undrawable arc past the fortieth is still refused.
    for (i, arc) in arcs.iter().enumerate() {
        let Value::Object(obj) = arc else {
            return Err(format!("arcs[{i}]: not an object"));
        };
        for field in ["name", "brief"] {
            match obj.get(field) {
                None => return Err(format!("arcs[{i}].{field}: missing")),
                Some(Value::String(_)) => {}
                Some(_) => return Err(format!("arcs[{i}].{field}: not a string")),
            }
        }
    }
    if arcs.len() > MAX_ARCS {
        warnings.push(format!(
            "arcs: {} arcs, only the first {MAX_ARCS} are read",
            arcs.len()
        ));
    }

    let mut out: Vec<StatedArc> = Vec::new();
    let mut seen = BTreeSet::new();
    for (i, arc) in arcs.iter().take(MAX_ARCS).enumerate() {
        let obj = arc.as_object().expect("checked above");
        let name = obj["name"].as_str().expect("checked above").to_string();
        let brief = obj["brief"].as_str().expect("checked above").to_string();
        for key in obj.keys() {
            if !matches!(key.as_str(), "name" | "brief" | "label" | "after") {
                warnings.push(format!("arcs[{i}].{key}: unknown key, ignored"));
            }
        }
        if !seen.insert(name.clone()) {
            warnings.push(format!("arcs[{i}].name: {name} is given twice, left out"));
            continue;
        }
        let label = match obj.get("label") {
            None | Some(Value::Null) => None,
            Some(Value::String(s)) => {
                if s.chars().count() > MAX_LABEL {
                    warnings.push(format!(
                        "arcs[{i}].label: longer than {MAX_LABEL} characters"
                    ));
                }
                Some(s.clone())
            }
            Some(_) => {
                warnings.push(format!("arcs[{i}].label: not a string, left out"));
                None
            }
        };
        let after = match obj.get("after") {
            None | Some(Value::Null) => None,
            Some(Value::Array(items)) => {
                let mut names = Vec::new();
                for (j, item) in items.iter().enumerate() {
                    match item.as_str() {
                        None => {
                            warnings.push(format!("arcs[{i}].after[{j}]: not a string, left out"))
                        }
                        Some(n) if n == name => warnings.push(format!(
                            "arcs[{i}].after[{j}]: {name} waits on itself, left out"
                        )),
                        Some(n) if names.iter().any(|m| m == n) => warnings.push(format!(
                            "arcs[{i}].after[{j}]: {n} is given twice, left out"
                        )),
                        Some(n) => names.push(n.to_string()),
                    }
                }
                Some(names)
            }
            Some(_) => {
                warnings.push(format!("arcs[{i}].after: not an array, left out"));
                None
            }
        };
        out.push(StatedArc {
            name,
            brief,
            label,
            after,
        });
    }
    Ok((out, warnings))
}

/// Whether a brief path climbs through a `..` part, so the file it names
/// depends on where it is read from. A brief in another project is named by
/// its absolute path instead.
fn climbs(brief: &str) -> bool {
    brief.split('/').any(|part| part == "..")
}

/// Why no arc can be queued on the brief at `path`, when none can: it is in
/// no project's checkout, or it is not on disk.
pub(super) fn unplaceable(repo: &Path, path: &str) -> Option<String> {
    match crate::brief::placeable(repo, path) {
        Err(ArcError::Refused(why)) => Some(why),
        Err(e) => Some(e.to_string()),
        Ok(path) => {
            (!main_repo_root(repo).join(&path).is_file()).then(|| format!("no brief at {path}"))
        }
    }
}

/// What a statement keeps of its arcs: the one rule the check, the reader and
/// the deck's parser all run, so the check passes exactly what the reader
/// accepts.
///
/// Each brief path is put in the one spelling entries compare in, and an arc
/// whose brief is empty or climbs through `..` is left out with a warning.
/// An absolute path is kept: whether it is in a project's checkout is the
/// disk's to say ([`check`]).
/// An `after` naming no arc of the statement may name one already on the
/// cycle, which only the apply can say, so it is kept and warned of. Two
/// arcs naming one brief refuse the statement whole, since every arc has a
/// brief of its own. Waits that close a loop among the statement's own arcs
/// refuse it whole too, since no order can satisfy them.
pub fn vet(arcs: Vec<StatedArc>) -> Result<(Vec<StatedArc>, Vec<String>), String> {
    let mut warnings = Vec::new();
    let mut kept: Vec<(usize, StatedArc)> = Vec::new();
    for (i, mut arc) in arcs.into_iter().enumerate() {
        arc.brief = normal_brief(&arc.brief).to_string();
        if arc.brief.is_empty() {
            warnings.push(format!("arcs[{i}].brief: empty, left out"));
            continue;
        }
        if climbs(&arc.brief) {
            warnings.push(format!(
                "arcs[{i}].brief: {} climbs through `..`, left out: name a brief in another project by its absolute path",
                arc.brief
            ));
            continue;
        }
        kept.push((i, arc));
    }
    let names: BTreeSet<&str> = kept.iter().map(|(_, a)| a.name.as_str()).collect();
    for (i, arc) in &kept {
        for n in arc.after.iter().flatten() {
            // A record outside the cycle is not an arc of any list: the
            // disk check ([`check`]) says whether it is there.
            if !names.contains(n.as_str()) && !crate::waits::names_a_record(n) {
                warnings.push(format!(
                    "arcs[{i}].after: {n} is not in this statement, so it must already be on the cycle"
                ));
            }
        }
    }
    for (k, (j, arc)) in kept.iter().enumerate() {
        if let Some((_, first)) = kept[..k].iter().find(|(_, a)| a.brief == arc.brief) {
            return Err(format!(
                "arcs[{j}].brief: {} is also the brief of {}; every arc needs a brief of its own",
                arc.brief, first.name
            ));
        }
    }
    if let Some(at) = statement_loop(&kept) {
        let (i, arc) = &kept[at];
        return Err(format!(
            "arcs[{i}].after: the waits close a loop through {}",
            arc.name
        ));
    }
    Ok((kept.into_iter().map(|(_, a)| a).collect(), warnings))
}

/// Whether `statement` puts a second arc on a brief another arc holds: the
/// half of the one-brief rule that needs this checkout's cycles and arc log.
/// Read-only, and it mints no brief record.
///
/// Each arc's brief is asked who holds it ([`brief_holder`]), on every
/// project's cycles ([`held_elsewhere`]), and the first held one refuses the
/// statement whole. Two arcs whose briefs
/// are spelled differently but are one brief refuse it too. A brief with no
/// record is new, so nothing holds it. It passes over what the apply would add no arc
/// for: an arc already carried by an open or joined arc, and one already
/// queued under its name on the same brief, are no new arc, and a
/// fence releases the entries it replaces, those its own session queued
/// that are not yet opened and that it no longer names, since a fence is the
/// whole of what remains. A prose statement only adds, and releases nothing.
pub fn held(paths: &Paths, repo: &Path, statement: &Statement, by: &By) -> Result<(), String> {
    let records = cycles(paths, repo);
    let log = arc_log_text(paths, repo);
    let names: BTreeSet<&str> = statement.arcs.iter().map(|a| a.name.as_str()).collect();
    let fence = statement.source == Source::Fence;
    let released = |_: &crate::cycle::CycleRecord, e: &CycleEntry, state: EntryState| {
        fence
            && matches!(state, EntryState::Ready | EntryState::Waiting)
            && e.stated_by.as_ref().is_some_and(|s| by.is_own(&s.session))
            && e.arc_name.as_deref().is_some_and(|n| !names.contains(n))
    };
    let mut seen: BTreeMap<String, &str> = BTreeMap::new();
    for (i, arc) in statement.arcs.iter().enumerate() {
        let carried = records.iter().flat_map(|r| &r.entries).any(|e| {
            let named = e.arc_name.as_deref() == Some(arc.name.as_str())
                || e.arc.as_ref().is_some_and(|l| l.name == arc.name)
                || e.listed_as.as_deref() == Some(arc.name.as_str());
            named && is_carried(&log, e)
        });
        if carried {
            continue;
        }
        let recorded = crate::brief::resolve_anywhere(paths, repo, &arc.brief);
        if let Some(why) = recorded
            .as_ref()
            .and_then(|b| crate::spike_brief::refusal(paths, repo, b))
        {
            return Err(format!("arcs[{i}].brief: {why}"));
        }
        // A brief with no record yet is known by where it is.
        let Some(key) = recorded.as_ref().map(|b| b.id.clone()).or_else(|| {
            let new = crate::brief::foresee(paths, repo, &arc.brief, by).ok()?;
            Some(format!("{}/{}", new.project_dir, new.path))
        }) else {
            continue;
        };
        if let Some(first) = seen.get(&key) {
            return Err(format!(
                "arcs[{i}].brief: {} is also the brief of {first}; every arc needs a brief of its own",
                arc.brief
            ));
        }
        seen.insert(key, arc.name.as_str());
        let Some(brief) = recorded else {
            continue;
        };
        // An arc already queued under its name on this brief is restated,
        // not added: the apply names its entry again and adds no arc.
        let restated = records.iter().any(|r| {
            let states: BTreeMap<u32, EntryState> = entry_states(&log, r).into_iter().collect();
            r.entries.iter().any(|e| {
                e.arc_name.as_deref() == Some(arc.name.as_str())
                    && e.brief_id == brief.id
                    && states.get(&e.n).is_some_and(|s| !s.is_settled())
            })
        });
        if restated {
            continue;
        }
        let id = Some(brief.id.as_str());
        let holder = brief_holder(&log, &records, id, &arc.brief, &arc.name, &released)
            .or_else(|| held_elsewhere(paths, repo, &brief.id, &arc.name));
        if let Some(holder) = holder {
            return Err(format!(
                "arcs[{i}].brief: {} already carries arc {}; write a brief of its own for {}",
                arc.brief, holder.arc, arc.name
            ));
        }
    }
    Ok(())
}

/// The index of an arc on a loop through the statement's own waits: each arc
/// waits on its `after` names, or on the arc before it when it gives none.
fn statement_loop(arcs: &[(usize, StatedArc)]) -> Option<usize> {
    let index: BTreeMap<&str, usize> = arcs
        .iter()
        .enumerate()
        .map(|(k, (_, a))| (a.name.as_str(), k))
        .collect();
    let deps: Vec<Vec<usize>> = arcs
        .iter()
        .enumerate()
        .map(|(k, (_, a))| match &a.after {
            Some(after) => after
                .iter()
                .filter_map(|n| index.get(n.as_str()).copied())
                .collect(),
            None if k > 0 => vec![k - 1],
            None => Vec::new(),
        })
        .collect();
    // 0 unvisited, 1 on the current path, 2 finished.
    fn visit(k: usize, deps: &[Vec<usize>], mark: &mut [u8]) -> Option<usize> {
        match mark[k] {
            1 => return Some(k),
            2 => return None,
            _ => {}
        }
        mark[k] = 1;
        for &d in &deps[k] {
            if let Some(at) = visit(d, deps, mark) {
                return Some(at);
            }
        }
        mark[k] = 2;
        None
    }
    let mut mark = vec![0u8; arcs.len()];
    (0..arcs.len()).find_map(|k| visit(k, &deps, &mut mark))
}

/// A fenced code block found in an answer: its info string's first word, its
/// body with its container's indent and blockquote markers taken off,
/// and whether it sits in a blockquote.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Block {
    lang: String,
    body: String,
    quoted: bool,
}

/// An opening or closing fence line.
#[derive(Debug, Clone, Copy)]
struct Fence<'a> {
    ch: char,
    run: usize,
    /// What follows the run.
    info: &'a str,
    /// How many blockquote markers lead the line.
    quote: usize,
    /// The columns of indent before the run, inside the blockquote: a list
    /// item's container indent, or a top-level fence's up to three.
    indent: usize,
}

/// `line` past its blockquote markers, and how many there were.
fn unquote(line: &str) -> (usize, &str) {
    let mut depth = 0;
    let mut rest = line;
    while let Some(after) = rest.trim_start_matches([' ', '\t']).strip_prefix('>') {
        depth += 1;
        rest = after.strip_prefix(' ').unwrap_or(after);
    }
    (depth, rest)
}

/// The columns of whitespace `text` opens with, a tab reaching the next stop
/// of four.
fn indent_width(text: &str) -> usize {
    let mut width = 0;
    for c in text.chars() {
        match c {
            ' ' => width += 1,
            '\t' => width += 4 - width % 4,
            _ => break,
        }
    }
    width
}

/// The fence `line` opens or closes, at any container indent and inside any
/// blockquote.
fn fence_line(line: &str) -> Option<Fence<'_>> {
    let (quote, rest) = unquote(line);
    let indent = indent_width(rest);
    let run_text = rest.trim_start_matches([' ', '\t']);
    let ch = run_text.chars().next()?;
    if ch != '`' && ch != '~' {
        return None;
    }
    let run = run_text.len() - run_text.trim_start_matches(ch).len();
    if run < 3 {
        return None;
    }
    Some(Fence {
        ch,
        run,
        info: &run_text[run..],
        quote,
        indent,
    })
}

/// A body line with the opening fence's blockquote markers and up to its
/// container indent taken off.
fn body_line(line: &str, open: &Fence<'_>) -> String {
    let mut rest = line;
    for _ in 0..open.quote {
        match rest.trim_start_matches([' ', '\t']).strip_prefix('>') {
            Some(after) => rest = after.strip_prefix(' ').unwrap_or(after),
            None => break,
        }
    }
    let mut cut = 0;
    for (i, c) in rest.char_indices() {
        if c != ' ' || cut >= open.indent {
            break;
        }
        cut = i + 1;
    }
    rest[cut..].to_string()
}

/// What an answer holds: every closed fenced code block in order, and for
/// each line whether it is code. A line inside a block is code, and so is
/// every line from an unclosed fence to the end, since nothing after it is
/// read as the model speaking.
fn scan(text: &str) -> (Vec<Block>, Vec<bool>) {
    let lines: Vec<&str> = text.lines().collect();
    let mut code = vec![false; lines.len()];
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let Some(open) = fence_line(lines[i]) else {
            i += 1;
            continue;
        };
        if open.ch == '`' && open.info.contains('`') {
            i += 1;
            continue;
        }
        let close = (i + 1..lines.len()).find(|&j| {
            fence_line(lines[j]).is_some_and(|f| {
                f.ch == open.ch
                    && f.run >= open.run
                    && f.info.trim().is_empty()
                    && f.quote == open.quote
            })
        });
        let Some(close) = close else {
            code[i..].iter_mut().for_each(|c| *c = true);
            break;
        };
        code[i..=close].iter_mut().for_each(|c| *c = true);
        out.push(Block {
            lang: open
                .info
                .split_whitespace()
                .next()
                .unwrap_or("")
                .to_string(),
            body: lines[i + 1..close]
                .iter()
                .map(|l| body_line(l, &open))
                .collect::<Vec<_>>()
                .join("\n"),
            quoted: open.quote > 0,
        });
        i = close + 1;
    }
    (out, code)
}

/// Whether a line outside every block is top-level prose: not in a
/// blockquote, and not indented as code is. A line indented four columns or
/// more is code unless it is a nested list item.
fn top_level(line: &str) -> bool {
    if unquote(line).0 > 0 {
        return false;
    }
    let rest = line.trim_start_matches([' ', '\t']);
    indent_width(line) < 4 || strip_list_marker(rest).len() != rest.len()
}

/// The arc command a line is, by the prose line rule: leading whitespace and
/// one list marker removed, then one pair of backticks around the whole
/// remainder, what is left must be exactly `/arc <name> @<path>`, the path
/// optionally in backticks of its own.
fn command_line(line: &str) -> Option<(String, String)> {
    let rest = strip_list_marker(line.trim_start());
    let mut rest = rest.trim_end();
    if rest.len() >= 2 && rest.starts_with('`') && rest.ends_with('`') {
        rest = &rest[1..rest.len() - 1];
    }
    let tokens: Vec<&str> = rest.split_whitespace().collect();
    let [cmd, name, path] = tokens.as_slice() else {
        return None;
    };
    if *cmd != "/arc" || validate_arc_name(name).is_err() {
        return None;
    }
    let path = path
        .strip_prefix('`')
        .and_then(|p| p.strip_suffix('`'))
        .unwrap_or(path);
    let path = path.strip_prefix('@')?;
    if path.is_empty() || path.contains('`') {
        return None;
    }
    Some((name.to_string(), path.to_string()))
}

/// `rest` past one list marker and the spaces after it, or `rest` itself.
fn strip_list_marker(rest: &str) -> &str {
    let marker_end = if rest.starts_with(['-', '*', '+']) {
        Some(1)
    } else {
        let digits = rest.len() - rest.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        (digits > 0 && rest[digits..].starts_with(['.', ')'])).then_some(digits + 1)
    };
    match marker_end {
        Some(end) if rest[end..].starts_with(' ') => rest[end..].trim_start_matches(' '),
        _ => rest,
    }
}

/// The spec a check was handed: the body of the fenced block `text` opens
/// with, when it is one whole fence, else `text` itself.
pub fn spec_text(text: &str) -> String {
    let trimmed = text.trim();
    if fence_line(trimmed.lines().next().unwrap_or("")).is_some()
        && let Some(block) = scan(trimmed).0.into_iter().next()
    {
        return block.body;
    }
    text.to_string()
}

/// The statement an answer makes: every `tugarcs` fence that parses, read in
/// order as one list, the second continuing the first; else its top-level
/// command lines in order; else none.
///
/// A fence that does not parse is skipped, and a fence inside a blockquote is
/// a quotation, never a statement. When any fence parsed, no prose line is
/// read. A command line counts only as top-level prose: never inside a code
/// block, a blockquote, or anything after an unclosed fence. Either way the
/// arcs are held to [`vet`], and a list it refuses is no statement.
pub fn read_answer(text: &str) -> Option<(Statement, Vec<String>)> {
    let (found, code) = scan(text);
    let mut arcs: Vec<StatedArc> = Vec::new();
    let mut warnings = Vec::new();
    let fences: Vec<(Statement, Vec<String>)> = found
        .iter()
        .filter(|b| !b.quoted && b.lang.eq_ignore_ascii_case(FENCE_LANG))
        .filter_map(|b| parse_fence(&b.body).ok())
        .collect();
    let source = if fences.is_empty() {
        for (i, line) in text.lines().enumerate() {
            if code[i] || !top_level(line) {
                continue;
            }
            if let Some((name, brief)) = command_line(line) {
                arcs.push(StatedArc {
                    name,
                    brief,
                    label: None,
                    after: None,
                });
            }
        }
        Source::Prose
    } else {
        for (statement, w) in fences {
            warnings.extend(w);
            arcs.extend(statement.arcs);
        }
        Source::Fence
    };
    let mut seen = BTreeSet::new();
    arcs.retain(|a| {
        let first = seen.insert(a.name.clone());
        if !first {
            warnings.push(format!("{} is given twice, left out", a.name));
        }
        first
    });
    if arcs.len() > MAX_ARCS {
        warnings.push(format!(
            "{} arcs, only the first {MAX_ARCS} are read",
            arcs.len()
        ));
        arcs.truncate(MAX_ARCS);
    }
    if arcs.is_empty() {
        return None;
    }
    let (arcs, vetted) = vet(arcs).ok()?;
    for w in vetted {
        if !warnings.contains(&w) {
            warnings.push(w);
        }
    }
    (!arcs.is_empty()).then_some((Statement { arcs, source }, warnings))
}

/// Whether an answer opens a `tugarcs` fence outside a blockquote, closed or
/// not, parsed or not: the answer meant to state a run, whatever
/// [`read_answer`] made of it.
pub fn holds_fence(text: &str) -> bool {
    text.lines().filter_map(fence_line).any(|f| {
        f.quote == 0
            && f.info
                .split_whitespace()
                .next()
                .is_some_and(|lang| lang.eq_ignore_ascii_case(FENCE_LANG))
    })
}

/// What the disk says about a statement: a warning for each arc whose name
/// is not a valid arc name, each whose brief is not a file in this project
/// or another, and each `after` naming a record that is not there.
pub fn check(paths: &Paths, repo: &Path, statement: &Statement) -> Vec<String> {
    let mut warnings = Vec::new();
    for arc in &statement.arcs {
        if let Err(e) = validate_arc_name(&arc.name) {
            warnings.push(format!("{}: not a valid arc name: {e}", arc.name));
        }
        if let Some(why) = unplaceable(repo, &arc.brief) {
            warnings.push(format!("{}: {why}", arc.name));
        }
        // An `after` may name a brief, another cycle's entry or a sketch
        // ([`crate::waits`]); one that names nothing is left out.
        for name in arc.after.iter().flatten() {
            if crate::waits::names_a_record(name) {
                if let Err(e) = crate::waits::resolve(paths, repo, "", name) {
                    warnings.push(format!("{}: after {name}: {e}", arc.name));
                }
            }
        }
    }
    warnings
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    fn arc(name: &str, brief: &str) -> StatedArc {
        StatedArc {
            name: name.into(),
            brief: brief.into(),
            label: None,
            after: None,
        }
    }

    #[test]
    fn every_fixture_case_parses_as_recorded() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../tugdeck/src/lib/__tests__/fixtures/arc-statements.json");
        let text = fs::read_to_string(&path).unwrap();
        let cases: Vec<Value> = serde_json::from_str(&text).unwrap();
        assert!(cases.len() >= 20, "the fixture covers every rule");
        for case in cases {
            let name = case["name"].as_str().unwrap();
            // A whole-answer case holds the reader's fence and line rules to
            // the fixture as well: what statement the answer makes, if any.
            if let Some(answer) = case.get("answer") {
                let read = read_answer(answer.as_str().unwrap());
                let want: Option<Source> = serde_json::from_value(case["source"].clone()).unwrap();
                assert_eq!(read.as_ref().map(|(s, _)| s.source), want, "{name}");
                if let Some((statement, _)) = read {
                    let arcs: Vec<StatedArc> =
                        serde_json::from_value(case["arcs"].clone()).unwrap();
                    assert_eq!(statement.arcs, arcs, "{name}");
                }
                continue;
            }
            let spec = case["spec"].as_str().unwrap();
            let result = parse_fence(spec);
            if let Some(error) = case.get("error") {
                let err = result.expect_err(name);
                let path = err.split(": ").next().unwrap();
                assert_eq!(path, error.as_str().unwrap(), "{name}: {err}");
                continue;
            }
            let (statement, warnings) = result.unwrap_or_else(|e| panic!("{name}: {e}"));
            let want: Vec<StatedArc> = serde_json::from_value(case["arcs"].clone()).unwrap();
            assert_eq!(statement.arcs, want, "{name}");
            assert_eq!(statement.source, Source::Fence);
            assert_eq!(
                warnings.len() as u64,
                case["warnings"].as_u64().unwrap(),
                "{name}: {warnings:?}"
            );
        }
    }

    #[test]
    fn the_liven_line_shapes_are_read() {
        let text = "Here is the run:\n\n\
            1. `/arc liven-tooled-ground @briefs/liven-tooled-one-look-brief.md`\n\
            2. /arc liven-cast-beasts @briefs/liven-cast-animals-brief.md\n\
            /arc cast-files `@briefs/x.md`\n";
        let (statement, warnings) = read_answer(text).unwrap();
        assert!(warnings.is_empty());
        assert_eq!(statement.source, Source::Prose);
        assert_eq!(
            statement.arcs,
            vec![
                arc(
                    "liven-tooled-ground",
                    "briefs/liven-tooled-one-look-brief.md"
                ),
                arc("liven-cast-beasts", "briefs/liven-cast-animals-brief.md"),
                arc("cast-files", "briefs/x.md"),
            ]
        );
    }

    #[test]
    fn a_command_line_counts_only_as_top_level_prose() {
        for text in [
            // A blockquote: a quotation of an old list, not the model speaking.
            "> `/arc one-door @briefs/one-door-brief.md`\n",
            "> - /arc one-door @briefs/one-door-brief.md\n",
            // A fence nested under a list item, indented past three columns.
            "1. the run:\n\n    ```\n    /arc one @briefs/a.md\n    ```\n",
            // A fence inside a blockquote.
            "> ```\n> /arc one @briefs/a.md\n> ```\n",
            // An indented code block.
            "Like so:\n\n    /arc one @briefs/a.md\n",
            // Text after an unclosed fence.
            "```\nlisting\n\n/arc one @briefs/a.md\n",
        ] {
            assert_eq!(read_answer(text), None, "{text}");
        }
        // A nested list item is still prose.
        let (statement, _) = read_answer("- the run:\n    - /arc one @briefs/a.md\n").unwrap();
        assert_eq!(statement.arcs, vec![arc("one", "briefs/a.md")]);
    }

    #[test]
    fn a_fence_in_a_list_item_is_read_and_one_in_a_blockquote_is_not() {
        let spec = "{\"tugarcs\": 1, \"arcs\": [{\"name\": \"one\", \"brief\": \"briefs/a.md\"}]}";
        let listed = format!("1. The run:\n\n   ```tugarcs\n   {spec}\n   ```\n");
        let (statement, _) = read_answer(&listed).unwrap();
        assert_eq!(statement.source, Source::Fence);
        assert_eq!(statement.arcs, vec![arc("one", "briefs/a.md")]);
        let quoted = format!("> ```tugarcs\n> {spec}\n> ```\n");
        assert_eq!(read_answer(&quoted), None, "a quoted fence is a quotation");
    }

    #[test]
    fn the_reader_and_the_check_keep_the_same_arcs() {
        // `1.0` is the number one, as both parsers read JSON.
        let (s, _) = parse_fence(
            "{\"tugarcs\": 1.0, \"arcs\": [{\"name\": \"one\", \"brief\": \"./briefs/a.md\"}]}",
        )
        .unwrap();
        assert_eq!(
            s.arcs,
            vec![arc("one", "briefs/a.md")],
            "the path is normalized"
        );
        // A path that climbs is left out by both, and an absolute one kept.
        let (s, w) = parse_fence(
            "{\"tugarcs\": 1, \"arcs\": [{\"name\": \"one\", \"brief\": \"../x.md\"}, \
             {\"name\": \"two\", \"brief\": \"/etc/x.md\"}, {\"name\": \"three\", \"brief\": \"briefs/c.md\"}]}",
        )
        .unwrap();
        let kept = vec![arc("two", "/etc/x.md"), arc("three", "briefs/c.md")];
        assert_eq!(s.arcs, kept);
        assert_eq!(w.len(), 1, "{w:?}");
        let lines = "/arc one @../x.md\n/arc two @/etc/x.md\n/arc three @briefs/c.md\n";
        assert_eq!(read_answer(lines).unwrap().0.arcs, kept);
        // Waits that loop among the statement's own arcs refuse it whole.
        let looped = "{\"tugarcs\": 1, \"arcs\": [{\"name\": \"one\", \"brief\": \"briefs/a.md\", \"after\": [\"two\"]}, \
                      {\"name\": \"two\", \"brief\": \"briefs/b.md\"}]}";
        assert!(
            parse_fence(looped)
                .unwrap_err()
                .starts_with("arcs[0].after")
        );
        assert_eq!(read_answer(&format!("```tugarcs\n{looped}\n```\n")), None);
    }

    #[test]
    fn one_brief_named_for_two_arcs_refuses_the_statement() {
        let shared = "{\"tugarcs\": 1, \"arcs\": [{\"name\": \"one\", \"brief\": \"briefs/a.md\"}, \
                      {\"name\": \"two\", \"brief\": \"briefs/a.md\"}]}";
        let err = parse_fence(shared).unwrap_err();
        assert_eq!(
            err,
            "arcs[1].brief: briefs/a.md is also the brief of one; every arc needs a brief of its own"
        );
        assert_eq!(read_answer(&format!("```tugarcs\n{shared}\n```\n")), None);
        assert_eq!(
            read_answer("/arc one @briefs/a.md\n/arc two @briefs/a.md\n"),
            None,
            "a prose list is refused the same way"
        );
        let spelled = "{\"tugarcs\": 1, \"arcs\": [{\"name\": \"one\", \"brief\": \"./briefs/a.md\"}, \
                       {\"name\": \"two\", \"brief\": \"briefs/b.md\"}, \
                       {\"name\": \"three\", \"brief\": \"briefs/a.md\"}]}";
        assert!(
            parse_fence(spelled)
                .unwrap_err()
                .starts_with("arcs[2].brief: briefs/a.md is also the brief of one;"),
            "two spellings of one path are one brief"
        );
    }

    #[test]
    fn a_command_inside_a_sentence_is_not_a_statement() {
        for text in [
            "Arc 3 is ready to open: `/arc liven-figures-default @briefs/liven-figures-brief.md`",
            "/arc make the ring pulse",
            "/arc name",
            "- /arc name @",
            "/arc Bad-Name @briefs/x.md",
        ] {
            assert_eq!(read_answer(text), None, "{text}");
        }
    }

    #[test]
    fn a_line_inside_a_code_fence_is_not_read() {
        let text = "```bash\n/arc one @briefs/a.md\n```\n/arc two @briefs/b.md\n";
        let (statement, _) = read_answer(text).unwrap();
        assert_eq!(statement.arcs, vec![arc("two", "briefs/b.md")]);
        assert_eq!(read_answer("~~~\n/arc one @briefs/a.md\n~~~\n"), None);
    }

    #[test]
    fn an_answer_holds_a_fence_it_opened_whatever_became_of_it() {
        assert!(holds_fence(
            "The run:\n\n```tugarcs\n{\"tugarcs\": 1\n```\n"
        ));
        assert!(
            holds_fence("~~~TugArcs\nnot json\n~~~\n"),
            "tildes, any case"
        );
        assert!(holds_fence("```tugarcs\n{\"tugarcs\": 1,"), "unclosed");
        assert!(!holds_fence("> ```tugarcs\n> {}\n> ```\n"), "a quotation");
        assert!(!holds_fence("```bash\ntugtool cycle statement -\n```\n"));
        assert!(!holds_fence("Write a tugarcs fence to state it."));
    }

    #[test]
    fn a_fence_wins_over_lines() {
        let text = "/arc one @briefs/a.md\n\n```tugarcs\n\
            {\"tugarcs\": 1, \"arcs\": [{\"name\": \"two\", \"brief\": \"briefs/b.md\"}]}\n```\n";
        let (statement, _) = read_answer(text).unwrap();
        assert_eq!(statement.source, Source::Fence);
        assert_eq!(statement.arcs, vec![arc("two", "briefs/b.md")]);
    }

    #[test]
    fn every_fence_is_read_in_order_as_one_list() {
        let text = "```tugarcs\n\
            {\"tugarcs\": 1, \"arcs\": [{\"name\": \"one\", \"brief\": \"briefs/a.md\"}]}\n```\n\
            ````TugArcs title\n\
            {\"tugarcs\": 1, \"arcs\": [{\"name\": \"two\", \"brief\": \"briefs/b.md\"}]}\n````\n\
            ```tugarcs\nnot json\n```\n";
        let (statement, _) = read_answer(text).unwrap();
        assert_eq!(
            statement.arcs,
            vec![arc("one", "briefs/a.md"), arc("two", "briefs/b.md")]
        );
        // A fence that never parses leaves the lines to be read.
        let text = "```tugarcs\nnot json\n```\n/arc three @briefs/c.md\n";
        let (statement, _) = read_answer(text).unwrap();
        assert_eq!(statement.source, Source::Prose);
        assert_eq!(statement.arcs, vec![arc("three", "briefs/c.md")]);
    }

    #[test]
    fn an_unclosed_fence_is_not_read() {
        let text = "```tugarcs\n\
            {\"tugarcs\": 1, \"arcs\": [{\"name\": \"one\", \"brief\": \"briefs/a.md\"}]}\n";
        assert_eq!(read_answer(text), None);
        // A close shorter than the open closes nothing.
        let text = "````tugarcs\n\
            {\"tugarcs\": 1, \"arcs\": [{\"name\": \"one\", \"brief\": \"briefs/a.md\"}]}\n```\n";
        assert_eq!(read_answer(text), None);
    }

    /// The contract every session's prompt carries teaches the fence by
    /// example, so each example has to be one the parser reads clean: every
    /// `tugarcs` fence in it, and the spec its check example pipes in.
    #[test]
    fn every_example_in_the_contract_compiles_clean() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tugplug/arc-statements.md");
        let text = fs::read_to_string(&path).unwrap();
        let mut specs: Vec<String> = scan(&text)
            .0
            .into_iter()
            .filter(|b| b.lang == FENCE_LANG)
            .map(|b| b.body)
            .collect();
        assert!(!specs.is_empty(), "the contract shows a fence");
        for block in scan(&text).0.into_iter().filter(|b| b.lang == "bash") {
            if let Some((_, rest)) = block.body.split_once("<<'SPEC'\n")
                && let Some((spec, _)) = rest.split_once("\nSPEC")
            {
                specs.push(spec.to_string());
            }
        }
        assert!(specs.len() >= 2, "and a check over a spec: {specs:?}");
        for spec in &specs {
            let (statement, warnings) = parse_fence(spec).unwrap_or_else(|e| panic!("{e}\n{spec}"));
            assert!(warnings.is_empty(), "{warnings:?}\n{spec}");
            assert!(!statement.arcs.is_empty());
        }
    }

    #[test]
    fn a_whole_fence_handed_to_the_check_is_read_as_its_body() {
        let spec = "{\"tugarcs\": 1, \"arcs\": []}";
        assert_eq!(spec_text(spec), spec);
        assert_eq!(spec_text(&format!("\n```tugarcs\n{spec}\n```\n")), spec);
        assert_eq!(spec_text(&format!("~~~\n{spec}\n~~~")), spec);
        // An open fence is not a block, so the text is handed on whole.
        let open = format!("```tugarcs\n{spec}\n");
        assert_eq!(spec_text(&open), open);
    }

    #[test]
    fn check_warns_of_a_brief_not_on_disk() {
        let temp = TempDir::new().unwrap();
        let repo = temp.path().join("repo");
        fs::create_dir_all(repo.join("briefs")).unwrap();
        fs::write(repo.join("briefs/here.md"), "# Here\n").unwrap();
        let paths = Paths::under(&temp.path().join("state"));
        let statement = Statement {
            arcs: vec![
                arc("here", "briefs/here.md"),
                arc("gone", "briefs/gone.md"),
                arc("Bad", "briefs/here.md"),
            ],
            source: Source::Fence,
        };
        let warnings = check(&paths, &repo, &statement);
        assert_eq!(warnings.len(), 2, "{warnings:?}");
        assert!(warnings[0].contains("briefs/gone.md"));
        assert!(warnings[1].starts_with("Bad: not a valid arc name"));
    }
}
