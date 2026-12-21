<!-- tug-brief: 11781dcf -->
# Slak beside AppKit, second pass: the search finished, on three systems

**Purpose:** The parity arc landed with part of its search undone, every reading taken on macOS 27 alone, and controls that show no pressed look where AppKit's do. This brief finishes the search, takes it to macOS 15, 26 and 27, and closes what it finds.

---

## Purpose {#purpose}

`slak-appkit-parity` joined as `ace68d803`. An audit of the code on `main` found it sound and found these left over:

- A press on a list row dragged to another row was never read natively, and the brief's own search ([B09] of `briefs/slak-appkit-parity-brief.md`) was halted with ground unsearched.
- Every reading was taken on macOS 27. The user: "doing macOS 27 only is insufficient." Slak has to be read on Sequoia (15), Tahoe (26) and Golden Gate (27).
- The user: "slak doesn't have a pressed state for the switch… there may be other areas where we don't have really a mouse down visual indication, and AppKit has these pretty comprehensively, so we need to come up to parity with that as well."
- Three small weaknesses in the tracking loop, and a real loop that `just test-slim` never runs.
- Lists cannot change after they are made and keep a layer for every row.

The rule from the first pass stands: slak does not differ from AppKit without a compelling reason, and a deck rule is not one. Slak takes AppKit's behaviour and its states, never its look.

---

## Evidence {#evidence}

**[F01] A row's press dragged to another row is unread, and slak's answer is a guess.** No section of `tugslim/drive/readings.drive` and no test presses a row and drags to another. In `SlakSurface.m` (`slakView:mouse:at:`) the press selects its row; a drag only updates `slak_press`'s `over`; a release over another row gives `slak_press_release` no target, so no action is sent and the selection stays on the pressed row. What `NSTableView` does is not known. I believe, unread, that it moves the selection with the pointer and autoscrolls past the list's edge, which would explain [F02]. **(code verified; native behaviour not read)**

**[F02] The table's row loop renews a short deadline and slak's waits forever.** R14 in `tugslim/READING.md`: the table asks for its next event with `until=-0.000`, then `0.035`, renewed; slak's list loop passes `distantFuture`. Recorded open in `briefs/slak-events-brief.md` [B22] and [F40]. **(verified, R14)**

**[F03] The first pass's search stopped with ground unsearched.** Listed in `briefs/slak-events-brief.md` [F39]: an empty list and a list of one row beyond the rules' unit tests; the app deactivated during a key repeat; focus moved during a scroll; a press during a glide; Keyboard navigation switched with focus inside the view; the page keys and Left and Right under modifiers; a segmented control's and a switch's keys under modifiers; the order of redraws against the delegate calls. From [F37] of the same brief: what a refused `shouldTypeSelectForEvent:` does to a held search, whether a click or a scroll key ends a search, and whether diacritics are set aside as case is. Added by the three-system readings: a table holding a type-select search takes Escape into it, where slak passes it up as `cancelOperation:` (R8, `tugslim/READING.md`, *On three systems*). Added by the census of looks: a switch pressed, dragged off to its right and released there turns on and sends its action (R32, *The census of looks*). **(verified, the briefs, R8 and R32)**

**[F04] macOS 26 and earlier differ from 27 in how keys reach a view.** `cb38d22fd` gates the reference test's selector checks on macOS 27, because on 26 `NSWindow`'s `keyDown:` performs Left, Right and the page keys through no public method (`tugslim/tests/test_slak_reference.m`, `window_names_commands`). Slak sends a Space up to the window and relies on the window calling `performClick:` on the view (`SlakView.m`, `keyDown:` and `performClick:`). `ad48f958b` found that on 26 and earlier the window calls `performClick:` on its own first responder rather than sending it to nil, and gave the test window a subclass that passes it on (`tugslim/tests/slak_test_window.m`). No reading records Space's road on 15 or 26, with the real view as first responder. **(code verified; 15 and 26 not read)**

**[F05] The lab takes readings and runs the suite on the three systems.** `47d2f7b0e` (`slim-lab`) landed it after this brief was first written. `just slim-reading <Rn…>` (with `--os` to narrow), `just test-slim` and `just slim-oracle` each run `scripts/lab/lab-slim-matrix`, which builds once on the host and runs a Tart guest per system, 15.7.7, 26.6.2 and 27.0, two at a time. Each guest grants the driver PostEvent and Accessibility, and its logs come back under `tugslim/build/lab/<system>/`. The suite passed 124 of 124 on each system, and R8, which needs a key window, ran driven in every headless guest. R8 is the only reading taken on 15 and 26 so far. Nothing of slim runs on the host. **(verified, the commit and the recipes)**

**[F06] Two of slak's five pointer-taking components draw a pressed look.** In `tugslim/core/components/`: `slim_push_button.c` and `slim_list_row.c` branch on `SLIM_POINTER_ACTIVE`. `slim_switch.c` reads the pointer only as hover or not (`sw->pointer != SLIM_POINTER_REST`), so a pressed switch draws as a hovered one. `slim_segmented_control.c` draws hover on an unselected segment and nothing for a press. The surface already hands every part `SLIM_POINTER_ACTIVE` while a press is over it (`lookOf:` in `SlakSurface.m`), so the gap is in the drawing alone. **(verified, the code)**

