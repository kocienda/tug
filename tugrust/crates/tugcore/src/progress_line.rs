//! Reading a progress bar out of the tail of a command's output.
//!
//! A command run in the background writes its output to a file — the
//! harness's output file, or a log it was redirected to — and a download in
//! it writes its progress there too, each update a line that overwrites the
//! last with a carriage return. This module reads the tail of such a file
//! and returns the newest line that is a progress bar it knows, parsed into
//! a reading: how far, of how much, how fast, and how long is left.
//!
//! It knows a small, named set of formats and draws nothing it does not
//! recognise, because a raw log line on a block is not progress:
//!
//! - **tqdm**, which huggingface_hub, transformers and most Python tooling
//!   draw with, and which writes its bars to a
//!   redirected file as readily as to a terminal:
//!   `name.ckpt (8 connections):  70%|███████   | 2.36G/3.36G [01:17<00:25, 42.7MB/s]`,
//!   and with no total `Fetching files: 12it [00:00, 82.42it/s]`.
//! - **curl**'s progress meter, which curl writes to stderr when its output
//!   goes to a file whether or not stderr is a terminal:
//!   ` 48 30.0M   48 14.5M    0     0   9.9M      0  0:00:03  0:00:01  0:00:02  9.9M`.
//!
//! `git clone` writes no progress when its stderr is not a terminal (only
//! `Cloning into '…'...`), so it has no format here; a clone run with
//! `--progress` shows nothing rather than something guessed at.
//!
//! The fixtures under `tests/fixtures/progress/` are what each tool wrote
//! to a redirected file.

use std::sync::OnceLock;

use regex::Regex;

use crate::run_shape::RunShape;

/// Which format a reading was read from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProgressFormat {
    Tqdm,
    Curl,
}

/// One progress line, parsed. Every field but `format` is optional, since
/// each format leaves some unsaid: tqdm with no total has no percent, and
/// curl names no file.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressReading {
    /// An amount when the line says how full its bar is, else open.
    pub shape: RunShape,
    pub format: ProgressFormat,
    /// What is coming down: tqdm's description, such as the file's name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// 0 to 100.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent: Option<f64>,
    /// How much is done, in `unit`s: bytes when the unit is `B`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub done: Option<f64>,
    /// How much there is in all, in `unit`s.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total: Option<f64>,
    /// What is counted: `B` for bytes, `it` for tqdm's items, or the unit
    /// a tqdm bar was given.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    /// `unit`s per second.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rate: Option<f64>,
    /// Seconds spent so far.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub elapsed_secs: Option<f64>,
    /// Seconds left, as the tool estimates them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub left_secs: Option<f64>,
}

/// The newest progress line in `tail`, the last bytes of an output file.
/// Lines split on both `\r` and `\n`, since a bar overwrites itself with a
/// carriage return. `whole` says whether `tail` starts at the file's start:
/// when it does not, its first line is a fragment cut mid-way and is never
/// read. `None` when no line in the tail is a progress line.
pub fn read_progress(tail: &[u8], whole: bool) -> Option<ProgressReading> {
    let text = String::from_utf8_lossy(tail);
    let mut lines: Vec<&str> = text.split(['\r', '\n']).collect();
    if !whole && !lines.is_empty() {
        lines.remove(0);
    }
    lines
        .into_iter()
        .rev()
        .map(str::trim_end)
        .filter(|l| !l.is_empty())
        .find_map(parse_line)
}

/// One line as a progress reading, or `None` when it is not one of the
/// formats this module knows.
pub fn parse_line(line: &str) -> Option<ProgressReading> {
    parse_tqdm(line)
        .or_else(|| parse_tqdm_open(line))
        .or_else(|| parse_curl(line))
}

