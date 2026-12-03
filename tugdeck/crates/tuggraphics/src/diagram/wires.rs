//! The cycle map's wires, drawn by the diagram pen.
//!
//! The map lays out its own tiles and routes its own wires; this is where
//! a routed wire gets the diagrams' look. A wire comes in as a right-angled
//! run of points and goes out as SVG path data for its line and its head,
//! drawn by the same connector every diagram form draws with, at a scale
//! that suits the map's compact gaps. So the map and the diagrams cannot
//! drift: there is one connector, and the map only says where.
//!
//! The source is JSON:
//!
//! ```json
//! {"scale": 0.64, "wires": [{"points": [[0, 10], [12, 10], [12, 40], [30, 40]], "dashed": true}]}
//! ```
//!
//! Each wire's consecutive points differ on one axis only, and its last
//! run is at least as long as the head, so the head always lies along the
//! line. A wire's colour is not the engine's: the map tones it in CSS,
//! where hover and choice already write it.

use serde::{Deserialize, Serialize};

use super::pen::{connector_paths, Head, Pt, EDGE_DASH, EDGE_WIDTH, HEAD, ORIGIN_DOT};
use crate::chart::ChartError;
use crate::draw::path_d;

/// The largest scale a map may ask for: past it a wire is no longer the
/// compact connector the entry point exists for.
pub const MAX_SCALE: f64 = 4.0;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    scale: f64,
    wires: Vec<WireIn>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WireIn {
    points: Vec<[f64; 2]>,
    #[serde(default)]
    dashed: bool,
}

/// One wire, drawn: its stroke's path, its filled head's path, the
/// stroke's width and dash (empty when solid), and the dot it may start
/// with as `[cx, cy, r]`.
#[derive(Debug, Serialize, PartialEq)]
pub struct WirePath {
    pub line: String,
    pub head: String,
    pub width: f64,
    pub dash: Vec<f64>,
    pub origin: [f64; 3],
}

/// Every wire drawn, or every reason a source could not be.
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum Wires {
    Done { wires: Vec<WirePath> },
    Invalid { errors: Vec<ChartError> },
}

fn error(path: String, message: &str) -> ChartError {
    ChartError {
        path,
        message: message.to_string(),
    }
}

/// The errors in one wire, addressed under `/wires/<i>`.
fn check(i: usize, wire: &WireIn, scale: f64, errors: &mut Vec<ChartError>) {
    let at = format!("/wires/{i}/points");
    let pts = &wire.points;
    if pts.len() < 2 {
        errors.push(error(at, "a wire needs at least two points"));
        return;
    }
    for (j, p) in pts.iter().enumerate() {
        if !p[0].is_finite() || !p[1].is_finite() {
            errors.push(error(
                format!("{at}/{j}"),
                "a point must be two finite numbers",
            ));
            return;
        }
    }
    for (j, w) in pts.windows(2).enumerate() {
        let (dx, dy) = (w[1][0] - w[0][0], w[1][1] - w[0][1]);
        if (dx == 0.0) == (dy == 0.0) {
            errors.push(error(
                format!("{at}/{}", j + 1),
                "each run moves along one axis only, and moves",
            ));
            return;
        }
    }
    let (a, b) = (pts[pts.len() - 2], pts[pts.len() - 1]);
    if (b[0] - a[0]).abs() + (b[1] - a[1]).abs() < HEAD * scale {
        errors.push(error(
            format!("{at}/{}", pts.len() - 1),
            "the last run is shorter than the head",
        ));
    }
}

