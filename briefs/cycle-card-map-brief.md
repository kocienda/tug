<!-- tug-brief: 10713b04 -->
# The map returns to the Cycles & Arcs card

**Purpose:** On the Cycles & Arcs sidebar card each arc is a full line, so a cycle with four joined arcs spends four lines saying "Joined". Put the cycle's map back on the card, the same map the Session card's cycle shade draws, so a cycle reads compactly and every arc stays in view.

---

## Purpose {#purpose}

The user, looking at the card with a cycle of five arcs, four of them joined:

> "I think it was a mistake to take the map out and have each arc get its own line. I think I want to put the graphical map back. … we have these 4 arcs that are already complete and they're taking up a lot of space in the card. So the diagram would actually be more concise even when it was showing all."

And on the implementation:

> "We already have a map depiction worked out and we're using it in the session card's cycle arc shade. We should definitely pick up and share the implementation for the map diagram."

The user also reflected that removing the All / Pending / Active control was a mistake. With a compact map that shows every arc, the control may not be needed, so it is not brought back here.

---

## Evidence {#evidence}

**[F01] The card draws a cycle as a ledger of lines, and the shade draws it as a map with lines under it.** `CycleSurface` (`tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx`) chooses between them by host: `rail` mounts `CycleLedger` (`cycle-ledger.tsx`), and `shade` mounts `CycleMapped` (`cycle-mapped.tsx`). The split dates from `9c2255cd7` (cycle-glance-rollout). **(verified)**

**[F02] The map is already one shared component, and the shade's use of it is a small set of shared pieces.** The pieces are:
- `CycleMap` (`tugdeck/src/components/tugways/cycle-map.tsx`), laid out by `cycle-map-layout.ts`.
- `cycleMapMarks` (`cycle-surface-view.ts`), which builds tiles, seals, hues and corner dots from the read.
- `cycleMapLead` (`cycle-lines.ts`), which aligns the first mark with the gutter. `CycleMapped` writes it as `--tugx-cycle-mapped-lead` in a layout effect.
- The press rules `pressCycleShadeTile`, `pressCycleShadeLine`, `pressCycleShadeGround`, `cycleShadeKeeps` and `cycleShadeChosen` (`cycle-lines.ts`).

`CycleMap` already reports Shift on a press: `onPress(key, shift, el)`, which `CycleMapped` ignores as `_shift`. **(verified, read from the code)**

**[F03] The shade's press rules hold one arc on one line.** `CycleShadePick` is `{ shown, open }`: one line under the map, carrying the arc in hand or the pressed arc. The card wants several lines per cycle: every running arc, plus each pressed arc, plus Shift to keep several open. So the shade's pick model cannot be taken as is. **(verified)**

**[F04] The card's ledger already holds several open arcs per cycle.** `cycleLedgerPress` (`cycle-lines.ts`, `8bac176da`):
- A plain press opens an arc alone, or closes it.
- Shift opens an arc beside the others, or on an open arc closes them all.
- `cycleLedgerKeeps` drops an arc that lost its line.

**(verified)**

**[F05] On the shade the map is part of the fixed header.** `CycleMapped` places the map inside the pin area, above the one scroller, the line. On the card each cycle's name line is its sticky pin (`.tug-cycle-ledger-pin` in `cycle-ledger.css`) and the card is the one scroller. **(verified)**

**[F06] The map left the card for reasons tied to the drawing of that time, not to the map itself.** `tuglaws/cycles.md` § The map and the card section record why:
- The card then drew each arc up to three times: its tile, its row and a footer line.
- It set sketch text in a column too narrow to read.
- At an earlier time, widening tiles to hold the track at a fixed scale "overflowed the Cycles & Arcs card".

The current shade form draws each arc once on the map, plus at most one line, and shows sketch text only in a reading beside the card. The tile track already shrinks to its tile (`fit` on `TugArcTrack`). **(verified, read from the law and the commit)**

