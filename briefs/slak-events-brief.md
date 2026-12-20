<!-- tug-brief: 05347705 -->
# Slak events: taking part in AppKit's input instead of deciding beside it

**Purpose:** Slak receives AppKit's events and then makes every decision itself: it reads raw key characters, hand-rolls Tab, the arrows and clicks, listens to none of the scroll view's notifications, and its controls tell nobody what happened. This brief records how AppKit really delivers and handles input, read from the SDK, Apple's guides and a native reference window, and settles how slak takes part in it, before the text field or anything else is built.

---

## Purpose {#purpose}

`briefs/slak-foundation-brief.md` landed slak with a live gallery page and a 600-row scroll page. Using them showed the gap. In the user's words, slak must be "a good AppKit citizen in how it handles events", and the order is fixed: "Settle how AppKit really delivers and handles input, and how slak should take part in it, before anything else is built."

The scroll episode is the warning. A click during a fling's glide did not stop it, the user assumed it should, and a change was written to make it so. Then the user found that "in native apps a click does not stop a glide either; a touch or the wheel does." The change copied nothing AppKit does. Every question here is therefore answered from evidence, "never from memory of the APIs", and what only a hand at a trackpad can show is listed as a reading, with what it should show.

The hard rule of the foundation's [B02] stands: AppKit's technologies, never its look.

---

## Evidence {#evidence}

Four sources, named on each finding:

- **SDK**: the headers of `MacOSX27.2.sdk`, `AppKit.framework/Headers`.
- **Guide**: Apple's *Cocoa Event Handling Guide* and the OS X 10.9 AppKit release notes, in the documentation archive, quoted.
- **Reference**: a scratch native window (a real `NSTableView` of 600 rows in an `NSScrollView`, an `NSButton`, an `NSSegmentedControl`, every class subclassed only to log) built for this brief at `/tmp/slak-ref/ref.m` and run on macOS 27.0.1. Its **self-driven pass** sends key and mouse events made in the process to a window kept off screen in an app that is not active. That is good evidence for which method answers a key and in what order delegates are called. It is weak evidence for anything a real device or an active app changes, and each finding says which it is.
- **Code**: slak and the deck, read.

**[F01] Slak today decides everything itself.** `tugslim/slak/SlakView.m`: `keyDown:` reads `charactersIgnoringModifiers`, treats Tab and Back-Tab itself, and hands every other key to the surface as a raw `NSEvent`. The two gallery pages (`tugslim/gallery/live.m`, `tugslim/gallery/scroll.m`) each switch on `NSUpArrowFunctionKey` and its siblings and each keep their own hovered, pressed, cursor, selected and by-keyboard state, twice over. Nothing observes a live-scroll notification, no control has a target or an action, and no list has a delegate: a click on a button bumps a counter inside the page. **(verified, code)**

**[F02] The working tree holds an uncommitted glide change.** `SlakView` returns `NO` from `isCompatibleWithResponsiveScrolling`, passes every scroll event through `slak_glide_scroll`, and a press during a glide makes it drop the glide's remaining events (`slak_glide_press`); `SLAK_SCROLL_TRACE=<path>` writes each scroll event's phases, each press and two live-scroll notifications. At `HEAD` none of this exists and `SlakView` returns `YES`. **(verified, `git diff`)**

**[F03] A gesture scroll is two runs of events, and both are latched to one view.** `NSEvent.h`: `phase` runs Began, Changed, Ended (or Cancelled) while fingers move, and "all the gesture events are sent to the view under the cursor when the NSEventPhaseBegan occurred". The glide after a flick is a second run carried by `momentumPhase`, whose events have `phase` None, and "AppKit latches these scroll wheel events to the view that is under the cursor when the flick occurs". A legacy wheel has both None. `NSEventPhaseMayBegin` and `NSEventPhaseStationary` exist as values; the header does not say when they arrive. `hasPreciseScrollingDeltas` says whether `scrollingDeltaY` is points or lines to be multiplied by a row height, and `isDirectionInvertedFromDevice` says the user's "natural" setting has already been applied to the deltas. **(verified, SDK; when MayBegin arrives is not read)**

