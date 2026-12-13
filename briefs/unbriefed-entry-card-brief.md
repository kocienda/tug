<!-- tug-brief: c245903b -->
# The unbriefed entry on the cycle's surfaces

**Purpose:** On the Cycles & Arcs card and the cycle shade, an entry with no brief looks like one that is ready to run, says nothing about itself, and offers no way to the next step. This brief decides how such an entry is drawn and what can be pressed on it.

---

## Purpose {#purpose}

After the third arc of "Component library baseline" (`bbf92d4d`) joined, the user was left looking at fourteen entries that have no brief. In the user's account:

- an unbriefed tile "looks like a ready entry", with the same outline and the same selected state as a real one;
- its row shows its number and "Waiting", and not the one line of text the record holds;
- "Waiting" does not say that what it waits on is a brief being written;
- the only control is Drop, with "no way from the card to the next step";
- fourteen equal tiles in a grid "read as an ordered queue", when they are an unordered set in three groups;
- the header reads 3/17, "which counts placeholders as if they were scoped work".

The state, the words, the stored group, the counts, the wire fields and the `/brief <cycle>/<n>` door are decided in `briefs/unbriefed-entry-record-brief.md`, which this brief waits on and cites as the record brief. This brief is the drawing and the controls.

---

## Evidence {#evidence}

**[F01] Nothing under the cycle surface knows the entry is different.** A search of `tugdeck/src/components/tugways/cycle-surface/` and `tugdeck/src/lib/cycle-store.ts` finds no reading of a promise. Each complaint is a general rule meeting an entry with nothing in it. **(verified)**

**[F02] The row's title is empty by rule.** `cycleLineTitle` in `cycle-lines.ts` reads the entry's `label`, then its brief's title. `cycleEntryHeadline` in `tugdeck/src/components/tugways/cards/session-cycle-shade-model.ts` falls back to the brief's file name, which is the empty string. **(verified)**

**[F03] "Waiting" is the mark for a waiting entry with no open waits.** `cycleLineMark` writes `after 2, 3` when there are open waits and the bare word otherwise. Before the unbriefed entry, that case hardly arose. **(verified)**

**[F04] Drop is offered and Start is not.** `cycleMayDrop` in `cycle-read.ts` allows an entry that is ready or waiting. Start stands only on a ready entry (`tuglaws/cycles.md`, *Start*). **(verified)**

**[F05] The user is left at entry 4 by the in-hand rule.** `cycleArcsInHand` returns every running arc, else the first ready, else `read.entries.find((e) => e.state === "waiting")`, which is the lowest-numbered unbriefed entry. **(verified)**

**[F06] The grid is the map's fan rule.** `tuglaws/cycles.md`, *The map*: entries with the same drawn waits and the same dependents, more than four of them, are "a grid of their tiles in number order, on a quiet frame", and a tile's column is how deep its waits run, "so the first column is everything that can start now". Fourteen entries that wait on nothing are one block in the column that means they can start. **(read from the doctrine; the layout is `cycleMapFans` and `layoutCycleMap` in `cycle-map-layout.ts`)**

**[F07] The map's line styles are spoken for.** A waiting tile is solid gray, with "Rejected: dashed borders for waiting". A dropped tile is dashed in the muted ink with a cross. The accent "means a ready entry and nothing else". A dotted line is used once, for the link from a sketch to the sketch it follows, and never as a tile's border. **(verified in `tuglaws/cycles.md`)**

**[F08] The count is one fraction.** `cycleCountWords` is `landed/total`, drawn on the card's name line and the shade's header. The CYCLE:ARC cell writes the same fraction through `cycleCellReading`. **(verified)**

**[F09] Start already fills a prompt and never sends.** A press writes the arc command into the shade's own prompt, or into the followed Session card's through `card.seedCommand` (`tugdeck/src/components/tugways/seed-command-in-card.ts`), and with no card followed there is no Start. **(verified in `tuglaws/cycles.md`, *Start*)**

**[F10] A new Session card can already be opened with text in its composer, unsent.** A prompt offer's Edit first does it through the shell's `run-command-in-new-session` (`tugdeck/src/components/tugways/cards/use-prompt-offers.ts`, `tugdeck/src/action-dispatch.ts`). **(verified by reading the two call sites; not exercised)**

**[F11] Three controls were drawn and deferred, by the user.** `tuglaws/cycles.md`, *Drawn and deferred*, lists Start in a new session, New Cycle and Bind, and records one finding that holds if they are built: "a press fills the prompt and never sends". **(verified)**

---

## Decisions {#decisions}

**[B01] The mark is the tile's rounded rectangle with a dotted outline.** The user's choice. It keeps the tile's shape and size, so the map's measures hold, and the number is drawn in the muted ink. Dotted is free as a border ([F07]), and it is not the dashed border once rejected for waiting, because an unbriefed entry is no longer waiting. The mark stays a keyboard stop and takes the quiet chosen ring. Its tooltip and accessible name are the promise's text and "needs a brief".

**[B02] Unbriefed entries stand on shelves, outside the wait graph.** The graph's first column means "can start now", which is false of them, so they leave it. Under the graph, each group is one quiet frame holding its marks in number order, with no wire in or out, headed by the group's label, how many it holds and the order: `Rename stages · 5 to brief · any order`. Entries with no group share one shelf headed `To brief`. The frame is the fan block's, so the map gains no new kind of box. An entry that gains a brief leaves its shelf and is laid out as a tile, and an empty shelf is not drawn. "Any order" is said only when no entry on the shelf waits on another.

