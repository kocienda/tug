<!-- tug-brief: c322d527 -->
# Folded card forms: every card says what it holds when folded

**Purpose:** Every content card folds, but most fold badly. A folded card shows the top slice of its own body, and for half the card types that slice is controls, a blank margin or a cut-off picture. Each card type needs a folded form that says what the card holds.

---

## Purpose {#purpose}

In the user's words:

> I want a pass over all cards in the system to ensure they all have a properly designed and implemented fold state. For example, the standalone cycle map card needs to give some indication of what it holds, rather than the controls at the top with little crudlet lines for the content.

And:

> Let's check *all* card types to ensure all look good and have proper folded state, and fix the ones that don't.

The fold was built for the Session card ([D185]) and then generalized to every content card by `briefs/every-card-folds-brief.md`, whose [B02] made the folded form "the card's own body, clipped — not a second rendering". That made every card foldable on one day with no per-card work. It also means a card whose body opens on a toolbar folds to a toolbar.

---

## Evidence {#evidence}

**[F01] Every content card was opened folded in the test app and photographed.** A throwaway app-test seeded one deck with sixteen folded panes (a bound Session, Cycles & Arcs, Commit, Diff on a commit, Project Diff, Help, Settings, Keyboard Shortcuts, DevTools, About, Text, File View on an image, a PDF, a video and an unknown file, and an unbound Session), captured the window, and read each card host's DOM. Every generic card reported `data-card-fold="settled"` and `inert`. The test was deleted after the run; the capture was `/tmp/fold-survey/window.png`. One width (760px), one theme, page zoom 0.75. **(verified)**

**[F02] The band is the top of the body, and it is 73px or 109px.** The tier is `FOLDED_CARD_HEIGHT_PX` (145, `tugdeck/src/card-registry.ts`). Under a 72px document masthead the band is 73px; under a plain 36px title bar (Help, Settings, Keyboard Shortcuts, DevTools, About) it is 109px. `holdFoldedBody` (`tugdeck/src/lib/folded-body.ts`) writes `inert` and `data-card-fold="settled"` on the card host when the fold crossing ends; nothing unmounts. **(verified)**

**[F03] Only two card types have any folded design of their own.** The Session card declares `ownsFoldedForm` and folds to its masthead and Z2 row. The Text card hides its status strip, asset strip and find bar under `[data-card-fold="settled"]` (`text-card.css`). No other card's stylesheet or component reads the fold. **(verified by grep)**

**[F04] Seven folded forms show controls, a margin or a fragment instead of content.** **(verified in the capture)**

