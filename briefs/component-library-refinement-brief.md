<!-- brief-skeleton v1 -->

# Refine the tugways component library and rebase the app on it

**Purpose:** The app was built on the component library faster than the library grew, so the app repeats scaffolding the library should own, the library's vocabulary has drifted again, and its support for the app's environment (lifecycle, chain dispatch, state preservation) is built but mostly unused. This is the direction brief for the run of arcs that puts that right. It carries no arc of its own.

---

## Purpose {#purpose}

The user asked to go back to the component library and the Component Gallery, now that a whole app has been built on them, and to refine, improve and refactor:

- pull in the one-off components used a lot but never built as proper components;
- retire components that were built and never used;
- survey the whole and develop APIs and conventions that serve the code better;
- give components proper support for delegation and app lifecycle events, so they work with the app and environment they live in.

A survey was run on 2026-12-12. Its findings and the rulings the user made on them are below. Thirteen briefs are written from this one, each with one arc.

---

## Evidence {#evidence}

Counts marked **(verified)** were made by script over `tugdeck/src` in the survey session. Findings marked *(reported)* come from four read-only reading passes that cited lines; they were not re-checked line by line, so a step that acts on one confirms the cited site first.

**[F01] A full consolidation of this library landed one month ago.** `briefs/component-library-consolidation-brief.md` (`65742885b`), `briefs/component-library-fixups-brief.md` (`f7c874965`) and `briefs/component-library-followon-brief.md` (`9c1aec97e`), all 2026-11-12. They pruned the unused components, set three tiers, chose `role` for semantic colour on controls and `tone` on passive surfaces, wrote a vocabulary table into `tuglaws/component-authoring.md`, fixed one root order for every primitive, and put `bun run audit:components` in the lint lane on a ratchet. Everything found below is what remains, or has grown back, after that work. **(verified, by reading the three briefs and `git log`)**

**[F02] Almost nothing in the library is unused.** By import graph, the only primitive with no importer outside its gallery card is `tug-textarea`. `useCSSVar`, `useDOMClass` and `useDOMStyle` in `components/tugways/hooks/` are used only by gallery cards. Low-use but live: `TugBanner`, `TugChip`, `TugLinearGauge` and `TugCheckbox` have one app importer each. **(verified)**

**[F03] The library directory holds about forty feature modules at its top level.** `arc-*`, `cycle-*`, `commit-*`, `session-*`, `configure-tug`, `update-tug` and others sit beside the primitives in `components/tugways/`, although the consolidation's tier rule says a feature lives outside the top level. Several were added after the consolidation (`cycle-map.tsx`, 2026-11-26). **(verified)**

**[F04] The app's one-offs are scaffolding around library components, not raw controls.** App code holds 26 raw `<button>` and 7 raw `<input>` elements in all. What repeats is one level up: state lines (about 45 sites, 62 hand-written `role="status"` or `role="alert"`), captioned setting rows (about 20), modal shells (6), sheet footers (16), body-kind header strips (8), document-card lifecycle effects (5 cards), static list data sources (11), bare button resets (about 16), fold headers (9), eyebrow labels (25 selectors in 21 stylesheets). *(reported; the raw-element counts are verified)*

**[F05] About 250 selectors in app stylesheets reach into library classes.** The worst are `cards/session-card.css` (44), `cards/prompt-entry.css` (9), `session-masthead.css` (9), `components/cards/cards-card.css` (8) and `components/arcs/arcs-card.css` (8). Most point at a missing prop. *(reported)*

**[F06] The vocabulary has drifted in the places the consolidation's table did not reach.** `emphasis` has four unrelated value sets; size is a pixel number on two components; commit timing, column count, item tooltip, selection mark, secondary text and trailing slots each have two or more spellings; "delegate" names a consumer's callback object in six interfaces and a ref handle in three. *(reported)*

**[F07] Buttons bypass the chain the law requires.** `tuglaws/component-authoring.md` says callback props for user interactions are prohibited. Of 255 `TugPushButton` call sites in app code, 223 pass `onClick` and 3 pass `action`; of 47 `TugIconButton` sites, 36 and 2. *(reported, from a brace-aware scan)*

