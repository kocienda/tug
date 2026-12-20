<!-- tug-brief: fb2ee22d -->
# Slak beside AppKit: every difference closed or named

**Purpose:** Slak's controls still differ from AppKit's own in places a user can feel and a component author would trip on: six differences are known, and nobody has yet looked for the rest. The work is to find every difference, change slak until the native and slak logs agree on every reading, and write down a compelling reason for any difference left.

---

## Purpose {#purpose}

Slak is the Core Graphics backend and AppKit host view in `tugslim/slak/`. The arc of `briefs/slak-events-brief.md` rebuilt it as an AppKit citizen and took every driven reading twice, and its second set ended with differences standing. The user's ask now:

> Make slak [...] indistinguishable from AppKit to the user and an excellent AppKit-compatible base for building components. This is development work: find every place slak differs from AppKit's own controls, change slak's code so it matches, and prove each change with a test and a driven reading. Keep going until the native and slak logs agree on every reading, or every difference left is one with a compelling reason, written down.

Two rules bound it, both the user's. Slak "must not differ from AppKit unless there is a compelling reason", and a difference kept is named in `briefs/slak-events-brief.md` with that reason. And the foundation's rule stands: AppKit's technologies, never its look.

The user also said how far to trust the record: the events brief holds "the decisions the last round of work built: read it for the reasoning, and trust none of it without checking. It was corrected three times as readings proved it wrong." So this brief does not carry the events brief's findings forward as facts. It names what was read in the code today, what the readings' record says, and what is only reported.

Labels here are this brief's own. A label of the events brief is written "events [B09]".

---

## Evidence {#evidence}

**[F01] Where the work stands.** The code is `tugslim/slak/SlakView.{h,m}` (1,028 lines of implementation), `tugslim/slak/SlakSurface.{h,m}` (857), `tugslim/slak/slak_input.{h,c}` (245) and `tugslim/slak/SlakViewTrace.m` (330). The gallery pages on it are `tugslim/gallery/live.m` and `tugslim/gallery/scroll.m`. The tests are in `tugslim/tests/`, eight of the files slak's. `just test-slim` ran here on 2026-12-20: 114 of 114 passed. The arc of the events brief is joined as `8d22ff537`. **(verified, code and a run)**

**[F02] The instrument exists and runs with no hand at the machine.** `tugslim/reference/` builds `tugslim-reference`, a window of AppKit's own controls subclassed only to log. `tugslim/drive/` builds `tugslim-drive`, which posts a gesture at the HID tap, and `tugslim/drive/readings.drive` holds one section for each reading. `just slim-reading <Rn>` opens each window, drives it and writes both logs. R24 (a display of another scale) and R25 (Reduce motion) have no driven form and were never taken. A driven reading cannot show what a device decides before AppKit sees anything: a click's count, a held key's repeats and a glide's momentum events are the driver's own. **(verified, files read; the limits are as `tugslim/READING.md` states them)**

**[F03] The second set of readings left differences standing, by its own account.** `tugslim/READING.md`, under *The second set: slak rebuilt*, gives one row each for R0 to R23 and R26. It names three places slak differs: a letter does not type-select (R8), Space alone on a list is taken where the table's window passes it on as `performClick:` (R8), and ⌘Tab during a press resigns slak's app at once where native holds the switch to the release (R22). Every other row says slak did as native. Those rows are the last arc's report on its own work and have not been checked again. **(verified that the record says so; what it says is not re-read from logs)**

**[F04] Type-select is absent, and the events brief put it off.** No file under `tugslim/slak/` mentions type-select. Events [B13] defers it "until the components the Workspaces card needs", which is entry 10 of the cycle, still unbriefed. The reference window already logs a native table's type-select: test 114 is "slak reference: typing selects by string; Return and Escape change nothing". **(verified, code and the test's name)**

**[F05] Space on a list is taken and does nothing.** `tugslim/slak/SlakSurface.m`, in the list's branch of the command switch: every command but activate returns `NO`, and activate falls through as taken, under the comment "Space is taken: the selection is already the cursor." What `-[NSTableView performClick:]` does when the window sends it has not been read: whether it sends the action, and with what `clickedRow`. Events [B05] says it "changes nothing", from R8, and that claim is one to check. **(verified, code; the native half is not read)**

