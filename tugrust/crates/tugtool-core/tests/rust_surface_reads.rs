//! The `rust` surface's `inputs` are guarded, not trusted.
//!
//! `tugtool arc verify` carries the clippy and nextest checks when no path
//! they read has moved, and what they read is the `inputs` list this
//! checkout's `.tugtool/config.toml` declares for them. A list that misses a
//! read would carry a check over a change that breaks it, so this test reads
//! every place the Rust build and its tests reach out of `tugrust/` and
//! fails on one the list does not cover.
//!
//! A Rust source reaches the checkout in one of two shapes, and both are read
//! here:
//!
//! - **It climbs out of its crate with `../`**: an `include_str!` or
//!   `include_bytes!` relative to its file, a `CARGO_MANIFEST_DIR` join, or a
//!   manifest's `path` dependency. Every such literal is resolved, against the
//!   file's directory and against its crate's, and each resolution that names
//!   a path in the checkout must sit under a declared input. A literal naming
//!   a directory needs an input covering the whole directory, because a read
//!   of a directory may read anything in it.
//! - **It joins `tugdeck` or `tugplug` onto a root it found some other way.**
//!   No path climbs there, so each such file is named below with the reason
//!   its join is not a read of this checkout by the checks.
//!
//! The deck crates the workspace compiles as path dependencies
//! (`tugdeck/crates/tugmark`, `tugdeck/crates/tuggraphics`) are walked the
//! same way, since their own `include_str!`s are compiled by the same checks.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fs;
use std::path::{Component, Path, PathBuf};

use tugtool_core::config::Config;

/// Files that join `tugdeck` or `tugplug` onto a root they did not reach by
/// climbing, each with why that join is not a read the checks make.
const ROOT_JOINS: &[(&str, &str)] = &[
    (
        "tugrust/crates/tugtool-core/src/test_ledger.rs",
        "builds a scratch checkout in a temp dir",
    ),
    (
        "tugrust/crates/tugcast/src/server.rs",
        "serves the built `tugdeck/dist`, which is untracked output",
    ),
    (
        "tugrust/crates/tugexec/src/main.rs",
        "the dev launcher finds a source tree; its tests build a scratch one",
    ),
    (
        "tugrust/crates/tugcast/tests/common/mod.rs",
        "the real-claude capture, `#[ignore]`d and never run by the checks",
    ),
    (
        "tugrust/crates/tugcast/tests/common/catalog.rs",
        "the real-claude capture, `#[ignore]`d and never run by the checks",
    ),
];

fn checkout() -> PathBuf {
    normalize(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.."))
}

/// A path with every `.` and `..` resolved lexically.
fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn relative(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let text = rel.to_string_lossy().replace('\\', "/");
    (!text.is_empty()).then_some(text)
}

/// One string literal in a Rust source, with its line and the code just
/// before it.
struct Literal {
    text: String,
    line: usize,
    before: String,
}

/// Every string literal outside a comment. Raw strings, escapes and char
/// literals are read well enough that a quote inside one never starts a
/// string; what is inside a literal is taken verbatim.
fn literals(source: &str) -> Vec<Literal> {
    let chars: Vec<char> = source.chars().collect();
    let mut found = Vec::new();
    let mut line = 1;
    let mut code = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\n' {
            line += 1;
            code.clear();
            i += 1;
        } else if c == '/' && chars.get(i + 1) == Some(&'/') {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            while i < chars.len() && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                if chars[i] == '\n' {
                    line += 1;
                }
                i += 1;
            }
            i += 2;
        } else if c == '\'' {
            // A char literal is `'x'` or `'\…'`; anything else is a lifetime.
            if chars.get(i + 1) == Some(&'\\') {
                i += 2;
                while i < chars.len() && chars[i] != '\'' {
                    i += 1;
                }
                i += 1;
            } else if chars.get(i + 2) == Some(&'\'') {
                i += 3;
            } else {
                code.push(c);
                i += 1;
            }
        } else if c == 'r'
            && (chars.get(i + 1) == Some(&'"') || chars.get(i + 1) == Some(&'#'))
            && !code
                .chars()
                .last()
                .is_some_and(|p| p.is_alphanumeric() || p == '_')
        {
            let mut j = i + 1;
            let mut hashes = 0;
            while chars.get(j) == Some(&'#') {
                hashes += 1;
                j += 1;
            }
            if chars.get(j) != Some(&'"') {
                code.push(c);
                i += 1;
                continue;
            }
            j += 1;
            let start_line = line;
            let mut text = String::new();
            while j < chars.len() {
                if chars[j] == '"' && (1..=hashes).all(|k| chars.get(j + k) == Some(&'#')) {
                    break;
                }
                if chars[j] == '\n' {
                    line += 1;
                }
                text.push(chars[j]);
                j += 1;
            }
            found.push(Literal {
                text,
                line: start_line,
                before: code.clone(),
            });
            i = j + 1 + hashes;
        } else if c == '"' {
            let start_line = line;
            let mut text = String::new();
            let mut j = i + 1;
            while j < chars.len() && chars[j] != '"' {
                if chars[j] == '\\' {
                    j += 1;
                }
                if chars.get(j) == Some(&'\n') {
                    line += 1;
                }
                if let Some(&ch) = chars.get(j) {
                    text.push(ch);
                }
                j += 1;
            }
            found.push(Literal {
                text,
                line: start_line,
                before: code.clone(),
            });
            i = j + 1;
        } else {
            code.push(c);
            i += 1;
        }
    }
    found
}

