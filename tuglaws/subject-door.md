# The Subject Door

*The second vocabulary a debug `Tug.app` answers on its test-harness socket, for a client that films Tug rather than tests it. What the door is and is not, the rule that picks the vocabulary, every verb's request and answer, the one coordinate space, the launch contract, and the instance rule. Read this before writing a client that drives Tug for a recording, before changing a verb in `tugapp/Sources/TestHarness/SubjectDoor*.swift`, and before naming a branch.*

*Cross-references: [app-test-harness.md](app-test-harness.md) for the socket and the instance machinery the door rides; [`briefs/filming-direction-brief.md`](../briefs/filming-direction-brief.md) for why the protocol exists.*

---

## What the door is

The app-test harness drives a debug `Tug.app` over a Unix-domain socket named by `TUGAPP_TEST_SOCKET`, one NDJSON request a line and one answer a line ([app-test-harness.md](app-test-harness.md)). The door is a second vocabulary on that same socket: a small, versioned protocol for a client such as a filming tool, which needs to stage Tug, find things on screen, act on them, and know when the window has settled, and which must not break whenever a test helper changes.

- **Debug only.** The door is compiled under `#if DEBUG` with the rest of `TestHarness/`. A release build has no socket and no door.
- **One client.** The listener accepts exactly one connection and stops listening; that client's EOF quits the app. A client never probes the socket with a connection it then closes.
- **Its own protocol number.** `SubjectDoor.protocolVersion` (now `1`) is separate from the test surface's `TestHarnessConnection.surfaceVersion`. A protocol verb's request or answer shape changes only with this number, and only this number; the test surface may move whenever a test needs it to, and when it does the door's composition moves with it so the door's own wire shape does not.
- **Not a test surface.** A subject connection cannot reach `captureWindow`, `stopTugcast` or any other test verb, and the test suite never sees a protocol verb.

The pure half — anchor and condition grammar, the coordinate flip, script composition, the isolation check, the `settled` reduction, the `act` mapping — is `tugapp/Sources/TestHarness/SubjectDoor.swift`, unit-tested in `tugapp/TugTests/SubjectDoorTests.swift`. The half that reaches the window and the web views is `tugapp/Sources/TestHarness/SubjectDoorConnection.swift`, built over the harness's own handlers so a subject verb and the test verb beneath it share one implementation.

## The first request picks the vocabulary

A connection's vocabulary is undecided until its first request. If that request's `method` is `hello`, the connection is a **subject** connection for its whole life; anything else makes it a **test** connection for its whole life (`TestHarnessConnection.dispatchLine`). The harness's first request is always `version`, so it is untouched.

On a subject connection, a name that is not a protocol verb answers `NotImplemented` with the message `not a subject-protocol verb: <method>`. On a test connection, a later `hello` answers the ordinary `Unknown method: hello`.

## The wire

Requests are `{"id": <int>, "method": "<verb>", …fields}`. Answers are `{"id", "ok": true, "value": …}` or `{"id", "ok": false, "error": {"name", "message"}}`. The error names below are the contract; messages are for people. An `id` must be an integer: a fraction, a string or a boolean cannot be answered by its own id, so it is refused `ProtocolError` with `"id": null`. Answers are written from several queues, one whole line at a time, never interleaved.

Every field named `timeoutMs`, on any verb, is read one way (`SubjectDoor.timeoutMs`): absent is the verb's default; a number past 600000 (ten minutes) is held to it; a boolean, a string, a negative number or one that is not finite is `ProtocolError`. A request never traps the app by asking for an absurd wait.

### Every wait has a horizon

The door waits on web pages, and a wedged page's `evaluateJavaScript` never calls back. So no verb waits on one without a deadline [L33]: each single evaluation (`locate`, a `tug.` surface call, `hello`'s surface check, `tug.seedDeck`'s arrival poll) answers `EvalError`, "the page did not answer within 10 s", when its page is silent for `SubjectDoor.evaluationDeadlineMs`; a poll (`wait`, `tug.waitForCondition`, `tug.driveSession`'s settle) ends at its own deadline, and with `EvalError` if a page has still not answered 10 s past it; and `tug.seedLedger` ends its `tugcast` after 60 s with `TimeoutError`. A poll evaluates at least once, even with no time left, and reads its deadline only after a falsy answer, so a condition already true is never reported as timed out. A poll that names a card reads that card's page afresh on every poll, so a body made or remade during the wait is the one asked.

## Core verbs

