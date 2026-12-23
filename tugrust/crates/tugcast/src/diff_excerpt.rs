//! Fit a large unified diff into a prompt without losing any file.
//!
//! Cutting a diff at a character count keeps the files that sort first and
//! drops the rest, so one file with very long lines can push every other
//! change out of sight. Here long lines are cut down to the parts that changed,
//! and then the budget is shared: a small file is shown whole, and what it
//! leaves unused goes to the larger ones.

use std::ops::Range;
use std::time::{Duration, Instant};

use similar::{Algorithm, DiffTag, capture_diff_slices_deadline};

/// A line longer than this many chars is cut to about this many.
const LONG_LINE_CHARS: usize = 4_000;

/// Unchanged text kept on each side of an edit in a long line.
const EDIT_CONTEXT_CHARS: usize = 120;

/// The least a line over its cap gives to each edit. When there are too many
/// edits for that, the nearest are joined.
const MIN_EDIT_CHARS: usize = 40;

/// The smallest cap on a long line, in a file over its share.
const MIN_LINE_CHARS: usize = 400;

/// What an unchanged line keeps in a file over its share: enough to place the
/// edits beside it, which matter more.
const CROWDED_CONTEXT_CHARS: usize = 80;

/// The time one diff may spend comparing its long lines by word. Past it, what
/// is still uncompared counts as one edit. Lines that are mostly alike take a
/// few milliseconds; this is for long lines with little in common.
const WORD_DIFF_TIME: Duration = Duration::from_millis(250);

/// `diff` cut to about `budget` chars with every file still in it, or `None`
/// when it already fits.
pub fn excerpt_diff(diff: &str, budget: usize) -> Option<String> {
    if diff.chars().count() <= budget {
        return None;
    }
    let deadline = Instant::now() + WORD_DIFF_TIME;
    let files: Vec<Vec<Line>> = split_files(diff)
        .into_iter()
        .map(|file| read_lines(file, deadline))
        .collect();
    let whole: Vec<String> = files
        .iter()
        .map(|lines| render(lines, LONG_LINE_CHARS, LONG_LINE_CHARS))
        .collect();
    let sizes: Vec<usize> = whole.iter().map(|f| f.chars().count()).collect();
    let shares = share_budget(&sizes, budget);
    let mut out = String::new();
    for (i, share) in shares.into_iter().enumerate() {
        if sizes[i] <= share {
            out.push_str(&whole[i]);
        } else if files[i].iter().any(|line| line.long.is_some()) {
            out.push_str(&fit_long_lines(&files[i], share));
        } else {
            out.push_str(&cut_at_line(&whole[i], share));
        }
    }
    Some(out)
}

/// One slice per file. A diff's body lines all carry a prefix byte, so
/// `diff --git ` opening a line is always a file header.
fn split_files(diff: &str) -> Vec<&str> {
    let mut starts: Vec<usize> = diff
        .match_indices("\ndiff --git ")
        .map(|(at, _)| at + 1)
        .collect();
    starts.insert(0, 0);
    starts.push(diff.len());
    starts.windows(2).map(|w| &diff[w[0]..w[1]]).collect()
}

/// Split `budget` over `sizes`, smallest first, so what a small file does not
/// need is shared among the files still waiting.
fn share_budget(sizes: &[usize], budget: usize) -> Vec<usize> {
    let mut order: Vec<usize> = (0..sizes.len()).collect();
    order.sort_by_key(|&i| sizes[i]);
    let mut shares = vec![0; sizes.len()];
    let mut left = budget;
    for (done, &i) in order.iter().enumerate() {
        shares[i] = sizes[i].min(left / (sizes.len() - done));
        left -= shares[i];
    }
    shares
}

