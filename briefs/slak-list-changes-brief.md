<!-- tug-brief: 1bd61ab3 -->
# Slak lists that change, as a table's rows do

**Purpose:** A slak list is fixed at its making and keeps a layer for every row. It should take rows inserted, removed, moved and reloaded as an `NSTableView` does, and hold only the rows near what is seen.

---

## Purpose {#purpose}

`briefs/slak-parity-search-brief.md` [B08] promised this piece and left it for later: "Lists that change: rows inserted, removed and reloaded, and only the rows near what is seen kept". It "wants its own reading of how a table tells its delegate of a change".

Taking the entry up left five questions: how the host says a list changed, whether a change animates, how long a list this is for, whether rows may differ in height, and whether the work ends at a gate. The user answered all five at once: "Our slak library should follow AppKit precedents and conventions for all these open questions."

So this brief makes each call by what `NSTableView` does, and names the native reading that settles whatever the SDK header does not say.

---

## Evidence {#evidence}

**[F01] A list is fixed at its making.** `addList:id:at:width:draw:` in `tugslim/slak/SlakSurface.m` takes the row count once and sets the list's box to the first row's height times the count. Parts are append-only, and `remeasure:` returns at once for a list. **(verified, the code)**

**[F02] A row's identity is its index.** Row `i` is the item `slim_id_index(partId, i)` (`tugslim/slak/SlakSurface.h`). `SlakView` keys each item's state and layer by that id (`_states` in `tugslim/slak/SlakView.m`). An insert at row 0 would rename every row beneath it, so each row's bitmap and layer would belong to its neighbour. **(verified, the code)**

**[F03] Every row is as tall as the first row measured.** `addList:` measures row 0 and multiplies. Nothing asks for another row's height. **(verified, the code)**

**[F04] Every row has a state and a layer, and only bitmaps come and go.** `setItems:` makes a `SlakItemState` with its `CALayer` for every item. `residentMargin` drops and redraws bitmaps by distance from what is seen. The gallery's scroll page sets the margin to one view height over a list of several hundred rows (`tugslim/gallery/scroll.m`). **(verified, the code)**

**[F05] The cost of an event grows with the list.** `refresh` in `SlakSurface.m` computes every element's look on each pointer event. `updateItem:` in `SlakView.m` finds its item by walking the whole array, and `update` refreshes every item. **(verified, the code)**

**[F06] Selection, the keyboard's cursor and a held type-select search are row indices.** The list part holds each as an index, and the delegate is asked by index (`slakList:shouldSelectRow:`, `slakList:typeSelectStringForRow:`). **(verified, the code)**

**[F07] The table's verbs for a change, from the SDK header.** `NSTableView.h` declares `insertRowsAtIndexes:withAnimation:`, `removeRowsAtIndexes:withAnimation:`, `moveRowAtIndex:toIndex:`, `reloadDataForRowIndexes:columnIndexes:`, `reloadData`, `noteNumberOfRowsChanged`, and `beginUpdates` with `endUpdates`. Its comments say: these calls "do not make any underlying model changes"; an insert's indexes are final positions; a remove's indexes are "with respect to the current state displayed"; inside an update pair "the prior state before -beginUpdates is the starting point assumed for all deletion and move calls"; pairs nest; `numberOfRows` is raised and lowered by the insert and the remove themselves; a move uses "the same view… simply has its position updated". **(verified, the header)**

**[F08] The header's word on selection across a change.** "`-selectedRowIndexes` is properly maintained based on the series of inserts/deletes/moves. If a selected row is deleted, a selection changed notification will happen after endUpdates is called." It says nothing of is-changing, of `selectionShouldChangeInTableView:`, of the cursor a key moves from, or of a held type-select search. **(verified, the header; the rest not read)**

**[F09] The table's animation options.** `NSTableViewAnimationOptions`: `EffectNone`, `EffectFade`, `EffectGap`, and `SlideUp`, `SlideDown`, `SlideLeft` and `SlideRight`. The caller chooses per call. The header gives no duration and no curve. **(verified, the header; durations not read)**

**[F10] The table's row heights.** `rowHeight` is one height for every row. A delegate that implements `tableView:heightOfRow:` gives each row its own, and -1 means `rowHeight`. `noteHeightOfRowsWithIndexesChanged:` re-tiles; a reload of rows does not ask heights again; `reloadData` and `noteNumberOfRowsChanged` throw away every cached height. `usesAutomaticRowHeights` takes heights from Auto Layout. **(verified, the header)**