**[B03] The row says what the entry is and what it needs.** Its title is the promise's text, and its trailing mark is `Needs a brief` in place of "Waiting". A bare "Waiting" is no longer drawn for any entry. A waiting entry with no wait open, whose gate is in its note or on a number the cycle does not hold, ends in its note, else `Not ready`, and its opened row says `Not ready.` the same way; read in the implement stage, since the decision named no word for that case.

**[B04] The opened row names where it came from and the next step.** In place of steps, one sentence: "No brief yet. Brief it to make it ready." Under it, named rows as an opened arc has them: `Promised by`, the promising brief as its file atom; `Group`, when it has one; and any waits it names, as `after` and their numbers. Then the typed command, `/brief <cycle>/<n>`, as text that can be copied, so the next step is written down even where no button can stand.

**[B05] Brief stands where Start stands.** It holds the leading edge of the opened row's verb row, and a press fills a Session card's prompt, unsent, with `/brief <cycle>/<n>`, by Start's own path: the shade's own prompt, or the followed card's, and absent on the sidebar card when no Session card is followed. Drop keeps the trailing edge. The command is composed by one function beside `arcCommandArgs`, so the button and the printed text in [B04] cannot differ. *Read in the implement stage:* the sidebar card's Start no longer fills the followed card's prompt as [F09] and `cycles.md` say; it opens a new Session card on the cycle's project. Brief takes the path [F09] names, the followed Session card's prompt through `seedCommandInCard` (on the shade, its own card), and is absent with no card followed, so it stays distinct from Brief in a new session, which is the new-card path.

**[B06] Brief in a new session is built, and the deferral is reversed for it alone.** The user: "Sure, brief in new session." It is the second, smaller button beside Brief, as the deferred drawing placed Start in a new session, and a press opens a new Session card with the command in its composer, unsent, through the path of [F10]. It needs no followed card, so it is present on the sidebar card even when Brief is not. Start in a new session, New Cycle and Bind stay deferred; *Drawn and deferred* in `tuglaws/cycles.md` gains a dated reversal line with the user's words, and keeps the other three.

**[B07] No press sends a turn.** Both buttons prepare a prompt and the user sends it, so *No surface has a prompt* holds as written. Neither writes a record: by the record brief's [B07] the entry is unchanged until its brief is recorded, and it then redraws from the feed as a ready or waiting tile, titled with the same text, with Start in its foot.

**[B08] With nothing running, ready or waiting, the cycle shows a sentence and not entry 4.** `cycleArcsInHand` no longer falls back to an unbriefed entry. In the place the quiet sentence of `cycleNoArcWords` stands, the cycle says "Nothing is ready. 14 entries need a brief; pick any.", with "pick any" only when the order is open. A press on a shelf mark opens that entry's row as a press on any tile does. On the shade the same sentence is the rest.

**[B09] The count reads `3/3 · 14 to brief`.** The user's choice. The fraction is scoped work, from the counts the record brief settles, and the second part is drawn only when a cycle has unbriefed entries. It stands wherever the fraction stands: the card's name line, the shade's header, and the Shelved, Completed and Dropped rows. The CYCLE:ARC cell has less room and reads `3/3 +14`, with the full words in its label. *Read in the implement stage:* the shade's live header carries no count, so its count is the shelved placard's; that placard and the Shelved, Completed and Dropped rows say the count in words, `1 of 4 landed`, and gain the second part in the same voice, `1 of 4 landed, 14 to brief`, over the scoped work, which is also the words the name line gives on hover.

**[B10] The surfaces read, and derive nothing.** `readCycle` projects the wire's `unbriefed` state, the promise and the group into the one read; the map's layout takes shelves from that read; and every word above comes from `cycle-lines.ts`. The map stays presentational.

**[B11] `cycles.md` records it.** *The map* gains the mark and the shelf, with the fan rule narrowed to briefed entries. *One representation per asset* gains the row and the in-hand rule. *Start* gains Brief beside it. *The CYCLE:ARC cell* and *The Cycles & Arcs card* gain the count. *Drawn and deferred* gains the reversal of [B06].

---

## Open Questions {#open-questions}

- **Whether dotted reads apart from dashed at the compact size.** A dropped tile is dashed, muted and crossed; the unbriefed mark is dotted and stands on a shelf. Both differences may be enough, and only the user's eye on the first drawing settles it. If it does not hold, the fallback discussed was a number over a baseline rule with no outline.

---

## Non-goals {#non-goals}

- **The state, the rename, the group's storage, the counts' arithmetic, the wire and the skill.** Those are the record brief's.
- **Start in a new session, New Cycle and Bind.** Still deferred; [B06] reverses the deferral for Brief alone.
- **A mark for an entry being briefed.** Nothing is recorded for it, so nothing is drawn.
- **Wires between shelves, or an order drawn among unbriefed entries.** An entry's own waits are words in its opened row.
- **A new box on the map for a group.** The shelf is the fan block's frame with a heading.
- **Sending the command.** A surface prepares a turn and the user sends it.

---

## Exit {#exit}

One arc, `unbriefed-entry-card`, opened after `unbriefed-entry-record` has joined.

A shape for it:

1. The read and the words: `readCycle`, `cycleLineTitle`, `cycleLineMark`, `cycleArcsInHand`, the count, and their unit tests.
2. The map: the dotted mark and the shelves in `cycle-map-layout.ts` and `cycle-map.tsx`, with the fan rule narrowed.
3. The opened row: its sentence, named rows, printed command, and the two buttons.
4. The count on the name line, the shade's header, the folds' rows and the CYCLE:ARC cell.
5. `tuglaws/cycles.md`.
6. The verdict: the app-tests that enumerate the card's and the shade's stops, found with `just app-test-select`, since two new always-live controls change a focus-order census.

The first drawing of the mark goes in front of the user before the arc is joined.