/// The whole lines of `file` that fit in `share`, always at least its header
/// line, and a note of how many were left out.
fn cut_at_line(file: &str, share: usize) -> String {
    let mut out = String::new();
    let mut used = 0;
    let mut lines = file.split_inclusive('\n');
    let mut left_out = 0;
    for line in lines.by_ref() {
        used += line.chars().count();
        if used > share && !out.is_empty() {
            left_out = 1;
            break;
        }
        out.push_str(line);
    }
    left_out += lines.count();
    if left_out > 0 {
        out.push_str(&format!("… {left_out} more diff lines in this file\n"));
    }
    out
}

/// One line of a file's diff.
struct Line<'a> {
    text: &'a str,
    /// Set when the line is long.
    long: Option<LongLine>,
}

struct LongLine {
    /// The line without its prefix byte and newline.
    chars: Vec<char>,
    /// Where it differs from its counterpart; empty when it has none.
    edits: Vec<Range<usize>>,
}

impl<'a> Line<'a> {
    fn new(text: &'a str, edits: Vec<Range<usize>>) -> Self {
        let long = is_long(text).then(|| LongLine {
            chars: line_text(text).chars().collect(),
            edits,
        });
        Self { text, long }
    }
}

/// Read one file's diff. A long removed line is compared with the added line
/// that replaced it, so each knows its own side of every edit.
fn read_lines(file: &str, deadline: Instant) -> Vec<Line<'_>> {
    let lines: Vec<&str> = file.split_inclusive('\n').collect();
    let run = |from: usize, sign: char| {
        lines[from..]
            .iter()
            .take_while(|line| line.starts_with(sign))
            .count()
    };
    let mut out = Vec::new();
    let mut at = 0;
    while at < lines.len() {
        let removed = run(at, '-');
        let added = run(at + removed, '+');
        if removed + added == 0 {
            out.push(Line::new(lines[at], Vec::new()));
            at += 1;
            continue;
        }
        let (old, new) = lines[at..at + removed + added].split_at(removed);
        let mut edits: Vec<LineEdits> = old
            .iter()
            .zip(new)
            .map(|(old, new)| {
                if is_long(old) || is_long(new) {
                    line_edits(line_text(old), line_text(new), deadline)
                } else {
                    LineEdits::default()
                }
            })
            .collect();
        edits.resize_with(removed.max(added), LineEdits::default);
        for (line, edits) in old.iter().zip(&mut edits) {
            out.push(Line::new(line, std::mem::take(&mut edits.old)));
        }
        for (line, edits) in new.iter().zip(&mut edits) {
            out.push(Line::new(line, std::mem::take(&mut edits.new)));
        }
        at += removed + added;
    }
    out
}

/// The file with its long changed lines cut to `cap` chars and its unchanged
/// lines to `context`.
fn render(lines: &[Line], cap: usize, context: usize) -> String {
    let mut out = String::new();
    for line in lines {
        if line.text.starts_with(' ') && line.text.chars().count() > context {
            out.extend(line.text.trim_end_matches('\n').chars().take(context));
            out.push_str("…\n");
        } else if let Some(long) = &line.long {
            out.extend(line.text.chars().take(1));
            shorten(long, cap, &mut out);
        } else {
            out.push_str(line.text);
        }
    }
    out
}

/// A file with long lines, cut to `share`. The removed lines come first, so
/// stopping at the share could show an edit's old side and never its new one.
/// Instead the unchanged lines are cut short, and then every long changed line
/// is cut to the largest cap at which they all fit.
fn fit_long_lines(lines: &[Line], share: usize) -> String {
    let (mut fits, mut over) = (MIN_LINE_CHARS, LONG_LINE_CHARS + 1);
    while over - fits > 1 {
        let cap = (fits + over) / 2;
        if render(lines, cap, CROWDED_CONTEXT_CHARS).chars().count() <= share {
            fits = cap;
        } else {
            over = cap;
        }
    }
    cut_at_line(&render(lines, fits, CROWDED_CONTEXT_CHARS), share)
}

fn is_long(line: &str) -> bool {
    line.len() > LONG_LINE_CHARS && line.chars().count() > LONG_LINE_CHARS
}

