//! The counters of a loop inside loops, as `tugtool report level` posts them.
//!
//! A run holds one [`Level`] per counter, outermost first, in the order the
//! counters first reported. Each report moves one counter, and the fold is
//! what knows the others, so the verb keeps no state.
//!
//! **A pass** is one walk of a counter from its first place to its last.
//! Inside a pass a counter only goes up: a report of a lower place is late and
//! is dropped, so nothing that landed is taken back. A counter goes back to
//! its start in two ways, and each is a new pass, counted in [`Level::pass`]:
//! one outside it moved on, or it reported its first place again.
//!
//! A counter that has been started over holds its row with no place until it
//! next reports, so a figure never loses a line.
//!
//! Pure: no clock, no IO.

/// One counter's report: which of how many it is on now.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Deserialize)]
pub struct LevelReport {
    /// What the counter counts, singular (`movie`).
    pub name: String,
    /// The one in hand, counting from 1; 0 before the first.
    pub n: u64,
    pub total: u64,
    /// What the one in hand is called (`h1`).
    #[serde(default)]
    pub item: Option<String>,
    /// The one in hand failed.
    #[serde(default)]
    pub failed: bool,
    /// Why it failed, in a line.
    #[serde(default)]
    pub title: Option<String>,
}

/// One counter as it stands. Its JSON is what a `report` frame carries.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct Level {
    pub name: String,
    pub n: u64,
    pub total: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    /// How many times the counter has been started over.
    pub pass: u64,
    /// The places of this pass that failed, or held something that did.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub failed: Vec<u64>,
}

impl Level {
    fn start_over(&mut self) {
        self.pass += 1;
        self.n = 0;
        self.item = None;
        self.failed.clear();
    }
}

/// The most failures a run names one by one; `failures` counts them all.
const REDS_CAP: usize = 100;

/// A run's counters, and what failed under them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Levels {
    /// Outermost first.
    pub counters: Vec<Level>,
    /// Every failure, those past [`REDS_CAP`] included.
    pub failures: u64,
    /// The failures as unit rows, each named by the place of every counter
    /// down to the one that failed (`h1, base, run 2`).
    pub reds: Vec<serde_json::Value>,
}

impl Levels {
    /// Take one counter's report. `false` when it was late and changed nothing.
    pub fn take(&mut self, report: &LevelReport) -> bool {
        let at = match self.counters.iter().position(|c| c.name == report.name) {
            Some(at) => at,
            None => {
                self.counters.push(Level {
                    name: report.name.clone(),
                    ..Level::default()
                });
                self.counters.len() - 1
            }
        };
        let (outer, inner) = self.counters.split_at_mut(at + 1);
        let held = &mut outer[at];
        if report.n < held.n {
            if report.n > 1 {
                return false;
            }
            held.start_over();
        }
        if report.n != held.n {
            for level in inner.iter_mut().filter(|level| level.n > 0) {
                level.start_over();
            }
        }
        held.n = report.n;
        held.total = report.total.max(report.n);
        held.item = report.item.clone();
        if report.failed && report.n > 0 && !held.failed.contains(&report.n) {
            self.fail(at, report.title.as_deref());
        }
        true
    }

