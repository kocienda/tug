<!-- tug-brief: 4666f090 -->
# Z2 status cells raise pushup shades

**Purpose:** Four of the Session card's five Z2 status cells open a floating popup, and the fifth raises a shade that pushes the transcript. All five should raise that shade, one at a time, and the mark that says which cell's shade is up should stop using the accent colour.

---

## Purpose {#purpose}

The user's request:

> All Z2 status item popup should be converted to "pushup shades" like the Cycle:Arc item is. As with the pop ups, only one such shade can be active at any one time. We should also change the accented colored highlighting that we give to the little L markers next to the cycle arc label. We should change that color. We should not overuse accent. So just make that bright text-colored instead (And by that I mean white on dark themes and black on light themes).

And on what happens when one shade replaces another:

> In the pop-ups, an outgoing pop-up simply disappears. I think we should retain that behavior here. If I click on a Z2 item, and I see its shade, and then I click on another one, the one that was already presented should immediately disappear, and then I should see the full animation for the one that I just clicked.

---

## Evidence {#evidence}

**[F01] Four cells open a placard, one raises a shade.** In `tugdeck/src/components/tugways/cards/session-card-telemetry-renderers.tsx`, STATE, TIME, CONTEXT and JOBS call `togglePlacard(key)`; CYCLE:ARC dispatches `TUG_ACTIONS.TOGGLE_ARC_SHADE` and passes `pressed={arcShadeRaised}`. **(verified)**

**[F02] The placard is one React state value, so one is open at a time.** `placard` holds `{ key, anchorCenter, line, triggerEl }` or null; `PlacardKind` is `state | time | context | jobs | btw`. The body is chosen from `statePopover`, `timePopover`, `contextPopover`, `jobsPopover` (the four `*PopoverContent` components in `session-card-telemetry-popovers.tsx`) or the `/btw` side-question body. **(verified)**

**[F03] The placard carries machinery for standing outside the card.** On a showing card it is portaled to the pane frame (`overhangForm`), lifts the frame above its peers (`raisePaneAbovePeers`), grows down instead of up on a folded card (`foldedForm`), and in a body view is rendered hidden and drawn by the shell through `getSurfaceHost().show(...)` (`drawnElsewhere`). A change of form closes it. It dismisses on an outside pointerdown (`dismiss="auto"`), and pushes an Escape-owning focus mode without moving focus. **(verified)**

**[F04] The arc shade's raised state is a boolean store per card.** `ArcShadeController` in `tugdeck/src/lib/arc-shade-controller.ts` has `raise`, `lower`, `toggle` and a boolean snapshot. The card owns it (`session-card.tsx`), passes it to the status row and to `SessionArcShade`, lowers it when share mode enters, and leaves share mode when it rises. **(verified)**

**[F05] The shade's frame already has a plain form.** `SessionArcShade` (`session-arc-shade.tsx`) renders, when its form is not `several`, a header with a label and a lowering chevron, a scrolling body, and a Done footer; the `several` form (a cycle) drops the header and footer and adds the grip, the kept height and click-then-adjust. The rise and fall are a `transform` transition on `data-raised`; the push is `--tugx-arc-shade-push` written on the transcript pane and a registered `--tugx-arc-shade-rise` number transitioned on `data-arc-shade-pushed` (`session-arc-shade.css`). Raised and not covered, it holds a focus trap, moves the key view into itself, lowers on Escape, and hands the keyboard back when it lowers. **(verified)**

**[F06] The shade stays mounted and a Changes or History shade covers it.** The card renders it in a `session-view-pane` of its own with `covered={shadeView !== "none"}`; covered, it is inert and gives up its focus mode. **(verified)**

**[F07] Raising the shade unfolds a folded card.** The card's `TOGGLE_ARC_SHADE` handler calls `unfoldCardForBiddenSurface(cardId)` before `toggle()` when the shade is down. **(verified)**

**[F08] The shade rising already closes an open placard.** The status row's effect on `arcShadeRaised` calls `setPlacard(null)`. **(verified)**

**[F09] Three doors open a placard without a cell press.** The row's imperative handle offers `openContext`, `openJobs`, `openSideQuestions` and `closePlacard`; the card calls them from the `/context` door, the jobs door (`bashes`) and `/btw`. **(verified)**

**[F10] The pressed mark is the accent fill.** `session-telemetry-cell.css` paints `.session-telemetry-endcap-tick` and `.session-telemetry-endcap-rule-fill` under `[data-pressed="true"]` with `--tug7-element-global-fill-normal-accent-rest` at opacity 1. `--tug7-element-global-text-normal-default-rest` is indigo at lightness 930 in `ironclad.css` and gray at lightness 150 in `sloop.css`. **(verified)**

