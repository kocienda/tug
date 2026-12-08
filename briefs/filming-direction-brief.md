# Liven drives and records apps: the direction

**Purpose:** Liven should drive an app and record its window through one established API, first for Tug and then for any app, and every overture in `vids` should be made that way. This brief holds what the six pieces of that work share.

---

## Purpose {#purpose}

The user asked for a project that "brings together the work we now do in the `/u/src/vids` and `/u/src/liven` projects to drive the Tug app to capture screenshots and videos", generalized "so that the Liven projects (and its app and command line tool) can drive Tug more formally, through a well-established API", then extended "so that Liven can drive *any* app". When it is done, "all the *overture* generation we do in the vids project" uses it.

Today none of this is a facility. It is a test harness borrowed for video.

The words used throughout:

| Word | Meaning |
|---|---|
| filming | the facility: driving an app and recording it |
| subject | the app being driven |
| shoot | one run: a subject staged, driven on a timeline, and recorded |
| anchor | a named rectangle of the subject's window, measured during a shoot |
| shoot bundle | what a shoot leaves: the pictures and `shoot.json` |

"Stage" and "take" are avoided on purpose. A stage is already a step of an arc and a workspace's view in Tug and the editing surface in `Liven.app`, and `liven take` is an existing command.

---

## Evidence {#evidence}

**[F01] Liven captures nothing and drives nothing.** A search of its Swift, shell and project sources for ScreenCaptureKit, `CGWindowList`, `AVCaptureSession`, `CGEvent`, `AXUIElement`, `NSAppleScript`, `osascript`, `screencapture` and any Tug endpoint finds none in code. Its one contact with a recorded app is `Bindings` (`Sources/LivenKit/Canvas.swift:6-33` in the Liven checkout): `cells`, `crops`, a `source` frame pattern and `point`, read from a `<movie>.bind.json`. **(verified)**

**[F02] A `vids` driver is a Bun test run by Tug's app-test runner.** `Shot.record` (`Sources/ComposeKit/Shot.swift:128-139` in `vids`) runs `just app-test <vids>/drivers/vd-<shot>.test.ts` with the Tug checkout as its working directory, after linking `drivers/tug` to Tug's `tests/app-test`. Drivers import `./tug/_harness` and `./tug/site-clips/_site-clips`. There are 27 shots and 19 overtures. **(verified)**

**[F03] Tug photographs itself, with limits.** `captureBurst` (`tugapp/Sources/HostFrameMeter.swift:232`) repeats `captureOwnWindowImage` (`tugapp/Sources/MainWindow.swift:3504-3514`), which calls `CGWindowListCreateImage` through `dlsym` because the call is deprecated. A burst is capped at 30 s (`maxDurationMs = 30_000`), so several Shorts are cut from two bursts. The picture lacks the window's rounded corners and shadow, which `vids` redraws (`Sources/ComposeKit/Short.swift:17-18`). **(verified)**

**[F04] The only full door into Tug is debug-only.** Every file under `tugapp/Sources/TestHarness/` is inside `#if DEBUG`. The door is a unix socket named by `TUGAPP_TEST_SOCKET`, carrying one JSON object a line, `{id, method, …}` in and `{id, ok, value|error}` out, for one client (`TestHarnessListener.swift:168-205`), at surface version `3.3.0`. A release Tug has `/api/tell` and `/api/eval` behind `diag/eval`, with no input and no pixels, and no AppleScript dictionary, URL scheme, XPC service or App Intents. **(verified)**

**[F05] ScreenCaptureKit records a background Tug window from another process at a steady rate.** In the `stage-capture` spike (`spikes/stage-capture/notes.md` in the Liven checkout, run 2026-12-08 on macOS 27.0.1), one stream recorded the whole 330 s `short-time` driver run: 9,674 frames, every one complete, 29.3 a second in every 30 s stretch, median gap 34 ms, p95 37 ms, worst 48 ms. Tug's own burst of the same take gave 861 frames in 28.4 s, median gap 33 ms. Corners and shadow were in the picture, with alpha around them. **(verified)**

