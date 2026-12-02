<!-- tug-brief: cbcb8653 -->
# The Cycles & Arcs card's `⋯` menu

**Purpose:** The Cycles & Arcs card has no card-wide commands. The user wants a `⋯` in its header, to the right of the stack control, holding commands for the whole card, and a Resize to Fit command first among them.

---

## Purpose {#purpose}

In the user's words: "Cycles & Arcs needs a `...` in its header to the right of the stack control to give me card-wide controls and commands. It needs a command to resize to fit for sure."

The card's only commands today belong to one cycle each: each cycle's own `…` menu (Hide Map or Show Map, Shelve, Drop All…) and the press on a cycle's name, which folds it. Nothing acts on the card as a whole. Fitting the card's height to its content means dragging the sidebar's divider by eye, or running Resize Sidebars to Fit, which refits every card on both sidebars.

---

## Evidence {#evidence}

**[F01] The title bar already has a card `⋯` menu, and one card uses it.** `CardVerbMenu` (`tugdeck/src/components/chrome/card-title-bar.tsx:162`) shows the active card's `placement: "menu"` items in a `⋯` beside the slot badge. A card puts its items there with `paneTitleBarItemsStore.set(cardId, [...])` (`tugdeck/src/lib/pane-title-bar-items-store.ts`). The Overview card's Clear row is the only user today (`tugdeck/src/components/overview/overview-card.tsx:1100`), so the button in the user's screenshot appears as soon as Cycles & Arcs adds an item. Each item names a registry command, which gives the row its title and its enablement. **(verified)**

**[F02] The title-bar menu reads only a command's fixed title, and draws no separators.** `CardVerbMenu` labels each row with `entry.title` and ignores `dynamicTitle`, so a row can't say what its next press will do (as Hide Sidebars and Show Sidebars do in the menu bar). Its rows are a flat list. `TugPopupMenu` can already draw separators (`tugdeck/src/components/tugways/internal/tug-popup-menu.tsx:133`), but `PaneTitleBarItem` has no field that asks for one. **(verified)**

**[F03] Resize Sidebars to Fit already measures this card's content height.** `DeckManager.resizeSidebarsToFit` (`tugdeck/src/deck-manager.ts:3752`) works out heights with `fitHeights`, reading each card's height from `railNaturalOf`. It turns those heights into shares with `placeSharesFromHeights` and stores them with `setRailShares`, the same path a divider drag takes when it's released. It runs once and never re-runs when content changes. **(verified)**

**[F04] The card already knows whether it has room on its sidebar.** `railRoomOf(cardId)` returns `null` when the card is loose or alone on its sidebar (`tugdeck/src/deck-store-selectors.ts:985`, `railRoomFor`). When the user opens an arc, the card asks for a temporary height with `setRailAsk`, which is never stored. Resize Sidebars to Fit and a divider drag both drop that ask (`useArcsAdjust`, `tugdeck/src/components/arcs/arcs-card.tsx:579`). **(verified)**

**[F05] Whether each cycle is folded or has its map hidden is local to that cycle.** `CycleRail` keeps `folded` and `mapHidden` in its own `useState`, starting from `REST` (`tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx:128–175`). Nothing above the cycle can read or set them. Each change goes through the card's click-then-adjust port (`adjust.hold`), so the content change and the card's height change land on one beat. **(verified)**

**[F06] The Shelved and Completed sections at the card's foot open from their own headers.** `ArcsShelved` and the closed-cycles fold each keep their own open state in the card's view scope (`arcs-card.tsx:784`, `:899`). The only way to open them is from the foot of the card. **(verified)**

---

## Decisions {#decisions}

**[B01] The card gets a `⋯` in its title bar, holding card-wide commands, through the existing title-bar items store.** It's the shared `CardVerbMenu`, filled with `placement: "menu"` items from the Cycles & Arcs card, as the Overview does ([F01]). There is no chrome specific to this card, and every row is a registry command.

**[B02] The menu holds, in this order:**

```
Resize to Fit
─────────────
Fold All Cycles        ↔  Unfold All Cycles
Hide All Maps          ↔  Show All Maps
─────────────
Show Shelved           ↔  Hide Shelved
Show Completed         ↔  Hide Completed
```