**[F08] Card lifecycle reaches a body page only in part, and the library barely uses it.** A body page fires `cardDidFinishConstruction`, `cardDidActivate`, `cardDidDeactivate`, `cardDidResize` and `cardDidMove` and nothing else (`tugdeck/src/body/body-card-deck.ts:208-218`, `body/body-main.ts:1071`). The one library subscriber, `tug-popover.tsx:410`, listens for will-deactivate. `useCardDelegate` has two consumers in the app, both for focus reclaim; `useAppDelegate` has none. **(verified in code; the popover's failure to close was not reproduced in the running app)**

**[F09] State preservation is supported by ten controls and requested by none of their app call sites.** 82 call sites, no key. Twelve of nineteen `TugListView` sites share the default scroll key `"tug-list-view"` (`tug-list-view.tsx:8440`). *(reported; the default key is verified)*

**[F10] Three files hold a fifth of the library.** `tug-list-view.tsx` is 8,664 lines, `tug-text-editor.tsx` 3,951 and `tug-sheet.tsx` 3,446. **(verified)**

**[F11] The maker tooling is large.** 32 spike files (17,032 lines of TSX, 7,206 of CSS) and 115 gallery files (25,783 lines). **(verified)**

---

## Decisions {#decisions}

**[B01] An arc may change behaviour only where this brief names it.** Everything else the app does by design stays exactly as it is. The user set this rule and then refined it: bugs are fixed, and the specific changes allowed are the two lists below. A brief written from this one cites the rows it owns.

*Allowed fixes.* (The conversation called these B1 to B5.)

| | What changes for the user | Owner |
|---|---|---|
| A1 | A popover closes when its card deactivates ([F08]). | `environment-kit` |
| A2 | Every popup (menu, context menu, tooltip, combo-box list, completion list) closes on the same events: its card deactivating, moving or folding, and the app resigning. | `environment-kit` |
| A3 | Two lists in one card no longer share a saved scroll position ([F09]). | `lines-and-rows` |
| A4 | The find-wrap flash obeys the app's motion setting; `chrome/find-wrap-overlay.tsx:70` reads the OS media query instead. | `environment-kit` |
| A5 | A caller cannot override a button's focus refusal or disabled state; `internal/tug-button.tsx:1280-1291` writes them before `{...rest}`. | `button-action-contract` |

*Allowed normalisation.* Not bugs, but merging copies forces them.

| | What changes |
|---|---|
| N1 | Small visual differences between copies collapse to one value. The brief or the arc's record lists the exact values that move. |
| N2 | Accessibility semantics become the library's: a hand-written `role="button"` element becomes a real button; status and alert roles are set uniformly. |
| N3 | Focus rings on raw buttons become the library's ring. |

*Must not change.* What any control does when pressed, typed into or chosen. Layout, beyond N1. Tab order and the number of focus stops. Keyboard chords and menus. What is saved and restored, beyond A3. Timing and motion, beyond A4.

*Left as findings, not fixed.* Controls that could persist their state but pass no key. Diff and Commit cards refreshing when the app returns to the foreground, as the Text card does. Both are new features.

**[B02] A bug an arc finds that is not on the list is fixed in that arc when the fix sits inside a component the arc is already rewriting.** It is named in the arc's record and its commit message, with a test beside it. A bug outside the arc's components is recorded and left. Approved by the user.

**[B03] The chain law is amended.** Chain dispatch is for commands: anything a menu item or a chord could also trigger. `onClick` is allowed for a press private to its view. The user chose this over converting 223 call sites ([F07]), which would be churn with little gain. `component-vocabulary-law` writes it into the guide.

**[B04] The law lands first, then the boundary, then the rest.** `component-vocabulary-law` first, so every later arc conforms to one vocabulary. `library-boundary` next, so later arcs edit files in their final places. The nine arcs after it wait on nothing but the boundary. `gallery-conformance` is last. `spike-retirement` waits on nothing.

**[B05] The spikes are retired.** The user confirmed on 2026-12-12 that none is outstanding.

**[B06] Maker tooling is outside [B01].** Deleting the spikes and rebuilding the gallery change the Maker menu and nothing a user of the shipped app sees.

**[B07] The consolidation's decisions stand unless a brief names the one it reverses.** `role` and `tone`, the three tiers, the root order, composed handlers and the ratchet are kept ([F01]). One reversal is made here: `tug-textarea` was kept by the consolidation as "a plausible need", and the user's instruction in this work is to retire every component built and never used, so it goes ([F02]).

**[B08] A reported finding is confirmed at its cited site before a step acts on it.** Same rule the consolidation used for its own agent-read findings.

---

## Non-goals {#non-goals}

- **Revising how the app works.** [B01]. This is infrastructure and cleanup.
- **Adding state-preservation keys to controls, or foreground refresh to Diff and Commit.** New features; left as findings under [B01].
- **Converting every button to chain dispatch.** Rejected in [B03].
- **A third pass over what the consolidation settled.** [B07].

---

## Exit {#exit}

The briefs written from it, in the order their arcs are meant to run:

1. `briefs/component-vocabulary-law-brief.md`
2. `briefs/spike-retirement-brief.md` (waits on nothing)
3. `briefs/library-boundary-brief.md` (after 1)
4. `briefs/button-action-contract-brief.md` (after 3)
5. `briefs/environment-kit-brief.md` (after 3)
6. `briefs/lines-and-rows-brief.md` (after 3)
7. `briefs/modals-and-sheets-brief.md` (after 3)
8. `briefs/control-contracts-brief.md` (after 3)
9. `briefs/card-scaffolds-brief.md` (after 3)
10. `briefs/list-view-split-brief.md` (after 3)
11. `briefs/sheet-split-brief.md` (after 3)
12. `briefs/text-editor-split-brief.md` (after 3)
13. `briefs/gallery-conformance-brief.md` (after 4 to 12)