**[F06] Three things the recorder must handle.** In the same spike: a window resized mid-stream was scaled down to fit the buffer the stream began with; asking for 30 frames a second gave 29.3; and one stream, in the first of three runs, stopped after 4 s with error -3815, two seconds after the window first appeared, and never did so again. **(verified; the cause of the stop is unknown)**

**[F07] A grant is charged to the responsible process, not the binary.** The same signed spike binary, executed from a Tug session's shell, was charged to `dev.tugapp.app` and held Tug's Screen Recording and Accessibility grants. Opened by LaunchServices it was its own responsible process and held neither. After the user granted it Screen Recording, it recorded under its own identity with the numbers in [F05]. **(verified)**

**[F08] An app LaunchServices has no record of cannot be granted.** The spike's request made from `/tmp` never reached System Settings; `tccd` logged `kLSApplicationNotFoundErr` for its bundle id. Installed in `~/Applications` and registered, the same binary was listed and granted. **(verified)**

**[F09] The system asks again about screen capture on a schedule.** `ScreenCaptureApprovals.plist` holds a policy for each app: 30 days for 13 of the 17 apps on this Mac and 90 days for 4. This was read from the record; no prompt was witnessed.

**[F10] Apple Events are refused under the hardened runtime without an entitlement.** `tccd` logged that `kTCCServiceAppleEvents` "requires entitlement com.apple.security.automation.apple-events but it is missing" for the spike. **(verified)**

**[F11] Liven has no permissions posture.** It has no entitlements file and no usage-description keys. Its project sets `ENABLE_APP_SANDBOX = NO` and `ENABLE_HARDENED_RUNTIME = NO`, and its `build` script signs inside out with a Developer ID identity. It is not notarized. **(verified)**

**[F12] An overture's match cut needs only measured rectangles and the frames.** `vids` flattens the rects a driver wrote to `shot.json` under `notes`, converts each to frame pixels and to captured pixels, and writes `<slug>-overture.bind.json` (`Sources/ComposeKit/Short.swift:169-204` and `:609-646` in `vids`). **(verified)**

**[F13] The Tug site's clips are filmed by the same harness path.** About 35 `sc-*.test.ts` drivers under `tests/app-test/site-clips/` record clips for the site through `_site-clips.ts` and `captureBurst`, and ordinary tests use `captureBurst` and `captureWindow` as well (`at0817-stage-cut-judge.test.ts`, `at0863-stale-card-cut-picture.test.ts`, the `readings/` files and others). **(verified)**

---

## Decisions {#decisions}

**[B01] Liven is the conductor, behind one contract with two adapters.** A shoot is run by Liven against a subject. A subject that implements the subject protocol is driven by the cooperative adapter; any other app is driven by the system adapter, through Accessibility and synthesized events. The shoot file, the verbs and the shoot bundle are the same for both, which is what makes this a Liven feature and not a Liven-and-Tug one.

**[B02] Liven records every subject with ScreenCaptureKit, Tug included.** One path, no 30 s cap, real corners and shadow, and no dependence on a deprecated call ([F03], [F05]). The cost, accepted by the user, is that a shoot of Tug needs a Screen Recording grant where today it needs none.

**[B03] A release Tug gets no subject door.** The door stays inside `#if DEBUG`, keeping the rule that none of the harness ships. A release Tug is drivable as any other app is, through the system adapter.

**[B04] Staging is built into Liven, and a program is the escape hatch.** The verbs, the conductor and both adapters live in Liven. A shoot file alone stages a simple shoot of any app: launch, size the window, wait, then acts at beat times. Staging that needs loops and measurement is a setup program the shoot names, in any language, issuing the same verbs over Liven's shoot socket. A staging language inside Liven was rejected as a far larger project.

**[B05] `vids` is a caller like any other.** `vid` runs a shoot through Liven and reads the shoot bundle. It never talks to Tug's socket, imports Tug's harness, or runs Tug's test runner.