/// What the Rust checks read outside `tugrust/`, each with one place that
/// reads it, and every file that joins a deck or plugin path onto a root.
#[derive(Default)]
struct Reads {
    paths: BTreeMap<String, String>,
    root_joins: BTreeSet<String>,
}

fn walk(dir: &Path, files: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if path.is_dir() {
            if name == "target" || name == "node_modules" || name.starts_with('.') {
                continue;
            }
            walk(&path, files);
        } else {
            files.push(path);
        }
    }
}

/// The nearest directory at or above `file` that holds a `Cargo.toml`.
fn crate_of(file: &Path, stop: &Path) -> PathBuf {
    let mut dir = file.parent().unwrap_or(stop).to_path_buf();
    while dir.starts_with(stop) {
        if dir.join("Cargo.toml").is_file() {
            return dir;
        }
        if !dir.pop() {
            break;
        }
    }
    stop.to_path_buf()
}

fn manifest_paths(value: &toml::Value, out: &mut Vec<String>) {
    match value {
        toml::Value::Table(table) => {
            for (key, inner) in table {
                match (key.as_str(), inner) {
                    ("path", toml::Value::String(path)) => out.push(path.clone()),
                    _ => manifest_paths(inner, out),
                }
            }
        }
        toml::Value::Array(items) => items.iter().for_each(|item| manifest_paths(item, out)),
        _ => {}
    }
}

fn collect(root: &Path) -> Reads {
    let tugrust = root.join("tugrust");
    let mut reads = Reads::default();
    let mut seen = BTreeSet::new();
    let mut queue = VecDeque::from([tugrust.clone()]);
    let note = |reads: &mut Reads, path: &Path, at: String| {
        if !path.exists() || path.starts_with(&tugrust) {
            return;
        }
        if let Some(rel) = relative(root, path) {
            let rel = if path.is_dir() {
                format!("{rel}/")
            } else {
                rel
            };
            reads.paths.entry(rel).or_insert(at);
        }
    };
    while let Some(top) = queue.pop_front() {
        if !seen.insert(top.clone()) {
            continue;
        }
        let mut files = Vec::new();
        walk(&top, &mut files);
        for file in files {
            let name = file
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            let at_file = relative(root, &file).unwrap_or_default();
            if name == "Cargo.toml" {
                let Ok(text) = fs::read_to_string(&file) else {
                    continue;
                };
                let Ok(value) = text.parse::<toml::Value>() else {
                    continue;
                };
                let mut deps = Vec::new();
                manifest_paths(&value, &mut deps);
                let dir = file.parent().unwrap_or(root);
                for dep in deps {
                    let path = normalize(&dir.join(&dep));
                    if path.starts_with(root) && !path.starts_with(&tugrust) && path.is_dir() {
                        note(&mut reads, &path, format!("{at_file} (path dependency)"));
                        queue.push_back(path);
                    }
                }
            } else if name.ends_with(".rs") {
                let Ok(text) = fs::read_to_string(&file) else {
                    continue;
                };
                let krate = crate_of(&file, &top);
                let file_dir = file.parent().unwrap_or(root);
                for literal in literals(&text) {
                    let at = format!("{at_file}:{}", literal.line);
                    let joined = literal.before.trim_end().ends_with("join(");
                    if joined
                        && (literal.text.starts_with("tugdeck")
                            || literal.text.starts_with("tugplug"))
                    {
                        reads.root_joins.insert(at_file.clone());
                    }
                    if !literal.text.contains("../") {
                        continue;
                    }
                    let rel = literal.text.trim_start_matches('/');
                    for base in [file_dir, krate.as_path()] {
                        let path = normalize(&base.join(rel));
                        if path.starts_with(root) {
                            note(&mut reads, &path, at.clone());
                        }
                    }
                }
            }
        }
    }
    reads
}

