//! Reply lines — a quote answered on the very next line.
//!
//! The way a person excerpts a transcript and answers it is
//!
//! ```text
//! > - the GitHub repository be private
//! ↑ yes
//! ```
//!
//! CommonMark reads the second line as a *lazy continuation*: a line with
//! no `>` under a quoted paragraph stays in that paragraph, so the answer
//! renders as part of the quote. Tug's dialect adds one rule:
//!
//! > A line that would lazily continue a paragraph inside a blockquote,
//! > and whose first character (after its own `>` markers and up to three
//! > spaces) is a reply marker, ends the quote at the depth its own `>`
//! > markers give it.
//!
//! The markers are `↑` (U+2191), `⬆` (U+2B06, with or without U+FE0F),
//! and `^` followed by a space, a tab or the end of the line — so `^2` and
//! `x^y` stay prose. The marker is the author's text and stays in it.
//!
//! pulldown-cmark has no block hooks, so the rule is a pre-pass: find each
//! reply line with the real parser and insert a blank line at the reply's
//! own depth before it (`\n`, or `>\n` for a reply inside one level of an
//! outer quote). Every insert sits on a block boundary, so offsets the walk
//! reports map back to source offsets without splitting a block
//! ([`ReplyBreaks::to_source`]). The composer's Lezer grammar carries the
//! same rule as its `TugReplyMarker` `endLeaf`
//! (`tugdeck/src/lib/markdown-text-style-grammar.ts`).

use pulldown_cmark::{Event, Parser, Tag, TagEnd};

use crate::parser_options;

/// The source with a break line inserted before every reply line, and
/// where each break went.
pub(crate) struct ReplyBreaks {
    /// The rewritten text every parser site parses.
    pub text: String,
    /// `(offset in the rewritten text, inserted length, source offset)`,
    /// ascending.
    inserts: Vec<(usize, usize, usize)>,
}

impl ReplyBreaks {
    /// Map an offset in [`Self::text`] back to the source. An offset that
    /// lands inside an inserted line clamps to the insert's source offset.
    pub fn to_source(&self, off: usize) -> usize {
        let mut shift = 0;
        for &(at, len, src) in &self.inserts {
            if off < at {
                break;
            }
            if off < at + len {
                return src;
            }
            shift += len;
        }
        off - shift
    }
}

/// Whether `rest` (a line with its `>` markers and up to three spaces
/// already removed) begins with a reply marker.
fn starts_with_marker(rest: &str) -> bool {
    if rest.starts_with('↑') || rest.starts_with('⬆') {
        return true;
    }
    match rest.strip_prefix('^') {
        Some(after) => matches!(
            after.bytes().next(),
            None | Some(b' ' | b'\t' | b'\r' | b'\n')
        ),
        None => false,
    }
}

/// Strip up to three leading spaces.
fn strip_indent(s: &str) -> &str {
    let n = s.bytes().take(3).take_while(|&b| b == b' ').count();
    &s[n..]
}

/// Count a line's leading blockquote markers the CommonMark way — up to
/// three spaces, `>`, one optional space, repeated — and return the count
/// with what follows them.
fn quote_markers(line: &str) -> (usize, &str) {
    let mut rest = line;
    let mut k = 0;
    loop {
        match strip_indent(rest).strip_prefix('>') {
            Some(after) => {
                k += 1;
                rest = after.strip_prefix(' ').unwrap_or(after);
            }
            None => return (k, rest),
        }
    }
}

/// Find every reply line in `src` and insert its break. `None` when there
/// is none, which is nearly every text: a source with no `>` or no marker
/// character is not parsed at all.
pub(crate) fn reply_breaks(src: &str) -> Option<ReplyBreaks> {
    if !src.contains('>') || !(src.contains('↑') || src.contains('⬆') || src.contains('^')) {
        return None;
    }

    // (source offset of the reply line's start, its own quote depth)
    let mut found: Vec<(usize, usize)> = Vec::new();
    let mut quote_depth = 0usize;
    for (event, range) in Parser::new_ext(src, parser_options()).into_offset_iter() {
        match event {
            Event::Start(Tag::BlockQuote(_)) => quote_depth += 1,
            Event::End(TagEnd::BlockQuote(_)) => quote_depth = quote_depth.saturating_sub(1),
            // A tight list item's text comes with no `Paragraph` around it,
            // so an item is scanned as well; a line both report is kept once.
            Event::Start(Tag::Paragraph | Tag::Item) if quote_depth > 0 => {
                scan_paragraph(src, range.start, range.end, quote_depth, &mut found);
            }
            _ => {}
        }
    }
    if found.is_empty() {
        return None;
    }
    found.sort_unstable();
    found.dedup_by_key(|f| f.0);

    let mut text = String::with_capacity(src.len() + found.len() * 4);
    let mut inserts = Vec::with_capacity(found.len());
    let mut copied = 0;
    for (at, depth) in found {
        text.push_str(&src[copied..at]);
        let start = text.len();
        for _ in 0..depth {
            text.push('>');
        }
        text.push('\n');
        inserts.push((start, depth + 1, at));
        copied = at;
    }
    text.push_str(&src[copied..]);
    Some(ReplyBreaks { text, inserts })
}

