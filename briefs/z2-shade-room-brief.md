<!-- tug-brief: bc7bde2f -->
# A Z2 click opens the card with room for its shade

**Purpose:** Clicking a Z2 status item on a folded Session card should unfold the card *and* show that item's shade, and when other cards in a split slot leave too little room, the slot should be redivided so the shade can be seen.

---

## Purpose {#purpose}

The user's words: "If I click in any of the Z2 status items on a folded card, the card should unfold *and* show the item shade. If there's not enough room because of other cards in a split slot, then the algo should resize that split slot so the item can be shown. Give the user what they asked for with their click."

The case is a split slot holding two Session cards: one folded, showing only its masthead and Z2 row (STATE, TIME, CONTEXT, CYCLE:ARC, JOBS), and one open, taking the rest of the slot. A click on a folded card's cell is a request to read that item. Opening the card at whatever size it last had, with the shade squeezed into what is left, gives the user a crumb of what they clicked for.

---

## Evidence {#evidence}

**[F01] The click already unfolds and raises in one gesture.** A reading cell's press runs `toggleReading` (`tugdeck/src/components/tugways/cards/session-card-telemetry-renderers.tsx:1071`), which calls `unfoldCardForBiddenSurface(cardId)` before `arcShadeController.toggle(kind)`; the CYCLE:ARC cell's `TOGGLE_ARC_SHADE` handler (`tugdeck/src/components/tugways/cards/session-card.tsx:5356`) does the same for the cycle shade. Read out of the code; the running app was not exercised. **(verified by reading)**

**[F02] The unfold does not know a shade is coming.** `setPaneFolded` (`tugdeck/src/fold.ts:145`) only flips the pane's folded flag (folding wall siblings when opening into a wall) and commits. The opened member then gets its stored share back from `placeMembers` (`tugdeck/src/deck-store-selectors.ts`), or its floor when that share was lost while folded. Nothing in that path reads a shade. **(verified by reading)**

**[F03] A shade sizes itself to the transcript it stands on.** The reading shade (`session-reading-shade.tsx`) takes its body's height up to four fifths of the transcript slot, and past that the body scrolls. The cycle shade (`session-arc-shade.tsx`) rises to what it holds or to the grip height the card keeps (`cycleShadeHeightKey`). So a card opened small gives either shade a small transcript to rise into. **(verified by reading)** That this is what the user saw in the screenshot is inference: the screenshot shows the folded card above a tall open neighbour, not the result of the click.

**[F04] The deck already lets a surface on a card claim height in its slot.** A sheet with a content-bounded height posts `sheetReservations[member]` through `lib/sheet-reservation.ts` (`DeckManager.setSheetReservation`). `placeMembers` reads it, together with an arriving card's `openingBids`, as the member's `want`. `settledMembers` (`tugdeck/src/lib/layout-imposer.ts:3953`) pays every want after every member's hard floor, shares a shortfall in proportion to what each member is short, and never makes a place overflow. Dropping the claim returns the card to its stored share. **(verified by reading)**

**[F05] The bid-then-report handoff exists.** An arriving picker's height is posted as an opening bid before its panel mounts, and its first measured report replaces the bid without a settle when the two agree (`deck-manager.ts`, the `setSheetReservation` handoff). **(verified by reading)**

---

## Decisions {#decisions}

**[B01] A raised pushup shade claims height in its card's slot through the sheet-reservation machinery.** The claim is the card's height with the shade whole: its chrome (masthead, Z2 row, composer) plus the shade's height divided by its four-fifths cap. For the cycle shade, the shade's height is its rest (what it holds, or the kept grip height). This reuses [F04] rather than adding a second way to ask a slot for room: the allocator already pays a want from the neighbours, already refuses to overflow, and already gives the room back when the claim drops. Whether the claim lives in the same `sheetReservations` record or in a sibling record that `placeMembers` folds into the same `want` is the implementer's call; there must be one `want` per member, the larger of whatever stands on it.

**[B02] The claim and the unfold land in one commit.** The slot settles once, straight to the division that holds the shade. The card must not open at its old size and then grow. This is why the claim is posted before the shade's body has mounted, as a bid ([B03]).

**[B03] The click bids the shade's last risen height, and the shade's measurement supersedes it.** The real height is unknown until the body mounts, so each shade kind remembers the height it last rose to, and the click bids that. When the shade is up it reports its measured height, which replaces the bid. A first-ever rise with nothing remembered bids a sensible default. This follows [F05].

**[B04] Neighbours give way to their floors and no further; past that the shade scrolls.** When the other members' floors leave too little room (likely with two Session cards, whose floor is the transcript's 600), the clicked card gets what the room pays and the shade scrolls inside the height it gets. No neighbour is folded to make room: that would close a card the user did not click. This was the recommendation put to the user and taken unanswered; the rejected alternative is under Non-goals.

**[B05] Lowering the shade drops the claim and gives the room back.** The neighbour regains what it gave, and the clicked card stays open at its own stored share. It does not refold. This matches how a sheet's reservation behaves when the sheet goes.

**[B06] The rule applies to every shade raise on a slot member, folded or open.** A small open card whose cell is clicked has the same shortfall. One rule on every raise is simpler than a special case, and a click on a folded card is just where the shortfall shows most. A card that already has room asks for nothing the allocator does not already give it, since a want at or below the member's current height changes nothing.

---

## Open Questions {#open-questions}

- **The default bid for a kind that has never risen.** Settled during implementation: 320 px of shade, about a dozen rows of a reading, over a card chrome default of the folded tier's masthead and Z2 row plus the composer. Neither number was measured in the running app; both are replaced by the first rise's report, and every later bid is the kind's last risen height over the card's own measured chrome.
- **A rail member.** Settled during implementation: the claim resolves its member through the same function a sheet's claim does, which already names a pinned rail member by its componentId, so a shade on a rail card claims the same way with no code of its own. Session cards are not sidebar cards, so today no shade stands on one.

---

## Non-goals {#non-goals}

- **Folding the neighbour to make room.** Rejected in [B04]. It gives the clicked item its whole height, but it closes a card the user did not touch. Opening into a wall already folds siblings (`fold.ts:189`), and that behaviour is left as it is.
- **Changing how the click unfolds.** [F01]: the unfold-then-raise gesture already exists and is kept. This work is only about the room.
- **Keeping the grown size after the shade lowers.** Rejected in [B05].
- **Re-measuring card content to size members.** The allocator reads only heights a surface declares ([F04]); the shade declares its own, and nothing here samples the card's content.

---

## Exit {#exit}

An arc. A rough first shape:

1. Teach the shade-raising paths (`toggleReading`, `raiseReading`, `TOGGLE_ARC_SHADE`) to post a height claim for the card's member before the unfold, from a remembered per-kind height ([B01], [B02], [B03]).
2. Have each shade report its measured height while raised, superseding the bid, and drop the claim when it lowers ([B03], [B05]).
3. Confirm `placeMembers` folds the claim into the member's one `want`, and that `settledMembers` pays it from the neighbours down to their floors ([B04]).
4. An app-test on a split slot of two Session cards: click a folded card's Z2 cell, and assert the card opens, the shade is up and whole when the room allows it, the neighbour shrinks only to its floor, and lowering the shade gives the neighbour back its height.