**[F04] Under responsive scrolling a view sees only a gesture's first scroll event.** Guide, 10.9 notes: "Once NSScrollView receives a scroll wheel event, it goes into a concurrent tracking loop. That is, future scroll wheel events are captured privately and processed on a background thread until the gesture, and any associated animation, is complete." A consecutive gesture "is considered a continuation of the current gesture and is therefore not hit tested." Overriding `-scrollWheel:` in the scroll view, the clip view or the document view opts out, unless the class returns `YES` from `isCompatibleWithResponsiveScrolling`, which the notes allow "if you only need to peek at the initial scroll wheel event". The notes name the replacements for a `scrollWheel:` override: "Register for bounds change notifications on the clip view" and "Register for the LiveScrollNotifications". A probe confirms the default: a plain `NSView`, `NSTableView`, `NSScrollView` and `NSClipView` report `YES`, a view that overrides `scrollWheel:` reports `NO`, and the same view with the class method reports `YES`. The reference window's own logging overrides turned its table and scroll view to `NO`. **(verified, Guide and Reference)**

**[F05] The cost of leaving responsive scrolling is the main thread.** Guide: while events are tracked on the background thread "the main thread is periodically requested to synchronize", and the content keeps moving over what was overdrawn even when the main thread is busy. Outside it, "each scroll wheel event is uniquely hit tested and then handled" on the main thread. Slak's rows are layers Core Animation moves, and `tugslim/READING.md` measured 1.4 ms a step to draw rows coming near, so slak can afford either; what it cannot afford is to drop events from a run AppKit's own tracking expects whole, which is what [F02] does. **(verified, Guide; the last clause is inference)**

**[F06] The live-scroll notifications bracket everything a user starts, glide and spring included.** Guide: they are posted for "scroll wheels, scroll gestures, scroller tracking or page up / down animation", on the main thread; "if the scroll is an animation (for example rubber banding), the 'DidEnd' notification is not sent until the animation completes"; under responsive scrolling consecutive gestures share one WillStart and DidEnd pair. SDK: "Not all user initiated scrolls are bracketed by a willStart/didEnd notification pair (legacy mice)." The self-driven pass showed the page animation's bracket: Page Down posted WillStartLiveScroll, thirteen clip moves each followed by DidLiveScroll, easing from 1.5 to 550 points. `NSScrollView` also posts WillStart and DidEnd LiveMagnify, only when `allowsMagnification` is set. **(verified, Guide, SDK and Reference)**

**[F07] Nothing in the SDK or the notes stops a glide, and nothing says a click does.** No public call ends a momentum run, and the 10.9 notes have no sentence on what interrupts one. The user's observation at native apps is the only evidence: a click does not stop a glide; a touch or the wheel does. **(the user's observation; not yet logged, see reading R4)**

**[F08] A key-down is tried three ways, in a fixed order.** Guide: first as a key equivalent, "going down the view hierarchy in the key window, sending each object a `performKeyEquivalent:` message until an object returns YES", then the menu bar; then as keyboard interface control; then `keyDown:` to the first responder, "from whence the key event travels up the responder chain until it is handled." **(verified, Guide)**

