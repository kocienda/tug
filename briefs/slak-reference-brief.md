<!-- tug-brief: dd05a98f -->
# Slak reference: a native window to read AppKit from, and the readings taken at it

**Purpose:** Slak's first piece guessed at what AppKit does and guessed wrong once already. Before slak's input and lifecycle are rebuilt, this brief settles the instrument that records what native AppKit really does, the matching record slak writes of itself, and the list of things only a hand at a trackpad, a mouse and a keyboard can show.

---

## Purpose {#purpose}

`briefs/slak-events-brief.md` settles how slak takes part in AppKit's input, its state and its life in a window. Much of its evidence came from a scratch tool driving itself, and that evidence is weak exactly where the subtle parts are. The user's instruction for the whole piece is to "*dig in*" and "figure out all the details and nuance to help `slak` make views and components that act as the best-possible AppKit citizen, with the most excellent event handling, gestures, delegates, notifications, lifecycle events, and more."

The scroll episode is why the instrument comes first. A change was written on the assumption that a click stops a glide. The user then found that "in native apps a click does not stop a glide either; a touch or the wheel does", and concluded: "getting all of this event handling right is subtle." A decision that rests on a prediction is the same mistake waiting to happen again. So the readings are taken first, with the events brief revised from them, and only then is slak changed.

This is a gate the user holds: the readings are done by the user's hand, and the events arc opens after them.

---

## Evidence {#evidence}

Findings shared with the events brief are cited as `events [F..]` and not repeated.

**[F01] A scratch reference tool exists and works.** `/tmp/slak-ref/ref.m`, 284 lines, built for the events brief on macOS 27.0.1: a real `NSTableView` of 600 rows in an `NSScrollView`, an `NSButton` and an `NSSegmentedControl`, each subclassed only to log, with a self-driven pass that sends key and mouse events made in the process. It is outside the repository and will not survive a restart. **(verified, the file read)**

**[F02] The self-driven pass cannot show what a real device or an active app changes.** From the events brief's own markings: the table ignored every mouse event the pass made (events [F12]); the pass fired the button's action even when it dragged off before releasing (events [F13]); it cannot send a key through the application's key-equivalent step (events [F10]); and no event made in the process reaches AppKit's gesture tracking (`briefs/slak-foundation-brief.md`, first open question). **(verified, read from both briefs)**

**[F03] A window kept off screen in an app that is not active never becomes key, never reports occlusion, and is never asked to draw.** A scratch lifecycle probe (`/tmp/slak-life/life.m`, macOS 27.0.1): `makeKeyWindow` on such a window posted no `NSWindowDidBecomeKeyNotification` and `isKeyWindow` stayed `NO`; no `NSWindowDidChangeOcclusionStateNotification` was posted across order-front, order-out and close; and `updateLayer` was never called on a view that returns `YES` from `wantsUpdateLayer`, though `needsDisplay` was set. Everything that depends on key, main, active or visible state can only be read in a real window. **(verified, probe)**

