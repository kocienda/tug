//! The emblems the deck's open cycles hold, as tugcast last projected them.
//!
//! A cycle's emblem is stored on its record (`tugarc_core::cycle`), in the
//! checkout's store, and tugcast reads those records only when it projects a
//! checkout's cycles. So the giving-out of every emblem — a line's at birth,
//! a cycle's on first projection — reads what the open cycles hold from here
//! rather than walking every checkout's store: each projection replaces its
//! own checkout's holders, which is exactly the set of cycles the deck can
//! show. A checkout the deck has never projected holds nothing here, and a
//! cycle that closes leaves at its checkout's next projection.
//!
//! Held by the session ledger, which is what every giver can reach. Leaf
//! lock: nothing is taken while it is held.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use tugcore::emblems::EmblemHolder;

/// Each projected checkout's open cycles' emblems.
#[derive(Debug, Default)]
pub(crate) struct CycleEmblems {
    by_root: HashMap<PathBuf, Vec<EmblemHolder>>,
}

impl CycleEmblems {
    /// Every open cycle's emblem, in every projected checkout.
    pub(crate) fn all(&self) -> Vec<EmblemHolder> {
        self.by_root.values().flatten().cloned().collect()
    }

    /// The open cycles' emblems in every projected checkout but `root`.
    pub(crate) fn except(&self, root: &Path) -> Vec<EmblemHolder> {
        self.by_root
            .iter()
            .filter(|(r, _)| r.as_path() != root)
            .flat_map(|(_, holders)| holders.iter().cloned())
            .collect()
    }

    /// Replace what `root`'s open cycles hold with `holders`.
    pub(crate) fn set(&mut self, root: &Path, holders: Vec<EmblemHolder>) {
        if holders.is_empty() {
            self.by_root.remove(root);
        } else {
            self.by_root.insert(root.to_path_buf(), holders);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_projection_replaces_only_its_own_checkouts_holders() {
        let mut book = CycleEmblems::default();
        book.set(Path::new("/a"), vec![EmblemHolder::new("sun", "/a")]);
        book.set(Path::new("/b"), vec![EmblemHolder::new("moon", "/b")]);
        assert_eq!(book.all().len(), 2);
        assert_eq!(
            book.except(Path::new("/a")),
            vec![EmblemHolder::new("moon", "/b")]
        );
        // `/a`'s cycle closed: its next projection holds nothing.
        book.set(Path::new("/a"), Vec::new());
        assert_eq!(book.all(), vec![EmblemHolder::new("moon", "/b")]);
    }
}
