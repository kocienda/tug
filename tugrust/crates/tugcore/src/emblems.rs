//! The hundred emblems a callsign is drawn from, and the one rule that gives
//! them out.
//!
//! An emblem is held by everything open on the deck: each line of work wears
//! its own, and each cycle one its arcs share. tugcast is the one giver, at a
//! line's birth and the first time it projects a cycle that has none; this
//! module is the choice it makes, with no IO, so it can be held to its rule
//! by tests over plain lists.
//!
//! The rule:
//!
//! - **Unique among the open.** An emblem something open already holds is
//!   not given while one is free. Uniqueness is among the open, never across
//!   history: an emblem a closed cycle or an ended session held is free again.
//! - **Unlike the neighbours.** The newcomer's emblem comes from the family
//!   the open hold fewest of, so a deck's emblems spread across the twenty
//!   families before any family gives a second one. Ties go to the earlier
//!   family, then the earlier emblem, in the giving-out order below.
//! - **Shared past a hundred.** When every emblem is held, the newcomer
//!   shares one: from the least-held family, the emblem held fewest times,
//!   preferring one whose holders are all in another workspace, so the two
//!   that look alike are as far apart as the deck allows.
//!
//! The ids and their order are the deck's (`tugdeck/src/lib/emblems.ts`),
//! which draws them; a test here reads that file and fails on any drift.

/// The twenty families of five, in giving-out order. Each id is the deck's
/// emblem id, which never changes once given out.
///
/// An id leaves the set only by retirement, never by being renamed or given
/// another picture. A record still wearing a retired id wears nothing the
/// set knows ([`is_emblem`] is false), and is given a fresh emblem when it is
/// next opened or projected, as a record with none is. Retired: `shell`,
/// `star`, `bolt`, `rocket`, `hammer`, `hourglass` and `bulb`, whose pictures
/// the app draws for other things.
pub const EMBLEM_FAMILIES: [[&str; 5]; 20] = [
    ["anchor", "boat", "fish", "snail", "shrimp"],
    ["sun", "moon", "satellite", "cloud", "wind"],
    ["snow", "rainbow", "umbrella", "tornado", "drone"],
    ["leaf", "pine", "palm", "sprout", "rose"],
    ["mountain", "flame", "tent", "castle", "temple"],
    ["apple", "cherry", "cone", "pizza", "wheat"],
    ["bird", "cat", "bug", "paw", "ghost"],
    ["key", "crown", "gem", "heart", "trophy"],
    ["shovel", "scissors", "sword", "shield", "hex"],
    ["backpack", "lamp", "glasses", "note", "bike"],
    ["dice", "puzzle", "spade", "knight", "joystick"],
    ["gift", "popper", "mask", "ribbon", "cane"],
    ["atom", "telescope", "globe", "cap", "dna"],
    ["drum", "headphones", "camera", "clapper", "ticket"],
    ["plane", "car", "bus", "tractor", "helicopter"],
    ["palette", "scale", "helmet", "hand", "factory"],
    ["house", "shirt", "piggy", "bath", "luggage"],
    ["cup", "utensils", "milk", "amphora", "magnet"],
    ["rabbit", "worm", "crane", "bone", "footprints"],
    ["map", "scroll", "flag", "signpost", "skull"],
];

/// Every emblem id, in giving-out order.
pub fn emblem_ids() -> impl Iterator<Item = &'static str> {
    EMBLEM_FAMILIES
        .iter()
        .flat_map(|family| family.iter().copied())
}

/// Whether `id` is one of the hundred.
pub fn is_emblem(id: &str) -> bool {
    emblem_ids().any(|known| known == id)
}

/// How many tints an emblem may wear: the chart's series hues, 1 to 8. An
/// emblem with no tint wears the ink.
pub const EMBLEM_TINTS: u8 = 8;

/// A stored tint as an emblem wears it: a series hue 1 to 8, or `None` for
/// the ink. Anything else a record holds reads as the ink.
pub fn emblem_tint(value: Option<i64>) -> Option<u8> {
    value
        .filter(|t| (1..=i64::from(EMBLEM_TINTS)).contains(t))
        .and_then(|t| u8::try_from(t).ok())
}

/// Something open that holds an emblem, and the workspace it is open in.
///
/// The workspace is a project directory in its stored, canonical form
/// ([L29]); two holders in one workspace are neighbours on one deck page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EmblemHolder {
    pub emblem: String,
    pub workspace: String,
}

impl EmblemHolder {
    pub fn new(emblem: impl Into<String>, workspace: impl Into<String>) -> Self {
        Self {
            emblem: emblem.into(),
            workspace: workspace.into(),
        }
    }
}

/// The emblem to give a newcomer in `workspace`, given what the open already
/// hold. A holder whose emblem is not one of the hundred is not counted.
pub fn choose_emblem(holders: &[EmblemHolder], workspace: &str) -> &'static str {
    let held: Vec<bool> = emblem_ids()
        .map(|id| holders.iter().any(|h| h.emblem == id))
        .collect();
    let any_free = held.iter().any(|h| !h);
    let eligible: Vec<bool> = held.iter().map(|&h| !any_free || !h).collect();
    choose_emblem_among(holders, workspace, &eligible)
}