**[F07] The card's press-to-fit sizing measures open rows generically.** `measureSubject` (`cycle-adjust.ts`) finds open rows by `[data-slot="cycle-surface-asset"][data-open]`, from the first to the last. `settleFitted` sizes the card to all it holds, or to all the room it can get. Neither reads the ledger's structure, so a map plus lines is measured the same way. **(verified)**

**[F08] Closed cycles in the Completed and Dropped folds mount `CycleLedger` with `whole`.** This is `ArcsClosedLedger` in `tugdeck/src/components/arcs/arcs-card.tsx`. A closed cycle with many joined arcs therefore opens to one line per arc. **(verified)**

**[F09] Card tests assert lines.** `at0915-cycles-card-click-then-adjust` and `at0915-cycles-card-fold-press` press `cycle-arc-line` selectors and the cycle chevron and count lines. The style census `at0899` records the ledger's measures. Unit tests cover `cycleLedgerLines`, `cycleLedgerOpensMore` and `cycleChevronDot`. These all move with this change. The shade has a test asserting a forty-eight-entry cycle draws as one block with no sideways overflow, and the card has one asserting its ledger never widens. **(verified by reading the tests and the commit message; which files exactly is for `just app-test-select` to confirm)**

---

## Decisions {#decisions}

**[B01] The card draws each cycle as its name line, its map, and lines for the work in hand.** The map is the one drawing of every arc and sketch. Under it stand lines only for:
- the arcs in hand: every running arc, or with none, the first ready, or with none, the first waiting (`cycleArcsInHand`);
- any arc whose tile was pressed open.

A joined or waiting arc has no line until its tile is pressed. This is what makes a cycle with finished work compact ([F06]).

**[B02] The card shares the shade's map implementation and does not fork it.** The card mounts `CycleMap` at `size="compact"` with `wrap`, its marks from `cycleMapMarks`, and its lead from `cycleMapLead`.
- Whatever `CycleMapped` does to place a map, such as reading the marks' lefts and writing the lead, is lifted into a part both hosts use.
- The card host's differences are passed in, not copied: several lines in place of one, and the map scrolling in place of fixed.
- A second map component, a second marks builder, or a second lead rule is out of bounds.

The point of the change is one drawing of a cycle at two sizes of host.

**[B03] A press on a tile follows the card's existing rule, keyed by tile.** The rule is `cycleLedgerPress` from `8bac176da`, and `CycleMap`'s `shift` argument carries Shift ([F02], [F04]).
- **Plain press on a tile with no open line:** opens that arc on a line and closes the cycle's other opened arcs.
- **Plain press on an open arc's tile:** closes it. A line not in hand goes away; a line in hand stays, closed.
- **Shift-press on a closed tile:** opens it beside the others.
- **Shift-press on an open arc's tile:** closes every open arc in the cycle.

A press on a line opens and closes it, with the same Shift rule. A press on a seal raises the sketch's reading beside the card, unchanged. A press in one cycle never closes an arc in another. The shade's one-line rules ([F03]) stay the shade's.

*Reversed 2026-12-12 by `briefs/cycles-card-accordion-brief.md` [B04], [B05]: a press on a tile or a line toggles that arc and nothing else, and Shift means nothing. The plain press that closed the cycle's other arcs moved the pressed line, and the Shift that got round it was a rule nobody would guess. Closing every open arc of a cycle is now its menu's Close All Arcs, and Option-press on a line does every line of the cycle.*

**[B04] Only the cycle's name line pins; the map scrolls with its cycle.** On the card the name line keeps holding the card's top while its cycle passes under it. The map is not part of the pin, unlike the shade ([F05]): a cycle with a tall wrapped map must not eat a short card.

**[B05] Sketch seals move from the name line into the map.** The map draws every sketch as a seal, so the name line drops its seal row. Each sketch stays drawn once on the surface, per § One representation per asset.

**[B06] The count's chevron appears only when Shelve or Drop All applies, and it opens only that row.** The map always shows every arc, so "show every arc" has nothing left to show. The chevron stays on the count for a cycle that Shelve or Drop All applies to, or that carries a refusal under it, and opens one quiet row holding them. A cycle with none of these shows its count alone. The rule that a control which does nothing is not drawn carries over from `cycleLedgerOpensMore`. The chevron's dot, for an arc the lines hide, goes away with it: the map draws every mark's dot itself.