    /// The place in hand at `at` failed, and with it every place around it.
    fn fail(&mut self, at: usize, title: Option<&str>) {
        for level in &mut self.counters[..=at] {
            if level.n > 0 && !level.failed.contains(&level.n) {
                level.failed.push(level.n);
            }
        }
        if self.reds.len() < REDS_CAP {
            let name: Vec<&str> = self.counters[..=at]
                .iter()
                .filter_map(|level| level.item.as_deref())
                .collect();
            let name = if name.is_empty() {
                format!("{} {}", self.counters[at].name, self.counters[at].n)
            } else {
                name.join(", ")
            };
            let mut row =
                serde_json::json!({"name": name, "status": "fail", "index": self.reds.len()});
            if let Some(title) = title {
                row["title"] = title.into();
            }
            self.reds.push(row);
        }
        self.failures += 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(name: &str, n: u64, total: u64, item: &str) -> LevelReport {
        LevelReport {
            name: name.into(),
            n,
            total,
            item: Some(item.into()),
            ..LevelReport::default()
        }
    }

    /// Each counter's name, place and pass.
    fn places(levels: &Levels) -> Vec<(&str, u64, u64)> {
        levels
            .counters
            .iter()
            .map(|c| (c.name.as_str(), c.n, c.pass))
            .collect()
    }

    #[test]
    fn an_inner_counter_starts_a_new_pass_when_the_one_outside_it_moves() {
        let mut levels = Levels::default();
        for report in [
            at("movie", 1, 2, "h1"),
            at("run", 1, 3, "run 1"),
            at("run", 3, 3, "run 3"),
        ] {
            assert!(levels.take(&report));
        }
        assert_eq!(places(&levels), [("movie", 1, 0), ("run", 3, 0)]);

        levels.take(&at("movie", 2, 2, "h2"));
        assert_eq!(places(&levels), [("movie", 2, 0), ("run", 0, 1)]);
        assert_eq!(levels.counters[1].total, 3, "its row holds its size");
        assert_eq!(levels.counters[1].item, None);

        levels.take(&at("run", 1, 3, "run 1"));
        assert_eq!(
            places(&levels),
            [("movie", 2, 0), ("run", 1, 1)],
            "the first place of the pass the outer counter began"
        );
    }

    #[test]
    fn a_counter_that_posts_its_place_again_moves_nothing_inside_it() {
        let mut levels = Levels::default();
        levels.take(&at("movie", 1, 2, "h1"));
        levels.take(&at("run", 2, 3, "run 2"));
        levels.take(&at("movie", 1, 2, "h1"));
        assert_eq!(places(&levels), [("movie", 1, 0), ("run", 2, 0)]);
    }

    #[test]
    fn a_lower_place_is_late_and_the_first_place_again_is_a_new_pass() {
        let mut levels = Levels::default();
        levels.take(&at("run", 3, 3, "run 3"));
        let held = levels.clone();
        assert!(!levels.take(&at("run", 2, 3, "run 2")));
        assert_eq!(levels, held, "nothing that landed is taken back");
        assert!(levels.take(&at("run", 1, 3, "run 1")));
        assert_eq!(places(&levels), [("run", 1, 1)]);
    }

    #[test]
    fn a_failure_marks_every_counter_around_it_and_outlives_the_inner_pass() {
        let mut levels = Levels::default();
        levels.take(&at("movie", 1, 2, "h1"));
        levels.take(&at("run", 2, 3, "run 2"));
        let failed = LevelReport {
            failed: true,
            title: Some("a frame differs".into()),
            ..at("run", 2, 3, "run 2")
        };
        levels.take(&failed);
        levels.take(&failed);
        assert_eq!(levels.failures, 1, "said twice, it is one failure");
        assert_eq!(levels.counters[0].failed, [1]);
        assert_eq!(levels.counters[1].failed, [2]);
        assert_eq!(
            levels.reds,
            [serde_json::json!({
                "name": "h1, run 2", "status": "fail", "index": 0, "title": "a frame differs",
            })]
        );

        levels.take(&at("movie", 2, 2, "h2"));
        assert_eq!(levels.counters[0].failed, [1]);
        assert!(levels.counters[1].failed.is_empty());
        assert_eq!((levels.failures, levels.reds.len()), (1, 1));
    }

    #[test]
    fn failures_past_the_cap_are_counted_and_not_named() {
        let mut levels = Levels::default();
        for n in 1..=REDS_CAP as u64 + 5 {
            levels.take(&LevelReport {
                failed: true,
                ..at("run", n, 200, "r")
            });
        }
        assert_eq!(levels.reds.len(), REDS_CAP);
        assert_eq!(levels.failures, REDS_CAP as u64 + 5);
    }
}