/// The map's routed wires, drawn by the pen's connector at the source's
/// scale.
pub fn map_wires(source: &str) -> Wires {
    let src: Source = match serde_json::from_str(source) {
        Ok(src) => src,
        Err(e) => {
            return Wires::Invalid {
                errors: vec![error(String::new(), &e.to_string())],
            }
        }
    };
    let scale = src.scale;
    if !(scale.is_finite() && scale > 0.0 && scale <= MAX_SCALE) {
        return Wires::Invalid {
            errors: vec![error(
                "/scale".into(),
                "the scale is a number above 0 and at most 4",
            )],
        };
    }
    let mut errors = Vec::new();
    for (i, wire) in src.wires.iter().enumerate() {
        check(i, wire, scale, &mut errors);
    }
    if !errors.is_empty() {
        return Wires::Invalid { errors };
    }
    let wires = src
        .wires
        .iter()
        .map(|wire| {
            let pts: Vec<Pt> = wire.points.iter().map(|p| (p[0], p[1])).collect();
            let (line, head) =
                connector_paths(&pts, Head::Filled, scale).expect("a checked wire has two points");
            WirePath {
                line: path_d(&line),
                head: head.map(|h| path_d(&h)).unwrap_or_default(),
                width: EDGE_WIDTH * scale,
                dash: if wire.dashed {
                    EDGE_DASH.iter().map(|d| d * scale).collect()
                } else {
                    Vec::new()
                },
                origin: [pts[0].0, pts[0].1, ORIGIN_DOT * scale],
            }
        })
        .collect();
    Wires::Done { wires }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drawn(source: &str) -> Vec<WirePath> {
        match map_wires(source) {
            Wires::Done { wires } => wires,
            Wires::Invalid { errors } => panic!("expected wires, got {errors:?}"),
        }
    }

    fn errors(source: &str) -> Vec<ChartError> {
        match map_wires(source) {
            Wires::Invalid { errors } => errors,
            Wires::Done { .. } => panic!("expected errors"),
        }
    }

    /// The numbers in a path, in order, whatever their commands.
    fn numbers(d: &str) -> Vec<f64> {
        d.split(|c: char| c.is_ascii_alphabetic() || c == ' ')
            .filter(|s| !s.is_empty())
            .map(|s| s.parse().unwrap())
            .collect()
    }

    #[test]
    fn a_straight_wire_stops_inside_its_head() {
        let w = &drawn(r#"{"scale": 1, "wires": [{"points": [[0, 10], [40, 10]]}]}"#)[0];
        // The stroke stops a pixel inside the 11 px head, so no seam shows.
        assert_eq!(w.line, "M0 10 L30 10");
        assert_eq!(w.head, "M40 10 L29 15.5 L29 4.5 Z");
        assert_eq!(w.width, 2.0);
        assert!(w.dash.is_empty());
        assert_eq!(w.origin, [0.0, 10.0, 3.5]);
    }

    #[test]
    fn every_turn_is_a_rounded_elbow() {
        let src = r#"{"scale": 1, "wires": [{"points": [[0, 0], [20, 0], [20, 40], [60, 40]]}]}"#;
        let w = &drawn(src)[0];
        // Two turns, each an 8 px elbow: in along the run, a curve round
        // the corner, out along the next.
        assert_eq!(w.line.matches('C').count(), 2);
        assert_eq!(
            w.line,
            "M0 0 L12 0 C20 0 20 0 20 8 L20 32 C20 40 20 40 28 40 L50 40"
        );
    }

    #[test]
    fn an_elbow_never_takes_more_than_half_a_run() {
        let src = r#"{"scale": 1, "wires": [{"points": [[0, 0], [6, 0], [6, 30]]}]}"#;
        let w = &drawn(src)[0];
        // The first run is 6 px, so the elbow turns on 3, not 8.
        assert!(w.line.starts_with("M0 0 L3 0 C6 0 6 0 6 3"));
    }

    #[test]
    fn the_head_lies_along_the_last_run() {
        // Down, then right: the head points right.
        let src = r#"{"scale": 1, "wires": [{"points": [[0, 0], [0, 30], [30, 30]]}]}"#;
        let n = numbers(&drawn(src)[0].head);
        assert_eq!(&n[..2], &[30.0, 30.0]);
        assert_eq!((n[2], n[4]), (19.0, 19.0));
        // Right, then down: the head points down, its base level across.
        let src = r#"{"scale": 1, "wires": [{"points": [[0, 0], [30, 0], [30, 30]]}]}"#;
        let n = numbers(&drawn(src)[0].head);
        assert_eq!(&n[..2], &[30.0, 30.0]);
        assert_eq!((n[3], n[5]), (19.0, 19.0));
        assert_ne!(n[2], n[4]);
    }

    #[test]
    fn the_scale_shrinks_the_head_width_and_dash() {
        let src = r#"{"scale": 0.5, "wires": [{"points": [[0, 10], [40, 10]], "dashed": true}]}"#;
        let w = &drawn(src)[0];
        assert_eq!(w.head, "M40 10 L34.5 12.75 L34.5 7.25 Z");
        // Half the head is 5.5 px, and the stroke stops half a pixel inside it.
        assert_eq!(w.line, "M0 10 L35 10");
        assert_eq!(w.width, 1.0);
        assert_eq!(w.dash, vec![3.0, 2.0]);
        assert_eq!(w.origin, [0.0, 10.0, 1.75]);
    }

    #[test]
    fn a_dashed_wire_takes_the_pens_dash() {
        let src = r#"{"scale": 1, "wires": [{"points": [[0, 0], [40, 0]], "dashed": true}, {"points": [[0, 9], [40, 9]]}]}"#;
        let w = drawn(src);
        assert_eq!(w[0].dash, vec![6.0, 4.0]);
        assert!(w[1].dash.is_empty());
    }

    #[test]
    fn a_run_off_the_axes_is_refused() {
        let e = errors(r#"{"scale": 1, "wires": [{"points": [[0, 0], [30, 30]]}]}"#);
        assert_eq!(e[0].path, "/wires/0/points/1");
        let e = errors(r#"{"scale": 1, "wires": [{"points": [[0, 0], [0, 0], [30, 0]]}]}"#);
        assert_eq!(e[0].path, "/wires/0/points/1");
    }

    #[test]
    fn a_last_run_shorter_than_the_head_is_refused() {
        let e = errors(r#"{"scale": 1, "wires": [{"points": [[0, 0], [0, 30], [8, 30]]}]}"#);
        assert_eq!(e[0].path, "/wires/0/points/2");
        // At a smaller scale the head is shorter, and the same run fits.
        drawn(r#"{"scale": 0.6, "wires": [{"points": [[0, 0], [0, 30], [8, 30]]}]}"#);
    }

    #[test]
    fn every_bad_wire_is_named() {
        let e = errors(
            r#"{"scale": 1, "wires": [{"points": [[0, 0]]}, {"points": [[0, 0], [40, 0]]}, {"points": [[0, 0], [5, 5]]}]}"#,
        );
        let paths: Vec<&str> = e.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(paths, vec!["/wires/0/points", "/wires/2/points/1"]);
    }

    #[test]
    fn a_bad_source_or_scale_is_refused() {
        assert_eq!(errors("[]")[0].path, "");
        assert_eq!(
            errors(r#"{"scale": 1, "wires": [], "tone": "x"}"#)[0].path,
            ""
        );
        assert_eq!(errors(r#"{"scale": 0, "wires": []}"#)[0].path, "/scale");
        assert_eq!(errors(r#"{"scale": 5, "wires": []}"#)[0].path, "/scale");
        assert_eq!(drawn(r#"{"scale": 1, "wires": []}"#), vec![]);
    }
}
