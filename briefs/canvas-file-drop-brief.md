<!-- tug-brief: cffb5427 -->
# Canvas file drop

**Purpose:** Files dragged from the Finder or the desktop onto open deck canvas do nothing today. They should open as cards in the place they are dropped.

---

## Purpose {#purpose}

The user asked for drag and drop to extend "so that I can drop a file, say, from the Finder or the desktop into the deck canvas of tug and have it open a card right where I drop it." In their example, an image is dragged over the empty slot of a Four Up flow deck, and "the image would open right up in the empty slot where it is being dropped."

---

## Evidence {#evidence}

**[F01] The host already delivers a Finder drag over open canvas to the shell page, with its paths.** The window overlay's `routeDrag` (`tugapp/Sources/MainWindow.swift`) forwards each drag call to the web view a click at the pointer would reach: a card's body where a card is, and the shell's view where none is. It sends the drag's file paths ahead through `onDragFiles`, and `lib/dropped-file-paths.ts` keeps them for the page, because WebKit hides a Finder drag's locations. **(verified, read)**

**[F02] Nothing on the deck canvas handles a file drop.** The only `dragover`/`drop` listeners in `tugdeck/src` are in the editor drop substrate (`tug-text-editor/drop-extension.ts`), the Text card's link drop (`tug-text-card-editor/file-drop.ts`), the Session card's drop (`use-session-card-drop.ts`, `use-composer-drop.ts`), jot drags and block reorder. `components/chrome/deck-canvas.tsx` has none. **(verified, grep)**

**[F03] `openFileInCard` already routes by kind and reuses only from the active deck.** `lib/open-file-in-card.ts` sends viewable files (`isViewableFile`, `lib/file-kinds.ts`) to a `file-view` card and everything else to a Text card. It looks for an existing card bound to the path, activates it, and flashes it; otherwise it opens a fresh card. Every open is noted in Open Recent first. The lookup reads the page's open registries and `bodyCardByPath`, which walks `store.getSnapshot().cards`, and `spaces.ts` keeps the active space's deck as the live `deckState` and the others parked. **(verified, read)** Whether the page-local registries (`findTextCardByPath`, `findFileViewCardByPath`) can hold a card of a parked workspace was not checked.

**[F04] `addCard` currently forbids a caller from naming a slot.** Its doc comment in `deck-manager.ts` says: "A caller says where the gesture came from, never which slot to take." Under a multi-slot kind, `openingSlotFor(origin)` picks the slot. Under one-up and with no imposition, a new card walks the cascade (`nextCascadePosition`). **(verified, read)**

**[F05] Opening a card and then moving it would take two commits.** `movePaneToSlot` (`layout-imposition.ts`) takes the slot index in the same call because "two commits would show the deck a frame with the pane arrived but unplaced." **(verified, read)**

**[F06] The card drag's zone engine exists, but it offers no zones to a card that has no slot yet.** `enumerateDropZones` (`lib/drop-zones.ts`) takes a `draggedPaneId`. For a content card it returns no zones unless that pane already stands in a slot. `pickLiveZone` picks the nearest zone to the pointer with hysteresis. The deck canvas measures empty slots from `.tug-slot-vacancy[data-vacant-slot]` tiles, outlines the live zone with `indicateDropZone`, and shows the held-open places through `carry("card")`. All of that is DOM, with no React state. **(verified, read)**

**[F07] The host has one test for "can Tug open this file".** `OpenableFiles.isOpenable` (`tugapp/Sources/OpenableFiles.swift`) is false for anything that is not a regular file, so folders fail. It is true for viewable content types, and for editable text found by type, by extension, or by a 4 KB UTF-8 sniff with no NUL bytes. `openFilesFromOS` (`AppDelegate.swift`) uses it for Dock-icon drops and Open With. **(verified, read)**

**[F08] A refused drop slides back to its source.** This is inference, not measured. AppKit animates the drag image back when the destination answers no operation and the source's session has `animatesToStartingPositionsOnCancelOrFail`, which is the default. Dragging a file from the Finder onto a target that refuses it would confirm it.

---

## Decisions {#decisions}

**[B01] Only open canvas takes the drop.** A drop on a card keeps that card's meaning: the Session card puts the file in its prompt, and the Text card inserts a link. A drop on a rail opens nothing there. The canvas's handlers run where the host already routes the drag ([F01]) and claim only drags that carry `Files`.