**[F11] The table tells its delegate as row views come and go.** `tableView:didAddRowView:forRow:` and `tableView:didRemoveRowView:forRow:`, and `rowViewAtRow:makeIfNecessary:` returns nil where there is no view. That a view-based table keeps views only for rows near what is seen is what these imply. How far past the visible rows it keeps them, and when it drops one, has not been read. **(header verified; the behaviour not read)**

**[F12] The reference's table is view-based and has a data source.** `tugslim/reference/Reference.m` implements `numberOfRowsInTableView:` and `tableView:viewForTableColumn:row:`. Its script has no step that changes rows, and the log has no line for a row view added or removed. **(verified, the code)**

**[F13] Drawing ahead is slak's own job.** `prepareContentInRect:` reaches `SlakView` with what has been seen and nothing ahead, so `residentMargin` decides what is drawn before it is seen (`briefs/slak-events-brief.md` [F28], reading R26). **(verified, that brief)**

---

## Decisions {#decisions}

**[B01] Every call here follows `NSTableView`, read on macOS 15, 26 and 27.** The user's answer to all five open questions. The method is the parity search's: read native first, pin it with a failing test, change slak, read again. Readings are taken with `just slim-reading` and the suite run with `just test-slim`, in the lab, never on the host. Slak takes the table's behaviour and never its look.

**[B02] The host says a list changed with the table's verbs.** A list gains, under slak's names, the six of [F07]: insert rows at indexes with animation options, remove rows at indexes with animation options, move a row from one index to another, reload rows at indexes, reload everything, and a begin and end pair that nests. The index rules are the header's: an insert names final positions, a remove names rows as displayed, and inside a pair removes and moves are read against the state before the pair began. The verbs change slak's rows and never the host's model. A new ordered set of keys that slak diffs was rejected: the table has no such door, so there would be nothing to read it against. The data road (entry 9) may diff above these verbs.

*Read (R35, 2026-12-21), revising the pair rule:* the table takes the verbs inside a pair one after another, each against the rows as the verbs before it left them, on 15, 26 and 27: an insert at 0 then a remove of 2 removes the row the insert pushed to 2, and a remove then a move names the move's row as it stands after the remove. That is what the header's own sentences on the insert and the remove say ("changes are processed incrementally"), against its sentence on `beginUpdates`. Slak follows the table, so inside a pair each verb's indexes are read against the rows as they stand when it is called, exactly as outside one; what a pair adds is that the selection's did-change for a removed selected row waits for the outermost end, and that the animations of everything inside it run together.

*Built:* the list's verbs are `insertRowsAtIndexes:`, `removeRowsAtIndexes:`, `moveRowAtIndex:toIndex:`, `reloadRowsAtIndexes:`, `beginUpdates` and `endUpdates` on `SlakPart`, with `reloadData` and `noteNumberOfRowsChanged`. Insert and remove gain their animation options with the animations [B06], so none is the only behaviour until then. A press in flight is told its is-changing at its tracking loop's next 50 ms tick, the loop slak already runs for a row's press.

**[B03] A list's row count comes from a data source.** The list asks `numberOfRowsInSlakList:` as the table asks `numberOfRowsInTableView:`, at a full reload and at a note that the number changed. An insert and a remove raise and lower the count themselves [F07]. `addList:`'s count argument goes, and its callers in the gallery and the tests answer the data source instead. Which moments the table asks its data source for the count is read, and slak asks at the same ones.

*Read (R35):* the table asks the count at a full reload and at a note that the number changed, once each, and never for an insert, a remove, a move or a reload of rows. A full reload drops every row view and makes the visible rows' anew; a reload of rows asks those rows' cells again and keeps their row views.

*Built:* a list is added with no rows (`addListWithId:at:width:draw:`) and loads when its data source is set, as a table loads on its own, asking the count once; R35 read the reload and the note, not that first load. A selection on a row past the new last one is let go without a notice, the one default the readings leave open; the verbs that carry the selection through a change settle the rest.

**[B04] A row keeps its layer and bitmap across a change.** Inside the list each row has a key that does not change when its index does, and the view's states are keyed by it [F02]. An insert above a row moves that row's layer and draws nothing. A move repositions the same layer, as the table repositions the same view [F07]. The key is slak's own and the host never sees it: the host speaks in indexes, as a table's does.

**[B05] Selection, the cursor and a held search follow their rows, as the table's do.** The header settles two things [F08]: the selection is carried through inserts, removes and moves, and a removed selected row brings a did-change after the outermost end. The reading settles the rest, and slak does what it shows: whether is-changing or `selectionShouldChange…` is sent, where the keyboard's cursor stands after its row is removed, what a change does to a held type-select search and to a press in flight, and whether the scroll position holds when rows are inserted or removed above what is seen.

