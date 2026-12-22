//! Fit a large unified diff into a prompt without losing any file.
//!
//! Cutting a diff at a character count keeps the files that sort first and
//! drops the rest, so one file with very long lines can push every other
//! change out of sight. Here long lines are cut down to the part that changed,
//! and then the budget is shared: a small file is shown whole, and what it
//! leaves unused goes to the larger ones.

/// A line longer than this many chars is cut to about this many.
const LONG_LINE_CHARS: usize = 4_000;

/// Unchanged text kept on each side of the change in a long line.
const LINE_CONTEXT_CHARS: usize = 200;

/// `diff` cut to about `budget` chars with every file still in it, or `None`
/// when it already fits.
pub fn excerpt_diff(diff: &str, budget: usize) -> Option<String> {
    if diff.chars().count() <= budget {
        return None;
    }
    let files: Vec<String> = split_files(diff)
        .into_iter()
        .map(shorten_long_lines)
        .collect();
    let sizes: Vec<usize> = files.iter().map(|f| f.chars().count()).collect();
    let shares = share_budget(&sizes, budget);
    Some(
        files
            .iter()
            .zip(sizes.iter().zip(shares))
            .map(|(file, (&size, share))| {
                if size <= share {
                    file.clone()
                } else {
                    cut_at_line(file, share)
                }
            })
            .collect(),
    )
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

/// Cut each long line of one file's diff. A removed line is matched with the
/// added line that replaced it, so both keep the part that differs.
fn shorten_long_lines(file: &str) -> String {
    let lines: Vec<&str> = file.split_inclusive('\n').collect();
    if lines.iter().all(|line| !is_long(line)) {
        return file.to_string();
    }
    let run = |from: usize, sign: char| {
        lines[from..]
            .iter()
            .take_while(|line| line.starts_with(sign))
            .count()
    };
    let mut out = String::new();
    let mut at = 0;
    while at < lines.len() {
        let removed = run(at, '-');
        let added = run(at + removed, '+');
        if removed + added == 0 {
            out.push_str(&shorten(lines[at], None));
            at += 1;
            continue;
        }
        let (old, new) = lines[at..at + removed + added].split_at(removed);
        for (i, line) in old.iter().enumerate() {
            out.push_str(&shorten(line, new.get(i).copied()));
        }
        for (i, line) in new.iter().enumerate() {
            out.push_str(&shorten(line, old.get(i).copied()));
        }
        at += removed + added;
    }
    out
}

fn is_long(line: &str) -> bool {
    line.len() > LONG_LINE_CHARS && line.chars().count() > LONG_LINE_CHARS
}

/// `line` cut to the stretch that differs from `other`, or to its opening when
/// there is no other line to compare it with.
fn shorten(line: &str, other: Option<&str>) -> String {
    if !is_long(line) {
        return line.to_string();
    }
    let sign: String = line.chars().take(1).collect();
    let text: Vec<char> = line.trim_end_matches('\n').chars().skip(1).collect();
    let (from, to) = match other {
        None => (0, text.len()),
        Some(other) => {
            let other: Vec<char> = other.trim_end_matches('\n').chars().skip(1).collect();
            let same =
                |a: &mut dyn Iterator<Item = (&char, &char)>| a.take_while(|(x, y)| x == y).count();
            let head = same(&mut text.iter().zip(&other));
            let tail = same(&mut text[head..].iter().rev().zip(other[head..].iter().rev()));
            (
                head.saturating_sub(LINE_CONTEXT_CHARS),
                (text.len() - tail + LINE_CONTEXT_CHARS).min(text.len()),
            )
        }
    };
    let to = to.min(from + LONG_LINE_CHARS);
    let kept: String = text[from..to].iter().collect();
    let before = if from > 0 { "…" } else { "" };
    let after = if to < text.len() { "…" } else { "" };
    format!("{sign}{before}{kept}{after}\n")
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

    #[test]
    fn a_long_line_with_nothing_to_match_keeps_its_opening() {
        let diff = file("a", &format!("+start{}\n", "x".repeat(20_000)));
        let out = excerpt_diff(&diff, 10_000).unwrap();
        assert!(out.contains("+start"));
        assert!(out.ends_with("x…\n"));
    }
}