fn covered(inputs: &[String], path: &str) -> bool {
    inputs.iter().any(|input| {
        if input.ends_with('/') {
            path.starts_with(input.as_str())
        } else {
            path == input
        }
    })
}

#[test]
fn the_rust_surfaces_inputs_cover_every_path_its_sources_read() {
    let root = checkout();
    let config_path = root.join(".tugtool/config.toml");
    if !config_path.exists() {
        // A checkout without one is not this repository; nothing to assert.
        return;
    }
    let config = Config::load(&config_path).expect("this repository's config loads");
    let rust = config
        .tugtool
        .arc
        .surfaces
        .iter()
        .find(|surface| surface.name == "rust")
        .expect("this repository declares a `rust` surface");
    assert!(
        !rust.inputs.is_empty(),
        "the `rust` surface declares its inputs"
    );

    let reads = collect(&root);
    // The reads this guard exists for are found at all: a scanner that
    // silently matched nothing would pass every list.
    for known in [
        "tugdeck/src/protocol.ts",
        "tugplug/engines/claude/hooks/pre-tool-use.sh",
        "tugdeck/crates/tugmark/",
    ] {
        assert!(
            reads.paths.contains_key(known),
            "the scan finds the read of `{known}`"
        );
    }

    let missing: Vec<String> = reads
        .paths
        .iter()
        .filter(|(path, _)| !covered(&rust.inputs, path))
        .map(|(path, at)| format!("  {path}  (read at {at})"))
        .collect();
    assert!(
        missing.is_empty(),
        "the `rust` surface's `inputs` in `.tugtool/config.toml` miss what its sources read; \
         add each path, or the checks are carried over a change that breaks them:\n{}",
        missing.join("\n")
    );

    let allowed: BTreeSet<&str> = ROOT_JOINS.iter().map(|(file, _)| *file).collect();
    let unexplained: Vec<&String> = reads
        .root_joins
        .iter()
        .filter(|file| !allowed.contains(file.as_str()))
        .collect();
    assert!(
        unexplained.is_empty(),
        "these join `tugdeck` or `tugplug` onto a root without climbing to it, so the guard \
         cannot see what they read; spell the read as a `../` path from the crate, or name \
         the file in ROOT_JOINS with why it is not a read: {unexplained:?}"
    );
    let stale: Vec<&&str> = allowed
        .iter()
        .filter(|file| !reads.root_joins.contains(**file))
        .collect();
    assert!(
        stale.is_empty(),
        "ROOT_JOINS names files that no longer join: {stale:?}"
    );
}

#[test]
fn a_literal_inside_a_comment_or_a_char_is_not_read() {
    let source = "// \"../tugdeck/a\"\nlet x = '\"'; let y = \"../tugplug/b\";\n/* \"c\" */ let z = r#\"d\"e\"#;";
    let texts: Vec<(String, usize)> = literals(source)
        .into_iter()
        .map(|l| (l.text, l.line))
        .collect();
    assert_eq!(
        texts,
        vec![("../tugplug/b".to_string(), 2), ("d\"e".to_string(), 3)]
    );
}

#[test]
fn a_directory_read_needs_the_whole_directory() {
    let inputs = vec![
        "tugdeck/src/protocol.ts".to_string(),
        "tugplug/engines/claude/hooks/".to_string(),
    ];
    assert!(covered(&inputs, "tugdeck/src/protocol.ts"));
    assert!(covered(
        &inputs,
        "tugplug/engines/claude/hooks/pre-tool-use.sh"
    ));
    assert!(covered(&inputs, "tugplug/engines/claude/hooks/"));
    assert!(!covered(&inputs, "tugdeck/src/"));
    assert!(!covered(&inputs, "tugplug/"));
}
