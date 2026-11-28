//! The arc statement: a session's declared run of arcs.
//!
//! A session that lays out a run of arcs writes one `tugarcs` fence, a JSON
//! spec naming each arc, its brief, an optional label and an optional `after`
//! list; failing a fence, each line of its answer that is exactly an arc
//! command (`/arc <name> @<path>`) is read, in order, as the same thing with
//! no labels. This module reads both and checks a statement against the
//! disk, and applies one: [`state_arcs`] makes a session's queued arcs on
//! each cycle match the run it stated.
//!
//! It is three parts: [`parse`] reads a statement out of an answer, beside
//! the fixture the TypeScript twin runs too; [`store`] keeps each session
//! line's latest statement; and [`apply`] makes the cycles match one.

pub mod apply;
pub mod parse;
pub mod store;

pub use apply::*;
pub use parse::*;
pub use store::*;