*Read (R35):* the selection follows its row through inserts, removes and moves with no question and no notice. A removed selected row leaves nothing selected and posts did-change with no should-change and no is-changing, at once outside a pair and after the outermost end inside one. There is no cursor apart from the selection: Down after the selected row is removed selects row 0. A held type-select search survives a change and, after its row is removed, searches on from that row's index. A press in flight sees its selection moved with its row silently, then is-changing with the moved selection at the tracking loop's next tick, and at the release did-change and the action with `clickedRow` the index under the pointer; it never reselects the row that has come under a still pointer. The scroll position holds in points: rows inserted or removed above what is seen move what is seen.

**[B06] A change animates by the table's options, chosen by the caller.** Insert and remove take the options of [F09]: none, fade, gap, and the four slides. None is the zero value, as it is the table's. The duration and curve of each are read from the reference by sampling its row views' presentation frames and opacity through a change, and slak moves its row layers on the same. A move animates as the table's does. The reading is by machine. If a duration cannot be sampled in a headless guest, the brief's answer is the value in force on `NSAnimationContext` during the change, and `tugslim/READING.md` says which was used.

*Read (R37):* sampled from Core Animation's own animations, so no fallback was needed. Every animated insert and remove runs 0.2 s and every move 0.4 s, on the ease-out curve with control points (0, 0) and (0.58, 1), on all three systems; `NSAnimationContext`'s 0.25 s is not used. The neighbours slide to their places on the same 0.2 s. Fade runs the row's opacity; gap hides an inserted row until the space has opened and drops a removed row at once; slide left and right run the row's position from or to one row's width off that side; slide up and down wipe the row in or out of a clip at its place whose height runs between 0 and the row's. *Read again as the slides were built (R37):* slide up and slide down are the same wipe on all three systems. The clip's bounds run from (0, 0, width, 0) to the row's height on an insert and back on a remove, their origin never moving, and the row's seen place never moves, so the row is pinned to the clip's top and is revealed, or hidden, from its top edge down. Slak's slides are that wipe, and slak keeps the two names because the table does.

**[B07] A list holds layers only for the rows near what is seen.** A row far from what is seen has no `SlakItemState` and no layer, where today it has both and lacks only a bitmap [F04]. The list delegate is told as a row's layer is made and dropped, as the table's is told of its row views [F11]. How far past the visible rows the table keeps views is read and recorded. `residentMargin` still decides how far ahead slak draws, since the table gives no better signal [F13]; if the table's kept distance differs from one view height, the margin's default moves to it.

*Read (R36), and what it settles:* the table keeps a view only for the rows in view, and the one that has just left, and hands a leaving row's view at once to the row arriving at the other edge; it makes nothing ahead of being seen. So, as this decision says, the margin's default moves to the table's distance: a list holds a state and a layer for the rows in view, making each as its row arrives and dropping it as it leaves, and `residentMargin` defaults to nothing ahead. A host may still set it to draw ahead.

*Built:* a list's rows are not among the view's items. The view asks the surface for the row items of what is seen (`slakView:rowItemsIn:`), gives a state and a layer to each row within `residentMargin` of it and drops each past twice the margin or no longer offered, telling the surface as it makes and drops each. The surface tells the list's delegate `slakList:didAddRow:` and `slakList:didRemoveRow:`, a removed row at -1 as the table tells a removed row's view, the drops before the makes. At the default margin of 0 a list holds the rows in view and no more. Every other item is held always, as before: at 0 it stays drawn, and a margin set draws and drops its bitmap as before.

**[B08] The cost of an event stops growing with the list.** A pointer event computes looks only for rows that have layers, and an item is found by its key without a walk [F05]. The test is a list of 100,000 rows: its making, a scroll step, a pointer move and an insert at row 0 each touch a number of rows bounded by what is seen, counted by the trace and never timed. 100,000 is this brief's number, chosen as far past any list the app shows; the table sets none.

*Built:* the surface keeps nothing per row but the row keys: an element's part and row are found from the parts, a part's look is kept per part and a row's only while it has a layer, and a refresh works out looks for the parts and those rows alone. The count is the surface's `lookCount` and the view's `drawCount` beside the delegate's log of rows made and dropped, which the view's trace also writes (`make id=` and `drop id= why=gone`).