**[F07] The tokens slim carries have no pressed colour for a switch or a segment.** `tugslim/core/gen/tokens.c` has `…-toggle-track-…-rest`, `-hover` and `-disabled`, and segment tokens for rest and hover only. The push button and the list row have their own active and pressed tokens. **(verified, the token table)**

**[F08] The readings write events, calls and state, and nothing of what a control looks like.** The line kinds are `event`, `call`, `delegate`, `note`, `action` and `state` (`test_slak_reference.m`). Which states a native control draws differently from rest cannot be read from a log today. R19 read one such fact by its timing: a button's `performClick:` holds its highlight 100 ms and a switch's shows none. **(verified)**

**[F09] Nothing keeps a view alive across its own tracking loop.** `trackPress` in `SlakView.m` waits inside `mouseDown:` in the event-tracking mode, where main-queue blocks and common-mode timers still run. If one releases the view's last reference, the loop resumes on a freed object. Whether AppKit retains the view for the dispatch was not established. `tugslim/tests/test_slak_teardown.m` covers four window teardowns and none during a press. **(code verified; the crash not reproduced)** Reproduced since: with the test driver holding no reference of its own, a view whose last owner lets it go from a step of its press crashed the suite (exit 139) on all three systems until `mouseDown:` held the view.

**[F10] A cancel from inside a drag callback leaves the loop at once.** [B22] of the events brief says a cancelled press runs on to its release and drops it. That holds for a cancel that comes while the loop waits. When the surface's drag handler causes the cancel, the loop's next turn reads no press from `pressTracking` and returns, and the release is dispatched to `mouseUp:`, which ignores it. **(verified, the code)**

**[F11] Typed text on a part that is not a list moves the keyboard's stop first.** `slakView:typed:key:` in `SlakSurface.m` moves `_stop` to the first stop when there is none, and only then finds the stop is not a list and returns NO. **(verified, the code)**

**[F12] `just test-slim` never runs the real loop.** `tugslim/tests/slak_test_press.m` replaces `nextPressEventMatchingMask:untilDate:inMode:` and `discardPressEventsMatchingMask:beforeEvent:` on `SlakView` for the whole process. How the loop meets the real event queue is shown only by driven readings, and no test calls `postEvent:atStart:`. **(verified)** Since: `tugslim/tests/test_slak_loop.m` posts real events to an off-screen window and the loop pulls and discards them through the real doors, served on all three systems; the stand-ins are now in place only for the length of each scripted press.

**[F13] A list is fixed at its making and keeps a layer for every row.** Parts are append-only and `addList:` takes the row count once (`SlakSurface.m`). `SlakView` makes a `SlakItemState`, with its `CALayer`, for every item, and only the bitmaps come and go with residency. `refresh` computes every element's look at each pointer event. Cycle `d26e2d9d` has no entry for changing a list's rows: its unbriefed entries are 5 to 11, 14 and 15, and the nearest, 7, is drag to reorder. **(verified, the code and `tugtool cycle show d26e2d9d`)**

---

## Decisions {#decisions}

**[B01] The three systems are macOS 15, 26 and 27, and a reading is not taken until it is taken on all three.** A difference between systems is a finding, written with the system it was read on. Where the native control itself differs between systems, slak follows the system it is running on.

**[B02] The lab takes the readings, by the recipes that landed.** Every reading in this arc is taken with `just slim-reading <Rn…>` and the suite is run with `just test-slim`, each on all three systems [F05]. Neither takes the screen from the user, and nothing is taken on the host.

**[B03] The search is finished by the first pass's rule.** Read native first, write a failing test that pins what native does, change slak, take the reading again ([B02] of the parity brief). It covers [F01], [F02], everything in [F03], and Space's road through the window [F04], and it runs until a pass over the list finds nothing new. Each difference found is closed, or named with a reason the user would accept.

*As built, the first pass (R33, on 15, 26 and 27).* Closed: a switch released off it takes the side of its track's middle the pointer is on and acts only on a change; page keys page under any modifier; Left and Right go up from a list as the key; a segmented control's arrows move its mark under any modifier; Escape ends a held search; a segment pressed by key shows its pressed look for a tenth of a second; and a window opened on the view gives its first stop the keyboard, as a window opening on a table makes the table its key view (found by this pass, not on the list). Agreed already: what ends a search, a press and a Tab during a glide, ⌘Tab away during a held key. `tugslim/READING.md`, *The search's first pass*, has each. *As built, the second pass (R34, on 15, 26 and 27).* Closed: an empty list takes no key but its activation and asks its delegate nothing; a click below a list's rows takes the keyboard and sends the action with row -1, as the table's does; type-select ignores diacritics, and a dead key searches by its unmodified letter. Agreed already: a list of one row, a refused `shouldTypeSelectForEvent:`, Keyboard navigation switched with the window up. The order of redraws against delegate calls has no native side to read, since a table logs no draw of its rows. The second pass found nothing outside its list, so the search ends with it; `tugslim/READING.md`, *The search's second pass*, has each.