**[F11] The action is bound and tested.** `TOGGLE_ARC_SHADE` is registered in `command-registry.ts`, bound to ⌥⌘R (`command-routing-drift.test.ts`), and driven by `at0859` and `at0860`. App-tests that read the placard, the arc shade or `data-pressed` include `at0543-z2-popup-newest-reading`, `at0192`, `at0525`, `at0859`–`at0861`, `at0898`, `at0901`, `at0902`, `at0913`, `at0914`, `at0916`, `at0922`, `body-grounding/_row-12.ts`, `body-grounding/row-26-deck-scope-surfaces` and the two fixtures `cycle-session-card-fixture.ts` and `arc-entry-fixture.ts`. **(verified)**

---

## Decisions {#decisions}

**[B01] STATE, TIME, CONTEXT and JOBS each raise a pushup shade.** The shade stands on the transcript's floor above the Z2 row; the transcript gives up its height and stays live, by the mechanism of [F05]. The placard is no longer how a cell shows its detail.

**[B02] One store per card holds which shade is up.** Its value is none or one of state, time, context, cycle, jobs, replacing the boolean of [F04]. Exclusivity is then a property of the value, not a rule kept between stores. Every reader of the boolean (the share-mode pair, the held-arc landing, the cover) reads "any shade is up" or "the cycle shade is up" as it needs.

**[B03] A shade displaced by another disappears at once, and the new one plays its whole rise.** The outgoing shade gets no fall and nothing cross-fades; the incoming shade rises from the floor on the ordinary curve. The transcript follows: it has the whole slot again in the frame the old shade goes, then is pushed by the new rise. This is the popups' behaviour, which the user asked to keep. Lowering a shade with nothing replacing it (its cell, its chevron, Escape) keeps today's fall.

**[B04] The four reading bodies are today's popover contents, unchanged.** They mount in the shade under a header carrying the surface's title and the lowering chevron. A reading has no Done footer and no grip, and takes the height it holds up to four fifths of the transcript; past that its body scrolls.

**[B05] The cycle shade keeps everything it has.** It stays mounted, and keeps its grip, its kept height, click-then-adjust and its hint form with Done.

**[B06] A reading's shade takes the keyboard when it rises.** The same rule as the cycle's ([F05]): the key view moves into the shade, Escape lowers it, and lowering hands the keyboard back. One behaviour across five cells. The user confirmed this.

**[B07] A shade does not close on an outside press.** It lowers by its cell, its chevron or Escape. The transcript above it is live, so a press there is a press on the transcript.

**[B08] A cell press on a folded card unfolds it first.** As [F07] does for the cycle. The placard form that hung down off a folded row is not carried over.

**[B09] The `/context` door and the jobs door raise the Context and Jobs shades.** By the rule of [B03] when another shade is up, and unfolding first by [B08].

**[B10] `/btw` stays a placard.** It has no cell, so it is not a status item popup. It and a shade exclude each other, as [F08] already arranges in one direction; opening `/btw` lowers a raised shade. The user confirmed this.

**[B11] Changes and History cover any raised shade; share mode excludes any shade.** The rules of [F04] and [F06], applied to the one store.

**[B12] The pressed mark is bright text, and every cell wears it.** The ticks and rules of [F10] take `--tug7-element-global-text-normal-default-rest` in place of the accent fill, at full opacity: near-white on dark themes, near-black on light ones. The cell whose shade is up is pressed, whichever it is, and on a change of shade the mark moves at once.

**[B13] The placard's overhang machinery stays only as far as `/btw` needs it.** The four cells no longer use the portal, the lift above peers, the folded growth or the shell's drawing ([F03]). What `/btw` still uses stays; what only the cells used goes.

---

## Non-goals {#non-goals}

- **Swapping the body inside a standing shade.** Considered in the first sketch and replaced by [B03]: the user wants the outgoing shade gone at once and the full rise for the new one.
- **Converting `/btw`.** It would let the placard be deleted outright, and the user chose to leave it.
- **Leaving the caret in the composer when a reading rises.** The placard's behaviour; rejected for [B06].
- **A grip or a kept height for the four readings.** They are glances sized by what they hold.
- **Changing what the four readings show.** The bodies move; their content does not.
- **Any other use of the accent.** Only the pressed mark of [F10] changes colour.

---

## Exit {#exit}

**An arc.** Its raw material, in an order that keeps the card working throughout:

- Widen the store of [F04] from a boolean to the kind of [B02], with the cycle as its only raised kind, and move its readers over. Nothing visible changes.
- Give the shade frame a reading form ([B04]) and mount the four bodies in it; point the four cells and the two doors of [B09] at the store; drop the placard for those four.
- Make a change of kind instant-out, full-rise-in for the shade and for the transcript's push ([B03]).
- Recolour the pressed mark and press whichever cell's shade is up ([B12]), with the pairing annotations and `bun run audit:theme-contrast`.
- Remove the placard machinery only the cells used ([B13]).
- Move the app-tests of [F11] that read a cell's placard to read its shade, each asserting the same guarantee in its new place, and add the ones the new behaviour needs: one shade at a time, instant-out on a change, the unfold, the pressed mark on each cell.