**[B09] Row heights are the table's two forms.** A list has one row height for every row, the table's `rowHeight`, set by the host or measured from the first row as today. A delegate that answers `slakList:heightOfRow:` gives each row its own, with -1 for the list's height, and a note that named rows' heights changed re-tiles. A reload of rows does not ask heights again, and a full reload asks them all again [F10]. When the table asks its delegate for heights, and of which rows, is read, and slak asks the same. Heights taken from Auto Layout are not built: slak's rows are not views.

*Read (R36), revising the full-reload half for the count note:* every row's height is asked once at the first load and again after a full reload. A note that the number changed asks only the new rows' heights, not all of them as the header says. A reload of rows asks none, a note that named rows' heights changed asks those rows', an insert the new row's, a move the moved row's at its new index, a remove and a scroll none. Slak asks the same.

**[B10] The reference and the gallery gain the changes.** The reference's script gains steps that insert, remove, move and reload rows, singly and inside a pair, and its log gains lines for the data source's count being asked, a row view added and removed, and a height asked [F12]. The gallery's scroll page gains the same steps over its list, logged in the same order, so the two are compared line for line.

**[B11] The arc ends at no gate the user holds.** Every reading is by machine against the table on three systems, animation included [B06]. The gallery page lets the changes be seen by hand, and nothing waits on that.

**[B12] Where the table's behaviour needs something slak's components cannot do, the components gain it.** The user: "if slak components need to be revised or extended in their UX features to match AppKit behaviors, we *must* add support. I'm talking mostly about list row animations and highlighting. Obviously, my goal is not to copy AppKit *pixels*, but to copy AppKit UX." So a gap in a component is never a reason to name a difference and leave it. It covers `tugslim/core/components/slim_list_row.c`, the list part in `SlakSurface.m` and the view's layers alike. Two areas are named. Row animation: a row fades, slides and opens a gap as the table's does, with whatever a row's layer needs for it (opacity, a clip, a place outside its resting frame). Highlighting: the reading records what a row's highlight does through a change, and slak's row does the same: the selected row's highlight as its row moves, is removed or slides in; whether the highlight travels with the row or is redrawn at the end; a pressed or hovered row while rows move under the pointer; and the keyboard's caret through the same. What is copied is when a state shows, for how long and how it moves. The colours and shapes stay slak's own, from its tokens; a state the table shows that slak has no token for gets one, in every theme, as the parity search's pressed tokens did.

*Read (R37):* the selected row's highlight travels with its row, drawn once at the new row as the change is made, on the same animation as the row. A selected row removed with an animation fades out still drawn selected, while the selection already reads none; removed with none, it is deselected as it goes. The table draws no hover and no pressed look of its own, so a pressed row through a change is the selection's case above.

---

## Open Questions {#open-questions}

None that wait on the user. What is unread is named in [B03], [B05], [B06], [B07] and [B09], each with the reading that settles it.

---

## Non-goals {#non-goals}

- **The drag that reorders.** Entry 7 of the cycle holds the gesture. This piece builds the move verb and its layer move, which that gesture will call.
- **The data road.** Entry 9 holds how the deck's state reaches a host-side list.
- **A list that diffs a new set of keys.** Rejected in [B02].
- **Hiding and unhiding rows, group rows, floating rows, columns, sorting.** The table has them; no slak list needs them yet.
- **Row heights from Auto Layout.** [B09].
- **Multiple selection.** A slak list selects one row. The selection is carried through a change as one index.
- **AppKit's pixels.** The animations and the highlighting take the table's behaviour and timing, in slak's own drawing [B12].

---

## Exit {#exit}

**An arc**, `slak-list-changes`. Steps, in the order they must land:

1. The reference's change steps and its new log lines, and the readings on 15, 26 and 27: the verbs singly and paired, the selection, cursor, search, press and scroll position across each, what a row's highlight, hover and pressed look do through each [B12], the data source's count, the row views added and removed, the heights asked, and the animation timings [B10], [B05], [B06]. Written into `tugslim/READING.md`.
2. Row keys inside the list, with the view's states keyed by them and found without a walk [B04], [B08].
3. The data source's count and the full reload [B03].
4. Insert, remove, move, reload of rows and the nested pair, without animation, with selection, cursor and search following as read [B02], [B05].
5. Layers only for rows near what is seen, the delegate told of each, and the 100,000-row test [B07], [B08].
6. Row heights by delegate and the note that they changed [B09].
7. The animation options, on the timings read, with the row component and its layers extended wherever the table's fade, slide, gap or highlighting needs it, and any token that calls for [B06], [B12].
8. The gallery's steps, and the readings taken again, slak beside the table, on three systems; `tugslim/READING.md` gains the set and each system's agreement [B10].