**[F04] The same probe shows the order of a view's arrival, which needs no hand.** Adding a view to a window's content view calls, in order: `viewWillMoveToSuperview:`, `viewDidMoveToSuperview` (the view's `window` is still nil), `viewWillMoveToWindow:`, `viewDidMoveToWindow`, `viewDidChangeBackingProperties`, `layout`, `updateTrackingAreas`. A resize calls `setFrameSize:`, then `layout`, then `updateTrackingAreas`. Closing the window calls `viewWillMoveToWindow:` with nil before the superview calls. **(verified, probe; events [F19] carries the full list)**

**[F05] Logging a scroll changes it.** Overriding `scrollWheel:` in the scroll view, the clip view or the document view takes the view out of responsive scrolling unless the class answers `YES` to `isCompatibleWithResponsiveScrolling`, and the scratch tool's own logging overrides turned its table and scroll view to `NO` (events [F04]). `NSEvent.h` declares `+addLocalMonitorForEventsMatchingMask:handler:`, which sees events before they are dispatched and needs no override. Whether a monitor, or `-[NSApplication sendEvent:]`, sees the events of a gesture AppKit is tracking on its background thread is not known. **(verified, SDK and the scratch tool; the last sentence is reading R0)**

**[F06] Slak has a partial record of itself, uncommitted.** The working tree's `tugslim/slak/SlakView.m` writes scroll phases, presses and two live-scroll notifications to the file named by `SLAK_SCROLL_TRACE`, as part of the glide change the events brief backs out ([B02] there). Its two block observers are never removed. At `HEAD` there is no trace at all. **(verified, `git diff`)**

**[F07] Slim's six primitives, and their native counterparts.** `tugslim/core/components/`: badge, chip, list row, push button, segmented control, switch. AppKit has `NSTableView` for a list of rows, `NSButton` for the push button, `NSSegmentedControl`, and `NSSwitch`. A badge takes no input, and a chip has no native counterpart. **(verified, the directory read; `NSSwitch.h` is in the SDK)**

**[F08] The build already has a place for this.** `tugslim/scripts/build.sh` builds `libtugslim.a` from `core/`, `metal/`, `slak/` and `appkit/`, then `tugslim-gallery` and `tugslim-tests` into `tugslim/build/`, under `-Wall -Wextra -Werror`. `just slim-build` runs it and `just slim-gallery` passes arguments through. **(verified, read)**

---

## Decisions {#decisions}

**[B01] The reference window is a study tool in the repository, and never part of slak.** `tugslim/reference/`, built by `tugslim/scripts/build.sh` into `tugslim/build/tugslim-reference`, never linked into `libtugslim.a` and never in `Tug.app`. It uses AppKit's widgets, which the foundation's [B02] forbids on a slak surface; this is not a surface, it is what slak is read against. It starts from the scratch tool [F01], which is lost otherwise.

**[B02] It holds one native control for each slim primitive that takes input, and one plain view.** A 600-row `NSTableView` in an `NSScrollView`, an `NSButton`, an `NSSegmentedControl` and an `NSSwitch` [F07], in a key-view loop, plus a bare `NSView` that logs hover through three tracking areas, one for each of `NSTrackingActiveInKeyWindow`, `NSTrackingActiveInActiveApp` and `NSTrackingActiveAlways`. `--multi` gives the table multiple selection; the default is single. The window has a menu bar with an Edit menu, so ⌘A and its validation take the real path.

**[B03] Every fact is one line, in one vocabulary, in the order it happened.** `--log <path>` writes lines of the form `<ms since launch> <kind> <who> <what> <fields>`. The kinds:

| Kind | What it records |
|---|---|
| `event` | an event as the application dispatches it: type, phases, deltas, `clickCount`, `isARepeat`, modifiers, key code |
| `call` | a responder or view method entered or returned, on which view: `mouseDown:`, `keyDown:`, `doCommandBySelector:`, `becomeFirstResponder`, `menuForEvent:`, `layout`, `viewDidMoveToWindow` and the rest |
| `delegate` | a delegate method, with its arguments and what was returned |
| `note` | a notification, with its object |
| `action` | an action sent: selector, sender, target, and whether it went through `sendAction:to:from:` |
| `state` | a change of first responder, key window, main window, app active, occlusion, backing scale, selection or control value |

A line names a view by a short fixed name (`table`, `button`, `segments`, `switch`, `hover`), never by a pointer, so two logs can be compared by `diff`.

**[B04] The reference does not override `scrollWheel:` unless asked.** By default it logs scrolling through an event monitor, the clip view's bounds and the live-scroll notifications, so what it measures is a responsive scroll [F05]. `--legacy-scroll` adds the overrides and so shows every phase on the main thread. Reading R0 says how much the default can see, and each scrolling reading names the mode it uses.

**[B05] Slak writes the same vocabulary about itself.** `SLAK_EVENT_TRACE=<path>` makes `SlakView` write `event`, `call`, `note` and `state` lines in the form of [B03], naming parts by their stable ids. It replaces `SLAK_SCROLL_TRACE` [F06] and adds nothing to slak's behaviour: with the variable unset, no line of it runs. The trace is slak as it is at `HEAD`, without the glide change, so the first comparison is a baseline of today's gaps. Its observers are removed when the view leaves its window.

**[B06] The lifecycle is logged on both sides.** Both tools log the view's arrival and departure [F04], `layout`, the live-resize pair, hide and unhide, the backing change, the window's key, main, occlusion, miniaturize and resize notifications, the app's active and hidden notifications, `NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification` and `NSPreferredScrollerStyleDidChangeNotification`. Slak also logs each bitmap it draws and each it drops, and each call of `prepareContentInRect:` with its rect, which says whether AppKit asks a layer-hosting document view to draw ahead (reading R26).

**[B07] A reading is one command, and leaves two logs.** `just slim-reading <Rn>` opens the reference window with the gesture to make shown in its title, writes `tugslim/build/readings/<Rn>-native.log` when the window closes, then opens the slak gallery page that reading names and writes `<Rn>-slak.log`. `tugslim/build/` is untracked; the logs are working material. What a reading showed is written into `tugslim/READING.md` under *AppKit beside slak*, a few lines from each log quoted, and that section is the lasting record.

**[B08] The self-driven pass stays, as a check that the tool works.** `--script` runs the scratch tool's pass and exits. `just test-slim` runs it once and asserts that each kind of line of [B03] appears and that the keys of events [F11] are answered as that finding records, so the instrument cannot rot unnoticed. It asserts nothing a real device changes [F02].

**[B09] The readings come before the events arc, and the events brief is revised from them.** Each reading names the decisions of `briefs/slak-events-brief.md` it touches. After the readings, each such decision is rewritten in that brief as a fact with the log quoted, or reversed, in the same sitting, and the events arc opens on the revised brief. A reading the user cannot take (R24 needs a second display or a change of display scaling) is marked not taken, and its decision keeps its prediction and says so.

---

## Readings {#readings}

Each is done once in the reference window and once in slak. "Should show" is a prediction; a different log is a finding. R1 to R14 are the events brief's own and keep their numbers. The decisions named are that brief's.

**Scrolling.** R1 to R6 are taken twice natively, in the default mode and with `--legacy-scroll`.

| | Gesture | The native log should show | Touches |
|---|---|---|---|
| R0 | Any two-finger scroll, default mode | whether the monitor sees every scroll event of the gesture or only its first; this decides how far the default mode can be trusted | [B04] here |
| R1 | Two fingers, scroll slowly, lift with no flick | `phase` began, changed…, ended; no momentum events; WillStartLiveScroll before the first clip move, DidEndLiveScroll after the last | [B03] |
| R2 | Flick and let it stop | after `phase` ended, `momentumPhase` began, changed… with shrinking deltas, ended; DidEndLiveScroll only after momentum ended | [B03], [B10] |
| R3 | Flick, then rest two fingers on the trackpad without moving | the momentum run ends at the touch; whether a MayBegin and a Cancelled follow is the reading | [B02] |
| R4 | Flick on the trackpad, then press a button of a separate mouse | a `leftMouseDown` in the middle of momentum changed events, which go on to their own end | [B02], reversed if they stop |
| R5 | Turn a mouse wheel several notches alone; then flick on the trackpad and turn it one notch | wheel events with both phases none and `precise=0`; no live-scroll bracket for the wheel alone; whether the notch ends the glide is the reading | [B02], [B10] |
| R6 | Flick into the end of the list | clip positions past the end, then back; DidEndLiveScroll after the spring settles | [B03] |
| R7 | Flick with the pointer resting on a row (slak only) | hover gone at WillStart, back on the row under the pointer at DidEnd, no row drawn for hover between | [B10] |
| R26 | Scroll slowly, stop, wait two seconds, scroll again (slak only) | whether `prepareContentInRect:` is called on `SlakView`, and with what rects while moving and while idle | [B03] |

**Keys.**

| | Gesture | The native log should show | Touches |
|---|---|---|---|
| R8 | In the table: Up, Down, Page Down, End, Home, ⌥Down, a letter, Space, Return, Escape | each line of events [F11], from a real keyboard in an active app | [B05] |
| R9 | Tab, Shift-Tab, ⌃Tab and ⌘A; then again with Keyboard navigation on in System Settings | off: Tab stays on the table; on: Tab reaches the button, the segmented control and the switch, Space sends each action, and the arrows move the segmented control, the reading being whether each arrow sends the action. ⌘A reaches `selectAll:` through the menu, after a `validateUserInterfaceItem:` | [B05], [B06], [B07] |
| R18 | Hold Down in the table for two seconds; hold Space on the button; hold Return on the button | `keyDown` events with `isARepeat` after 0.5 s, about 30 a second; the selection moves on each; how many actions a held Space or Return sends is the reading | [B05] |
| R19 | With Keyboard navigation on: Space on the button, slowly, down and then up; the same on the switch | whether the action is sent at the key's press or its release, and whether the button shows its pressed look between | [B05], [B09] |

**The pointer.**

| | Gesture | The native log should show | Touches |
|---|---|---|---|
| R10 | Click a row; click it again; double-click it | should-change, should-select, is-changing, did-change, then the action, between `mouseDown:` entering and returning; nothing but the action on the second click; action then double action on the double-click | [B11] |
| R11 | Press the button, drag off, release; press, drag off, drag back, release | no action the first time, one the second, sent at the release | [B09] |
| R12 | Press the first segment, drag to the third, release | one action at the release; which segment is selected is the reading | [B09] |
| R13 | Right-click a row; Control-click a row; right-click the button | `menuForEvent:` on the row both times, the event type on the second being the reading; whether the button is asked at all | [B13] |
| R14 | With another app in front, click the button once; then the same on a table row | the action, and the row's selection, from the click that brings the window forward | [B09] |
| R17 | Move the pointer over the hover view with the window key; with another window of the app key; with another app in front | which of the three tracking areas reports entered and exited in each case | [B10] |
| R22 | Press the button and hold; press Escape; release. Then press and hold, switch apps with ⌘Tab, release | whether Escape lets the press go; whether a `mouseUp:`, a `mouseCancelled:` or nothing ends the press when the app changes | [B09] |
| R23 | Double-click the button; triple-click it; double-click a segment | one action for each click, with `clickCount` 1, 2, 3 | [B09], [B11] |

**State and lifecycle.**

| | Gesture | The native log should show | Touches |
|---|---|---|---|
| R15 | Open the window and touch nothing; then again with Keyboard navigation on | which view becomes first responder, the `keyViewSelectionDirection` it reads, and whether a focus ring shows before any key is pressed | [B07], [B08] |
| R16 | Select a row, click another window of the app, click back; then click another app, click back | the order of resign-key, resign-main and resign-active and of their returns; the first responder kept throughout; the row drawn not emphasized while away | [B14] |
| R20 | Drag the window's corner for two seconds | `viewWillStartLiveResize`, a `setFrameSize:` and a `layout` for each step, `viewDidEndLiveResize`; how many steps a second | [B16] |
| R21 | Miniaturize and restore; hide the app and show it; cover the window wholly with another and uncover it | the occlusion notification each time, and whether any draw is asked for while not visible | [B15] |
| R24 | Drag the window to a display of another scale, or change the display's scaling in System Settings | `NSWindowDidChangeBackingPropertiesNotification`, then `viewDidChangeBackingProperties`, then a draw at the new scale | [B16] |
| R25 | Turn on Reduce motion in System Settings with the window open | `NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification`, and the property changed when it arrives | [B17] |

Slak's log for R1 to R6 will differ in one known way: under responsive scrolling it sees a gesture's first scroll event only, so the comparison there is the notifications and the clip positions.

---

## Open Questions {#open-questions}

- **Can anything outside a `scrollWheel:` override see a responsive gesture's events?** [B04] assumes an event monitor sees at least the first. R0 answers it. If the monitor sees only the first, the default mode records notifications and clip positions and `--legacy-scroll` is the only record of the phases, which the brief already allows for.

---

## Non-goals {#non-goals}

- **Any change to how slak behaves.** This arc adds a record of slak and nothing else [B05]. The glide change is not carried into it; the events brief backs it out.
- **Any AppKit widget on a slak surface.** The reference window is beside slak, never in it [B01].
- **A tool that judges the logs.** Considered: a comparer that passes or fails a reading. Rejected: the point of a reading is to find what was not predicted, which a pass rule written beforehand cannot see. The logs are compared by eye and by `diff`.
- **Driving the user's machine.** No synthesized event is sent to a window the user is using. The self-driven pass runs off screen in an app that is not active [B08].
- **Readings of the text field, menus or drags.** Each later piece reads its own controls, by adding to this tool.
- **Anything in `Tug.app`.**

---

## Exit {#exit}

**An arc**, `slak-reference`. A sketch of its steps, in order:

1. `tugslim/reference/` from the scratch tool [F01], built by `build.sh` [B01]: the table, button, segmented control, switch and hover view [B02], the line vocabulary and `--log` [B03], the two scroll modes [B04], `--multi`, and the menu bar.
2. The lifecycle and state lines on the native side [B06].
3. `SLAK_EVENT_TRACE` in `SlakView` in the same vocabulary, with the lifecycle lines, the draw and drop lines and `prepareContentInRect:` [B05], [B06].
4. `--script` and its check in `just test-slim` [B08].
5. `just slim-reading <Rn>` with the gesture in the window's title and the two logs [B07], and the empty *AppKit beside slak* section in `tugslim/READING.md` with one row for each reading.

The arc ends at the user's readings, R0 to R26. After them `briefs/slak-events-brief.md` is revised from the logs [B09], and its arc opens.