**[B02] The place is the one under the pointer, found by the card drag's own zone engine.** The engine gains an arrival mode for a card that is not yet on the deck ([F06]). It offers every empty slot (the vacancy tiles) and every gap between members of an occupied slot (`slot-index`), and `pickLiveZone` chooses among them as it does for a card drag. With no multi-slot kind (one-up, or nothing imposed), the card opens at the drop point instead of the next cascade position. Reusing the engine keeps a file drop and a card drag agreeing about where a card can land.

**[B03] `addCard` takes a place, and its rule changes to allow it.** A new `place: { slot, index? }` option seats the card in the commit that adds it, which a later `movePaneToSlot` cannot do ([F05]). The rule in `addCard`'s comment becomes: *a caller names the gesture's origin, and a drop names the place under the hand.* The comment is updated in the same change. Every other opener still gets `openingSlotFor`. Translating the pointer into an origin card was rejected, because it cannot name an empty slot.

**[B04] A drop is all or nothing, and the host judges it.** As the drag enters, the host runs `OpenableFiles.isOpenable` ([F07]) on every file and sends its verdict with the paths. The page can neither read a file's type nor sniff its bytes. If any file fails, whether a folder or a binary that is neither viewable nor text, the canvas refuses the whole drag while it is still over the canvas. The cursor shows no `+`, and on release the image slides back to where it came from ([F08]). A drag over canvas where no zone can take a card is refused the same way.

**[B05] At most five files open.** Every file in the drop is judged under [B04]. The first five, in drop order, open, and the rest are left unopened. Going past five does not refuse the drop.

**[B06] The files stack in the dropped slot, in drop order, with the first active.** A gap zone places them from its index onward. Several files dropped together are one gesture with one place, so spreading them over other slots was rejected.

**[B07] Reuse stops at the workspace boundary.** If a card in the active workspace already holds a dropped path, that card moves to the drop place and becomes active instead of only flashing where it stands, because the user aimed at a place. If only a card in another workspace holds the path, the drop does not switch workspaces and a fresh card opens here. Reuse already reads the active deck ([F03]), so this matches ⌘O. The local registries' hits must be held to the active deck's cards as well.

**[B08] The cue is the card drag's cue, with no new chrome.** While a file drag is over open canvas, `carry("card")` shows the held-open places and `indicateDropZone` outlines the live zone. Both are DOM writes ([L06]). Every opened or moved card still records the file in Open Recent and flashes its border, as every open does.

---

## Open Questions {#open-questions}

- **Two Text cards on one path in two workspaces.** [B07] can put a fresh Text card in this workspace on a path a parked workspace's card is still bound to. The Text card registry exists because "two cards live-editing the same file would fight through the filesystem watcher." ⌘O may already allow this case ([F03]), but that was not tested. Checking what a parked Text card does when its file changes under it would settle whether the fresh card needs a guard, such as opening read-only or saying the file is open elsewhere. **Settled while building the drop entry: no guard.** A parked workspace's cards stay mounted, so its Text card keeps its own watch on the file (`watchFile` holds any number of listeners per path), every write is conditional on the disk hash it last read, and a card whose file changes under it reverts a clean buffer in place and three-way merges a dirty one, raising a conflict only when the same lines moved on both sides (`lib/text-card-store.ts`). Neither card can silently lose the other's edits. The registry comment about cards fighting predates the conditional writes.

---

## Non-goals {#non-goals}

- **Changing what a drop on a card means.** The Session card and Text card drops stay as they are ([B01]).
- **Opening on a rail.** A sidebar is not a place a file opens into ([B01]).
- **A partial drop.** Opening the files that can open and skipping the rest was rejected: the user wants a drop to be all or nothing ([B04]).
- **Switching workspaces to reach an open card** ([B07]).
- **Spreading several files across empty slots** ([B06]).

---

## Exit {#exit}

**One arc.** It has three layers, in roughly this order:

1. **Host:** judge every dragged file with `isOpenable` and carry the verdict with the paths in `onDragFiles`.
2. **Deck:** add the zone engine's arrival mode and `addCard`'s `place`, with the rule's comment rewritten.
3. **Canvas:** add the drop handlers, the cue, the five-file cap and the workspace-held reuse in `openFileInCard`.

An app-test is a natural verdict for this work: it drops a file on an empty slot, a mixed drop that must be refused, and a path already open in the workspace.