**[F09] `interpretKeyEvents:` turns a key into a named command, and an unanswered command climbs the chain.** Guide: `keyDown:` calls `interpretKeyEvents:`; a key bound in the key-binding dictionaries comes back as `doCommandBySelector:`, anything else as `insertText:`; "in most instances, the interpretKeyEvents: approach is preferable to the interpret-yourself approach." `NSResponder`'s `doCommandBySelector:` invokes the method if the view implements it and otherwise sends the command to the next responder, so "a view should only implement the action methods corresponding to the actions that it wants to handle." The system's table (`AppKit.framework/Resources/StandardKeyBinding.dict`, read on this machine) binds: Up `moveUp:`, Down `moveDown:`, Page Up `scrollPageUp:`, Page Down `scrollPageDown:`, Home `scrollToBeginningOfDocument:`, End `scrollToEndOfDocument:`, ⌘Up `moveToBeginningOfDocument:`, ⌘Down `moveToEndOfDocument:`, ⇧Up `moveUpAndModifySelection:`, Tab `insertTab:`, Shift-Tab `insertBacktab:`, ⌃Tab `selectNextKeyView:`, ⌃⇧Tab `selectPreviousKeyView:`, Return and Enter `insertNewline:`, Escape and ⌘. `cancelOperation:`. Space and letters are bound to nothing, so they arrive as `insertText:`. A user's own `DefaultKeyBinding.dict` changes these, which is the point of going through the table. **(verified, Guide and the file)**

**[F10] `NSTableView` does not use `interpretKeyEvents:`, and `NSWindow` turns the keys nobody took into commands.** Self-driven pass: no `interpretKeyEvents:` or `doCommandBySelector:` was ever called on the table, button or segmented control. The table answers the arrows, Home, End, Escape and letters inside its own `keyDown:`. A key no view took reaches `NSWindow`'s `keyDown:`, which asks `performKeyEquivalent:` down the view tree and then sends a command through `-[NSApplication sendAction:to:from:]` with a nil target, so it starts at the first responder: Page Down sent `pageDown:` and Page Up `pageUp:`, Tab `selectNextKeyView:`, Shift-Tab `selectPreviousKeyView:`, Space `performClick:`, the arrows `moveLeft:` and its siblings. Return, Escape and ⌘A sent nothing. Which classes implement what, by probe: `NSScrollView` has `pageUp:` and `pageDown:`; `NSTableView` has `scrollToBeginningOfDocument:`, `scrollToEndOfDocument:`, `selectAll:`, `deselectAll:`, `cancelOperation:`, `performClick:`; `NSButton` has `performClick:`; `NSSegmentedControl` has `moveLeft:`, `moveRight:`, `moveDown:`, `performClick:`, `selectNextKeyView:`, `selectPreviousKeyView:`; `NSWindow` has `selectNextKeyView:`, `selectPreviousKeyView:`, `cancelOperation:`. **(verified, Reference self-driven; ⌘-keys by hand are reading R9, since the pass cannot send a key through the application's key-equivalent step)**

**[F11] What a native list answers.** Self-driven pass, single selection, 600 rows in a 560-point view:

| Key | What the table did |
|---|---|
| Down with nothing selected | selected row 0 |
| Up, Down | moved the selection one row; the selection is the cursor |
| Up at the first row | nothing, no wrap |
| ⌥Down | selected the last row and scrolled to it |
| ⌘Down, ⇧Down | nothing |
| Home, End | scrolled to the top or the bottom at once; selection unchanged |
| Page Down, Page Up | not the table: `NSScrollView` scrolled 550 points, animated; selection unchanged |
| a letter | type-select: asked the delegate, selected the first row whose string begins with it |
| Space during type-select | taken into the search string |
| Return | nothing; passed to the window, which sent nothing |
| Escape | taken by the table, nothing visible |
| Left, Right | passed on as `moveLeft:`, `moveRight:`, unanswered |

**(verified, Reference self-driven; to be repeated by hand, reading R8)**

**[F12] A native list asks before it selects, and tells twice.** Self-driven pass, for each arrow: `selectionShouldChangeInTableView:`, then `tableView:shouldSelectRow:` for the proposed row, then `tableViewSelectionIsChanging:` with the old row still selected, then `tableViewSelectionDidChange:` with the new one, each notification also posted under its name. `NSTableView.h` says IsChanging "is only called when mouse events are changing the selection and not keyboard events"; the arrows sent it all the same. Type-select sent DidChange without IsChanging, after asking `shouldSelectRow:` for each row it considered. `tableView:selectionIndexesForProposedSelection:`, when implemented, replaces `shouldSelectRow:` (SDK). A click's order is not read: the table ignored every mouse event the pass made. **(verified for keys, Reference self-driven; clicks are reading R10)**