/// [`choose_emblem`]'s order, applied to the emblems `eligible` allows (one
/// flag per emblem, in giving-out order): the least-held family first, then
/// the least-held emblem, then the one fewest neighbours in `workspace` wear.
/// With nothing eligible, the first emblem.
pub fn choose_emblem_among(
    holders: &[EmblemHolder],
    workspace: &str,
    eligible: &[bool],
) -> &'static str {
    // Per emblem, in giving-out order: how many hold it, and how many of
    // those are in the newcomer's own workspace.
    let mut held = [0usize; 100];
    let mut beside = [0usize; 100];
    for holder in holders {
        if let Some(i) = emblem_ids().position(|id| id == holder.emblem) {
            held[i] += 1;
            if holder.workspace == workspace {
                beside[i] += 1;
            }
        }
    }
    let family_held: Vec<usize> = (0..EMBLEM_FAMILIES.len())
        .map(|f| held[f * 5..f * 5 + 5].iter().sum())
        .collect();
    let best = (0..100)
        .filter(|&i| eligible.get(i).copied().unwrap_or(false))
        .min_by_key(|&i| (family_held[i / 5], held[i], beside[i], i))
        .unwrap_or(0);
    EMBLEM_FAMILIES[best / 5][best % 5]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn hold(emblems: &[&str], workspace: &str) -> Vec<EmblemHolder> {
        emblems
            .iter()
            .map(|e| EmblemHolder::new(*e, workspace))
            .collect()
    }

    /// Give `n` emblems in turn, each newcomer added to the open.
    fn give(n: usize, workspace: &str) -> Vec<EmblemHolder> {
        let mut open = Vec::new();
        for _ in 0..n {
            let e = choose_emblem(&open, workspace);
            open.push(EmblemHolder::new(e, workspace));
        }
        open
    }

    #[test]
    fn the_set_is_a_hundred_unique_ids_in_twenty_families_of_five() {
        let ids: Vec<&str> = emblem_ids().collect();
        assert_eq!(ids.len(), 100);
        assert_eq!(ids.iter().collect::<HashSet<_>>().len(), 100);
        assert!(is_emblem("anchor") && is_emblem("skull"));
        assert!(!is_emblem("nonesuch"));
    }

    #[test]
    fn the_ids_are_the_decks_in_the_decks_order() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../tugdeck/src/lib/emblems.ts");
        let source = std::fs::read_to_string(&path).expect("the deck's emblem set");
        let deck: Vec<&str> = source
            .split("e(\"")
            .skip(1)
            .filter_map(|rest| rest.split('"').next())
            .collect();
        let ours: Vec<&str> = emblem_ids().collect();
        assert_eq!(
            deck, ours,
            "tugdeck/src/lib/emblems.ts and EMBLEM_FAMILIES drifted"
        );
    }

    #[test]
    fn an_empty_deck_gives_the_first_emblem() {
        assert_eq!(choose_emblem(&[], "/w"), "anchor");
    }

    #[test]
    fn the_least_held_family_gives_first() {
        // Sea holds two, Sky one: the next comes from Air, the first family
        // nothing holds.
        let open = hold(&["anchor", "boat", "sun"], "/w");
        assert_eq!(choose_emblem(&open, "/w"), "snow");
        // Twenty newcomers in turn take one from each family before any
        // family gives a second.
        let firsts: Vec<String> = give(20, "/w").into_iter().map(|h| h.emblem).collect();
        let expected: Vec<String> = EMBLEM_FAMILIES.iter().map(|f| f[0].to_string()).collect();
        assert_eq!(firsts, expected);
    }

    #[test]
    fn nothing_held_is_given_while_one_is_free() {
        let open = give(100, "/w");
        let distinct: HashSet<&str> = open.iter().map(|h| h.emblem.as_str()).collect();
        assert_eq!(
            distinct.len(),
            100,
            "a hundred newcomers wear a hundred emblems"
        );
        // Ninety-nine held: the one left is the one given, wherever it is.
        let ninety_nine: Vec<EmblemHolder> =
            open.into_iter().filter(|h| h.emblem != "crane").collect();
        assert_eq!(choose_emblem(&ninety_nine, "/w"), "crane");
    }

    #[test]
    fn an_emblem_is_given_again_once_its_holder_closes() {
        let mut open = give(20, "/w");
        // The Sky holder closes: Sky is now the least-held family, and its
        // freed emblem is given again.
        open.retain(|h| h.emblem != "sun");
        assert_eq!(choose_emblem(&open, "/w"), "sun");
    }

    #[test]
    fn past_a_hundred_the_newcomer_shares_with_a_holder_in_another_workspace() {
        // Fifty held in this workspace and fifty in another: the newcomer
        // shares an emblem, and the holder it shares with is elsewhere.
        let ids: Vec<&str> = emblem_ids().collect();
        let mut open = hold(&ids[..50], "/here");
        open.extend(hold(&ids[50..], "/there"));
        let shared = choose_emblem(&open, "/here");
        let holder = open.iter().find(|h| h.emblem == shared).unwrap();
        assert_eq!(holder.workspace, "/there");
        // And from the least-held family: one held twice is passed over.
        let mut open = hold(&ids, "/there");
        open.extend(hold(&["dice"], "/elsewhere"));
        let shared = choose_emblem(&open, "/here");
        assert_eq!(shared, "anchor");
        open.extend(hold(&["anchor"], "/elsewhere"));
        assert_eq!(choose_emblem(&open, "/here"), "sun");
    }

    #[test]
    fn a_holder_wearing_an_unknown_id_is_not_counted() {
        let open = hold(&["nonesuch", "retired"], "/w");
        assert_eq!(choose_emblem(&open, "/w"), "anchor");
    }
}
