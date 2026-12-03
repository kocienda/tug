<!-- tug-brief: 8007d7ad -->
# Cycle Surfaces at a Glance: a Ledger on the Card, the Map on the Shade

**Purpose:** The Cycles & Arcs sidebar card and the Session card's cycle shade are too busy to read at a glance: they draw each arc and each sketch more than once, and show sketch text inline. This brief rolls out the design settled in the Cycle Glance spike, which draws each thing once and uses no new concept.

---

## Purpose {#purpose}

The user, on the shipped surfaces, 2026-11-30:

> *It's too complicated*. It's not glanceable. There's too much duplication of content in slightly modified forms. When I click on an element like an arc, I just want to see its steps. I do not want to see sketch content shown inline in these cards. We need to popup that content in an overlay, let the user read it, and then dismiss it. These views are simply way too busy.

And on whether the fix needs anything new:

> Do we need any new concepts to do so? I'm not sure we do [...] I suspect we just need to be more judicious in what we show.

The answer reached in the conversation is that no new concept is needed. The Cycle Glance spike (`tugdeck/src/spikes/spike-cycle-glance.tsx`, landed as `d3c13ae982`) went through five rounds with the user and settled one drawing for each surface:

- **Sidebar card:** "Let's use the ledger for the sidebar card, but make each cycle *two lines*."
- **Session card shade:** "Let's use the map for the session card shade."
- **Both:** "I'd like to see the complete arc track in both places."

This brief records what the spike settled, what the shipped surface holds that the spike never drew, and where each of those things goes.

**How to read the decisions.** A decision marked *(the user's call)* was stated by the user or shown in the spike and accepted. One marked *(this brief's call)* covers something the spike did not draw; it follows the user's direction, but the user has not seen it, and it is the first thing to strike if it is wrong.

---

## Evidence {#evidence}

### What the shipped surfaces draw

