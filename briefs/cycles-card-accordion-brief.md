<!-- tug-brief: 3710a56b -->
# The Cycles & Arcs card is one accordion, and the rail fits it in one move

**Purpose:** The Cycles & Arcs sidebar card is an accordion built by hand four different ways, with a Shift-press rule nobody would guess, and its resizing on the rail holds every press's content back for a beat. It should be built on `TugAccordion`, toggle one thing per press, and resize simply.

---

## Purpose {#purpose}

The user's report, in their words:

> Let's rework the Cycles & Arcs sidebar so that it works better. Basically, it's an accordion, and we have a built-in component for that (TugAccordion), but we haven't used it. BAD. Let's fix that.
>
> We should also revise, extend, and improve the interaction model. The shift+click model isn't very intuitive. The goal must be to give the user flexibility and ease in getting the views to show what they want. The auto-resizing code in the sidebar rail also needs work to accommodate this greater ease and simplicity I'm looking for.

Three things are asked for: the card on the shared component, a press model with no hidden modifier, and a rail resize that serves that model instead of constraining it.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/` unless they say otherwise, as of `3579df375`. Everything here was read from the code and the briefs; nothing was run.

**[F01] The card hand-rolls four disclosures, each with its own state and rule.** In `components/arcs/arcs-card.tsx` and `components/tugways/cycle-surface/cycle-rail.tsx`: a cycle folds on a press of its name line (`pressHead`), with no chevron and a `title` tooltip as its only sign; an arc line in a cycle opens through `cycleLedgerPress`; a loose arc row folds by a trailing `BlockFoldCue`; and Shelved, Completed and Dropped, and each closed cycle inside them, fold by a `<button>` around a leading `TugDisclosure`. **(verified)**

**[F02] The arc line is exclusive, and Shift is the only way round it.** `cycleLedgerPress` in `components/tugways/cycle-surface/cycle-lines.ts`: a plain press opens that arc alone and closes its siblings, or closes it; with Shift it opens beside the others, or on an open arc closes them all. Map tiles follow the same rule (`pressCycleCardTile`). The loose rows and the foot folds are multiple-open, so one card holds two rules. The rule is `briefs/cycle-card-map-brief.md` [B03] and `tuglaws/cycles.md` § Selection. **(verified)**

**[F03] `TugAccordion` is used nowhere on the card.** It is mounted in `hooks-sheet.tsx`, `permission-rules-editor.tsx`, `diff-document.tsx` and `blocks/report-panel.tsx`. **(verified)**

**[F04] `TugAccordion` cannot hold the card's headers as it stands.** In `components/tugways/tug-accordion.tsx` and its stylesheet: the whole trigger content is inside one Radix `<button>`, so a header holding an options menu, a verb row or a name atom would nest controls in a button; the chevron is a trailing `ChevronDown` only; there is no sticky header; the chevron's and content's durations are literals rather than tokens scaled by `--tug-timing`; and a toggle has no modifier-aware form. It already has what else the card needs: `type="multiple"`, controlled `value`, `density="compact"`, a `toggleSection` dispatch through the responder chain, `componentStatePreservationKey`, a focus-engine item container with descend, and closed content unmounted by Radix. **(verified)**

**[F05] Every choice on the card is held twice, because content waits for a beat.** `useHeldChoice`, `CardCycleLooks` and `RailPick` each keep a `picked` value, shown at once on the control, and a `drawn` value, applied when a 300 ms beat ends through `CycleAdjustPort.hold`; then the card measures itself and asks the shell for one height (`settleFitted` in `components/tugways/cycle-surface/cycle-adjust.ts`, `useArcsAdjust` in `arcs-card.tsx`). This is `briefs/cycle-press-resize-brief.md` [B02]. **(verified)**

**[F06] The wait exists because of the exclusive rule.** The card's own comment gives the reason: content and height change together so "nothing moves under the pointer a beat before the card makes room for it". With [F02]'s rule, opening an arc closes an earlier sibling at once, which moves the pressed line. Without it, a section's content is below its own header, so a toggle cannot move the header it was pressed on; only the card's top edge moving, or a scroll, can. The first sentence is read from the code; the second is my reasoning from the layout, not something observed.

**[F07] The rail's answer is one passing ask, held in the shell and never stored.** `DeckState.railAsks` (`layout-tree.ts`), written by `DeckManager.setRailAsk`, applied in `railAllocationOf` (`deck-store-selectors.ts`) through `applyRailAsk` (`lib/layout-imposer.ts`), which pays growth from the members below first and then above. It is dropped by a sash release, Resize Sidebars to Fit and a change of members (`railAsksWithout`, `sweptRailAsks`), and is session state only. The shell publishes each rail card's room (`railRoomFor`) so the card can ask in the frame it scrolls. This is `briefs/cycle-click-then-adjust-brief.md` [B09], [B17], [B18]. **(verified)**

**[F08] The fit is specific to the cycle surface.** The rail half of the mechanism lives in `cycle-adjust.ts` (the `fits` branch) and finds what a press opened by the selector `[data-slot="cycle-surface-asset"][data-open]`. The same module serves the Session card's cycle shade, which leads and squeezes its map and does not fit. **(verified)**

**[F09] What is open is forgotten when the card closes.** The folds are React state in `ArcsBody`, and its comments say so: "closing the card forgets every fold". The ask is unserialized ([F07]). **(verified)**

**[F10] A loose arc row's press already has a second door.** A press on the row opens the arc's room (`openArcRoom`), and the row's verb row carries Changes, described in the card's header comment as "the row activation's own destination, drawn as a button". **(verified)**

**[F11] The card is drawn in a page of its own.** The frame is tweened in the shell by the settle engine and the card's content is in a body page (`briefs/cycle-click-then-adjust-brief.md` [F14], [F17]). Whether a section animating in the card's page and a frame tweened in the shell stay in step was not read or measured.

**[F12] App-tests assert the behaviour this changes.** Thirty-odd files declare `@covers` on the card or the cycle surface, among them `at0899` (which uses Shift), `at0915-cycles-card-fold-press`, `at0407-arcs-card-fold`, `at0469-…-row-opens-room`, `at0924-cycles-closed-folds` and `at0499-arcs-scroll`. Which assertions each makes was not read.

---

## Decisions {#decisions}

### The card

**[B01] The card is one outer `TugAccordion`, multiple-open, with nested accordions inside its sections.** Its sections, in order: each open cycle, Arcs, Shelved, Completed, Dropped. Inside a cycle stand its map and an inner accordion of its arc lines; inside Arcs, an accordion of arc rows and plan rows; inside Completed and Dropped, an accordion of closed cycles, each the same cycle section read-only. The four hand-built disclosures of [F01] go, and the card stops being the one place in the app that folds by its own rules [F03].

**[B02] The loose arcs and waiting plans get a header, Arcs, with a count.** The user settled this: "loose rows get a header". It makes every top-level part of the card a section with the same header. It is open by default and drawn only while it holds a row, as Shelved is.

**[B03] Every header is drawn alike: a leading chevron, the line, and its live controls at the trailing edge.** A cycle's name line gains the chevron it never had [F01]. A row with nothing to open, such as an arc with no steps or a plan row, keeps its chevron, dimmed, so every row's edge is the same.

### The press

**[B04] A plain press on a header toggles that section and nothing else.** Nothing closes because something else opened, and Shift means nothing. This reverses the exclusive arc line and its Shift [F02], and the reversal is named where the rule is recorded: `briefs/cycle-card-map-brief.md` [B03] and `tuglaws/cycles.md` § Selection. A test that asserts the old rule is changed to assert this one, with the reversal named in the commit.

**[B05] A press on a map tile toggles that arc's line, by the same rule.** An arc not in hand still has a line only while it is open; its tile is its closed form.

**[B06] A loose arc row's press toggles its steps; the room is opened by Changes.** The row has one meaning, as every other line on the card now does, and the destination keeps its door [F10]. This reverses row activation opening the room on this card.

**[B07] Bulk moves are named menu rows, and Option-press is their accelerator.** The card's menu keeps Fold All, Hide All Maps, Show Shelved and Show Completed. Each cycle's options menu gains Close All Arcs, which is what Shift on an open line used to do. Option-press on a header opens or closes all its siblings, as a macOS outline does. A modifier is never the only door to anything.

**[B08] The keyboard is the component's.** Tab lands on the accordion, arrows move, Space toggles, Return descends into an open section. The card authors its accordions into its focus group rather than hand-rolling stops.

**[B09] What is open persists with the card.** The user settled this: "persist". Each accordion's open set is kept through the component state preservation the accordion already has [F04] and restored at relaunch, so a view is arranged once. This reverses "closing the card forgets every fold" [F09].

### The component

**[B10] `TugAccordion` learns what the card needs, for every accordion.** A header that carries live controls beside the trigger, with a press anywhere else on it toggling; a leading chevron; sticky headers, for a cycle's name line holding the card's top; Option-press for all siblings; and its durations as tokens scaled by `--tug-timing` [F04]. These are additions to the shared component, shown in its gallery card, never options private to this card.

### The rail

**[B11] A section opens or closes at once, in place, by the accordion's own animation.** With [B04] a toggle cannot move its own header [F06], so the reason content waited is gone. The picked and drawn pair [F05] goes with it: the card's responder holds one open set per accordion and takes `toggleSection`.

**[B12] In the press's own frame the card sends one fitted height, and the rail makes one move.** The card reads the height it will hold once the section's animation ends and the room the shell published, and sends the height; the shell pays it from the card below first and then above, as today [F07]. Fast presses end in one move.

**[B13] A move of the card's bottom edge rides the section's animation; a move that would shift the pressed header waits the beat.** The user took this recommendation: "We can tune this in the real code and experience once we have it." The rule that survives is that a press never moves what was pressed, so the beat remains only where the card's top edge moves or the card must scroll. This reverses `briefs/cycle-press-resize-brief.md` [B02] for the card. The timings are tokens, and they are tuned in the app once it is built, with no spike first.

**[B14] Whether the frame and the section stay in step is tuned in the real code too.** The frame is tweened in one page and the section animates in another [F11]. The user gave the same answer as for [B13]. The two share one duration and easing token from the start, so there is one number to tune.

*Read 2026-12-12 off the built card, on a press that opens and one that closes an arc, the frame sampled each paint: the rail's move now runs about 185 ms, the section's 200 ms token in force in the shell where the crossing's 400 ms spring stood before, so the duration and easing are shared as decided. The frame starts 130 to 150 ms after the press, behind the shell's resize of the card's own page that precedes every frame tween of a card drawn in a page of its own, while the section starts in the press's frame. No token closes a lag that is not a duration, so the tokens stay at the moderate duration and `ease`; bringing the frame's start to the press is the solve's to pay, not this card's.*

**[B15] The fit moves out of the cycle surface into one rail hook any rail card can use.** Its subject is the accordion item toggled, not a cycle-surface selector [F08]. `cycle-adjust` keeps serving the Session card's shade, unchanged. Only the Cycles & Arcs card adopts the hook in this work.

**[B16] The fitted height persists with the open set.** It is restored at relaunch together with the sections it stood for, so the card comes back as it was left [B09]. It stays beside the stored shares and is never written into them, so the hand's division is still what a sash drag set. This reverses the "never serialized" half of `briefs/cycle-click-then-adjust-brief.md` [B18], whose reason was that a restored ask would hold a neighbour short for rows nobody has open; those rows are now restored too.

**[B17] Everything else about the rail stands.** Only a press fits the card; a change in the data moves no seam; a sash drag or Resize to Fit wins until the next press; the card scrolls when the rail has no more to give; and [D183]'s exception stays as narrow as it was drawn.

---

## Non-goals {#non-goals}

- **A spike before building.** Offered for [B13] and declined by the user: the timing is tuned in the real code.
- **Other rail cards adopting the fit.** The hook is general [B15]; Cards, Jots and the rest are not changed here.
- **More than one fitted member on a rail at once.** One card asks today and one will after this.
- **Content-driven seams.** A data change still moves nothing [B17]. Four attempts at that are what [D183] records.
- **Writing a press's fit into the stored shares.** Considered and rejected: `applyRailAsk` pays growth from below then above and returns a shrink to one neighbour, so a stored fit would let the neighbours' division drift with every open and close.
- **A single-open or "solo" mode.** The exclusive rule is what [B04] removes; a setting that brings it back would bring back [F06]'s wait.
- **The Session card's cycle shade.** Its map, its one line and its click-then-adjust are untouched.
- **Removing the card menu's rows.** Show Shelved and Show Completed duplicate their headers and stay; nobody asked for them to go.

---

## Exit {#exit}

**An arc.** The shape, in the order it must land:

1. **The component** [B10]: the header with live controls, the leading chevron, sticky headers, Option-press, and the timing tokens, each with its gallery case and unit test. Nothing on the card changes yet.
2. **The rail hook and the persisted fit** [B12], [B15], [B16]: the fit lifted out of `cycle-adjust` with an accordion item as its subject, the fitted height serialized, and the shade proven unchanged.
3. **The card on the accordion** [B01]–[B09], [B11]: the sections, the Arcs header, the one-press rule, Close All Arcs, the persisted open sets, and the picked and drawn pair removed. The law and the two briefs' reversals are written in this step [B04], [B13], [B16].
4. **The timing** [B13], [B14]: bottom-edge moves riding the section's animation and the beat kept for a move that shifts the pressed header, then tuned in the app.

Step 1 before step 3, since the card's headers cannot be mounted without it [F04]. Steps 2 and 3 land together or in that order: a card that opens content at once over the old beat would show [F06]'s jump in reverse, content with no room. The app-tests of [F12] move with step 3; each one that asserted a reversed rule says so.