**[F06] Slak tracks a press with three methods and no loop, where AppKit's controls track it in a loop.** Events [F13] read it: a native button's `mouseDown:` "does not return until the release", `NSCell` tracks inside a loop that `mouseDown:` runs, and the action goes out from inside it. Events [B09] chose `mouseDown:`, `mouseDragged:` and `mouseUp:` instead, so that "nothing stalls a timer or an animation during a press", and its Non-goals reject "a modal tracking loop in `mouseDown:`". Two differences in the second set come from that one choice: ⌘Tab during a press resigns slak's app at once where native holds the switch to the release (R22), and a key during a press reaches `keyDown:`, where slak has to drop it by a flag because natively it arrives nowhere [F08]. The fear behind the choice was never measured: a native press stalls only what every native control's press stalls, and a slak press that stalls less is itself a difference. **(verified, the events brief, the readings' record and the code; what runs during a native press is not yet read)**

**[F07] With nothing selected, the first Right arrow puts the keyboard mark on the second segment.** `tugslim/slak/SlakSurface.m` starts the mark at the part's `selected` each time the keyboard arrives, which is -1 for none. `slak_segment_mark` in `tugslim/slak/slak_input.c` reads a mark below zero as segment 0 and then moves it, so Right from nothing lands on segment 1. What `NSSegmentedControl` does from nothing selected has not been read. **(verified, code; the native half is not read)**

**[F08] Every key-down is dropped while any press is down.** `tugslim/slak/SlakView.m`, `keyDown:` returns at once when `_pressing` is set, before `interpretKeyEvents:`. The comment gives R22 as the reason: no key reached a native app while a button tracked. The flag is set by any press, the prompt reports, including one on empty space that hits no part. R22 read a press on a button only; what a native window does with a key during a press on its background has not been read. **(verified, the early return; that `_pressing` covers a press on nothing is the user's report, not traced here)**

**[F09] `SlakView` holds its window without retaining or zeroing it, and so does the trace.** `tugslim/slak/SlakView.m` line 73: `__unsafe_unretained NSWindow *_litWindow`, read when observers are removed. `tugslim/slak/SlakViewTrace.m` lines 46 and 47 hold `_watchedWindow` and `_watchedScrollView` the same way; the user's list names only the first. No test tears a window down under a view in the orders that would expose it. **(verified, code)**

**[F10] The readings cover one path through each control.** R0 to R26 are 27 gestures. None reads an empty list, a list of one row, a disabled part, a part removed during a press, the view hidden or its window closed during a press, the app deactivated during a key repeat, focus moved during a scroll, or Keyboard navigation switched while focus is inside the view. R8 and R9 press about a dozen keys between them; `StandardKeyBinding.dict` binds many more, and none was read with each modifier held. `NSSwitch` appears in R9 and R19 only. **(verified against the readings' table; how many bindings the dictionary holds was not counted)**

**[F11] Some of slak's tests assert slak and not native.** The suite has `tugslim/tests/test_slak_reference.m`, which drives the native controls, and five files that drive slak alone. A test of the second kind pins whatever slak did when it was written. The events brief was corrected three times because slak's behaviour, and tests of it, had been taken for AppKit's. Which tests are of that kind, and which could pass for the wrong reason, has not been audited. **(inference from the file list and the brief's history; the audit is the work)**

---

## Decisions {#decisions}

**[B01] The bar is agreement of the logs, and it has one exit.** The work is done when, for every reading, the native log and the slak log agree, or each difference left is written in `briefs/slak-events-brief.md` with a compelling reason. "Compelling" is held to the two differences that brief already allows: slak draws Tug's look, and a slak view is one AppKit view with many parts inside. A difference kept because closing it is tedious, or because a deck rule says otherwise, does not pass. A difference of look is not a difference: the foundation's rule is AppKit's technologies, never its look.

**[B02] Each difference is closed in a fixed order, and native is read first.** Read what native does from a driven reading or a probe. Write a failing test that pins native's behaviour. Change slak until it passes. Take the reading again and compare the two logs. A change with no test, or a test with no native reading behind it, is not finished. This order is the answer to [F11]: a test written from slak's behaviour proves nothing about AppKit.

**[B03] Type-select is built now, as the table builds it.** This reverses the put-off of events [B13], whose reason was scheduling and not a compelling one. Slak's list takes the shape of the table's own: a delegate's answers for a row's string, for the next match, and for whether an event should begin a search; the search string's timeout; and Space taken into a search already in progress. The native numbers and order (the timeout, which delegate calls come and when, what selection-change calls follow) are read from the reference window, not assumed.

**[B04] Space on a list does what `-[NSTableView performClick:]` does.** What that is, is not known [F05], so the decision is the rule and not the behaviour: read whether the table sends its action and with what `clickedRow`, then make slak's list do the same, through the same command the window sends. If it sends nothing, slak passes Space on and sends nothing, and the logs agree either way.

**[B05] A press is tracked in a tracking loop inside `mouseDown:`, as AppKit's controls track it.** This reverses events [B09] and its Non-goal outright. The user's words (2026-12-20): "AppKit uses a tracking loop. So how are we going to mimic the behavior without tapping into such a fundamental facility that AppKit uses, which is run loops and tracking loops? So this just needs to be reversed." `SlakView`'s `mouseDown:` takes the press and then pulls events itself with `nextEventMatchingMask:untilDate:inMode:dequeue:` in the event-tracking run loop mode until the release, and does not return before it; the action is sent from inside it, as a native control's is. `mouseDragged:` and `mouseUp:` stop being how a press is followed. The press record in `slak_input` stays the rule: the loop feeds it each drag and the release, so the unit tests of the record stand. What the loop's mask takes, what it leaves queued, whether it asks for periodic events, and what a timer, a layer animation and a redraw do during a native press are each read from the reference window first [B02], and slak does the same: no more stalls and no fewer. The press's cancels (the view hidden or taken from its window, the pressed part removed or disabled, `mouseCancelled:`) become ways the loop ends. The gate is R22 taken again with the two logs agreeing: `mouseDown:` returning at the release, the action inside it, and the app's active state held until then.

**[B06] A segmented control with nothing selected moves its mark as `NSSegmentedControl` does.** Read where the native mark goes on the first Right and the first Left from nothing selected, and on Space with nothing marked, then change `slak_segment_mark` and its unit tests to that [F07].

**[B07] The key-drop flag goes, and keys during a press do what the loop makes them do.** With [B05] a key during a press is the loop's to take, leave queued or discard, and `keyDown:`'s early return on `_pressing` [F08] is removed. Read what a native control does with a key that arrives during its press (dropped, or delivered after the release), and what a native window does with a key while a press is down on its background, where no control tracks. Slak's loop runs for a press on a part and does the first; a press on nothing does the second.

**[B08] No pointer to a window or a scroll view is left unsafe, in the view or the trace.** `_litWindow`, `_watchedWindow` and `_watchedScrollView` are each made safe in every teardown order: `close` with `releasedWhenClosed`, a sheet ended, and a window torn down from inside a block. The trace's two are in scope though the user named only the view's, since the trace is the class every reading runs [F09]. Each order gets a test that tears the window down that way and then lets the view go.

**[B09] The rest is found by the arc, by a set search, and the search has named ground.** Slak is compared with `NSTableView`, `NSButton`, `NSSegmentedControl` and `NSSwitch` on four things: the exact order of every delegate call, notification, action and redraw; every key in `StandardKeyBinding.dict`, with modifiers held and without; and these edges: an empty list, one row, a disabled part, a part removed mid-press, the view hidden or its window closed mid-press, the app deactivated during a key repeat, focus moved during a scroll, a press during a glide, and Keyboard navigation switched while focus is inside the view. Each difference found is closed by [B02]. The search ends when a pass over that ground finds nothing new, not when the six known differences are closed.

**[B10] The instrument grows where a comparison needs it.** Where the reference window cannot log what a comparison needs, its logging is extended, and slak's trace gains the matching line in the same vocabulary. New gestures become new sections of `tugslim/drive/readings.drive` with the next free reading number after R26, so each can be taken again by `just slim-reading`. A probe under `/tmp` is fine for a first look; a finding a decision rests on is a driven reading in the repository.

**[B11] The existing tests are read as sceptically as the code.** A test that asserts slak's behaviour without a native reading behind it, or that could pass for the wrong reason, is fixed: either it gains its native counterpart in `tugslim/tests/test_slak_reference.m`, or its assertion is rewritten to what native was read to do. A test that moves says in its commit which reading moved it. A test of an earlier decision is not re-pointed quietly: if native contradicts the decision, the decision is reversed in the events brief in the same change.

**[B12] The layering stands.** The rules live in `slak_input`, with unit tests and no window. The state lives in `SlakSurface`. `SlakView` holds AppKit's machinery and nothing else. A fix that wants a rule in the view is a rule that has not been found yet.

**[B13] All evidence is gathered by the arc itself.** It builds `tugslim-reference`, writes scratch probes under `/tmp`, and uses `just slim-reading`. Input is never posted into the user's running `Tug.app`, and no reading is handed to the user to take. A reading that needs a setting of the whole machine (Keyboard navigation, as R9 already switches it) is driven and restored by the reading's own script; one that cannot be (R24, R25) is left not taken and said so.

**[B14] Nothing that ships is touched.** Slak is not linked into `Tug.app`; only slim's Metal canvas is. Nothing under `tugslim/core`, `tugslim/metal` or `tugslim/appkit` changes unless a fix needs it, and a fix that does says so in its commit and in the events brief.

**[B15] `just test-slim` is green after every change, under `-Wall -Wextra -Werror`.** The count starts at 114 [F01] and only grows.

**[B16] The record is kept in the two documents that already hold it.** Each finding and decision goes into `briefs/slak-events-brief.md`: a finding that proves wrong is corrected where it stands, and a new one takes the next free label, [F32] and [B21] today. That includes the reversals this brief makes of events [B05] (Space on a list), [B09] and its Non-goal (three mouse methods replaced by a tracking loop, and the key-drop with them) and [B13] (type-select). Each reading taken again is added to `tugslim/READING.md` under *AppKit beside slak*. This brief is not edited as the arc goes; it states the bar, and the events brief holds what was found.

**[B17] The arc ends on a table.** R0 to R26, and every reading added after, each row showing native and slak agreeing or naming the difference left with its reason, and beneath it the suite's count. The table goes in `tugslim/READING.md` as the third set and is given in the arc's closing report.

---

## Open Questions {#open-questions}

- **What exactly does a native tracking loop take, and what runs during it?** [B05] settles that slak has one. Its mask, its handling of keys, and what timers and animations do meanwhile are read from the reference window before the loop is written. Nothing here needs the user.
- **What does `-[NSTableView performClick:]` do?** [B04]. One driven reading with the table's action and `clickedRow` logged settles it.
- **How many differences does the search of [B09] find?** Unknown, and it sets the size of the arc. The six known ones are the floor.

---

## Non-goals {#non-goals}

- **AppKit's look.** Slak draws Tug's components. A native focus ring, a native highlight colour or a native control's metrics is not a difference to close.
- **Keeping a difference because a deck rule asks for it.** Events [B01] already reversed three of those; none comes back.
- **Multiple selection, a mixed state, group rows, continuous actions, key equivalents and default buttons.** Still put off by events [B13] to the components the Workspaces card needs. If the search of [B09] shows one of them is needed for a single-selection list or the four controls to match native, it comes in and the events brief says so.
- **The text field, menus, drag to reorder, tooltips and accessibility.** Each is its own entry on the cycle.
- **Readings on macOS 15 and 26.** Every reading is from macOS 27. The events brief's open question on older systems stands and waits until slak is on its way into `Tug.app`.
- **R24 and R25.** A display of another scale and Reduce motion are settings of the whole machine with no driven form [B13].
- **Anything in `Tug.app`, or driving it.** [B13], [B14].

---

## Exit {#exit}

**An arc**, `slak-appkit-parity`. A sketch of its steps, in order:

1. The window pointers [B08]: `_litWindow` and the trace's two made safe, with a test for each teardown order. First, because every later reading runs the traced view and closes its window.
2. The tracking loop [B05]: the reference extended to log what runs during a native press, `mouseDown:` rebuilt round the loop, the press record fed from it, and R11, R12, R14, R22 and R23 taken again.
3. Keys during a press [B07]: readings of a key during a press on a button, a row, a segment, a switch and the background; the flag in `keyDown:` removed.
4. The segmented control from nothing selected [B06]: the native reading, the rule in `slak_input`, its unit tests.
5. Space on a list [B04]: the reading of `performClick:` with the action and `clickedRow` logged, then slak's list to match.
6. Type-select [B03]: the reference's logging of the three delegate methods and the timeout extended as needed, the search rule in `slak_input`, the delegate on `SlakSurface`, `insertText:` routed to it, Space taken into a search in progress.
7. The audit of the tests [B11]: each slak-only test given a native counterpart or rewritten.
8. The search [B09], which is most of the arc: the order of calls for each of the four controls; every key in `StandardKeyBinding.dict` with and without modifiers; each edge. New readings added to `tugslim/drive/readings.drive` [B10], each difference closed by [B02], repeated until a pass finds nothing.
9. The third set [B17]: every reading taken again, the table written into `tugslim/READING.md`, the events brief brought true [B16], and the suite's count.

Step 3 follows step 2. Steps 4 to 6 share no code beyond the surface's command switch and may land in any order after step 1. Step 8 may reopen any of them.

The arc ends when the table of [B17] shows agreement on every row or a named reason, and `just test-slim` is green.