/// A diff line without its prefix byte and newline.
fn line_text(line: &str) -> &str {
    let line = line.trim_end_matches('\n');
    line.get(1..).unwrap_or("")
}

/// Where a removed line and the added line that replaced it differ, as char
/// ranges in each. An insertion is an empty range on the old side, and a
/// deletion one on the new side.
#[derive(Default)]
struct LineEdits {
    old: Vec<Range<usize>>,
    new: Vec<Range<usize>>,
}

/// Compare two lines by word. Edits with only whitespace between them are one:
/// a lone space that happens to match is no reason to split a rewrite.
fn line_edits(old: &str, new: &str, deadline: Instant) -> LineEdits {
    let (old_words, new_words) = (words(old), words(new));
    let (old_at, new_at) = (char_offsets(&old_words), char_offsets(&new_words));
    let mut edits = LineEdits::default();
    let mut apart = true;
    for op in
        capture_diff_slices_deadline(Algorithm::Patience, &old_words, &new_words, Some(deadline))
    {
        let (o, n) = (op.old_range(), op.new_range());
        if op.tag() == DiffTag::Equal {
            apart = !old_words[o].iter().all(|word| word.trim().is_empty());
            continue;
        }
        // A word can itself be very long, so what the two sides share at
        // their ends is not part of the edit.
        let chars = |words: &[&str]| words.iter().flat_map(|w| w.chars()).collect::<Vec<char>>();
        let (o_text, n_text) = (chars(&old_words[o.clone()]), chars(&new_words[n.clone()]));
        let head = shared(o_text.iter(), n_text.iter());
        let tail = shared(o_text[head..].iter().rev(), n_text[head..].iter().rev());
        let (o_end, n_end) = (old_at[o.end] - tail, new_at[n.end] - tail);
        match (edits.old.last_mut(), edits.new.last_mut()) {
            (Some(last_old), Some(last_new)) if !apart => {
                last_old.end = o_end;
                last_new.end = n_end;
            }
            _ => {
                edits.old.push(old_at[o.start] + head..o_end);
                edits.new.push(new_at[n.start] + head..n_end);
            }
        }
        apart = false;
    }
    edits
}

/// How many items two sequences have in common from their start.
fn shared<'a>(a: impl Iterator<Item = &'a char>, b: impl Iterator<Item = &'a char>) -> usize {
    a.zip(b).take_while(|(x, y)| x == y).count()
}

/// `text` as runs of letters and digits, runs of whitespace, and single other
/// characters, so an edit inside text with no spaces is still a small one.
fn words(text: &str) -> Vec<&str> {
    let kind = |c: char| match c {
        c if c.is_alphanumeric() || c == '_' => 0,
        c if c.is_whitespace() => 1,
        _ => 2,
    };
    let mut out = Vec::new();
    let mut start = 0;
    let mut last = None;
    for (at, c) in text.char_indices() {
        let this = kind(c);
        if last.is_some_and(|last| last != this || this == 2) {
            out.push(&text[start..at]);
            start = at;
        }
        last = Some(this);
    }
    if start < text.len() {
        out.push(&text[start..]);
    }
    out
}

/// The char offset each word starts at, and the end of the last.
fn char_offsets(words: &[&str]) -> Vec<usize> {
    let mut at = 0;
    let mut out = vec![0];
    for word in words {
        at += word.chars().count();
        out.push(at);
    }
    out
}

/// Write a long line cut to its edits and the text around them, or to its
/// opening when it has none to show. `…` marks each place text was left out.
fn shorten(line: &LongLine, cap: usize, out: &mut String) {
    let text = &line.chars;
    let kept = if line.edits.is_empty() {
        std::iter::once(0..cap.min(text.len())).collect()
    } else {
        kept_stretches(&line.edits, text.len(), cap)
    };
    let mut shown_to = 0;
    for stretch in kept {
        if stretch.start > shown_to {
            out.push('…');
        }
        shown_to = stretch.end;
        out.extend(&text[stretch]);
    }
    if shown_to < text.len() {
        out.push('…');
    }
    out.push('\n');
}