/// tqdm with a total: `desc: pct%|bar| n/total [elapsed<left, rate(, postfix)]`.
fn parse_tqdm(line: &str) -> Option<ProgressReading> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(
            r"^(?:(?P<desc>.*?): ?)?\s*(?P<pct>\d{1,3})%\|[^|]*\| (?P<n>[\d.]+[kMGTPEZY]?)/(?P<total>[\d.]+[kMGTPEZY]?) \[(?P<elapsed>[\d:]+)<(?P<left>[\d:?]+), (?P<rate>[^,\]]+)(?:,[^\]]*)?\]$",
        )
        .expect("tqdm pattern")
    });
    let caps = re.captures(line.trim_start())?;
    let (rate, unit) = tqdm_rate(&caps["rate"]);
    Some(ProgressReading {
        shape: RunShape::Amount,
        format: ProgressFormat::Tqdm,
        name: desc(caps.name("desc").map(|m| m.as_str())),
        percent: caps["pct"].parse().ok(),
        done: si_number(&caps["n"]),
        total: si_number(&caps["total"]),
        unit,
        rate,
        elapsed_secs: clock_secs(&caps["elapsed"]),
        left_secs: clock_secs(&caps["left"]),
    })
}

/// tqdm with no total: `desc: n<unit> [elapsed, rate(, postfix)]`.
fn parse_tqdm_open(line: &str) -> Option<ProgressReading> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(
            r"^(?:(?P<desc>.*?): ?)?(?P<n>\d+(?:\.\d+)?[kMGTPEZY]?)(?P<unit>[A-Za-z]*) \[(?P<elapsed>[\d:]+), (?P<rate>[^,\]]+)(?:,[^\]]*)?\]$",
        )
        .expect("open tqdm pattern")
    });
    let caps = re.captures(line.trim_start())?;
    let (rate, rate_unit) = tqdm_rate(&caps["rate"]);
    let unit = Some(caps["unit"].to_string())
        .filter(|u| !u.is_empty())
        .or(rate_unit);
    Some(ProgressReading {
        shape: RunShape::Open,
        format: ProgressFormat::Tqdm,
        name: desc(caps.name("desc").map(|m| m.as_str())),
        percent: None,
        done: si_number(&caps["n"]),
        total: None,
        unit,
        rate,
        elapsed_secs: clock_secs(&caps["elapsed"]),
        left_secs: None,
    })
}

/// curl's meter row: `% total % received % xferd dload upload total spent left speed`.
fn parse_curl(line: &str) -> Option<ProgressReading> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        let size = r"[\d.]+[kMGTP]?";
        let clock = r"(?:--:--:--|\d+:\d\d:\d\d)";
        Regex::new(&format!(
            r"^\s*\d{{1,3}}\s+(?P<total>{size})\s+(?P<pct>\d{{1,3}})\s+(?P<got>{size})\s+\d{{1,3}}\s+{size}\s+{size}\s+{size}\s+{clock}\s+(?P<spent>{clock})\s+(?P<left>{clock})\s+(?P<speed>{size})\s*$"
        ))
        .expect("curl pattern")
    });
    let caps = re.captures(line)?;
    // curl writes 0 for a total it does not know.
    let total = binary_number(&caps["total"]).filter(|t| *t > 0.0);
    Some(ProgressReading {
        shape: total.map_or(RunShape::Open, |_| RunShape::Amount),
        format: ProgressFormat::Curl,
        name: None,
        percent: total.and_then(|_| caps["pct"].parse().ok()),
        done: binary_number(&caps["got"]),
        total,
        unit: Some("B".to_string()),
        rate: binary_number(&caps["speed"]),
        elapsed_secs: clock_secs(&caps["spent"]),
        left_secs: clock_secs(&caps["left"]),
    })
}

/// A tqdm description, or none for an empty one.
fn desc(text: Option<&str>) -> Option<String> {
    text.map(str::trim)
        .filter(|d| !d.is_empty())
        .map(str::to_string)
}