**[B06] One agent process holds the grants.** The recorder and the system adapter run in one signed process launched by LaunchServices, inside `Liven.app`, so the grant is Liven's whoever asked for the shoot ([F07], [F08]). The `liven` command and `vid` are its clients.

**[B07] The subject protocol, version 1, keeps the harness's framing.** One JSON object a line over a unix socket, `{id, method, …}` in and `{id, ok, value|error}` out, under the harness's socket-path contract: an owner-only parent directory, mode 0600, one client. The core verbs:

| Verb | Asks | Answers |
|---|---|---|
| `hello` | nothing | `protocol` (the number 1), the app's name, bundle id and version, its `capabilities`, and its own `verbs` |
| `window.get` | nothing | the window's content size and frame in points, its scale, and its window numbers |
| `window.setContentSize` | a width and height | the size granted |
| `locate` | an anchor, a string the subject defines | its rect in window points, top-left origin |
| `act` | a kind (`key`, `type`, `click`, `drag`, `menu`) and its arguments | when it was delivered |
| `wait` | a condition the subject defines, or `settled`, and a timeout | whether it held |
| `quit` | nothing | nothing; the subject exits |

A subject's own verbs are named `<app>.<verb>` and listed in `hello`. Capabilities are words: `background` (drivable without being frontmost) and `clip` (deterministic timing). The normative text of the protocol belongs in Liven's documentation, since other apps will implement it with no Tug in sight; this table is its first statement.

**[B08] The conductor launches its own instance of the subject.** It never attaches to an app the user is using unless the user names that app. This carries the standing rule that nothing synthesizes input into the user's live Tug.

**[B09] The shoot bundle is the whole hand-over.** A shoot leaves frames or a movie and `shoot.json`: the anchors' rects, the scale, the window size, the marks, each frame's time, the acts as delivered, and any notes a setup program attached. LivenKit reads an overture's bindings straight from it ([F12]).

**[B10] No Apple Events.** Menus and controls are reached through Accessibility. Apple Events would add a usage key, an entitlement and a prompt per target ([F10]).

**[B11] Capture is filtered to the subject, never the display.** Other windows and notifications cannot appear in a shoot.

---

## Open Questions {#open-questions}

- **Does a window wholly covered by others keep delivering frames?** The spike's subject was in the background, but whether anything covered it was not measured. The agent's brief settles it.
- **Why did one stream stop?** [F06]. Unknown; the recorder restarts and logs, and the question stays open until it recurs.
- **Do the Tug site's clips move to shoots too?** [F13]. The user asked for the overtures in `vids`; the site's clips were not discussed. They keep working on the harness as it is, so nothing here depends on the answer, but it decides whether Tug ever stops photographing itself for video.

---

## Non-goals {#non-goals}

- **A staging language inside Liven.** Rejected in [B04].
- **A subject door in release Tug.** Rejected in [B03].
- **The Mac App Store, or the sandbox.** Accessibility control of another app is not available to a sandboxed app.
- **The system's content-sharing picker.** It needs a person's click for each capture, so it cannot serve an unattended shoot.
- **Recording the user's own input.** Nothing here needs Input Monitoring.
- **Attaching to an app in use.** [B08].

---

## Exit {#exit}

The briefs written from it, in the order their arcs are meant to run:

1. `briefs/subject-door-brief.md` (Tug): the debug-only subject door.
2. `briefs/liven-shoot-brief.md` (Liven): the shoot module, the shoot file and the shoot bundle.
3. `briefs/liven-shoot-agent-brief.md` (Liven): the agent, the recorder and the grants.
4. `briefs/shoots-brief.md` (`vids`): every driver and overture moved to shoots.
5. `briefs/video-drivers-retire-brief.md` (Tug): the eleven `vids` drivers removed from the harness.
6. `briefs/liven-system-subject-brief.md` (Liven): the system adapter, for any app.

Pieces 1 and 2 touch different checkouts and meet at [B07]. Piece 6 needs piece 3 and nothing of pieces 4 and 5.