/// Walk the lines of one quoted paragraph after its first, simulating the
/// quote depth the rewritten text will have, and record each reply line.
fn scan_paragraph(
    src: &str,
    start: usize,
    end: usize,
    depth: usize,
    found: &mut Vec<(usize, usize)>,
) {
    let mut current = depth;
    let mut pos = start;
    while let Some(nl) = src[pos..end].find('\n') {
        let line_start = pos + nl + 1;
        if line_start >= end {
            break;
        }
        let line_end = src[line_start..end]
            .find('\n')
            .map_or(end, |i| line_start + i);
        let line = &src[line_start..line_end];
        let (k, rest) = quote_markers(line);
        if k < current {
            if starts_with_marker(strip_indent(rest)) {
                found.push((line_start, k));
                current = k;
            }
            // Otherwise a lazy line: it continues whatever paragraph is
            // open, at the depth already in force.
        } else {
            // A `>` line under a reply opens a quote again, since a
            // blockquote interrupts a paragraph.
            current = k.min(depth);
        }
        pos = line_start;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::for_each_top_level_block;
    use crate::{parse_blocks_to_html, TopLevelBlockKind};

    fn blocks(src: &str) -> Vec<(Option<TopLevelBlockKind>, String)> {
        let mut out = Vec::new();
        for_each_top_level_block(src, |b| out.push((b.kind, src[b.start..b.end].to_string())));
        out
    }

    use TopLevelBlockKind::{BlockQuote as Q, Code, Paragraph as P};

    #[test]
    fn each_marker_ends_the_quote() {
        for m in ["↑ yes", "⬆ yes", "⬆\u{FE0F} yes", "^ yes", "^", "↑"] {
            let src = format!("> quoted\n{m}");
            let b = blocks(&src);
            assert_eq!(b.len(), 2, "{m}: {b:?}");
            assert_eq!(b[0].0, Some(Q));
            assert_eq!(b[1], (Some(P), m.to_string()), "{m}");
        }
    }

    #[test]
    fn a_reply_under_a_quoted_tight_list_ends_it() {
        let src = "> - the GitHub repository be private\n↑ yes";
        let b = blocks(src);
        assert_eq!(b.len(), 2, "{b:?}");
        assert_eq!(b[0].0, Some(Q));
        assert_eq!(b[1], (Some(P), "↑ yes".to_string()));
        let src = "> - one\n>   - nested\n↑ reply";
        let rb = reply_breaks(src).expect("a break");
        assert_eq!(
            rb.inserts.len(),
            1,
            "the outer and inner item report it once"
        );
    }

    #[test]
    fn a_caret_without_a_space_is_prose() {
        for line in ["^2 is the power", "x^y"] {
            let src = format!("> quoted\n{line}");
            assert!(reply_breaks(&src).is_none(), "{line}");
            assert_eq!(blocks(&src).len(), 1);
        }
    }

    #[test]
    fn a_marker_inside_the_quote_stays_quoted() {
        let src = "> quoted\n> ↑ still quoted";
        assert!(reply_breaks(src).is_none());
        assert_eq!(blocks(src).len(), 1);
    }

    #[test]
    fn a_marker_in_a_fence_is_untouched() {
        let src = "> ```\n> code\n↑ not a reply\n> ```";
        assert!(reply_breaks(src).is_none());
        let src = "```\n> a\n↑ b\n```";
        assert!(reply_breaks(src).is_none());
        assert_eq!(blocks(src)[0].0, Some(Code));
    }

    #[test]
    fn a_nested_reply_closes_only_the_inner_quote() {
        let src = "> > inner\n> ↑ outer reply";
        let rb = reply_breaks(src).expect("a break");
        assert_eq!(rb.text, "> > inner\n>\n> ↑ outer reply");
        let b = blocks(src);
        assert_eq!(b.len(), 1, "one outer quote: {b:?}");
        let html = parse_blocks_to_html(src).join("");
        assert_eq!(html.matches("<blockquote>").count(), 2);
        assert!(
            html.contains(
                "<blockquote>\n<blockquote>\n<p>inner</p>\n</blockquote>\n<p>↑ outer reply</p>"
            ),
            "{html}"
        );
    }

    #[test]
    fn interleaved_quotes_and_replies() {
        let src = "> first point\n↑ yes\n> second point\n^ no, because";
        let b = blocks(src);
        let kinds: Vec<_> = b.iter().map(|x| x.0).collect();
        assert_eq!(kinds, vec![Some(Q), Some(P), Some(Q), Some(P)], "{b:?}");
        assert_eq!(b[1].1, "↑ yes\n");
        assert_eq!(b[3].1, "^ no, because");
    }

    #[test]
    fn an_unmarked_line_after_a_reply_stays_in_the_reply() {
        let src = "> quoted\n↑ yes\nand more\n↑ still the reply";
        let rb = reply_breaks(src).expect("a break");
        assert_eq!(rb.inserts.len(), 1);
        let b = blocks(src);
        assert_eq!(b.len(), 2);
        assert_eq!(b[1].1, "↑ yes\nand more\n↑ still the reply");
    }

    #[test]
    fn offsets_map_back_to_source() {
        let src = "> a\n↑ yes";
        let mut ranges = Vec::new();
        for_each_top_level_block(src, |b| ranges.push((b.start, b.end)));
        assert_eq!(ranges.last(), Some(&(4, src.len())), "`↑` is three bytes");
        assert!(ranges[0].1 <= 4);
        let rb = reply_breaks(src).unwrap();
        assert_eq!(rb.to_source(4), 4);
        assert_eq!(rb.to_source(5), 4);
        assert_eq!(rb.to_source(3), 3);
    }

    #[test]
    fn hashes_and_html_agree_in_count() {
        let src = "> one\n↑ two\n> three\n⬆ four";
        let mut n = 0;
        for_each_top_level_block(src, |_| n += 1);
        assert_eq!(parse_blocks_to_html(src).len(), n);
        assert_eq!(crate::collect_block_hashes(src).len(), n * 2);
        assert_eq!(crate::lex_blocks(src).len(), n * 4);
    }

    #[test]
    fn text_without_a_marker_takes_the_fast_path() {
        assert!(reply_breaks("> quoted\nlazy line").is_none());
        assert!(reply_breaks("no quote ↑ here").is_none());
    }
}