| Verb | Request fields | Answer `value` | Errors |
|---|---|---|---|
| `hello` | none | see [hello](#hello) | `IsolationError`, `NotReady` |
| `window.get` | none | see [window.get](#windowget) | `WindowError` |
| `window.setContentSize` | `width`, `height` (points, numbers) | `{width, height}` granted | `ProtocolError` |
| `locate` | `anchor` (see [Anchors](#anchors-and-window-points)) | `{x, y, width, height}` in window points | `AnchorError`, `NoSuchBody`, `EvalError` |
| `act` | `kind` and its fields (see [act](#act)) | `{deliveredAt, uptimeMs, …}` | `ProtocolError`, `PointOutOfContentError`, `NoSuchMenuItem`, native-event errors |
| `wait` | `condition` (see [wait](#wait)), `timeoutMs` (default 5000) | `{held: bool}` | `ConditionError`, `EvalError`, `ProtocolError` |
| `quit` | none | `null`; the app then exits and its instance is reclaimed | — |

Until `hello` has found the launch isolated, every verb but `hello` answers `IsolationError`, `quit` included: a client that skipped `hello`, or carried on past its refusal, reaches nothing. Such a client ends the app by closing the socket.

### hello

```json
{"protocol": 1, "name": "Tug", "bundleId": "dev.tugapp.app.apptest", "version": "<CFBundleShortVersionString>",
 "pid": 12345, "capabilities": ["background", "clip"],
 "verbs": ["hello", "window.get", "window.setContentSize", "locate", "act", "wait", "quit",
           "tug.evalJS", "tug.waitForCondition", "tug.dispatchControlAction", "tug.setPageZoom",
           "tug.spawnSessionNew", "tug.ingestSessionMetadata", "tug.driveSession", "tug.seedLedger",
           "tug.seedDeckState", "tug.seedSessionState", "tug.seedDeck"]}
```

`hello` first runs the [isolation check](#the-instance-rule) and answers `IsolationError`, naming every variable that failed, when the launch is not isolated. It then waits up to 20 s for the shell page's `window.__tug` and answers `NotReady` past that, so a client never has to know Tug's readiness signal. Last, it lists only the `tug.` verbs whose `window.__tug` methods are functions on the live page (`SubjectDoor.tugVerbSurfaceNeeds`), and whose other page functions are there too (`SubjectDoor.tugVerbPageNeeds`: `tug.seedDeck` reads `window.tugdeck.diag.getDeckState`): a renamed test-surface method shows as a missing verb at `hello`, logged as `tughost.subject-door.verb-missing`, rather than as a failure in the middle of a shoot.

`capabilities` holds `background` when native events are delivered to the process rather than the screen (`TUGAPP_NATIVE_EVENT_MODE=pid`), so the app need not be frontmost, and `clip` when `TUGAPP_CLIP_MODE=1`.

### window.get

```json
{"contentSize": {"width": 1440, "height": 900},
 "contentRect": {"x": 0, "y": 28, "width": 1440, "height": 900},
 "frame": {"x": 100, "y": 60, "width": 1440, "height": 928},
 "scale": 2, "windowNumber": 4711, "windowNumbers": [4711]}
```

`contentRect` is the content view in window points. `frame` is the window frame in global screen points with a top-left origin on the primary display, the space `CGWindowList` and ScreenCaptureKit use. `scale` is the backing scale factor. `windowNumbers` is every visible window of the app, the main window first.

## Anchors and window points

There is one coordinate space: **window points**, with the origin at the window frame's top-left corner, y growing down, and the title bar included. ScreenCaptureKit records the whole window, title bar and all, so a rect `locate` answers and a recorded frame of the window share one space. The window is not full-size-content, so the content view starts below the title bar, and `contentRect.y` is that offset.

An anchor is `css:<selector>`, measured in the shell page, or `card:<id> css:<selector>`, measured in that card's body view; the selector is the rest of the string, verbatim. The door runs `document.querySelector` and `getBoundingClientRect()` in the chosen view and carries each corner to the window: `view.convert(_:to: nil)` into AppKit's window base (y up), then `y = frame.height − y_base`. `card:` with no body is `NoSuchBody`; a selector that matches nothing, or any other shape, is `AnchorError`. `locate("css:body")` equals `contentRect`.

Viewport CSS pixels are taken as view points, which holds at page zoom 1, the zoom a shoot runs at.

### act

| `kind` | Fields | Delivered as |
|---|---|---|
| `key` | `key`, `modifiers?` (`cmd`, `shift`, `alt`, `ctrl`) | `nativeKey`: a US character or a named key such as `Escape` |
| `type` | `text` | `nativeType`, ASCII only |
| `click` | `x`, `y` (window points), `button?`, `clickCount?` | `nativeClick` through the shell view |
| `drag` | `from {x,y}`, `to {x,y}` (window points), `steps?`, `stepDelayMs?` | `nativeDrag` through the shell view |
| `menu` | `identifier` | `performMenuItem`; the answer adds `title`, `enabled`, `performed` |

Every `act` answers when it was delivered, on two clocks: `deliveredAt` in epoch milliseconds for logs, and `uptimeMs` (`systemUptime × 1000`), the host clock ScreenCaptureKit stamps frames with. Both are read once the act is done: after its last event was posted (a key's up, a drag's last step), or for `menu` after the item's action ran. So they mark the act's end, not its start, and a long `type` or a drag with `stepDelayMs` has run its whole length by then. Neither is when the page handled the event: WebKit dispatches it on its own run loop afterwards. A recording that wants the moment the first event went out reads the client's own send time. Numeric fields refuse booleans: `x`, `y`, a point's `x` and `y`, `clickCount`, `steps` and `stepDelayMs` are numbers, the last three whole ones. Mouse acts go through the shell view: the event is rebuilt at a window location and routed by hit-testing, so a point over a card's body reaches the body. A point outside the content (the title bar) is `PointOutOfContentError`; an unknown menu identifier is `NoSuchMenuItem`; an unknown `kind` or a missing field is `ProtocolError`.

### wait

- `settled` holds when the shell answers `!window.__tug.isGestureScopePending()` and every card's body is at rest (`SubjectDoor.bodiesPainted` over `MainWindow.bodies.snapshot()`): every card the deck places visible and unfolded has a body row, and every visible body has painted, runs no beats (`beatsPlanId` null), is not in the hand, is not part way through a fade (its presented opacity is 0 or 1) and is presented at its frame. A card whose body is not made yet, or one still moving or fading in, holds the window. It deliberately does not read `document.fonts.status`: lazily fetched unicode-range faces keep it `loading` for seconds after the deck has drawn. A client that needs a particular face waits on it with `js:` and `document.fonts.check(…)`.
- `js:<expression>` holds when the expression is truthy in the shell page. An expression that evaluates to `undefined`, such as a flag the page has not set yet, reads as `null` and keeps the wait going.
- `card:<id> js:<expression>` holds when it is truthy in that card's body view.

Each is polled every 16 ms. Reaching the deadline answers `{held: false}`, not an error; a thrown page error is `EvalError`; a malformed condition is `ConditionError`.

## Tug's verbs

The `tug.` verbs stage Tug. Each is one `window.__tug` call, wrapped as the harness's `callSurface` wraps it (throwing when `window.__tug` is absent, mapping `undefined` to `null`), with every value spliced in as a JSON literal. "The page holding the card" is the card's body view unless it has none or its body has failed, else the shell — the harness's `pageOf` rule.

| Verb | Request fields | Runs in | Does | Answer `value` |
|---|---|---|---|---|
| `tug.evalJS` | `script`, `card?`, `timeoutMs?` (5000) | the card's body, else the shell | evaluates the script | its result |
| `tug.waitForCondition` | `script`, `card?`, `timeoutMs?` (2000), `pollMs?` (16) | as above | polls until truthy | the truthy result |
| `tug.dispatchControlAction` | `action`, `payload?` | shell | `__tug.dispatchControlAction(action[, payload])` | `null` |
| `tug.setPageZoom` | `zoom` | the window | sets the page zoom | the factor taken |
| `tug.spawnSessionNew` | `card`, `tugSessionId`, `projectDir` | shell | `__tug.spawnSessionNew(card, {tugSessionId, projectDir})` | `null` |
| `tug.ingestSessionMetadata` | `card`, `payload` | page holding the card | `__tug.ingestSessionMetadata(card, payload)` | `null` |
| `tug.driveSession` | `card`, `actions` (non-empty array), `timeoutMs?` (5000) | page holding the card | each action through `__tug.driveSession`, then polls `__tug.sessionSettled(card)` | `null`; `TimeoutError` if it never settles |
| `tug.seedLedger` | `spec` (a ledger seed spec object) | the app process | runs the bundle's `tugcast --seed-ledger <file>` with the app's environment | `null`; `SeedLedgerError` with stderr on a non-zero exit |
| `tug.seedDeckState` | `state`, `cardStates?`, `focusCardId?` | shell | `__tug.seedDeckState({state, cardStates, focusCardId})` | `null` |
| `tug.seedSessionState` | `card`, `sessionId`, `fields` | page holding the card | `__tug.seedSessionRow(sessionId, JSON.stringify(fields))` | bool |
| `tug.seedDeck` | `theme`, `deck` (with a `cards` array), `cardStates?`, `focusCardId?` | shell | see below | `{cards, theme}` |

A missing or mistyped field is `ProtocolError`; a thrown page error is `EvalError`. `tug.evalJS` and `tug.waitForCondition` with a `card` that has no body view answer `NoSuchBody`, "no body for card '<id>'", before evaluating anything: they never fall back to the shell. (The verbs that run in "the page holding the card" do fall back, by the `pageOf` rule above.) `tug.waitForCondition` reads the card's body afresh on each poll and keeps waiting while it has none.

### tug.seedDeck

A shoot stages its deck after launch, never with a pre-launch file: in test mode the deck boots empty and `seedDeckState` is its only source of state, and the theme is a control action. `tug.seedDeck` does both and waits:

1. In the shell, `__tug.seedDeckState({state: deck, cardStates, focusCardId})`. The deck goes first so the theme is recorded on the workspace that holds it.
2. In the shell, `__tug.dispatchControlAction("set-theme", {theme})`.
3. Every 16 ms, until the shell's `window.tugdeck.diag.getDeckState().cards.length` reaches the number of cards asked for and the host's published on-screen theme (`AppDelegate.menuState.activeTheme`) is the theme. `localStorage`'s `td-theme` is not a signal: it is never written for the theme already on screen, and a fresh instance already shows `ironclad`.
4. Wait `settled`, read at least once even when the arrival used the whole deadline.
5. Answer `{cards, theme}`. All of this runs under one 15 s deadline; past it the answer is `TimeoutError`, naming which half did not arrive.

## The launch contract

A client launches the app-test bundle (`dev.tugapp.app.apptest`, built by `just app-test-build`) with nothing but environment variables:

```text
/usr/bin/open -n -g [-W] \
  --env TUGAPP_TEST_SOCKET=<$TMPDIR>/tug-shoot-<uuid>.sock \
  --env TUG_INSTANCE_ID=apptest-shoot-<uuid> \
  --env TUGAPP_NATIVE_EVENT_MODE=pid \
  --env TUGAPP_HARNESS_VISIBLE=1 \
  --env TUGAPP_CLIP_MODE=1 \
  [--env TUG_DATA_DIR=<root>] \
  --env TUG_CHANGES_DB=<data>/changes.db \
  --env TUG_PROMPT_HISTORY_DB=<data>/prompt_history.db \
  --env TUG_SESSIONS_DB=<data>/sessions.db \
  --env TUG_SESSION_INDEX_DB=<data>/session_index.db \
  --env TUG_SEMANTIC_DB=<data>/semantic.db \
  --env TUG_REPORT_GAPS_DB=<data>/report_gaps.db \
  <app-test bundle> --args -ApplePersistenceIgnoreState YES
```

`<data>` is the shoot's instance directory, `<Tug>/instances/apptest-shoot-<uuid>`, where `<Tug>` is the data root: `<root>/Tug` when the launch sets `TUG_DATA_DIR=<root>`, and `~/Library/Application Support/Tug` when it does not. A non-empty `TUG_DATA_DIR` moves the whole root, exactly as `tugcore::instance::base_data_dir` does for every Tug process: the app (`InstanceConfig.baseDataDir`), its tugcast, and any `tugtool` run with the same variable all put the instance, the tugbank, the logs, and each project's arc log, arcs and cycles (`<Tug>/projects/`) under it. So a shoot that stages real arcs runs its setup's `tugtool arc create` with the same `TUG_DATA_DIR`, and the app shows those arcs; nothing of the shoot touches the user's own data root.

| Variable | Why |
|---|---|
| `TUGAPP_TEST_SOCKET` | Opens the debug socket at this path. Its parent directory must be owned by the user: `$TMPDIR`, never `/tmp`, which the listener's checks refuse. The app honours `TUG_INSTANCE_ID` only beside it. |
| `TUG_INSTANCE_ID` | The shoot's own instance, under the `apptest-` prefix so every guard, sweep and self-reclaim already covers it. |
| `TUGAPP_NATIVE_EVENT_MODE=pid` | Delivers keys and mouse events to the process, so the app never needs to be frontmost; `hello` reports it as `background`. |
| `TUGAPP_HARNESS_VISIBLE=1` | Puts the window on screen, where it can be recorded. |
| `TUGAPP_CLIP_MODE=1` | The clip presentation a recording wants; `hello` reports it as `clip`. |
| `TUG_DATA_DIR` | Optional. Moves the whole data root to `<it>/Tug`, for a shoot that must not read or write the user's projects' arc logs. The app honours it only beside `TUGAPP_TEST_SOCKET`, as it does `TUG_INSTANCE_ID`, and passes tugcast exactly the root it resolved. |
| The six `TUG_*_DB` variables | Point every machine-global ledger inside the instance's data directory, so a shoot's throwaway sessions, prompts and changes never land in the user's real ledgers. `hello` refuses a launch that does not set all six, measured against the instance directory under the data root the launch resolves: with `TUG_DATA_DIR` set, ledgers left under `~/Library/Application Support` are refused. |
| `-ApplePersistenceIgnoreState YES` | Keeps a crash's "reopen windows?" modal from blocking the launch. |

Then retry `connect()` until one succeeds. That connection is the shoot's: send `hello` first on it and keep it open for the whole shoot. End with `quit`.

## The instance rule

A shoot runs as its own app-test instance and leaves nothing behind.

- `hello` answers `IsolationError` unless the instance id begins `apptest-shoot-` and each of the six ledger variables names a path inside the instance's data directory, under `TUG_DATA_DIR` when the launch sets it. Both sides are compared with every symlink resolved, so `/tmp/…` and `/private/tmp/…` are one place and a link inside the directory that points out of it is outside. Nothing can be staged by a client that skipped them: every other verb answers `IsolationError` until `hello` has passed.
- `quit` sets `TestHarnessBridge.reclaimAtTerminate` and runs the harness's graceful quit; `applicationWillTerminate` then reclaims the data directory, wherever the data root put it, as it already does when the harness's runner vanishes. A test's graceful quit keeps the directory because a continuity test may relaunch on the same id; a shoot never does. The reclaim goes through `TestHarnessBridge.reclaimOwnAppTestInstance`, which refuses any directory without the `apptest-` prefix.
- **The slug `shoot` is reserved.** The app-test recipe prefixes instance ids with the worktree's slug (`apptest-<wtslug>-<uuid>`, `tests/app-test/scripts/app-test.sh`) and reclaims every instance under that prefix, and an arc's worktree is named for its branch, so a run on a branch slugged `shoot` would mint, and its sweeps would reclaim, `apptest-shoot-*` ids — the namespace a live shoot owns. So the slug algorithm (`tugrust/scripts/branch-slug.sh` and `BranchSlug.compute`, held equal by `tests/build-info/test-slug-parity.sh`) gives a slug that is `shoot` or starts `shoot-` a `branch-` in front: a branch named `shoot` is slugged `branch-shoot`.
- **An app-test run spares a shoot.** A shoot launches the same app-test bundle outside the app-test gate, so the recipe's backstop for apps that hung before registering kills each process running its bundle by pid, and passes over one whose launch environment names an `apptest-shoot-` instance.

## What changes the protocol number

Any change to a protocol verb's request fields, answer shape, error names or meaning — including a `tug.` verb, whose wire shape is the door's even though it is built over a test-surface call — bumps `SubjectDoor.protocolVersion`, with a line in its history comment and in this document. Adding a verb a client may ignore is also a bump, since `hello`'s `verbs` is part of the answer. Refusing a request the protocol never admitted is not: an `id` that is not an integer, a `timeoutMs` that is not a wait, a verb sent before `hello` passed, a boolean where a number belongs. Those were always outside version 1, and answering them by name rather than by accident changes nothing a conforming client sends. A change to the test surface beneath a `tug.` verb is not: the door's composition absorbs it, and `hello`'s live check is what catches a rename the door has not absorbed.

## The reference client

`tests/subject-door/smoke.py` is the reference client: standard-library Python with nothing of Tug's, launching the bundle exactly as the contract above states and driving every verb. It launches three times: once under the user's data root, once under a scratch `TUG_DATA_DIR`, where it cuts an arc with the `tugtool` `$TUGTOOL` names (the checkout's debug build by default), writes a start into that root's arc log, and checks that the app's tugcast reads it and that `quit` reclaims the instance under that root, and once un-isolated, checking that `hello` and every verb after it answer `IsolationError` and that closing the socket ends the app. Every call it makes waits a bounded time for its answer. `just subject-door-smoke` runs it behind the app-test gate (`tugtool host gate run --name apptest`), since it launches the same bundle the app-tests do, and records it to the test ledger as the `subject-door` suite. It is not part of `just ci`; run it after `just app-test-build` whenever the door changes.