**[B04] A row's press dragged across rows is read first.** It is the one gesture with no reading at all, and the table's renewed deadline [F02] is most likely part of it. The list's loop takes whatever deadline and behaviour the reading shows, autoscroll included if that is what it is.

**[B05] Slak shows a pressed look wherever the native control shows one.** The census is of states, never of looks: for the button, the switch, the segmented control, a row and the disabled form of each, which of rest, hover, pressed, pressed-and-dragged-off, and pressed-by-key draw differently from rest natively. The reference gains a `look` line that says whether the control's rendered bitmap changed from its rest bitmap, so a reading answers it [F08]. Slak's components then draw every state native draws, in slak's own look [F06]. What R19 read stays: a switch's `performClick:` shows no pressed look.

**[B06] The loop is hardened in three places.** `mouseDown:` holds the view for the length of its loop [F09]. A press cancelled from inside a callback runs on to its release and drops it, as one cancelled while waiting does [F10]. Typed text finds out whether its stop is a list before it moves anything [F11]. Each gets a test; the first is a teardown test of a view let go during a press.

**[B07] The real loop gets a test that runs in `just test-slim`.** One test posts real `NSEvent`s to the application's queue (`postEvent:atStart:`) for a window off screen and lets the real `nextEventMatchingMask:` door pull them, with no method replaced, so the loop's meeting with the queue is checked on all three systems. If the queue will not serve posted events to the loop in a test process, the driven readings are the answer, and the test says so.

**[B08] Changing a list's rows, and a list that holds only the rows near what is seen, is a piece of its own, promised here.** It is recorded as an unbriefed entry on cycle `d26e2d9d`: "Lists that change: rows inserted, removed and reloaded, and only the rows near what is seen kept". It shares no gesture with this search and wants its own reading of how a table tells its delegate of a change.

**[B09] The pressed colours for a switch and a segment are tokens.** Slim has none for either [F07], so the deck's theme files gain them, in every theme, and slim's token table carries them as it carries the push button's and the list row's. A colour derived in the component from its hover token was rejected: it would be a second source of truth. The census in [B05] says which tokens are needed, and they are named on the pattern of the ones beside them. `ironclad` is authored first as the exemplar, and `bun run audit:theme-contrast` passes for every theme.

As built: the census called for a pressed track on the switch, on and off, and a pressed segment. So every theme carries `tug7-surface-toggle-track-normal-<tone>-active` for each tone a switch's role maps to and for `off`, beside each tone's `-hover`, and `tug7-element-segment-text-normal-plain-active` and `tug7-surface-segment-primary-normal-plain-active` beside the segment's hover ink. `-active` is the pressed state's name throughout the token set, as the push button's are. Each is authored by one rule from its own theme's rest and hover: a track's pressed lightness lies as far from rest as hover does, on the other side, at rest's chroma; where hover moves no lightness (the `off` border), pressed steps 80 toward contrast with a little more chroma; the segment's pressed ink lies as far past hover as hover is past rest, and its wash is that ink at 14%, twice the hover's whisper. The deck reads them too, in `:active` rules on `tug-switch.css` and `tug-segmented-control.css`, so the tokens have their first consumer in the deck and their pairings are audited, rather than being colours only slim draws.

**[B10] The readings run headless.** R8 needs a key window and the frontmost app, and it ran driven in every headless guest [F05]. No guest boots with its display.

---

## Open Questions {#open-questions}

None.

---

## Non-goals {#non-goals}

- **Accessibility.** Entry 15 of the cycle holds it, to be briefed later.
- **AppKit's look.** The census reads which states exist, never their colours or shapes.
- **Changing a list's rows, here.** Promised by [B08].
- **Multiple selection, context menus, drag and drop, text.** Entries 5 to 7 hold the text field, menus and reorder.
- **Readings on systems older than 15.** The app's minimum is what the lab's oldest base is.

---

## Exit {#exit}

**An arc**, `slak-parity-search`. Steps, in the order they must land:

1. Every existing reading (R0 to R23, R26 to R30) taken on 15 and 26, with Space's road through the window [F04], each difference from 27 written into `tugslim/READING.md` and closed or named [B01], [B02].
2. The row drag: read, tested, built, with the list loop's deadline [B04].
3. The three hardenings and their tests [B06].
4. The real-loop test [B07].
5. The `look` line in the reference and the census of states on three systems [B05].
6. The pressed tokens in every theme file and in slim's token table, and the components' pressed looks drawn with them [B09].
7. The rest of the search, pass by pass, until one finds nothing new [B03].
8. `tugslim/READING.md` gains its fourth set, with the suite's count and each system's agreement; the events brief records what closed.