**[F01] One component draws both surfaces, and it draws every thing more than once.** `CycleSurface` (`tugdeck/src/components/tugways/cycle-surface/cycle-surface.tsx`, 1,416 lines) is mounted by the shade (`tugdeck/src/components/tugways/cards/session-cycle-shade.tsx`) and by the card (`tugdeck/src/components/arcs/arcs-card.tsx`). For one running arc it draws: a map tile with a track, an `EntryRow` with a title and a lifecycle mark, a second row line with the arc atom and session chip, and the footer's Now line with the title and the mark again. For one sketch it draws a map seal and a `SketchRow` whose closed form is a line of the sketch's text. **(verified, read from the code and seen in the user's four screenshots)**

**[F02] Each cycle carries a filter of its own.** The header's second row holds an All / Pending / Active `TugChoiceGroup`; the view is kept per card in tugbank (`tugdeck/src/lib/cycle-view-pref.ts`), decides which rows show (`cycleViewEntries`), and swaps the map for a one-line strip (`FocusStrip`) in Pending and Active. **(verified)**

**[F03] An open arc row shows up to eleven kinds of thing.** In order, from `EntryRow`: the arc atom and session chip; what it waits on (`CycleWaits`); keeper flags; the `From` seals and the brief's file atom; a state sentence; the steps; the note; a stale note; an "on no list" sentence; the keeper's account (`KeeperBlocks`); Drop (`DropLine`); and the host's verb row. **(verified)**

**[F04] An open sketch row shows the sketch's text inline, with six more blocks.** `SketchRow` open: the text (`recordBody`), a proposal with its two buttons, why it is a want of its own, `Written from` with its source turns, `Follows` / `Followed by` links, `Earlier versions` each opening in place, the keeper's account, and Drop. **(verified)**

**[F05] On the card each cycle is a box of boxes.** The rail host's stylesheet draws a cycle as a rounded tray, with its map, each sketch, each arc and the footer as tiles inside it (`tugdeck/src/components/tugways/cycle-surface/cycle-surface.css`, under the rail host; `tuglaws/cycles.md`, "On the card a cycle is a tray of parts"). **(verified)**

### What the spike settled

**[F06] The spike draws each arc once and each sketch once, and the user accepted it.** After the first round: "OK. Loving this." After the second: "Better!" The three later rounds were corrections of alignment and atoms, not of the design. **(verified, this conversation)**

**[F07] The spike's fixture is small and partly invented.** It is the three cycles on the user's card on 2026-11-30 plus a fourth, with states joined, running, ready and waiting. It has no dropped entry, no arc running in a second session, no stopped or asked arc, no keeper act, no stale brief, no unlisted arc, no proposal, no sketch versions, no shelved cycle, no cycle of more than four arcs, and no cycle with two arcs running at once. Everything in [F09] is therefore unproven by the spike. **(verified, read from the spike's fixture)**

**[F08] The spike's controls are stand-ins.** Its Start and Stop buttons do nothing; the shipped surface has a real verb row from its host (`CycleEntryVerbs` in `tugdeck/src/components/arcs/arc-row-verbs.tsx`: the arc's next step, Changes, Bind or Unbind, Replay, Discard). Its header has no lowering chevron for the shade, no Shelve and no Drop All. **(verified)**

### What the shipped surface holds that the spike never drew

**[F09] Fourteen things have no place in the spike.** Each is given one by a decision below:

| What the shipped surface has | Where it lives today | Decision |
|---|---|---|
| The shade's lowering chevron, on a focus seat | header, `onLower`, `lowerFocus` | [B11] |
| Shelve and Drop All, with Drop All's two-press confirm | header row two | [B24] |
| Drop on one item | open row, `DropLine` | [B25] |
| The real verb row | open arc row, `verbs` | [B17] |
| The session's own arc opening to its live body | `body` port, `hereBody` | Open question 2 |
| Start on the ready arc | footer's Next line | [B18] |
| The keeper's flags, account and pins | rows | [B26], [B27] |
| The keeper's failed run and "Show" for unseen changes | footer | [B28] |
| Stale-brief flag and note | rows, map dot | [B26], [B27] |
| "On no list" | rows | [B27] |
| A sketch's proposal and its two answers | open sketch row | [B21] |
| A sketch's sources, versions, follows and followed-by | open sketch row | [B21] |
| The brief's file atom and the entry's note | open arc row | [B16], [B19] |
| Shift-click selection of several, and the Back bar | `pickOnMap`, `CycleOnlyBar` | [B31] |

**(verified, each read from `cycle-surface.tsx`)**

### Facts the rollout rests on

**[F10] The one read already carries everything the new drawings need.** `CycleRead` (`tugdeck/src/components/tugways/cycle-surface/cycle-read.ts`) has each entry's `n`, `label`, `title`, `state`, `waits`, `openWaits`, `from`, `arc`, `session`, `where`, `track`, `steps`, `briefPath` and `note`; each sketch's `letter`, `want`, `text`, `versions`, `sources`, `standing`, `follows` and `proposed`; and the cycle's `name`, `project`, `landed`, `total`, `now`, `next`, `tiles`, `seals`, `hues`, `chains` and `keeper`. No change to the wire or to `readCycle` is needed to draw the spike's design. **(verified)**

**[F11] A component that draws the complete track with its phase already exists.** `ArcLifecycleLine` (`tugdeck/src/components/tugways/arc-lifecycle-line.tsx`) is `track · glyph · <Doing> [i/N]`: `TugArcTrack`, then `ArcPhaseMark`, then the reading from `arcReading`. The spike composed the same three by hand (`TugArcTrack`, `ArcPhaseMark`, `arcPhaseWord`). `ArcLifecycleLine` centres its run, which a line that ends in it does not want. **(verified)**

**[F12] A map tile's track is the small one, by law.** `CycleMap` draws a running tile's track with `fit`, which shrinks the phase cells to as little as a pixel so the tile never grows (`tuglaws/cycles.md`, "A running tile draws its arc's track"). It is not the complete track the user asked to see. The full-size tile is 64 px wide (`CYCLE_MAP_MEASURES` in `tugdeck/src/components/tugways/cycle-map-layout.ts`). **(verified)**

**[F13] The session chip's press is already the act the user asked for.** Both hosts pass `onOpenSession={openCitedSession}` (`tugdeck/src/lib/session-open.ts`). It raises the card that holds the session through `focus-session-card`, whose handler in `tugdeck/src/action-dispatch.ts` goes to the card's workspace first when that workspace is parked; with no card open it resumes the session. The chip stops its click from reaching the row under it (`SessionIdentityView.handleClick`). **(verified)**

**[F14] The sidebar card is a page of its own, and its viewport is its content box.** The card registers as a body (`bodyFollows: true` in `tugdeck/src/components/arcs/arcs-card-registration.tsx`), and "a body's viewport is its card's content box" (`tugdeck/src/lib/surface-mirror.ts`). A popover raised inside the card cannot stand outside the card: on a sidebar about 340 px wide, in a card that may be short, a sketch's text has very little room. The Session card is a body too, but it is wide and tall. **(verified from the code; not yet seen in the running app)**

**[F15] One mechanism draws a body's surface past its box, and one surface uses it.** The surface mirror publishes a body's rendered surface as `card.surface`, the overlay draws it over every card, and presses come back by child-index path (`tugdeck/src/lib/surface-mirror.ts`, `getSurfaceHost`). Its one user is the Z2 placard (`tugdeck/src/components/tugways/cards/session-card-telemetry-renderers.tsx`). Whether it can carry content that scrolls, or that changes when something in it is pressed, was not read. **(the mechanism is verified; its limits are not)**

**[F16] The step list has three insets of its own.** `ArcStepItems` renders `TugPopupListItem` rows inside a `TugPopupListFrame`; the frame pads by `--tug-space-md` and each item by `--tug-space-sm` (`tugdeck/src/components/tugways/tug-popup-list.css`). The spike zeroed both from outside, with selectors that reach into another component's classes. **(verified)**

**[F17] The click-then-adjust rule holds on both hosts and is not this brief's to change.** A press picks at once; rows and the host's height change together one beat later (`tugdeck/src/components/tugways/cycle-surface/cycle-adjust.ts`, `briefs/cycle-click-then-adjust-brief.md`). The spike opens everything at once and has no host height. **(verified)**

**[F18] Forty app-test files name these surfaces, and at least thirteen assert the parts being removed or moved.** By name: `at0898-cycle-shade`, `at0899-cycles-arcs-card-section`, `at0900-cycle-tile-steps-stay-inside`, `at0901-cycle-closes-when-its-arc-lands`, `at0902-cycle-shade-sized-by-content`, `at0913-cycle-start-seeds-prompt`, `at0914-cycle-shade-click-then-adjust`, `at0915-cycles-card-click-then-adjust`, `at0918-cycle-drop-on-row`, `at0919-cycle-close-by-hand`, `at0920-cycle-strip-folds-many`, `at0921-cycle-shelve-by-hand`, `at0922-cycle-shade-shelved`, and `at0860-arc-cycle-of-one`. Unit tests: `cycle-surface-view.test.ts`, `cycle-read.test.ts`, `cycle-adjust-model.test.ts`, `cycle-follows.test.ts`, `session-cycle-shade-model.test.ts`, `arcs-projection.test.ts`, `arcs-card.test.ts` and `cycle-prefs.test.ts`. The files were found by search; what each asserts was not read. **(the list is verified; the assertions are not)**

**[F19] The design reverses rules written in the law.** `tuglaws/cycles.md` states, as settled: "One surface, one read" (one component draws both hosts), "Three views: All, Pending, Active", "One representation per asset" (a row under the map for every sketch and entry, a sketch's row holding its text), "On the card a cycle is a tray of parts", "A folded cycle shows a strip", the footer's Now and Next, Start on the Next line alone ("a ready entry's own row [...] has nothing to press beside it"), "the map is never the only door", and the Selection section's shift-click and Back control. **(verified)**

**[F20] Two earlier spikes are in the tree and one mounts the shipped surface.** `spike-cycle-band.tsx` is named in `tuglaws/cycles.md` as the reference that stays until the user confirms the shipped surfaces. `spike-cycle-surfaces.tsx` (the Cycle Progression spike) mounts `CycleSurface` with a hand-built `CycleRead`, and has switches (`HEAD_ITEMS`, `WHOLE_ITEMS`) that restyle the header and the tray. **(verified)**

---

## Decisions {#decisions}

### The shape of the change

**[B01] No new concept.** *(the user's call)* A cycle is still entries and sketches; an entry's state is still derived; the read is still `CycleRead`. The change is in what is drawn. Anything in this brief that reads as a new kind of thing is a mistake in the brief.

**[B02] One read, two drawings from shared parts.** *(the user's call, and it reverses the law in the open)* The card draws a ledger and the shade draws the map. "One surface, one read" becomes "one read, and one set of parts": `readCycle` stays the one projection, and the two drawings share the arc line ([B12]), what an arc opens to ([B16]), the sketch seal and its reading ([B20], [B21]), and the margin policy ([B33]). The rule the old law protected still holds, in the place it mattered: a feature added to an arc's line or to its opened steps appears on both surfaces, because both mount the same part. `CycleSurface` stays the one mount point with its `host` prop, so the two host files keep their one import.

**[B03] The spike stays, untouched, until the user confirms the shipped surfaces.** *(the user's standing rule)* `spike-cycle-glance.tsx` is the reference the shipped card and shade are checked against. No stage of the rollout deletes it or graduates it. `spike-cycle-band.tsx` stays for the reason the law already gives. `spike-cycle-surfaces.tsx` mounts the shipped surface, so it changes with it; it keeps compiling, and its `HEAD_ITEMS` and `WHOLE_ITEMS` switches are removed with the header and tray they restyled.

### What is removed

**[B04] Sketch rows are removed. No sketch text is drawn inline, anywhere.** *(the user's call)* "I do not want to see sketch content shown inline in these cards." A sketch is a seal ([B20]).

**[B05] The three views are removed.** *(the user's call)* The All / Pending / Active choice group, `cycleViewEntries`, the one-line `FocusStrip`, `cycle-view-pref.ts`, and the `view`, `viewId` and `onAll` props go. On the card the chevron takes their place ([B10]); on the shade the map shows every arc already. The stored view preference is left behind unread: there is no install base to migrate.

**[B06] The footer's Now and Next lines are removed.** *(the user's call)* The running arc's own line says what is running, and a ready arc's line says it is ready. Start moves ([B18]); the keeper's footer lines move ([B28]).

**[B07] The `From` line, the `Arc` and `Sketch` small-caps labels, and the `Cycle` pill are removed.** *(the user's call, as drawn in the spike)* An arc line is a number, a title and a mark. A cycle's line is its name.

**[B08] The card draws no map, no folded strip, and no tray.** *(the user's call)* On the card, cycles stand on one surface, parted by a hairline, with no box inside a box. The map is the shade's alone.

### The sidebar card: a ledger

**[B09] On the card, a cycle is two lines.** *(the user's call)* Line one is the cycle: its name, its project, each sketch as a seal, and the landed count as `3/4` with a chevron. Line two is the arc in hand ([B13]).

**[B10] The chevron shows a line for every arc, and a second press returns to two lines.** *(the user's call)* The count and chevron are one control. Opened, the cycle shows every entry in number order, landed and dropped ones included. Whether a cycle is opened is held as the fold is held today: for as long as the card is open, and not stored.

**[B11] The shade keeps its lowering chevron, on its focus seat.** *(this brief's call)* The spike's shade header has none, and the shade has no other control that lowers it besides the status row's cell. The chevron stays at the header's trailing end and keeps `lowerFocus`, which is where the key view lands when the shade rises.

### The arc line

**[B12] An arc is one line: its number, its title, and how it stands.** *(the user's call)* The title is the entry's own name where it has one, else its brief's title (`label ?? title`, the rule the footer's Now line already used). The mark at the trailing edge is:

| State | Mark |
|---|---|
| Running, with a track | the complete track, the phase's glyph, the phase's word and fraction |
| Running, no track yet | `Running` |
| Ready | `Ready`, with its glyph |
| Waiting | `after` and the numbers it still waits on, such as `after 2` |
| Joined | `Joined`, with its check |
| Dropped | `Dropped`, and the line is muted |

The non-running marks are `CycleEntryMark` at its row size, as today. A waiting line names only the waits still open (`openWaits`); numbers that run on are written as a range by `cycleWaitsRuns`, so `after 2–5`.

**[B13] The arc in hand is every running arc; with none, the first ready; with none, the first waiting.** *(this brief's call)* The spike had one running arc per cycle. A real cycle can have two, in two sessions, and each is work in motion that a glance must show, so each gets a line: a cycle is two lines in the ordinary case and three when two arcs run at once. With nothing running, the first ready entry (`read.next`) is the line; with nothing ready, the first waiting entry; and a cycle with no entry left to land, kept open only by a sketch with no arc yet, has one quiet sentence saying so. On the shade the one line under the map is the session's own arc first (`read.now`), then the same order.

**[B14] The complete track is drawn on the arc line, on both surfaces.** *(the user's call)* "I'd like to see the complete arc track in both places." It is `TugArcTrack` without `fit`: every phase cell and a tick for every step. It is drawn by `ArcLifecycleLine` if that component can be told not to centre its run, and otherwise by its same three parts ([F11]); either way the reading comes from `arcReading`, so the line and every other face of the arc say one thing. A stopped or asked arc's reading is long; on a narrow line it is cut, and its whole sentence is the line's tooltip.

**[B15] On the card, a running arc's line has no title.** *(the user's call, as drawn in the spike)* At the sidebar's width the complete track and its reading leave no room for one. The title is the line's tooltip and its accessible name, and it heads the steps when the line is opened. Ready, waiting, joined and dropped lines have no track and keep their titles. On the shade the line has the width, and a running arc's line shows its title beside its track.

### What an arc opens to

**[B16] A press on an arc opens its steps, and under them one foot row.** *(the user's call)* "When I click on an element like an arc, I just want to see its steps." The steps are `ArcStepItems`: a running arc's from the frame, any other's from its record (`useArcRead`), as today. An arc with no steps yet keeps today's one sentence saying where it stands. The foot row holds the atoms at its leading edge and the verbs at its trailing edge, and wraps at the sidebar's width. The atoms are the arc as `TugArcAtom`, the session running it as the session chip, and the brief as its file atom ([B19]). One arc is open at a time in a cycle: opening a second closes the first.

**[B17] The foot's verbs are the host's real verb row.** *(this brief's call)* The spike's Start and Stop are stand-ins ([F08]). The `verbs` port stays as it is, so a running arc has its next step, Changes, Bind or Unbind, Replay and Discard, exactly as on every other arc surface.

**[B18] Start is on the opened ready arc, and nowhere else.** *(this brief's call, and it reverses the law in the open)* The footer that held Start is gone ([B06]). The opened ready arc's foot has Start, under the same rule as before: a press fills a Session card's prompt with the arc command, unsent, and a host with no card to fill passes no `onStart` and gets no button. The law's sentence that a ready entry's own row "has nothing to press beside it" is reversed.

**[B19] The brief's file atom and the entry's note stay, and nothing else is added.** *(this brief's call)* The brief is what the entry is, and its file atom is the only door from these surfaces to the document, so it stands in the foot beside the arc and the session. An entry's note is a gate the user owes ("Needs your mood board"); when there is one, it is one quiet line above the foot. The state sentence for an arc that has steps, and the `From` seals, are not drawn.

### Sketches

**[B20] A sketch is a seal, and a press on it raises the sketch to be read.** *(the user's call)* On the card the seals stand on the cycle's line; on the shade they are the map's own seals. A seal is a control and a keyboard stop. It wears its want's colour as today, and the corner dot the map's seal already wears ([B26]).

**[B21] The reading holds everything the open sketch row held, text first.** *(this brief's call)* The spike's popover shows the letter, the version count, what the sketch follows, and the text. The shipped row has more ([F04]), and a sketch's reading is the only place left for it. In order: the head (seal, `Sketch`, versions, what it follows, and the arcs that came from it as numbers); the text, drawn by `recordBody` as today; a waiting proposal with its two answers; why it is a want of its own; `Written from` and its turns; `Earlier versions`, each opening in place; the keeper's account; and Drop for a sketch no entry came from. Opening the reading marks the keeper's changes to that sketch as seen, as opening its row did.

**[B22] On the shade the reading is a popover, hung from the pressed seal.** *(the user's call)* It is `TugPopover`, about 420 px wide, as tall as its text up to three fifths of the card, scrolling past that, dismissed by Escape or a press outside. The spike hung it from the whole map because `CycleMap` reports a key and no element; the shipped one hangs from the seal that was pressed.

**[B23] On the card the reading must have room to be read, and how is open.** *(this brief's call)* The card is a page as wide as the sidebar ([F14]), so a popover inside it is cramped where the shade's is not. See Open question 1. Until it is settled, the floor is a popover inside the card, as wide as the card allows.

### Housekeeping controls

**[B24] Shelve and Drop All move off the cycle's glance line.** *(this brief's call)* On the shade they stay in the header, which has the width, before the count. On the card they are one quiet row at the foot of a cycle opened by its chevron, and a two-line cycle shows neither. Drop All keeps its two presses: the first replaces that row with the words for what will be dropped beside Drop All and Cancel, and Escape or a press elsewhere puts it back. When they are offered is unchanged (`cycleMayShelve`, `cycleDropAllItems`). A refusal is shown where the control stands. The law's "on both hosts, folded or open" becomes "on the shade's header, and on an opened cycle on the card".

**[B25] Drop on one item stands with the thing it drops.** *(this brief's call)* For an entry that has not started, Drop is among the opened arc's foot verbs. For a sketch no entry came from, it is in the sketch's reading ([B21]). The rule for what may be dropped (`cycleMayDrop`) and the refusal's place are unchanged.

### The keeper and other marks

**[B26] A thing that needs the user wears a dot, and the words are where the thing opens.** *(this brief's call)* The dot is the one the map already draws (`cycleDotOf`): a keeper change nobody has opened, a proposal waiting, a brief that may be stale. An arc's line wears it by its number; a seal wears it on its corner; a map tile wears it as today. On the card, where a two-line cycle hides most arcs, a dot on a hidden arc is drawn on the cycle's chevron, so the user knows to open it. No flag is written on a closed line.

**[B27] An opened arc shows a note only when there is one.** *(this brief's call)* Between the steps and the foot, and only when present: the stale-brief note, the "on no list" sentence, and the keeper's account with anything the user told it. An ordinary arc, which has none of them, opens to its steps and its foot and nothing else. Opening the arc marks the keeper's changes to it as seen, as today.

**[B28] The keeper's footer lines become one line under the cycle's line, absent when there is nothing to say.** *(this brief's call)* A last run that failed or could not make a change is one caution line with its reason. "Show" for changes nobody has opened is not carried over: the dots of [B26] say where they are.

### The shade: the map

**[B29] On the shade the map is the only drawing of the cycle, and one line under it is the arc in hand.** *(the user's call)* The map is `CycleMap` at its full size, wrapped to the shade's width, unchanged. A press on a tile puts that arc on the line and opens its steps; a press on the tile of the arc already on the line opens and closes its steps; a press on the map's ground returns the line to the arc in hand. A press on a seal raises that sketch's reading ([B22]) and does not change the line.

**[B30] The map tile keeps its small track.** *(this brief's call)* The law fixes it and the tile's size depends on it ([F12]). The complete track is on the line under the map, so a running arc's progress shows twice on the shade. That is one more drawing than the user's rule wants, and it is left because the map is not this brief's to redraw; see Non-goals.

**[B31] Selection is one arc. Shift-click and the Back bar are removed.** *(this brief's call, and it reverses the law in the open)* With one line under the map there is nothing for a set of several to narrow. `pickOnMap`'s shift branch, `cycleListView`'s narrowing and `CycleOnlyBar` lose their only callers; whether each is deleted or left for another caller is found when the arc reads them.

**[B32] On the shade the map is the door to an arc that is not in hand, so every tile and seal is a keyboard stop.** *(this brief's call, and it reverses the law in the open)* "The map is never the only door" no longer holds on the shade. The arc must confirm that a tile and a seal can be reached and pressed from the keyboard, and make them so if they cannot.

### Margins

**[B33] Margins are a policy of four measures, set once per host.** *(the user's call)* "Give me some better margins. Make a policy." Every part reads the measures and none picks an inset of its own:

| Measure | What it is | Card | Shade |
|---|---|---|---|
| Gutter | the surface's edge; everything a cycle shows starts here | 12 px | 16 px |
| Number column | the arc number's column on its line | 18 px | 18 px |
| Indent | how far what an arc opens steps in from the gutter | none | the number column plus the gap to the title |
| Gap | the space between a cycle's parts | extra-small | small |

They are the surface's own tokens (`--tugx-cycle-surface-*`), with the spacing values taken from the `--tug-space-*` scale.

**[B34] The arc's number is left-aligned, and on the card everything an arc opens starts on its edge.** *(the user's call)* "Don't *outdent* the arc steps. Make their left edge aligned with the number for the arc." On the card a step's dot stands under the arc's number. On the shade the steps stand under the arc's title ("the session card shade doesn't need to jam the arc steps to the left edge").

**[B35] The step list gives up its insets through its own interface.** *(this brief's call)* The spike zeroed the frame's and the rows' padding with selectors into another component's classes ([F16]), which a shipped component may not do. The list gains a way to be laid flush, as a prop or a layout value of its own, and the surface asks for it.

**[B36] The map's first mark starts on the gutter.** *(this brief's call)* The map pads itself, so its first seal stands further in than the cycle's name and the line under it. On the shade the map's leading pad is taken up so the three share one edge. It is checked in the running app, because the spike's screenshot shows more offset than the map's 10 px pad explains.

### The session chip

**[B37] One press on a session chip goes to that session, and it is not a press on the arc's line.** *(the user's call)* "Single-click on the session atom in the sidebar should activate the session (changing workspaces if needed)." The shipped act already does this ([F13]). The rollout keeps `onOpenSession` wired on both hosts and keeps the chip's press its own, so going to a session never closes the arc it was pressed in.

### What stays as it is

**[B38] Click, then adjust holds for every press that changes a height.** *(the user's standing rule)* Opening an arc, the chevron on the card, and a tile press on the shade each pick at once and change the rows and the host's height together a beat later, through the `adjust` port ([F17]). A sketch's reading changes no height and waits for nothing.

**[B39] The read, the wire, the cycle-of-one rule, the shelved forms and the loose-arc rows are unchanged.** *(this brief's call)* `readCycle` and `CycleRead` keep their shape; fields only the removed parts read may be dropped where nothing else reads them. A cycle of one is still a cycle and draws by the same rules. The shade's header-alone form for a shelved cycle and the card's Shelved disclosure keep their behaviour and take the new margins.

### Laws and tests

**[B40] `tuglaws/cycles.md` is brought true in the same arc, and each reversal is dated.** *(the user's standing rule)* The sections to rewrite are "One surface, one read", "One representation per asset", "Selection", "The map" (who mounts it and at what size), "The cycle shade", "The Cycles & Arcs card", "Start", "Drop, Drop All and Shelve", "The keeper on the surface", and "Drawn and deferred" (which names the reference spike). Each rule this brief reverses ([F19]) is left as a dated `Reversed, 2026-11-30` note with its reason, as the file already does.

**[B41] A test of a removed part is deleted with its reversal named; a test of a kept guarantee asserts the same guarantee in its new place.** *(the user's standing rule)* The removed parts are the views and their strip, the footer, sketch rows, the tray, the fold strip and multi-selection. The kept guarantees include: Start fills a prompt and never sends; Drop and Drop All and Shelve do what they did; a press holds the host still for a beat; the shade is sized by what it holds; a tile's steps stay inside the tile; a cycle closes when its last arc lands; a cycle of one is a cycle. Each file in [F18] is read before it is changed, and none is rewritten to match new behaviour where the old guarantee still stands.

**[B42] Every new always-live control is checked against the tests that count stops.** *(this brief's call)* The seals on a cycle's line are new keyboard stops on the card. Tests that enumerate a focus order have broken on `main` this way before, so the arc's test selection is the union of its named files with what `just app-test-select` derives.

---

## Open Questions {#open-questions}

- **1. How a sketch is read from the sidebar card.** The card's page is its own content box ([F14]), so a popover inside it has the sidebar's width and at most the card's height. Three ways out: (a) draw the reading past the card's box through the surface mirror, as the Z2 placard is drawn, standing beside the sidebar at full size; (b) keep it inside the card and have the card ask for height while it is up; (c) keep it inside the card as it is and accept the squeeze. This brief recommends (a), because the user asked for an overlay to read in and the card cannot hold one. What settles it: reading whether the surface mirror can carry content that scrolls and that changes on a press ([F15]), and one look at (c) in the running app at a short card height.

- **2. What the session's own arc opens to on the shade.** Today that one entry opens to the arc's live body (`hereBody`): its identity, its track, its ledger, its join state and its verbs, "so nothing about stopping or landing an arc is lost". Under [B16] it would open to steps and a foot like any other arc, and the line above it already draws the track. Either the `body` port stays and the live body sheds the lines that now repeat, or the port is retired and the foot's verb row carries everything the live body's did. What settles it: reading what the live body holds that a verb row cannot, the join state above all. Until then the port stays, which is the choice that loses nothing.

- **3. Whether a third line for a second running arc is wanted.** [B13] gives every running arc a line, which makes a cycle with two running arcs three lines where the user said two. The other reading is strictly two lines, with the second running arc behind the chevron and a dot on it. This needs the user's eye on a real cycle with two arcs running, which the spike's fixture does not have ([F07]).

---

## Non-goals {#non-goals}

- **Redrawing the map.** The tile's size, its small track, the wires, the wrap and the fan block are unchanged. Giving the tile a complete track was considered and rejected here: the tile is 64 px wide by design, and the law forbids it growing. If the doubled progress on the shade ([B30]) bothers the user once shipped, removing the tile's track is a separate change to the map's law.
- **A map on the sidebar card.** Rejected by the user in favour of the ledger. The first round's "B · Map" option for the card is not built.
- **One row per cycle.** The first round's "C · One line" option, a cycle as a single row with a dot per arc, was drawn and set aside when the user chose two lines. It is not built, and its dots are not added to the two-line form.
- **Folding landed arcs into a "3 landed" line.** Drawn in the first round and replaced by the chevron of [B10].
- **Any new control for starting work.** No Start in a new session, no New Cycle, no Bind to a cycle. They remain drawn and deferred, as the law records.
- **The arcs no cycle names, and the waiting paperwork.** The card's rows for loose arcs and plan documents (`ArcRowCell` and the document rows in `arcs-card.tsx`) are not redrawn. Bringing them onto the same arc line is a likely next step and is not this one.
- **The wire, the cycle store, the keeper and the CLI.** Nothing outside tugdeck changes.
- **Retiring any spike.** See [B03].
- **Making the spike's fixture sessions real.** The spike's session chips name made-up sessions, so a press there does nothing. The shipped surfaces name real ones.

---

## Exit {#exit}

**An arc**, on tugdeck alone. A shape for it, in an order that keeps the tree working at each point:

1. **The shared parts and the measures.** The arc line with its mark, what an arc opens to with its foot, the pressable seal, the sketch's reading, and the four margin tokens per host; the step list's flush layout ([B35]). Built beside the old rows, mounted by nothing yet, with unit tests over the pure rules: which arcs are in hand ([B13]), a line's title and mark ([B12]), where a dot goes ([B26]).
2. **The card becomes the ledger.** The rail host draws two lines a cycle, the chevron, Shelve and Drop All on an opened cycle, and no map, strip or tray.
3. **The shade becomes the map.** The shade host draws the header with its lowering chevron, the map, and the one line; a tile press moves the line; the sketch's reading hangs from the pressed seal.
4. **The old parts go.** `SketchRow`, `EntryRow`, `Footer`, `FocusStrip`, the views and their preference, multi-selection and the Back bar, and the stylesheet's tray; the Cycle Progression spike's two dead switches.
5. **The law and the tests.** `tuglaws/cycles.md` rewritten with dated reversals ([B40]); each test in [F18] read and then kept, moved or deleted under [B41]; the pairings and the theme-contrast audit rerun for the new stylesheet.

Open question 1 decides how much of step 1's sketch reading is a popover and how much is the surface mirror, so it is answered before step 2. Open question 3 wants the user's eye and can be answered from the running card after step 2.

The Cycle Glance spike is the reference at every step, and stays in the tree after the arc joins, until the user has looked at the shipped card and shade and confirmed them.