/// A tqdm rate as units per second, and the unit it names: `42.7MB/s` is
/// 42.7e6 of `B`, `19.70it/s` is 19.7 of `it`, `1.23s/it` is one `it` every
/// 1.23 s, and `?B/s` (no rate yet) is no rate but still names `B`.
fn tqdm_rate(text: &str) -> (Option<f64>, Option<String>) {
    let text = text.trim();
    let Some(per_sec) = text.strip_suffix("/s") else {
        // `1.23s/it`: tqdm's rate turned over when a unit takes over a second.
        return match text.split_once("s/") {
            Some((number, unit)) => {
                let per = number.parse::<f64>().ok().filter(|p| *p > 0.0);
                (per.map(|p| 1.0 / p), Some(unit.to_string()))
            }
            None => (None, None),
        };
    };
    if let Some(unit) = per_sec.strip_prefix('?') {
        return (None, Some(unit.to_string()).filter(|u| !u.is_empty()));
    }
    let split = per_sec
        .find(|c: char| !(c.is_ascii_digit() || c == '.'))
        .unwrap_or(per_sec.len());
    let (number, rest) = per_sec.split_at(split);
    let Ok(number) = number.parse::<f64>() else {
        return (None, None);
    };
    // A scale prefix is a prefix only when a unit follows it: `MB` is mega
    // bytes, while a bare `M` would be a unit called M.
    let mut chars = rest.chars();
    match (chars.next(), chars.as_str()) {
        (Some(prefix), unit) if !unit.is_empty() && si_scale(prefix).is_some() => (
            Some(number * si_scale(prefix).unwrap_or(1.0)),
            Some(unit.to_string()),
        ),
        _ => (
            Some(number),
            Some(rest.to_string()).filter(|u| !u.is_empty()),
        ),
    }
}

/// tqdm's unit scale: SI, powers of 1000.
fn si_scale(prefix: char) -> Option<f64> {
    let power = "kMGTPEZY".find(prefix)? as i32 + 1;
    Some(1000f64.powi(power))
}

/// A tqdm count, `2.36G` or `989M` or `12`, scaled by powers of 1000.
fn si_number(text: &str) -> Option<f64> {
    scaled(text, 1000.0)
}

/// A curl size, `14.5M` or `4700k`, scaled by powers of 1024.
fn binary_number(text: &str) -> Option<f64> {
    scaled(text, 1024.0)
}

fn scaled(text: &str, base: f64) -> Option<f64> {
    let text = text.trim();
    let last = text.chars().last()?;
    let (number, power) = if last.is_ascii_digit() || last == '.' {
        (text, 0)
    } else {
        let power = "kMGTPEZY".find(last)? as i32 + 1;
        (&text[..text.len() - last.len_utf8()], power)
    };
    number.parse::<f64>().ok().map(|n| n * base.powi(power))
}