**[F13] A native control tells its owner through one door.** Self-driven pass: the button's and the segmented control's actions each went out as `-[NSApplication sendAction:to:from:]`, from inside `mouseDown:` before it returned, with the control as sender, even though each had a direct target. SDK: a nil target "routes the action message up the responder chain"; `sendActionOn:` chooses which events send it; `continuous` sends it while tracking. `NSCell` tracks a press in three calls, `startTrackingAt:inView:`, `continueTracking:at:inView:`, `stopTracking:at:inView:mouseIsUp:`, inside a loop that `mouseDown:` runs. A table has `action`, `doubleAction` and `clickedRow`. **(verified, SDK and Reference; the pass fired the button's action even when it dragged off before releasing, so press-drag-release is not readable from it: reading R11)**

**[F14] Either way of tracking a press is AppKit's.** Guide: `mouseDown:`, `mouseDragged:` and `mouseUp:` as three methods "is often a better design choice when writing an event-driven application", while in a tracking loop "the application's main thread is unable to process any other requests ... and timers might not fire as expected." A loop wants periodic events to keep scrolling when a held mouse is still. `clickCount` comes on the event: multiple clicks "arrive in a series of mouseDown: messages"; `NSEvent.doubleClickInterval` read 0.50 s here and "overrides will have no effect". **(verified, Guide and SDK)**

**[F15] The rest of the pointer, from the SDK.** A tracking area asks for entered-and-exited, moved, or `NSTrackingCursorUpdate`, which sends `cursorUpdate:`; `NSTrackingInVisibleRect` follows the visible rect; without `NSTrackingEnabledDuringMouseDrag` no `mouseEntered:` comes during a drag. `acceptsFirstMouse:` lets a view take the click that also brings its window forward, and the table, button and segmented control each returned `YES`. A right press reached `rightMouseDown:` and then `menuForEvent:` on the table. `showContextMenuForSelection:` (macOS 15) and `contextMenuKeyDown:` bring the keyboard to the same menu, placed by `selectionAnchorRect`. `pressureChangeWithEvent:` carries Force Touch as a `stage` and a `stageTransition`, shaped by a pressure behaviour. `mouseCancelled:` (macOS 26) says the system took a press away. `autoscroll:` scrolls a view's ancestors toward a dragged point. No AppKit header declares a drag threshold (searched by name). **(verified, SDK and Reference; Control-click, the drag threshold and `autoscroll:` in use are not read)**

**[F16] Which views Tab reaches is the user's setting, and arrival carries its direction.** On this machine `NSApp.isFullKeyboardAccessEnabled` is `NO` (`AppleKeyboardUIMode` 0), and the button and the segmented control return `NO` from `canBecomeKeyView` while returning `YES` from `acceptsFirstResponder`; the table returns `YES`. Guide: `canBecomeKeyView` "checks for other information ... such as whether the view is hidden and whether full keyboard access is on." Self-driven pass: Tab from the table called `selectKeyViewFollowingView:` and stayed on the table, the only key view; Tab from the segmented control reached the table, whose `becomeFirstResponder` read `keyViewSelectionDirection` as `NSSelectingNext`, where a direct `makeFirstResponder:` reads `NSDirectSelection`. **(verified, Reference self-driven; with the setting on, reading R9)**

**[F17] Commands that travel the chain are validated by the object that would take them.** `NSUserInterfaceValidation.h`: an item finds its validator with `targetForAction:to:from:` and sends it `validateUserInterfaceItem:`, which reads the item's `action` and `tag`. The self-driven pass saw the table asked to validate `selectAll:` for the Edit menu's item, and a menu's `selectAll:` reach the table through `sendAction:to:from:` with a nil target. **(verified, SDK and Reference)**

**[F18] The deck's own rules, which slak's components follow.** `tugdeck/styles/focus-ring.css`: the ring "shows on keyboard focus, never on a mouse click", on the one trigger the focus engine sets when it "moved the key view by keyboard"; the keyboard's marks go quiet "while the OS window is not foreground". `tugdeck/src/components/tugways/use-item-group-keyboard.ts`: Home and End move a list's cursor to its first and last item. `tugdeck/src/components/tugways/focus-manager.ts`: which controls Tab reaches is a deck setting of its own, `standard` or `accessibility`, with a per-control `accept` or `skip`, and it does not read macOS's. The user has confirmed slak keeps the ring rule. **(verified, code)**

---

## Decisions {#decisions}

**[B01] AppKit decides what an event means; a slak component decides what its meaning does.** Routing, key interpretation, the key-view loop, hit-testing to a view, click counting, scroll tracking and action dispatch are AppKit's, used as AppKit's own controls use them. What a list does on `moveDown:`, or a toggle on a release, is the Tug component's rule, and it follows the deck's component [F18]. Where the deck has no rule, the native answer recorded in [F11] to [F16] is the default. This is the line [B02] of the foundation draws for pixels, drawn for behaviour.

**[B02] The glide change is backed out, whole.** `slak_glide_scroll`, `slak_glide_press`, the `slak_glide` state and their tests are not carried, and `SlakView` stays compatible with responsive scrolling, as at `HEAD`. A click does not stop a glide natively [F07], so the change copies nothing; it also leaves responsive scrolling [F05] and drops events out of a run AppKit tracks [F04]. What stops a glide is the user's touch or wheel, which reaches AppKit's tracking without slak's help. The trace idea is kept and rebuilt as [B04]. The change was never committed, so the arc starts without it; the working tree's copy, and the "Revised" paragraph it added to `briefs/slak-foundation-brief.md`, are the user's to discard. Reading R4 is what would reverse this: a native log in which a mouse button's press ends a momentum run with no touch.

**[B03] Slak never reads a scroll event's deltas, and learns of scrolling from notifications.** `NSScrollView` owns the deltas, their precision, the device's direction, momentum and the stretch past an end [F03]. `SlakView`'s only `scrollWheel:` is the overlay's hand-down to the scroll view beneath it, untouched. `SlakView` observes the clip view's bounds, as now, and the scroll view's WillStart, Did and DidEnd LiveScroll [F06], which are the notes' own replacement for a `scrollWheel:` override [F04]. Magnification stays off.

**[B04] A native reference window and a matching slak trace are built first, and stay in the repository as study tools.** `tugslim/reference/`, built by `tugslim/scripts/build.sh` into `tugslim/build/tugslim-reference`, never linked into `libtugslim.a` and never in `Tug.app`: the table, button and segmented control of the scratch tool, logging every event at the window, every responder call, delegate call, notification and action, in order, to `--log <path>`. Using AppKit's widgets here does not touch the foundation's [B02], which rules slak surfaces; this is the instrument slak is read against. Because a `scrollWheel:` override changes what it measures [F04], the reference logs scroll events without one by default and takes `--legacy-scroll` to opt out and show every phase. `--script` keeps the self-driven pass. Slak writes the same line vocabulary to `SLAK_EVENT_TRACE=<path>`, replacing `SLAK_SCROLL_TRACE`, so one gesture done twice gives two logs that read side by side.

**[B05] Keys go through `interpretKeyEvents:`.** `SlakView`'s `keyDown:` passes the event to `interpretKeyEvents:` and nothing else [F09]. `doCommandBySelector:` offers the command to the surface; one the surface does not take goes to `super`, which sends it up the chain. `insertText:` offers the text. Native controls do not do this themselves [F10], but they are served by `NSWindow`'s private mapping, which a custom view cannot join; the binding table is the public door to the same commands, it honours the user's own bindings, and it is the path the text field will need. The mapping, each to one named command a surface can answer:

| Command | A slak surface |
|---|---|
| `insertTab:`, `insertBacktab:` | moves to its next or previous stop; at an end, `selectNextKeyView:` or `selectPreviousKeyView:` on the window |
| `selectNextKeyView:`, `selectPreviousKeyView:` (⌃Tab) | not implemented by `SlakView`, so the window takes it and the keyboard leaves the view |
| `moveUp:`, `moveDown:`, `moveLeft:`, `moveRight:` | moves a list's cursor, or a segmented control's segment |
| `moveToBeginningOfDocument:`, `moveToEndOfDocument:`, `scrollToBeginningOfDocument:`, `scrollToEndOfDocument:` | a list's cursor to its first or last row: the deck's Home and End [F18], not the table's scroll-only [F11] |
| `scrollPageUp:`, `scrollPageDown:`, `pageUp:`, `pageDown:` | the enclosing scroll view's own `pageUp:` and `pageDown:`, animated, selection unchanged, as native [F11] |
| `insertNewline:` | activates what holds the keyboard |
| `insertText:` of a space | activates what holds the keyboard, as `NSWindow` turns Space into `performClick:` [F10] |
| `cancelOperation:` | lets go of a press in progress; otherwise up the chain |

The scroll page's own Page Up and Page Down, which move the cursor a page today, change to the native answer.

**[B06] `performKeyEquivalent:` is not overridden.** ⌘-keys belong to the menu bar, which sends an action down the responder chain [F08], [F17]. A slak surface answers such an action as it answers a key's command, through one entry. `SlakView` will implement each standard action a surface can take as a named method and answer `validateUserInterfaceItem:` by asking the surface. The shape is settled here and built with the first command that needs it; the gallery has no menu bar, and no component yet takes `selectAll:` or `copy:`.

**[B07] The view is one key view; its stops are the deck's.** `SlakView` stays a single member of the window's key-view loop, entered with `keyViewSelectionDirection` saying which end and whether the keyboard brought it [F16], and left through the window. Inside, the stops and their `accept` or `skip` are the surface's, under the deck's keyboard-access mode [F18]; slak does not read macOS's Keyboard navigation setting, so Tab reaches a slak button on a machine where it skips a native one. That difference is the deck's and is kept. `canBecomeKeyView` is `YES` only while the surface has a stop.

**[B08] The ring follows the keyboard, and goes quiet with the window.** As now: a mark shows after the keyboard brought or moved focus and a press clears it [F18]. Added: every command that arrives through [B05] counts as the keyboard, and `SlakView` hides the marks when its window stops being key and restores them when it is key again, from the window's own notifications.

**[B09] A press is tracked by the three mouse methods, by one tracker.** `mouseDown:`, `mouseDragged:` and `mouseUp:` stay [F14]; no modal loop, so nothing stalls a timer or an animation during a press. The rule lives in `slak_input` as a press record: the target the press began on, whether the pointer is over it, the click count from the event, and the release, which activates only over the same target, as now. `clickCount` is AppKit's and is never recomputed. `mouseCancelled:` ends a press with no activation. `acceptsFirstMouse:` stays `YES`, as the native controls answer [F15].

**[B10] Hover is suspended while a list scrolls.** No pointer event arrives while content moves under a still pointer, so a hover mark would ride the wrong row. At WillStartLiveScroll the surface clears hover; at DidEndLiveScroll it hit-tests the pointer's place in the window again. A clip move outside a live scroll, a legacy wheel or a key's reveal [F06], hit-tests again at once. No row is redrawn for hover during a scroll. `NSTableView` has no hover to copy; this is slak's rule, written to cost nothing per frame.

**[B11] Controls tell their owners as AppKit's do.** A part of a surface carries a target and an action. Activation sends it through `-[NSApplication sendAction:to:from:]` [F13], so a nil target climbs the responder chain exactly as a native button's does, and the sender is an object that carries the part's stable id, its action and a tag, which is what validation reads [F17]. A list carries an action, a double action and a clicked row, and a delegate with the table's four moments in the table's order [F12]: selection should change, should select this row, selection is changing, selection did change. Is-changing is sent for keys as well as the pointer, as the table was seen to do, against its header.

**[B12] The shared work moves into one surface class.** Three layers, each with one job:

- `slak_input` (C, no window, unit-tested): the rules. Hit index, pointer state, the press record, focus stepping, cursor moves named by command, the selection sequence's order, the hover-suspension state.
- `SlakSurface` (Objective-C, new, in `tugslim/slak/`): one surface's parts, stops, pointer and keyboard state, built once from what `live.m` and `scroll.m` each hand-roll today [F01]. It implements `SlakViewInput`, applies the rules, and holds the targets, actions and list delegates of [B11].
- `SlakView`: AppKit's machinery and nothing else. Event intake, `interpretKeyEvents:`, the key-view loop, the tracking area, the scroll and window notifications, the trace.

The gallery pages become users of `SlakSurface`, which is what proves it.

**[B13] What this piece puts off, and where each goes.**

| Put off | Until | Why |
|---|---|---|
| Type-to-select | the first list with real names | `insertText:` already arrives [B05]; the search string and its timeout are a feature, not plumbing |
| Multiple selection, ⇧ and ⌘ with arrows and clicks | the components the Workspaces card needs | the six primitives' lists select one row |
| `validateUserInterfaceItem:` and action methods built | the first chain command | shape settled in [B06] |
| `menuForEvent:`, Control-click, `showContextMenuForSelection:` | the menus piece | there is no `NSMenu` on a slak surface; the door will be `menuForEvent:` returning nil after telling the surface |
| `cursorUpdate:` | the text field | no primitive wants a cursor other than the arrow |
| The drag threshold and `autoscroll:` | drag to reorder | no public value for the threshold [F15]; it is read there |
| Pressure and Force Touch | a component that uses it | none does |
| Magnify, swipe tracking | not planned | no slak surface zooms or pages |

---

## Readings {#readings}

What only a hand can show. Each is done once in the reference window and once in slak (`tugslim-gallery --backend slak`, the live page or `--page scroll`), each writing its log, and the two logs are compared. R1 to R6 use the reference's `--legacy-scroll` for the phases and its default for the notifications. "Should show" is the prediction; a different log is a finding, and the decision it touches is named.

| | Gesture | The native log should show | Touches |
|---|---|---|---|
| R1 | Two fingers, scroll slowly, lift with no flick | `phase` began, changed…, ended; no momentum events; WillStartLiveScroll before the first clip move, DidEndLiveScroll after the last | [B03] |
| R2 | Flick and let it stop | after `phase` ended, `momentumPhase` began, changed… with shrinking deltas, ended; DidEndLiveScroll only after momentum ended | [B03], [B10] |
| R3 | Flick, then rest two fingers on the trackpad without moving | the momentum run ends at the touch; whether a MayBegin and a Cancelled follow is the reading | [B02] |
| R4 | Flick on the trackpad, then press a button of a separate mouse | a `leftMouseDown` in the middle of momentum changed events, which go on to their own end | [B02], reversed if they stop |
| R5 | Flick, then turn a mouse wheel one notch | a scroll event with both phases none and `precise=0`; whether the glide ends is the reading | [B02] |
| R6 | Flick into the end of the list | clip positions past the end, then back; DidEndLiveScroll after the spring settles | [B03] |
| R7 | Flick with the pointer resting on a row (slak only) | hover gone at WillStart, back on the row under the pointer at DidEnd, no row drawn for hover between | [B10] |
| R8 | In the table: Up, Down, Page Down, End, Home, ⌥Down, a letter, Space, Return, Escape | each line of [F11], now from a real keyboard in an active app | [B05] |
| R9 | Tab, Shift-Tab, ⌃Tab and ⌘A; then again with Keyboard navigation on in System Settings | off: Tab stays on the table; on: Tab reaches the button and the segmented control, Space sends each action, and the arrows move the segmented control, with the reading being whether each arrow sends the action. ⌘A reaches `selectAll:` through the menu | [B05], [B06], [B07] |
| R10 | Click a row; click it again; double-click it | should-change, should-select, is-changing, did-change, then the action, between `mouseDown:` entering and returning; nothing but the action on the second click; action then double action on the double-click | [B11] |
| R11 | Press the button, drag off, release; press, drag off, drag back, release | no action the first time, one the second, sent at the release | [B09] |
| R12 | Press the first segment, drag to the third, release | one action at the release; which segment is selected is the reading | [B09] |
| R13 | Right-click a row; Control-click a row | `menuForEvent:` both times; the event type on the second is the reading | [B13] |
| R14 | With another app in front, click the button once | the action, from the click that brings the window forward | [B09] |

Slak's log for R1 to R6 will differ in one known way: under responsive scrolling it sees a gesture's first scroll event only [F04], so the comparison there is the notifications and the clip positions.

---

## Open Questions {#open-questions}

- **Does a native glide survive a mouse button's press?** [B02] rests on the user's observation [F07]. R4 logs it. It does not block the arc: the decision is made, and R4 either confirms it or reverses it with a log in hand.
- **Does slak's hover rule feel right at the end of a glide?** [B10] brings hover back when the scroll ends. Whether that reads as late on a long glide is a feel question for the gallery, and the answer may be to bring it back when momentum begins to crawl, which no notification marks.

---

## Non-goals {#non-goals}

- **Stopping a glide on a click.** Built, found to copy nothing, and backed out [B02].
- **Leaving responsive scrolling to watch scroll events.** Rejected: the notifications say what slak needs [B03], and the events are AppKit's to track [F04].
- **A modal tracking loop in `mouseDown:`.** Considered, as `NSCell` does it [F13]; rejected for the three methods [B09], [F14].
- **Reading raw key characters anywhere in slak.** Replaced by commands [B05]. A surface never sees an `NSEvent` for a key.
- **Following macOS's Keyboard navigation setting.** The stops are the deck's [B07].
- **Any AppKit widget on a slak surface.** The reference window is a study tool beside slak, not a surface [B04].
- **The text field, menus, drags, type-select, multiple selection.** Each is a later piece [B13].
- **VoiceOver.** Still deferred, as in the foundation brief.
- **Anything in `Tug.app`.** Gallery only, as the foundation's [B08] rules.

---

## Exit {#exit}

**An arc**, `slak-events`. It comes before the text field in the run `briefs/slak-foundation-brief.md` lists under Exit. A sketch of its steps, in order:

1. The reference window and the trace [B04]: `tugslim/reference/` from the scratch tool, built by `build.sh`, with `--log`, `--legacy-scroll` and `--script`; `SLAK_EVENT_TRACE` in `SlakView` in the same vocabulary. The native half of every reading can be taken from here on.
2. Keys as commands [B05], [B07], [B08]: `interpretKeyEvents:`, `doCommandBySelector:`, `insertText:`; the command rules in `slak_input` with unit tests; the window-key quieting of the marks.
3. `SlakSurface` [B12]: the parts, stops and state lifted out of the two gallery pages, with the press record [B09] and `mouseCancelled:`.
4. Telling the owner [B11]: target and action through `sendAction:to:from:`, the list's action, double action and delegate, tested without a window by a recording delegate that checks the order.
5. Scrolling [B03], [B10]: the live-scroll notifications, hover suspension, Page Up and Page Down through the scroll view.
6. The gallery pages on `SlakSurface`, showing an action and a selection change as they are sent, and `tugslim/READING.md` gaining a section that records the readings as taken.

The arc ends at the user's readings R1 to R14, native beside slak. A reading that differs from its prediction is written into this brief with the decision it changes.