- **Cycles & Arcs** — the Tile and Cycles pickers fill the band (`cycles-card-bar`, 34px at the survey's zoom), and under them an empty strip. No part of any cycle's map is visible. This is the user's screenshot.
- **Settings** — three of six section tabs and a field cut off mid-row.
- **Keyboard Shortcuts** — the filter field, a red Reset All button and one group heading.
- **DevTools** — the Log/Telemetry tabs, the source picker and a cut-off filter field.
- **Image** — a strip of the picture's top edge. The app icon showed only its transparency checkerboard.
- **PDF** — the blank top margin of page one.
- **Video** — a play button that cannot be pressed (the body is `inert`) on an empty ground, no frame.

**[F05] Three folded forms are close and want a trim.** **(verified in the capture)**

- **Diff, both guises** — the document toolbar ("3 files changed +1199 −0", Side by Side / Inline, Expand, Collapse, Refresh) repeats the counts the masthead already carries and leaves room for one file row.
- **About** — the icon is cut in half by the title bar and the last lines are clipped.
- **A file the viewer cannot display** — the message reads, beside a scrollbar.

**[F06] Four folded forms read well as they are.** Session, Commit (subject and author on the masthead, the message in the band), Text (the first lines of the viewport) and Help (the document's heading and opening paragraph). Help's find bar is not hidden under the fold as the Text card's is; this was read in `help-card.tsx`, not reproduced with the bar open. **(verified in the capture, save the find bar)**

**[F07] Every generic folded card draws a scrollbar though nothing can scroll.** `tug-pane.css` sets `overflow: hidden` on `.tug-pane[data-folded="true"] .tug-pane-content`, but each card's own scroller inside it still overflows and still draws its bar. Visible on Commit, Diff, Help, Settings, Keyboard Shortcuts, DevTools, Text, Image, PDF and the unknown file. **(verified in the capture)**

**[F08] An unbound Session card in a folded pane is a blank box.** The fold command is gated off for it ([D185] amended), so it is reached only by another route, such as a tab switch inside a folded pane. The earlier brief left this open. **(verified in the capture)**

**[F09] The earlier brief left the door open for this.** Its [B02]: "a card whose top slice reads badly (an image, a PDF page) can author a better slit later without changing the rule". Its Non-goals reject "a second rendering of the content for the folded form — an excerpt component, a thumbnail, a summary line". **(verified by reading)**

---

## Decisions {#decisions}

**[B01] The clipped body stays the default; a card type may declare a folded face of its own.** This reverses the earlier brief's non-goal for the cards that declare one, and says so here rather than in a quiet edit: [F04] is what "the body clipped" comes to when the body opens on controls. The default is kept because it is right for a document ([F06]) and because it keeps "every card folds" true for a card nobody has designed yet. A folded face is a small rendering the card supplies for the band; the body stays mounted beneath it and out of sight, so nothing the earlier brief protected is lost: autosave, disk sync and scroll position all survive the fold ([L26]).

**[B02] A folded face is a picture, at the shared tier, and the unfold door does not move.** The face fills the band the tier leaves ([F02]) and never changes the folded height: one row height for the wall is [D185]'s and the earlier brief's [B01], and stays. The face is `inert` like the clipped body. The pane's fold glyph remains the folded card's key view and Return-home. Showing and hiding the face is CSS and DOM keyed on the host's fold mark, never React state ([L06]).

**[B03] A folded face says what the card holds, in the card's own vocabulary, and holds no control.** The test for each face is the user's: it "gives some indication of what it holds". Controls belong to the open card. The faces:

- **Cycles & Arcs** — one line per cycle: the cycle's marks as a row of discs in order, wearing their states (landed, running, ready, waiting, stub), so the shape and progress of the work read at a glance. A card holding several cycles shows as many lines as fit and then "+N more". The pickers leave the folded form.
- **Image** — the whole picture, fitted to the band as a thumbnail, with its pixel dimensions.
- **PDF** — a thumbnail of the page the reader is on, with "Page 3 of 12".
- **Video** — a thumbnail frame with the clip's length. No play button.
- **Settings** — the current section's icon and name.
- **Keyboard Shortcuts** — how many commands there are and how many bindings the user has changed.
- **DevTools** — on Log, the latest log lines; on Telemetry, a one-line summary of the followed card.

**[B04] The near-misses are trims of the clipped body, not faces.** Diff drops its document toolbar under the fold, as the Text card drops its strips, so the band is file rows ([F05]). About shows its name and version, whole. Help hides its find bar under the fold ([F06]). These use the existing settled mark and add no mechanism. **Settled while testing every type:** Commit takes a trim too. A commit with no message under its subject opens on its file rows, and each row drew a pop-out and an expand button in the band; the buttons go, and the mark, path and counts stay. [F06] read a commit that had a message.

**[B05] No scrollbar is drawn on a folded card.** One shared rule under the folded host, not a rule per card ([F07]). The scroll position itself is kept, so the unfold lands where the reader was.

**[B06] A test folds every registered content card type, so a new card cannot skip this.** It enumerates the registry rather than a hand-kept list, and fails on a folded card whose band shows a live control, a scrollbar, or nothing. The Session card's own tests stand as they are. **Settled while building it:** the test leaves out any type that declares `ownsFoldedForm`, which is the Session card alone, because its folded form carries controls by design. A Diff's file rows and hunk headings are buttons and are also the content, so they are not counted as controls.

**[B07] The Session card is not touched.** Its folded form is [D185]'s settled ink and reads well ([F06]).

---

## Open Questions {#open-questions}

- **When does a face appear during the fold's motion?** The clipped body is held still through the crossing and the settled mark lands at its end. A face that swaps in at the settle would pop; one that swaps at the flip would re-lay-out the interior under the moving edge, which is what the settled mark exists to prevent. What settles it is seeing the two in the running app, on the Cycles & Arcs card first. **Settled on that card:** neither. Swapped at the land, the old face stood over the opening map for the whole of an unfold and then popped. So the face rides the moving edge: up from the open card's bottom on a fold, and off the card on an unfold (`tugdeck/src/lib/crossing-band.ts`). The body is not laid out again under the edge, and every later face gets this from the shared slot.
- **Does the Cycles & Arcs face reuse an existing compact drawing?** The sidebar card and the Discs tile both draw a cycle small. Whether either fits a 73px band without a second layout was not read. Reading `cycle-surface/` settles it. **Settled:** it reuses the map's own tile, `CycleMapTileFace`, over the same read as the Discs tile. Two lines fit the band; a cycle too long for its line counts what it leaves out at each end, around its first entry left to do.
- **What does the unbound Session card show in a folded pane?** ([F08]) It is blank today and nothing in this conversation decided it. The conservative answer is a single line, "No session", and it is the user's call.
- **Are the Maker-only cards in scope?** The gallery, mockup, fixture and Hello World cards fold by the default and were not surveyed. The default is to leave them on the clipped body and let [B05] and [B06] cover them.

---

## Non-goals {#non-goals}

- **A folded face for every card.** Session, Commit, Text and Help are right as clipped bodies ([F06]). A face is for a card whose body does not open on its content.
- **Per-card folded heights.** A taller band would let a picture or a map breathe and would break the wall's one row height.
- **Live controls in a folded card.** A folded card is a picture with one door. A Play button or a picker in the band is the open card's work.
- **Folding rails.** The sidebar cards do not fold and are not part of this pass.
- **Changing the fold's doors, chord or motion.** ⌃⌘Y, View ▸ Fold Card, the title-bar glyph and the settle are as they stand.
- **Other widths and themes as a design axis.** The survey was one width and one theme; the faces must hold at the slim width, which the test in [B06] checks, and that is the extent of it.

---

## Exit {#exit}

**An arc.** The shape the work takes, in the order the pieces depend on each other:

- The shared ground: the no-scrollbar rule ([B05]) and the way a card type declares a folded face ([B01], [B02]), with the motion question answered on the first face built.
- The Cycles & Arcs face ([B03]), which is the user's example and the one to look at in the running app before the rest.
- The viewer faces together: image, PDF and video ([B03]).
- The configurator faces: Settings, Keyboard Shortcuts and DevTools ([B03]).
- The trims: Diff, About, Help ([B04]).
- The registry-wide folded test ([B06]), carrying `@covers`, and the amendment of [D185] and of `briefs/every-card-folds-brief.md`'s [B02] to say that a card may declare a face and which ones do.

Verification is the survey again: every card type folded in one deck, photographed, and read against [B03] and [B04].