/// A clock as seconds: `01:17`, `1:02:03`, `0:00:03`. `?` and `--:--:--`
/// are a time not yet known.
fn clock_secs(text: &str) -> Option<f64> {
    let mut secs = 0.0;
    for part in text.split(':') {
        secs = secs * 60.0 + part.parse::<f64>().ok()?;
    }
    Some(secs)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TQDM: &str = include_str!("../tests/fixtures/progress/tqdm-downloads.txt");
    const CURL: &str = include_str!("../tests/fixtures/progress/curl-http.txt");
    const GIT: &str = include_str!("../tests/fixtures/progress/git-clone-no-tty.txt");

    /// The fixture up to the end of the line that contains `marker`, as the
    /// file stood when that line was the newest.
    fn up_to(fixture: &str, marker: &str) -> &'static [u8] {
        let at = fixture.find(marker).expect("marker in fixture");
        let end = fixture[at..]
            .find(['\r', '\n'])
            .map_or(fixture.len(), |e| at + e);
        Box::leak(fixture[..end].to_string().into_boxed_str()).as_bytes()
    }

    fn close(a: Option<f64>, b: f64) -> bool {
        a.is_some_and(|a| (a - b).abs() <= b.abs() * 1e-9 + 1e-9)
    }

    #[test]
    fn the_line_the_brief_quotes_reads_as_a_named_byte_download() {
        let r = parse_line(
            "flito_4step_dmdinit.ckpt (8 connections):  70%|███████   | 2.36G/3.36G [01:17<00:25, 42.7MB/s]",
        )
        .unwrap();
        assert_eq!(r.format, ProgressFormat::Tqdm);
        assert_eq!(
            r.name.as_deref(),
            Some("flito_4step_dmdinit.ckpt (8 connections)")
        );
        assert_eq!(r.percent, Some(70.0));
        assert!(close(r.done, 2.36e9) && close(r.total, 3.36e9), "{r:?}");
        assert_eq!(r.unit.as_deref(), Some("B"));
        assert!(close(r.rate, 42.7e6), "{r:?}");
        assert_eq!(r.elapsed_secs, Some(77.0));
        assert_eq!(r.left_secs, Some(25.0));
    }

    #[test]
    fn a_tqdm_file_mid_download_reads_its_newest_bar() {
        let r = read_progress(up_to(TQDM, "989M/1.13G"), true).unwrap();
        assert_eq!(r.name.as_deref(), Some("flito_text_encoder.safetensors"));
        assert_eq!(r.percent, Some(88.0));
        assert!(close(r.done, 989e6) && close(r.total, 1.13e9), "{r:?}");
        assert!(close(r.rate, 2.42e9), "{r:?}");
        assert_eq!(r.unit.as_deref(), Some("B"));
    }

    #[test]
    fn several_files_in_turn_each_read_under_their_own_name() {
        let first = read_progress(up_to(TQDM, "1.02G/1.02G"), true).unwrap();
        assert_eq!(first.name.as_deref(), Some("flito_vae.safetensors"));
        let second = read_progress(up_to(TQDM, "3.36G/3.36G"), true).unwrap();
        assert_eq!(
            second.name.as_deref(),
            Some("flito_4step_dmdinit.ckpt (8 connections)")
        );
        assert_eq!(second.percent, Some(100.0));
    }

    #[test]
    fn a_bar_with_no_rate_yet_still_names_its_unit() {
        let r = read_progress(up_to(TQDM, "0.00/1.02G"), true).unwrap();
        assert_eq!(r.percent, Some(0.0));
        assert_eq!(r.rate, None);
        assert_eq!(r.left_secs, None);
        assert_eq!(r.unit.as_deref(), Some("B"));
    }

    #[test]
    fn an_item_bar_and_an_open_bar_read_in_items() {
        let shards = read_progress(up_to(TQDM, "2/4 [00:00<00:00, 18.79it/s]"), true).unwrap();
        assert_eq!(shards.name.as_deref(), Some("Loading checkpoint shards"));
        assert_eq!((shards.done, shards.total), (Some(2.0), Some(4.0)));
        assert_eq!(shards.shape, RunShape::Amount);
        assert_eq!(shards.unit.as_deref(), Some("it"));
        assert!(close(shards.rate, 18.79));

        // The whole file ends on a server's log line; the newest bar is the open one.
        let r = read_progress(TQDM.as_bytes(), true).unwrap();
        assert_eq!(r.name.as_deref(), Some("Fetching files"));
        assert_eq!((r.done, r.total, r.percent), (Some(12.0), None, None));
        assert_eq!(r.shape, RunShape::Open);
        assert_eq!(r.unit.as_deref(), Some("it"));
        assert!(close(r.rate, 82.42));
    }

    #[test]
    fn a_slow_bar_reads_its_seconds_per_item_as_a_rate() {
        let r = parse_line("Generating:  25%|██▌       | 1/4 [00:02<00:07, 2.50s/it]").unwrap();
        assert!(close(r.rate, 0.4), "{r:?}");
        assert_eq!(r.unit.as_deref(), Some("it"));
        assert_eq!(r.left_secs, Some(7.0));
        let bare = parse_line(" 50%|█████     | 5/10 [00:05<00:05,  1.00it/s]").unwrap();
        assert_eq!(bare.name, None, "a bar with no description has no name");
        assert_eq!(bare.percent, Some(50.0));
        let steps =
            parse_line("Sampling: 30%|███       | 3/10 [00:01<00:02, 3.20steps/s]").unwrap();
        assert!(
            close(steps.rate, 3.2),
            "a unit ending in s is not seconds per item: {steps:?}"
        );
        assert_eq!(steps.unit.as_deref(), Some("steps"));
    }

    #[test]
    fn curl_reads_its_meter_in_binary_sizes() {
        let r = read_progress(up_to(CURL, " 48 30.0M"), true).unwrap();
        assert_eq!(r.format, ProgressFormat::Curl);
        assert_eq!(r.name, None);
        assert_eq!(r.percent, Some(48.0));
        assert!(close(r.done, 14.5 * 1024.0 * 1024.0), "{r:?}");
        assert!(close(r.total, 30.0 * 1024.0 * 1024.0), "{r:?}");
        assert!(close(r.rate, 9.9 * 1024.0 * 1024.0), "{r:?}");
        assert_eq!(r.elapsed_secs, Some(1.0));
        assert_eq!(r.left_secs, Some(2.0));

        let done = read_progress(CURL.as_bytes(), true).unwrap();
        assert_eq!(done.percent, Some(100.0));
        assert_eq!(done.left_secs, None, "--:--:-- is no time");

        // The first row, before a byte has come, knows no total.
        let start = read_progress(up_to(CURL, "  0     0    0     0"), true).unwrap();
        assert_eq!((start.total, start.percent), (None, None));
        assert_eq!((start.shape, r.shape), (RunShape::Open, RunShape::Amount));
        assert_eq!(start.done, Some(0.0));
    }

    #[test]
    fn what_is_not_progress_yields_no_reading() {
        assert_eq!(
            read_progress(GIT.as_bytes(), true),
            None,
            "git to a file writes no progress"
        );
        assert_eq!(read_progress(b"", true), None);
        assert_eq!(
            read_progress(b"INFO:     Uvicorn running on http://0.0.0.0:8000\n", true),
            None
        );
        assert_eq!(parse_line("Downloading 70% done"), None);
        assert_eq!(
            read_progress(up_to(CURL, "Dload  Upload"), true),
            None,
            "curl's header is not a reading"
        );
    }

    #[test]
    fn a_tail_cut_mid_line_never_reads_its_fragment() {
        // The fragment is the only bar in the tail, and it is skipped.
        let cut = "ckpt (8 connections):  70%|███████   | 2.36G/3.36G [01:17<00:25, 42.7MB/s]\nINFO: ready\n";
        assert_eq!(read_progress(cut.as_bytes(), false), None);
        assert!(read_progress(cut.as_bytes(), true).is_some());
        // A tail that starts inside a UTF-8 bar character is read past.
        let bytes = up_to(TQDM, "989M/1.13G");
        let tail = &bytes[bytes.len() - 300..];
        let r = read_progress(tail, false).unwrap();
        assert_eq!(r.name.as_deref(), Some("flito_text_encoder.safetensors"));
    }

    #[test]
    fn a_reading_serializes_for_the_deck_in_camel_case() {
        let r = parse_line("x.bin:  50%|█████     | 1.00G/2.00G [00:10<00:10, 100MB/s]").unwrap();
        let json = serde_json::to_value(&r).unwrap();
        assert_eq!(json["format"], "tqdm");
        assert_eq!(json["leftSecs"], 10.0);
        assert_eq!(json["elapsedSecs"], 10.0);
        assert_eq!(json["name"], "x.bin");
    }
}