**[B07] Closed cycles in the Completed and Dropped folds draw as maps too, and `CycleLedger` retires.**
- `ArcsClosedLedger` mounts the same map form, with no Start, Drop, Drop All or Shelve, as today.
- The card then has one drawing of a cycle.
- `CycleLedger`, its CSS, and the ledger-only rules in `cycle-lines.ts` are removed with their tests: `cycleLedgerLines`, `cycleLedgerOpensMore`, `cycleChevronDot`, and `cycleLedgerKeeps` if the new host does not use it.

**[B08] A running arc is drawn twice, as its tile's small track and as its line's complete track.** The shade already accepts this (§ The map), and hiding the tile's track would change the tile's size and so the map's columns. The card accepts it too.

**[B09] The card's sizing rules are unchanged.** These are `cycleFitHeight`, `cycleFitScroll`, the beat and one movement, "only presses resize the card", and "the hand wins until the next press", from `a04e80b00`.
- A tile press is a press that changes what the card shows, so it goes through `adjust.hold` like a line press.
- `measureSubject` needs no new shape ([F07]): an opened arc's row still carries `data-slot="cycle-surface-asset"` with `data-open`.

**[B10] The law records the reversal.** `tuglaws/cycles.md` gets a dated reversal of the 2026-11-30 entry that took the map off the card, in § The map ("the cycle shade alone mounts it") and § The Cycles & Arcs card. It also gets the new statement of what a card cycle is, an update to § Selection for tile presses on the card, and a removal of the ledger's "two lines" and chevron paragraphs. `CYCLE_RUNNING_LINES` stays, as the rule for which arcs are in hand.

---

## Open Questions {#open-questions}

- **Does a pressed tile's line stand in number order among the in-hand lines, or after them?** Number order reads as the map does. Pressed-last keeps the in-hand lines still when a tile opens. Either is defensible. The user's eye on the card settles it, and the arc may pick number order and say so.
- **Does the card's map hold a cycle of forty-eight entries without sideways overflow at sidebar width?** The shade's test asserts it at the shade's width, and the card is narrower. The fan block is designed to fill the columns the row has ([F06]), so it should hold, but nobody has measured it at sidebar width. The arc's first step should show it on the card.

---

## Non-goals {#non-goals}

- **Bringing back the All / Pending / Active control.** The user expects the compact map to make it unneeded. If the card still reads as crowded once the map is on it, that is a new conversation.
- **Changing the shade.** The shade keeps its one line, its fixed map, and its press rules ([F03]). Sharing the map is not a reason to move the shade toward the card's rules, or the card's toward the shade's.
- **A second, card-only map.** This is ruled out by [B02], so the two hosts' maps cannot drift.
- **Hiding a running tile's small track on the card.** This is ruled out by [B08], because it would change the map's tile sizes.
- **Putting Shelve and Drop All on the name line, as the shade does.** The name line at sidebar width already holds the name, the project and the count, so the row behind the chevron ([B06]) stays.

---

## Exit {#exit}

An arc. A first shape for its steps:

1. Lift the map placement out of `CycleMapped` into a shared part: the `CycleMap` mount, `cycleMapMarks`, and the lead's layout effect. Move the shade onto it with no visible change.
2. Add the card's press model for tiles and lines over `cycleLedgerPress` ([B03]), as pure rules in `cycle-lines.ts` with unit tests.
3. Replace the card's `CycleLedger` with the map form on the `rail` host: name line pin, map, lines, and the Shelve and Drop All row behind the chevron ([B01], [B04]–[B06]). Show the forty-eight-entry cycle on the card.
4. Move the Completed and Dropped folds onto the same form, and retire `CycleLedger` and its rules ([B07]).
5. Move the card's app-tests and the style census onto the map's selectors, asserting the same guarantees: the beat, one movement, the fit, the folds, and Shift. Record the law's reversal ([B10]).

Step 1 lands first, so the shade is proven unchanged before the card mounts the shared part.
