<!-- tug-brief: 14b491d1 -->
# Library adoption, first stage

**Purpose:** Some of the library's inconsistency needs no decision at all: names the vocabulary table already ruled on and code never took, and feature CSS that restyles a primitive to get something the primitive already offers as a prop. This arc collects those, as the first change the user lives with.

---

## Purpose {#purpose}

The user asked for the consistency work in stages: "Let's do a group of changes. Digest them, restart the app, use it a little bit, go onto the next one." The first stage is the one with the least to argue about: no new ruling and no new API. The findings and shared rulings are in `briefs/component-library-baseline-brief.md`; labels below prefixed *baseline* are that brief's.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/tugways/` unless they begin elsewhere.

**[F01] Eight renames are on the allowlist as deferred.** Rule V02 in `tugdeck/scripts/component-conformance-allowlist.json`: `subject` and `meta` on `tug-quiet-line.tsx`; `hint` and `meta` on `tug-popup-list.tsx`; `detail` on `tug-step-row.tsx`; `controls` on `tug-accordion.tsx` and on `tug-transcript-entry.tsx`; `position` on `tug-bulletin.tsx`. Each entry's reason says it is renamed "when the component is next reworked". The winners are in the table: `description`, `trailing`, `placement`. **(verified, from the allowlist)**

**[F02] The table gives `detail` on `TugStepRow` a row of its own.** The vocabulary table's "Step detail" row keeps `detail` and `detailPlacement` on `TugStepRow` as a node a host paints into, while the allowlist entry says the same prop is to become `description`. The two disagree. **(verified by reading both)**

**[F03] Four callbacks sit outside the presence axis.** `onToggle` on `TugBlockFoldCue`, where `TugFoldHeader` already moved to `onOpenChange`; `onOpen` and `onDismiss` on `TugEdgePill`; `onClose` on `TugEditorContextMenu`. **(by the prop census; the call sites were not read)**

**[F04] Three props spell an accessible name in camelCase.** `ariaLabelExpand`, `ariaLabelCollapse` and `optionsAriaLabel`. The table's accessible-name row removed `ariaLabel` as a prop in favour of `"aria-label"`. **(by the prop census; which components hold them was not read)**

**[F05] About 15 reaching selectors ask for what a prop already gives.** Baseline [F06]: a button width floor where `minWidth="action"` exists; struck and dimmed rows where `state` exists; a zeroed scroll padding where `inset="none"` exists; small button type where `size="xs"` likely serves. **(inferred from the declarations; each site unconfirmed)**

**[F06] The masthead rules are written three times.** `card-masthead.css`, `commit-masthead.css` and `session-masthead.css` each hold the same rules on `.tug-session-row-name-line`, `.tug-list-row-title`, `.tug-pane-grab-handle` and `.tug-session-row-description`, differing only in the row's own class and, in the session masthead, two reserve terms. **(read in the selector dump of baseline [F05])**

---

## Decisions {#decisions}

**[B01] This stage makes no new ruling and adds no prop.** Anything that turns out to need either is left where it is, recorded in the arc with its reason, and goes to the owed stage that owns it. The stage's worth is that the user can live with it without having to judge a design.

**[B02] The deferred renames land, each complete in one change with no alias.** The seven of [F01] other than `TugStepRow`'s take their winners, their allowlist entries are removed, and every caller, test and gallery page moves with them.

**[B03] `TugStepRow`'s `detail` follows the table.** The table's row is the later and more specific statement, written by the cleanup arc with its reason. The prop stays, and the stale allowlist entry is removed with a line in the arc's record saying why. If the checker still flags it, the checker's vocabulary rule learns the table's exception.

**[B04] The callbacks of [F03] take the presence spelling where they report presence.** A callback that reports a component opening or closing becomes `onOpenChange`. One that reports something else, such as a press that opens a thing elsewhere, is not presence: it is left, and named in the arc's record for rename stage 6, which rules on usage models.

*Resolved at confirmation:* `TugBlockFoldCue`'s `onToggle` reports the new value of a `collapsed` prop, so `onOpenChange` cannot take its name alone without reporting the opposite of what it says. The cue takes the presence pair whole, as `TugFoldHeader` did when it left `expanded` and `onToggle`: `collapsed` becomes `open`, with its sense inverted, and `onToggle` becomes `onOpenChange`, every caller moved. That is the table's existing presence winner applied to one more removed spelling, not a new ruling. `TugEditorContextMenu` already holds `open`, so its `onClose` becomes `onOpenChange` called with `false`. `TugEdgePill`'s `onOpen` and `onDismiss` are presses the pill reports, and it holds no presence state; both are left for rename stage 6.

**[B05] The camelCase accessible names take the table's rule.** Where the prop names the one accessible name of the component's root, it becomes `"aria-label"` through the rest props. Where it names a part's label, the table has no row for it yet: it is left and named for rename stage 5, which rules on button text and part labels.

**[B06] Each selector of [F05] is confirmed at its site, then replaced by the prop.** The feature rule is deleted and the caller passes the prop. A site where the prop does not give the same result is not forced: it stays, with the difference recorded for its CSS stage.

**[B07] Nothing a user sees moves.** Baseline [B10]. A replaced rule must compute to what the old one did; where `minWidth="action"` is not the 5rem the feature rule set, that is a finding to record and not a change to make here.

**[B08] The three masthead copies become one stylesheet.** The shared rules are written once, against a class the three mastheads share, with the session masthead's two reserve terms as its own additions. It is still reach and still counted; it is reach in one place, which is what CSS stage A starts from.

**[B09] The ratchets fall in the same change as the code.** Each allowlist count this stage lowers is lowered in the commit that earns it, as the enforcement arc's ratchet requires.

---

## Open Questions {#open-questions}

- Whether a masthead test reads a class or attribute that [B08] moves. The app-tests that cover the three mastheads settle it; a test that reads one is updated to the same guarantee in its new place.

---

## Non-goals {#non-goals}

- **Any want that needs a new prop or variant.** CSS stages A to F.
- **The rename families with no winner yet.** Rename stages 2 to 6.
- **Removing the masthead reach.** [B08] gathers it; stage A removes it.

---

## Exit {#exit}

**An arc**, `library-adopt-1`. A likely shape: confirm each reported finding at its site; the renames of [B02] with [B03]'s correction; the callbacks and accessible names, each ruled in or named for its later stage; the selectors of [F05] one want at a time; then the masthead stylesheet. The census tool's numbers before and after are the arc's report.
