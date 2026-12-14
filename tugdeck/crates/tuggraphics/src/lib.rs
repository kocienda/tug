//! Tug's graphics language.
//!
//! [`draw`] is layer 0: a JSON drawing language and its SVG renderer.
//! [`chart`] is layer 1: chart specs, compiled through closed forms into
//! layer 0 programs.
//! [`diagram`] is layer 1 beside it: diagrams of code, compiled through
//! closed forms into the same layer 0, each with a keyed table.
//! [`folio`] stands apart from both: finished plates in their own inks,
//! which nest charts and diagrams without changing how either draws.
//! [`measure`] is the contract text layout is measured against. Every
//! number this crate writes goes through its own formatter, never through
//! `f64`'s `Display` or `serde_json`'s number printing, so the page's WASM
//! build and a native build resolved from a different lockfile write the
//! same bytes.

pub mod chart;
pub mod diagram;
pub mod draw;
#[cfg(feature = "font")]
pub mod face;
#[cfg(feature = "font")]
pub mod folio;
pub mod measure;
mod num;

pub use chart::{
    compile_round, compile_with, find_text, validate, ChartError, CompileOpts, Compiled, Layers,
    Round,
};
pub use diagram::wires::{map_wires, WirePath, Wires};
pub use draw::{
    parse_program, render_program, render_svg, DrawError, Palette, Program, RenderOpts,
};
#[cfg(feature = "font")]
pub use face::FaceMeasurer;
pub use measure::{
    fit_text, run_rounds, Fit, FixedMetrics, Ink, Measure, MeasureRequest, MeasureTable, Metrics,
    RoundOutcome, TypeRole,
};