/// The stretches of a line of `len` chars that show its `edits`. Edits too
/// large for `cap` share it, each keeping its opening.
fn kept_stretches(edits: &[Range<usize>], len: usize, cap: usize) -> Vec<Range<usize>> {
    let around = |edit: &Range<usize>, context: usize| {
        edit.start.saturating_sub(context)..(edit.end + context).min(len)
    };
    let whole = edits.iter().map(|e| around(e, EDIT_CONTEXT_CHARS));
    let whole = join_within(whole, 0);
    if whole.iter().map(Range::len).sum::<usize>() <= cap {
        return whole;
    }

    let mut edits = edits.to_vec();
    let mut gap = 1;
    while edits.len() > cap / MIN_EDIT_CHARS {
        edits = join_within(edits, gap);
        gap *= 2;
    }
    let context = EDIT_CONTEXT_CHARS.min(cap / edits.len() / 4);
    let wanted: Vec<Range<usize>> = edits.iter().map(|e| around(e, context)).collect();
    let sizes: Vec<usize> = wanted.iter().map(Range::len).collect();
    let shares = share_budget(&sizes, cap);
    let cut = wanted
        .iter()
        .zip(shares)
        .map(|(stretch, share)| stretch.start..stretch.start + share);
    join_within(cut, 0)
}