The first group sizes the card, the second changes every cycle, and the third reaches the foot sections.

**[B03] Resize to Fit sets this card alone to its content height on its sidebar, once.**
- The content height includes the card's current folds and any open arcs.
- It is the single-card form of Resize Sidebars to Fit ([F03]). It stores the sidebar's division the way releasing a divider drag does, so the cards below absorb the difference and none of them is refit.
- It drops any standing ask ([F04]).
- It never re-runs when content changes, by the same rule `resizeSidebarsToFit` follows.

**[B04] Resize to Fit is dimmed, with a reason, when the card is loose or alone on its sidebar.**
- When `railRoomOf` is `null` there's no division to write, so the row shows as unavailable with the hint "Not on a shared sidebar" (`unavailableHint`).
- A loose card is not sized to its content. There's no existing machinery to do that, and taking it on would turn this into different work.

**[B05] Fold All and Hide All Maps are one-time presses, not standing modes.**
- Each sets every cycle on the card at the moment of the press.
- A cycle that arrives later shows at rest, and each cycle's own name press and `…` menu still change that cycle alone.
- A mode would add a second source of truth for per-cycle state.

**[B06] Each paired row is titled for what its next press will do.**
- "Fold All Cycles" while any cycle is unfolded, and "Unfold All Cycles" once every cycle is folded.
- "Hide All Maps" while any map shows, and "Show All Maps" once every map is hidden.
- The same holds for Shelved and Completed.
- This is the reading Hide Sidebars / Show Sidebars already uses, and it needs [B08].

**[B07] Each cycle's `folded` and `mapHidden` move up to the card, keyed by cycle id.**
- The card-wide commands can't reach state held inside each `CycleRail` ([F05]).
- The card holds both choices: what's picked, which shows at once, and what's drawn, which follows on the beat. A card-wide press changes every cycle in one click-then-adjust hold, so the card moves once, not once per cycle.
- A cycle's own controls keep changing only that cycle's entry.

**[B08] The shared title-bar menu learns two things: dynamic titles and separators.**
- `CardVerbMenu` uses a command's `dynamicTitle` when it has one ([F02]).
- `PaneTitleBarItem` gains a way to say where a separator goes, and the menu passes it to `TugPopupMenu`.
- The Overview's single Clear row is unchanged by both.

**[B09] Show Shelved and Show Completed open and close the existing foot sections, and each row appears only when its section exists.**
- They change the same open state the section headers change ([F06]), through the same adjust port, and add no second state.
- The card decides which items it lists: with nothing shelved there is no Shelved row, which is the card deciding membership, not enablement ([F01]).

**[B10] The four commands are registered with no keyboard shortcuts.** They're routed to the Cycles & Arcs card the way Clear Overview is. Shortcuts can come later, once the commands are in use. Resize to Fit's natural place would be the ⌥⇧⌘S sidebar family.

---

## Non-goals {#non-goals}

- **A project filter.** A "Projects ▸ All / liven / tug" submenu is the obvious next card-wide control, but it's a standing setting rather than a press, which makes it a larger decision. It is left out of this round by the user's choice.
- **Sizing a loose card to its content.** This was considered for Resize to Fit and rejected for now ([B04]): there's no existing machinery to reuse.
- **Standing fold or map modes.** These were rejected in [B05]: cycles that arrive later show at rest.
- **Keeping the card fit as its content changes.** This was rejected: a fit runs once, as Resize Sidebars to Fit does, and the temporary ask already covers an open arc.
- **Commands that create cycles or arcs.** The door for starting work is still the typed `/arc`.

---

## Exit {#exit}

An arc. A rough first shape:
1. The title-bar menu gains dynamic titles and separators ([B08]).
2. The card's per-cycle state moves up to the card ([B07]).
3. The four commands are registered, and the card lists its items ([B02]–[B06], [B09], [B10]).

Steps 1 and 2 don't depend on each other. Step 3 needs both. The app-tests that read the cycle `…` menu (`at0899`, `at0919`, `at0921`, `at0924`, through `cycle-rail-options-fixture.ts`) cover the state that moves in step 2.
