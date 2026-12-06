<!-- tug-brief: da5ad3aa -->
# Cycle shade pages

**Purpose:** The Session card's cycle shade lays out every part at once, in one fixed stack, and we keep struggling to make it both economical with space and pleasant to read. The user should choose what the shade shows.

---

## Purpose {#purpose}

In the user's words: "Right now, all the content is statically laid out, and … we continue to struggle to provide the most efficient, in terms of space, and the most pleasant look, in terms of the visual effect and the way that it communicates its information."

The shade's parts are the title, the map, the step list, the links to the arc's resources, and the control buttons. The user wants the title to stay at the top and the controls to stay at the bottom. The parts between them should be things that can be turned on or off, offered as **pages** the user moves between with pager dots. Some pages hold one part alone and others combine several, "so that I can get a look the way that I want."

---

## Evidence {#evidence}

**[F01] The shade is one fixed stack.** `CycleMapped` (`tugdeck/src/components/tugways/cycle-surface/cycle-mapped.tsx`) always draws the same three things in order: the header (name, Shelve, Drop All, landed count, chevron), the map (`CycleMapWell`), and one `CycleArcLine` under it. No part can be left out. **(verified)**

**[F02] What an arc line opens to is already divided into parts.** `CycleArcLine` (`cycle-surface/cycle-arc-line.tsx`) opens to three things: the work (the arc's steps, or the host's live body for this session's arc), then what the arc is made of (the arc, its session and its brief), then the verbs on a row of their own. Between the work and the rest go the notes the arc owes: the gate, a stale-brief note, the keeper's account. On the shade, the steps sit at the leading edge and the links sit in a panel behind a draggable divider whose share the card keeps (`cycle-arc-split.ts`). **(verified)**

**[F03] The shade already moves to a new height in one movement.** A press picks at once, and the change to what is drawn waits for the end of the beat through `ArcShadeAdjustContext` (`cards/session-arc-shade.tsx`), so the drawing changes in the same frame the shade starts its one movement. **(verified)**

**[F04] A footer pager already exists.** The attachment preview (`cards/attachment-preview.tsx`) puts pager dots in its footer as one roving selection group in the sheet's focus ring, and arrow keys page inside it. **(verified, by reading)**

**[F05] The verbs are already in the foot.** The next step (Stop, Resume or Start) sits at the leading edge and the other verbs are icons at the trailing edge, on a row as wide as the opening (`cycle-arc-line.tsx` header). **(verified)**

**[F06] The status bar already shows the cycle and the arc.** Its `CYCLE:ARC` cell reads like `3/7 : 6/11`: entries landed, and the arc's step out of its total. It is visible whether or not the shade is raised. **(verified, from the screenshot the user shared)**

---

## Revised 2026-12-06: two pages {#revised}

The arc landed as `985b7c836`, and on the running shade the user found it wanting: the four pages were "a mishmash of all the parts", the pager dots were too small to press and drawn in the wrong colour on dark themes, and the map was cut. The shade was reworked on `main` (sketch `a5e6f934`) and these decisions replace the ones marked reversed below:

**[R01] Two pages ship, and each is one thing at full size.** **Cycle** is the map alone, at full scale, with the shade's whole height: it stands in the page's scroller at its own height, so no mark is cut. **Arc** is the arc in hand: its line, its steps with the notes it owes, and its links, with no map. No panel is on both pages. Reverses [B03] and [B04].

**[R02] A tile press on Cycle takes that arc in hand and turns to Arc, in one press.** With the map alone on its page there is nowhere on Cycle to open an arc, and one press still does the whole job. On Arc, a press on the line opens and closes it. Reverses [B05] and the last non-goal.

**[R03] The switch is two named segments, not dots.** It is a `TugChoiceGroup` at the leading edge of the foot, before the arc's verbs, each page a worded segment of full control height in the theme's own paint. It is one Tab stop, and its arrows turn the page.

**[R04] There is no setting.** With two pages there is nothing to hide or reorder, so the Layout card's Shade Pages row is removed. Reverses [B09].

**[R05] A card that kept one of the four old page names shows Arc.** The old names are not mapped onto the new ones.

**[R06] The Arc page is one column, headed by the arc's tile.** The line's number is the arc's tile, drawn as the map draws it. After the title stand the session and then the arc, as one lockup, the way a Session card's masthead names its session. The track keeps the right of the line. What the line opens is the steps, then the brief alone, above the foot's buttons. The panel beside the steps and its divider are gone, which reverses `briefs/cycle-shade-beside-brief.md`. The gate, stale-brief and unlisted notes are not drawn on the shade.

**[R07] The next step stands last.** In the shade's foot and in an opened arc on the Cycles & Arcs card, Stop, Resume or Start holds the trailing edge, and every other verb stands immediately before it, the row one cluster at the trailing edge; on the shade the page switch alone holds the leading edge. The tile that heads an arc's line on the shade [R06] heads it on the sidebar card too, with space between it and the session's lockup.

**[R08] The head names the arc in hand and says how it stands.** After the cycle's name, a colon and the arc's short name, what stands before its title's colon, set as the cycle's name is, `Cycle : Arc`, with the whole title on hover. The arc's track takes the place of the landed count, which is gone, and an X lowers the shade in place of the chevron. The line under the head is the tile and the lockup, so the title and the track are drawn once.

**[R09] The sidebar card draws an arc as the shade does.** An arc's line on the Cycles & Arcs card is its tile, its short name (the whole title on hover), and how it stands at the trailing edge; the name keeps five ems, and past that the track's reading is cut. What a line opens is one column: the session and arc lockup, the steps and the keeper's blocks, the brief alone, bare, a size smaller and cut in the middle, then the verbs [R07]. The labelled Arc, Session and Brief rows and the notes under the steps (the gate, the stale brief, the unlisted arc) are gone. The cycle's name line, its `…` menu and its map are as they were.

[B01], [B02], [B06], [B07] and [B08] stand, with Arc as the first page a card shows.

---

## Decisions {#decisions}

**[B01] The head and the foot are pinned, and the middle is a page.** The head (the cycle's name, Shelve, Drop All, the landed count and the chevron) stays at the top. The foot (the next verb at the leading edge, the icon verbs at the trailing edge) stays at the bottom. Only the region between them changes. This is what the user asked for, and it keeps every control in one place no matter which page is showing.

*Resolved while splitting the shade:* the foot draws the verbs of the arc in hand whether or not that arc is open, because a foot that appeared only for an opened arc could not stand on every page (Overview has no arc line to open). So a closed line now has its verbs, Start included, in the foot under it, where before only an opened arc offered them; the earlier rule that a closed line holds no Start is reversed by this decision. The head's refusal and keeper notes stay under the pinned head, on every page, which settles the second open question.

**[B02] A page is a named arrangement of four panels.** The panels are the shade's existing parts, separated so each can be included or left out:
- **Map**: the tiles and seals, drawn at compact scale or at full scale.
- **Arc line**: the arc's number, title and track.
- **Steps**: the step list, or this session's live body, together with the notes the arc owes. The notes travel with the steps because they are what the steps are waiting on.
- **Links**: the arc, its session and its brief.

A page is data: its name and an ordered list of panels. That keeps a later page editor possible without reworking anything ([non-goal](#non-goals) for now).

**[B03] Four pages ship.** *(Reversed by [R01].)*

| Page | Panels | What it's for |
|---|---|---|
| Overview | the map, compact, alone | Where the cycle stands, in the least space |
| Work | arc line + steps + links | The arc in hand, with no map |
| Map | the map, full scale | The cycle's whole shape, and picking an arc |
| Everything | map + arc line + steps + links | What the shade shows today |

The user confirmed these four.

**[B04] Overview has no arc line.** *(Reversed by [R01]: there is no Overview.)* The status bar's `CYCLE:ARC` cell [F06] already shows the arc's progress, so Overview is the compact map alone, as small as the shade can be. The user chose this.

**[B05] A tile press on the Map page opens that arc right there.** *(Reversed by [R02].)* The arc's line and steps appear under the full-scale map on the same page; the press does not switch to Work. The user's rule is that fewer presses are better than more. A second press on the same tile closes it again, as it does today.

**[B06] The arc in hand is the same on every page.** Which arc is selected, and whether it is open, belongs to the shade rather than to any page. Pressing tile 4 on Map and then paging to Work shows arc 4. Without this, paging would lose the user's place.

**[B07] Changing page is one movement.** A press on a dot picks the page at once. The new page's content then replaces the old with a slide in the direction of the dot pressed, and the shade moves to the new page's height, all in one movement through `ArcShadeAdjustContext` [F03]. Every visible change animates; there is never a cut.

**[B08] Each card remembers its page.** The shade rises to the last page used on that card, saved in tugbank. The first rise on a card shows Work. A user who prefers Overview should get it every time without paging there again.

**[B09] Which pages appear, and in what order, is one setting.** *(Reversed by [R04].)* It is a captioned row on the Layout card listing the four pages, each with a show checkbox and a way to reorder them. When only one page is shown, the dots disappear and the shade is simply that page. A page hidden while it is the one remembered [B08] falls back to the first shown page. This setting is how the user turns parts on and off, without a separate toggle for each panel.

*Resolved while building the row:* the setting is deck-wide, one tugbank value beside the shade's heights, and the row reorders with a press before each page but the first that moves it one place earlier, which reaches every order without a drag. The row is one stop in the Layout card's Tab walk, as the picture's toggle row is, with its checkboxes and presses as items the arrows walk. The last page shown cannot be hidden, and its checkbox is disabled. A hidden remembered page falls back to the first shown page in what the shade draws only: the card keeps its page, so showing that page again brings it back.

**[B10] The pager dots sit in the foot, between the next verb and the icon verbs.** *(Reversed by [R03]: the switch is a choice group at the foot's leading edge.)* They follow the attachment preview's pattern [F04]: one Tab stop, with the arrow keys paging inside it. They take the space the foot already has spare, so the dots cost no height.

---

## Open Questions {#open-questions}

- **What is the shade's resting height on each page?** Today the shade holds one height, and the arc line is its one scroller. With pages, does each page remember its own height, or does each page size to its content up to a maximum the card sets? The answer changes how [B07] measures the target height, and it is best settled by trying both on the real shade.
  *Settled on the real shade:* each page sizes to its content up to the shade's cap, and keeps no height of its own. The shade already rests at what it holds, under four fifths of the pane, unless a height was set with the grip, which still wins on every page. The map stays in the part of the shade that does not scroll on every page that shows it; the map is already held under its own 320 px limit and scrolls inside it, and an arc opened under it squeezes it as before. So a page change in [B07] measures the new page the way a press measures an opened arc.
- **Where do the head's refusal and keeper caution notes go on Overview?** Today they sit under the header, above the map. They are cycle-level notes, so they probably belong on every page under the pinned head. Confirm this when the head is drawn on its own.

---

## Non-goals {#non-goals}

- **Pages the user builds.** Four pages with show/hide and reorder [B09] should get the user the look they want. Pages are data [B02], so an editor can come later if they don't.
- **A toggle for each panel.** Turning panels on and off one at a time would put the layout question back on the user every time. Pages give named looks instead.
- **The sidebar's Cycles & Arcs card.** It draws a cycle through the other host of `CycleSurface` (`CycleRail`) and is not changed. Only the shade, `CycleMapped`, gets pages.
- **Opening an arc from the Map page by switching to Work.** Rejected for [B05]: it costs a page change for what one press in place already does.

---

## Exit {#exit}

**An arc.** First steps, in order:

1. Split `CycleMapped`'s middle into the four panels, with the selection held above them [B06] and the head and foot pinned [B01]. Draw Everything first, which reproduces today's shade, so it is the baseline to compare against.
2. Add the page model [B02][B03]: the four pages as data, the remembered page per card in tugbank [B08], and Overview and Map [B04][B05].
3. Add the pager dots to the foot [B10], and make a page change the shade's one movement [B07].
4. Add the Layout-card row for showing and ordering pages [B09].