/// Join ordered ranges that overlap or lie within `gap` of each other.
fn join_within(ranges: impl IntoIterator<Item = Range<usize>>, gap: usize) -> Vec<Range<usize>> {
    let mut out: Vec<Range<usize>> = Vec::new();
    for range in ranges {
        match out.last_mut() {
            Some(last) if range.start <= last.end + gap => last.end = last.end.max(range.end),
            _ => out.push(range),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(name: &str, body: &str) -> String {
        format!("diff --git a/{name} b/{name}\n@@ -1 +1 @@\n{body}")
    }

    #[test]
    fn a_diff_inside_the_budget_is_left_alone() {
        let diff = file("a", "-x\n+y\n");
        assert_eq!(excerpt_diff(&diff, 1_000), None);
    }

    #[test]
    fn a_large_file_is_cut_and_the_small_ones_are_whole() {
        let small_one = file("a", "-x\n+y\n");
        let small_two = file("z", "-p\n+q\n");
        let diff = format!(
            "{small_one}{}{small_two}",
            file("m", &"+line\n".repeat(5_000))
        );
        let out = excerpt_diff(&diff, 2_000).unwrap();
        assert!(out.starts_with(&small_one));
        assert!(out.ends_with(&small_two));
        assert!(out.contains("more diff lines in this file\n"));
        assert!(out.chars().count() < 2_100);
    }

    #[test]
    fn every_file_keeps_its_header_when_the_shares_are_tiny() {
        let diff: String = (0..50)
            .map(|i| file(&format!("f{i}"), &"+line\n".repeat(50)))
            .collect();
        let out = excerpt_diff(&diff, 100).unwrap();
        assert_eq!(out.matches("diff --git ").count(), 50);
    }

    #[test]
    fn a_long_line_keeps_the_words_that_changed() {
        let (head, tail) = ("é".repeat(60_000), "b".repeat(60_000));
        let diff = file("a", &format!("-{head}OLD{tail}\n+{head}NEWER{tail}\n"));
        let out = excerpt_diff(&diff, 10_000).unwrap();
        assert!(out.contains("OLD") && out.contains("NEWER"));
        assert!(!out.contains("more diff lines"));
        assert!(out.chars().count() < 1_000);
    }

    /// A line of numbered filler words with `edits` spread evenly through it.
    fn long_line(edits: &[String]) -> String {
        let filler = |part: usize| -> String {
            (0..2_000)
                .map(|i| format!("w{part}x{i} "))
                .collect::<String>()
        };
        let body: String = edits
            .iter()
            .enumerate()
            .map(|(i, edit)| format!("{}{edit} ", filler(i)))
            .collect();
        format!("{body}{}", filler(edits.len()))
    }

    #[test]
    fn a_long_line_keeps_every_edit_however_far_apart() {
        let side = |name: &str| -> Vec<String> { (0..8).map(|i| format!("{name}{i}")).collect() };
        let (old, new) = (side("before"), side("after"));
        let (old_line, new_line) = (long_line(&old), long_line(&new));
        assert!(old_line.len() > 100_000 && new_line.len() > 100_000);

        let diff = file("a", &format!("-{old_line}\n+{new_line}\n"));
        let out = excerpt_diff(&diff, 50_000).unwrap();
        let removed = out
            .lines()
            .find(|l| l.starts_with("-w") || l.starts_with("-…"));
        let added = out
            .lines()
            .find(|l| l.starts_with("+w") || l.starts_with("+…"));
        let (removed, added) = (removed.unwrap(), added.unwrap());
        for (old, new) in old.iter().zip(&new) {
            assert!(removed.contains(old) && !removed.contains(new), "{old}");
            assert!(added.contains(new) && !added.contains(old), "{new}");
        }
        assert_eq!(added.matches('…').count(), 9, "a mark for every gap");
        assert!(out.chars().count() < 5_000, "{}", out.chars().count());
    }

    #[test]
    fn edits_over_the_cap_share_it_and_each_is_marked() {
        let old: Vec<String> = (0..5).map(|i| format!("before{i}")).collect();
        let mut new: Vec<String> = (0..5)
            .map(|i| format!("after{i} {}", format!("new{i} ").repeat(300)))
            .collect();
        new[4] = "after4".to_string();

        let diff = file(
            "a",
            &format!("-{}\n+{}\n", long_line(&old), long_line(&new)),
        );
        let out = excerpt_diff(&diff, 50_000).unwrap();
        let added = out.lines().find(|l| l.starts_with("+…")).unwrap();
        for i in 0..5 {
            assert!(added.contains(&format!("after{i}")), "after{i}");
        }
        assert_eq!(added.matches('…').count(), 6, "a mark for every gap");
        assert!(added.chars().count() <= LONG_LINE_CHARS + 10);
    }

    #[test]
    fn a_crowded_file_shows_both_sides_of_every_edit() {
        let side = |name: &str| -> Vec<String> { (0..8).map(|i| format!("{name}{i}")).collect() };
        let (old, new) = (side("before"), side("after"));
        let context = format!(" {}\n", "around ".repeat(300)).repeat(3);
        let crowded = file(
            "a",
            &format!(
                "{context}-{}\n+{}\n{context}",
                long_line(&old),
                long_line(&new)
            ),
        );
        let other = file("b", &"+line\n".repeat(5_000));
        let out = excerpt_diff(&format!("{crowded}{other}"), 6_000).unwrap();
        for edit in old.iter().chain(&new) {
            assert!(out.contains(edit), "{edit}");
        }
        assert!(out.contains("diff --git a/b b/b"));
        assert!(out.chars().count() < 6_200);
    }

    #[test]
    fn a_line_with_more_edits_than_its_cap_can_show_stays_inside_it() {
        let side =
            |name: &str| -> String { (0..6_000).map(|i| format!("same{i} {name}{i} ")).collect() };
        let diff = file("a", &format!("-{}\n+{}\n", side("old"), side("new")));
        let out = excerpt_diff(&diff, 50_000).unwrap();
        for line in out.lines().filter(|l| l.starts_with(['-', '+'])) {
            assert!(line.contains('…'));
            assert!(line.chars().count() <= LONG_LINE_CHARS + LONG_LINE_CHARS / MIN_EDIT_CHARS + 2);
        }
    }

    #[test]
    fn a_long_line_with_nothing_to_match_keeps_its_opening() {
        let diff = file("a", &format!("+start{}\n", "x".repeat(20_000)));
        let out = excerpt_diff(&diff, 10_000).unwrap();
        assert!(out.contains("+start"));
        assert!(out.ends_with("x…\n"));
    }
}
