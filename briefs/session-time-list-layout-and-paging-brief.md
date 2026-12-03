<!-- tug-brief: 1298a975 -->
# The session time list: columns that line up, text that is not cut short, and five turns at a time

**Purpose:** The plain session's TIME popup landed with columns that do not line up, text cut off beside empty space, and a list that shows every loaded turn however long the session is. This brief settles the layout and the paging.

---

## Purpose {#purpose}

The user's words, of the reading that landed in `0b39510d3`: "We have some really sort of sketchy column layout. Content doesn't really line up perfectly the way that it should. Also, we have some text truncation, which doesn't really make sense. And I have a question about how many turns we actually show in the list. Obviously … we can't be showing all of the turns for a potentially long session. So maybe we should show … breakdown details for the previous 5 … and allow the user to page backwards to see more if they wish."

The surface is `SessionTimeBody` in `tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.tsx`, drawn on the shared log grid of `tugdeck/src/components/tugways/tug-popup-list.css`.

---

## Evidence {#evidence}

**[F01] The summary's notes size the column that squeezes the prompt.** `.tug-popup-list-grid` is `max-content minmax(0, 1fr) max-content max-content`, and the scrolling rows and the summary block share it by subgrid. `TugPopupListRow` puts a row's `hint` in the third (annotation) track, the same one a turn row's badge uses. The summary's hints are long ("median 0h 0m 58s · slowest #u1", "Bash · cd /Users/…/liven; · #a4"), so the track grows to fit them and the elastic preview track gets the remainder. In the user's screenshot "Okay, let's continue…" is cut off with most of the row empty to its right. **(verified, read from the CSS and the component; the screenshot shows the result)**

**[F02] The arc reading has the same squeeze.** `ArcTimeBody` uses the same grid and the same summary hints; the first screenshot of this conversation shows step titles cut ("The deck's register waits on an audited,…") beside a wide "median 0h 3m 54s · slowest #5" note. **(verified from the screenshot and the shared grid)**

**[F03] A stretch's heading is cut by the same track.** The heading row puts `STRETCH n` in the label track and `sessionStretchMeta` ("2 turns · ended by a commit") in the preview track, which [F01] has narrowed: the screenshot shows "2 turns · ended by a…". **(verified)**

**[F04] The strip and the list have different left edges.** `.session-time-popover-composition` carries `padding: 8px 12px 6px` of its own inside the frame; the grid and its summary carry none. In the screenshot the strip and legend start about 19 px to the right of the rows and summary labels. **(verified from the CSS; the pixel figure is read off the screenshot)**

**[F05] The "away" time sits in the percent column.** The legend is a three-track grid (label, percent, value). The away line is a `TugKeyValueRow` with no `detail`, and its value lands in the second track: in the screenshot "1h 36m 40s" ends where the percents end, not where the times end. **(the placement is verified from the screenshot; that the missing `detail` is the cause is inferred, and reading `tug-key-value-row.tsx` confirms or corrects it)**

**[F06] A command after `cd dir;` is named by its `cd`.** `commandHead` in `tugdeck/src/lib/session-time.ts` reads past a leading `cd … &&` only, so `cd /path; cargo …` yields the head `cd /path;`. It mirrors `tugcore::report_gaps::command_head` on purpose, because the head is also the key a command's usual time is looked up by. **(verified, read from `session-time.ts`; the Rust side was not read)**

**[F07] The list shows every loaded turn.** `SessionTimeBody` renders a row for every row of every stretch and scrolls to the newest with `stickToBottom`. Nothing caps it. **(verified)**

**[F08] The reading covers the loaded window, without saying so.** A resumed long session loads a window of its turns (`firstLoadedTurnIndex`, passed to the popup as `turnNumberBase`), and `computeSessionTime` is given that window. The strip, the summary and the median are therefore taken over the loaded turns only, and nothing in the popup says it. **(verified that the popup receives only the loaded transcript; how large the window is on resume was not read)**

---

## Decisions {#decisions}

**[B01] A summary row's note spans the preview and annotation tracks.** It is right-aligned across both and no longer sizes the annotation track, which then fits badges alone ("OK", "in flight"), and the preview track gets the room ([F01]). The change is made in the shared list (`tug-popup-list`), so the arc reading and the other turn logs gain it ([F02]); a summary note that is still too long ellipsizes at its left-hand end's expense, never the value's.

**[B02] One left edge and one right edge, top to bottom.** The strip, the legend, the turn rows and the summary take the same inline inset ([F04]), and every time in the popup ends on the value column's right edge, the away line included ([F05]).

**[B03] A stretch's heading spans the label and preview tracks.** `STRETCH 1 · 2 turns · ended by a commit` is one run of text across both, with its subtotal in the value column, so it neither clips ([F03]) nor widens the label track that the turn addresses sit in.

**[B04] Text is cut only when it outruns the whole column.** A prompt preview stays one line and ellipsizes at the full width of the preview track. Where a call's name must clip, the command clips and the turn address after it stays whole.

**[B05] A command's head reads past `cd dir;` as it does past `cd dir &&`, on both sides.** `commandHead` and `tugcore::report_gaps::command_head` change together, so the head shown and the key looked up stay one function ([F06]). Rows already recorded under a `cd …;` head are left to age out: they name a directory, not a command, and were never a usable median.

**[B06] The list opens on the five newest turn rows.** The turn in flight counts as one of the five. A row is a user turn with its wakes folded in, as now. The user settled five.

**[B07] Earlier turns fold into one row that pages back five at a time.** Above the shown rows sits a single row naming what is folded and its working time ("37 earlier turns · 0h 41m 12s") with a control that reveals five more per press, until the loaded window's first turn. The newly revealed rows appear above the ones already shown and the rows the user was reading do not move. Reopening the popup returns to five.

**[B08] Totals are always whole.** The strip, the away line, the summary rows and COPY cover every loaded turn whatever the list shows. A stretch shown in part says so in its heading ("3 of 9 turns"), and its subtotal stays the whole stretch's.

**[B09] A partial load is labelled, not completed.** When the loaded window does not start at the session's first turn, the popup says so beside its whole ("since turn 41") ([F08]). It does not load earlier history to total it: that cost is out of proportion to a time reading. The user agreed to this.

---

## Open Questions {#open-questions}

- **Whether the arc reading's rows want the same five-row cap.** An arc's steps are bounded by its plan, so this brief leaves the arc body's row count alone and gives it only the grid fix of [B01]. If long arcs prove unwieldy, that is a later call.

---

## Non-goals {#non-goals}

- **Loading the whole session to total it.** Rejected in [B09].
- **Wrapping a prompt onto a second line.** The row's height is the list's rhythm; one line, ellipsized at full width, stays.
- **Changing what the reading computes.** The stretches, the model and tools split, the median and the running call's usual time are as landed; only the head rule of [B05] touches the model.
- **A separate display name beside the lookup key for a command.** One function on both sides is simpler than two that can drift ([B05]).

---

## Exit {#exit}

**An arc.** The grid comes first, because everything else is drawn on it: the summary note's span in the shared list ([B01]), then the session body's insets, the away line and the stretch heading ([B02]–[B04]). The head rule ([B05]) is independent and touches `session-time.ts` and `tugcore` together. Paging follows the layout: the fold row and its control, the partial-stretch heading, and the "since turn" label ([B06]–[B09]), with the model saying which rows are folded so the popup only draws. The arc reading's app-tests and the session reading's both sit on the changed grid and are the verdict's selection.
