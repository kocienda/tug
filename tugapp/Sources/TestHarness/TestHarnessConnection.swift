#if DEBUG
import AppKit
import ApplicationServices
import Foundation
import WebKit

// MARK: - TestHarnessConnection
//
// Per-connection NDJSON handler for the in-app test harness. Reads one
// JSON request per line, dispatches by `method`, writes one response
// per line. Single-client model — the listener only ever hands us one
// connection at a time.
//
// Dispatch table (in-app bridge RPC):
//   - `version` — respond `{ id, ok: true, value: "1.0.0" }`
//   - `evalJS` — forward to `WKWebView.evaluateJavaScript`; hard
//     server-side timeout (default 5000ms). Script throws serialize
//     to `{ ok: false, error: { name: "EvalError", message, stack? } }`.
//   - `waitForCondition` — server-side poll loop calling
//     `evaluateJavaScript` at `pollMs ?? 16` intervals until truthy
//     or `timeoutMs ?? 2000` elapsed.
//
// A connection whose first request is `hello` speaks the subject
// vocabulary instead, for its whole life (`SubjectDoorConnection.swift`,
// `tuglaws/subject-door.md`).
//
// `webView` is injected by the bridge at construction time; we call
// `evaluateJavaScript` on the main thread (WebKit contract).

final class TestHarnessConnection {
    /// Surface version reported by the `version` RPC. Must match
    /// `SURFACE_VERSION` in `tugdeck/src/test-surface.ts`.
    ///
    /// `1.1.0` (2026-04-24): adds native-gesture and
    /// keyboard verbs to the dispatch table (`nativeClick`,
    /// `nativeDoubleClick`, `nativeRightClick`, `nativeDrag`,
    /// `nativeMouseDown`, `nativeMouseUp`, `nativeKey`, `nativeType`,
    /// `holdModifier`), the accessibility preflight verb
    /// (`checkAccessibilityPermission`), and the Swift-side
    /// introspection verb (`getElementScreenBounds`). The additive
    /// `__tug.*` introspection group lives on the JS side and does
    /// not widen the RPC surface (see `tugdeck/src/test-surface.ts`).
    /// Existing `version` / `evalJS` / `waitForCondition` verbs are
    /// unchanged. Major version still `1`, so harnesses built against
    /// `1.0.0` continue to handshake cleanly against `1.1.0` (minor
    /// version is additive).
    ///
    /// `1.2.0` (harness extensions): adds the four
    /// app-lifecycle simulation verbs (`simulateAppResign`,
    /// `simulateAppBecomeActive`, `simulateAppHide`,
    /// `simulateAppUnhide`). Each invokes the matching `NSApp`
    /// primitive on main and waits up to 1000ms for the
    /// corresponding `NSApplication.did...Notification` to fire;
    /// timeout surfaces as `AppLifecycleTimeoutError`. Additive;
    /// major stays `1`.
    ///
    /// `1.3.0` (harness extensions): adds the harness-owned
    /// tugcode subprocess lifecycle verbs (`startTugcode` /
    /// `stopTugcode`). Later versions extend `startTugcode`'s payload with the
    /// `--stub-transcript=<fd>` branch and add transcript-seeding
    /// verbs. Additive; major stays `1`.
    ///
    /// `1.4.0` (harness extensions): `startTugcode`'s
    /// payload gains an optional `transcript` field carrying the
    /// stub-replay document. When present (and `mode == "stub"`),
    /// the Swift handler writes it to a temp file under $TMPDIR
    /// and passes `--stub-transcript=<path>` to tugcode, which
    /// routes through its deterministic replay engine. The plan's
    /// originally-separate `seedTugcodeTranscript` /
    /// `seedTugcodeError` verbs are folded into `startTugcode`'s
    /// opts. Additive;
    /// major stays `1`.
    ///
    /// `1.5.0`: adds the
    /// `quitGracefully` verb. Schedules `NSApp.terminate(nil)` on
    /// main, which fires the full `applicationShouldTerminate`
    /// path including `window.tugdeck.saveState()`. Distinct from
    /// `simulateApp*` verbs in that the connection is expected to
    /// be torn down by `applicationShouldTerminate`'s completion
    /// handler — the response is written before terminate runs;
    /// callers await `subprocess.exited` for the real signal.
    /// Additive; major stays `1`.
    ///
    /// `1.6.0`: adds native-menu introspection verbs
    /// (`menuSnapshot`, `menuItemState`). Both walk `NSApp.mainMenu`
    /// on main and report each item's *validated* enabled state
    /// (resolved through `NSMenuItemValidation`, as AppKit does at
    /// open / key-equivalent time). Additive; major stays `1`.
    ///
    /// `1.7.0`: menu snapshot nodes gain `state` (the raw
    /// `NSControl.StateValue` — 1 = checked), captured AFTER the
    /// validation sweep so validators that refresh radio checkmarks
    /// (the permission-mode submenu) are reflected. Additive; major
    /// stays `1`.
    ///
    /// `1.9.0`: adds `stopTugcast` / `startTugcast` — one deliberate
    /// tugcast outage, held open for as long as the test wants. The
    /// app, its window and the loaded page all survive it, so what a
    /// test observes across the window is the deck's own reconnect
    /// healing. Additive; major stays `1`.
    ///
    /// `1.10.0`: adds `setWindowContentSize` — the harness window sized
    /// to a content size of the test's choosing, clamped to the screen
    /// the window is on. A fixture whose members have tall floors (two
    /// session cards standing split in one slot) does not fit the
    /// default 80%-of-screen window at all, and the drag under test
    /// cannot move until it does. Additive; major stays `1`.
    ///
    /// `1.11.0`: adds `setPageZoom` — the web view's page zoom set for
    /// this launch alone, never persisted. A fixture whose floors need more
    /// CSS height than the screen's window can give (two session cards
    /// split in one slot, on a laptop display) zooms out to fit rather
    /// than reading a seam that cannot move. Gestures still land: native
    /// events map through `CoordMapping`, which scales by the zoom.
    /// Additive; major stays `1`.
    ///
    /// `1.12.0`: `setPageZoom` is View › Zoom itself — a transform on the
    /// deck root sized to the window ÷ the factor, with `pageZoom` held at
    /// 1.0 — and responds once the deck has painted the factor.
    /// `CoordMapping` no longer scales: a viewport coord is a view point at
    /// every factor. The RPC's shape is unchanged; major stays `1`.
    ///
    /// `1.13.0`: adds `hostFrames` — the host's display-link meter, armed for
    /// a window and read back, optionally sampling a named container's
    /// presentation layer — and the DEBUG `spikeBody` verb, a child page in
    /// its own WKWebView beneath the deck, for the display-rate spike.
    /// Additive; major stays `1`.
    ///
    /// `1.14.0`: the view verbs (`evalJS`, `waitForCondition`,
    /// `getElementScreenBounds`, `screenshot` and the native verbs) take an
    /// optional `card`, which runs them in that card's body view instead of
    /// the shell; a card with no body is `NoSuchBody`. Adds `bodies`, the
    /// host's list of body views. `captureWindow` stays the composite of
    /// every view. Additive; major stays `1`.
    ///
    /// `1.15.0`: adds `performMenuItem` — the real `NSMenuItem` found by its
    /// identifier, validated the way AppKit validates it at open, and its
    /// action sent through `NSApp.sendAction` to the responder chain, so a
    /// menu test exercises validation, the action and `sendControl` rather
    /// than dispatching the control itself. Additive; major stays `1`.
    ///
    /// `1.16.0`: adds `captureBurst` — the composited window captured every
    /// `intervalMs` for `durationMs`, cropped to a content rect and written
    /// as PNGs, armed and read back like `hostFrames` — so a reveal or a
    /// departure is read on every frame rather than on the one frame a
    /// `captureWindow` happens to land on. `bodies` rows carry `painted`.
    /// Additive; major stays `1`.
    ///
    /// `1.17.0`: adds `nativeFileDrag` — a file dragged into the window from
    /// a source window of its own through a real `NSDraggingSession`, so
    /// AppKit's destination search decides where it enters. Additive; major
    /// stays `1`.
    ///
    /// `1.18.0`: adds `accessibilityOrder` — the web views the window's
    /// accessibility tree reaches, in the order it reaches them, each named
    /// `shell`, `overlay`, or by its body's card. Additive; major stays `1`.
    ///
    /// `1.19.0`: adds `simulateMemoryPressure` — the body controller is told
    /// a memory-pressure level as the dispatch source would tell it, so a
    /// row can drive eviction without real pressure. Additive; major stays
    /// `1`.
    ///
    /// `1.20.0`: adds `beepReport` — the no-responder beeps the test-mode
    /// tripwire caught since the last read, each with its origin, the last
    /// harness verb, and a trimmed stack — and `windowState`, the harness
    /// window's key status, the app's active status, and the first
    /// responder's class. Additive; major stays `1`.
    ///
    /// `1.21.0`: adds `stallBodyReadies` — the next `count` bodies' readies
    /// are ignored, so a row can fail a body made mid-run. Additive; major
    /// stays `1`.
    ///
    /// `1.22.0`: `windowState` adds the user's frontmost app and keyboard
    /// input source, each as read before `run()` and as read now, so a
    /// test can pin that a background launch moved neither; and adds
    /// `sessionTapProbe` — pid mode only — which posts a Shift to the
    /// session event tap and reports whether this app received it, which
    /// is how a run proves its real key window never pulled the user's
    /// keyboard. Additive; major stays `1`.
    ///
    /// `1.23.0`: adds `handOvers` — the body controller's last hand-overs
    /// of a departing view to faces it draws from the arriving cards'
    /// stand-ins, oldest first: what each planned, how long the shell's
    /// snapshot took to answer, how it ended, and the title-band ink beneath
    /// each face — and the faces standing now. Additive; major stays `1`.
    ///
    /// `1.24.0`: adds `bodyLayers` — every body's host layers sampled on
    /// each host display-link frame for a window: state, painted, covered,
    /// hidden, presented opacity, faced and shown, per card, each row
    /// stamped with the wall clock the burst's frames carry. Additive;
    /// major stays `1`.
    ///
    /// `2.0.0`: REMOVES `stallBodyReadies`. A body's ready was ignored on the
    /// harness's word, a fault the product cannot have; a row now fails a
    /// body by holding a real page to a shortened ready deadline, through
    /// the shell's `__tug.bodyDelays`. A removal is breaking, hence the major.
    ///
    /// `2.1.0`: `captureBurst` adds `{op: "mark", name}` — the index of the
    /// next frame captured, stamped under a name and answered by `read` as
    /// `marks` — an `outDir` on `arm`, under which the host writes the frames
    /// and a `reading.json` into that directory, and a 30 s cap. Additive;
    /// major stays `2`.
    ///
    /// `2.2.0`: adds `stages` — the host's stages: which is shown, each one's
    /// cards with the picture each shows (`live`, `lastFrame`, `skeleton`)
    /// and whether its skeleton's wave runs, and the last 16 cuts with each
    /// arriving card's picture at the cut. Additive; major stays `2`.
    ///
    /// `3.0.0`: REMOVES `handOvers`. The host's stages took the switch, so
    /// there are no faces, hand-overs, reveal sets or switch holds to
    /// report; `stages` answers what a switch shows, and carries the park
    /// covers (`parkCovers`) `handOvers` used to. `bodyLayers` rows drop
    /// `faced` and `held`. A removal is breaking, hence the major.
    ///
    /// `3.1.0`: adds the keyboard-layout verbs — `nativeKeyCode` (a key by
    /// its `KeyboardEvent.code`, also an inner verb of `holdModifier`),
    /// `setKeyboardType`, `inputSources`, and `selectInputSource`, which
    /// refuses with `LabOnlyError` unless the app runs with `TUG_LAB=1` and
    /// whose first replaced source is selected again at `close()`.
    /// Additive; major stays `3`.
    ///
    /// `3.2.0`: adds `menuKeyProbe` (`op`: `arm` / `take` / `disarm`) — while
    /// armed, every menu item is enabled and its action is recorded instead
    /// of performed, so a test learns which item a key equivalent reaches.
    /// Disarmed, with validation restored, at `close()`.
    /// Additive; major stays `3`.
    ///
    /// `3.3.0`: `windowState` adds `isMiniaturized`; adds
    /// `miniaturizeWindow`, which sends the harness window to the Dock and
    /// answers once it is there, and `awaitMiniaturized` (`value`,
    /// `timeoutMs`), which answers the window's state once it equals `value`
    /// or at the deadline. Additive; major stays `3`.
    ///
    /// `3.4.0`: adds `nativeScroll` — a train of real continuous scroll
    /// events, each with its scroll phase and momentum phase, posted through
    /// the session event tap so AppKit gives each its window and routes it
    /// as it routes a trackpad's. Refused in pid mode, where a scroll reaches
    /// no window. Additive; major stays `3`.
    static let surfaceVersion = "3.4.0"

    private let fileHandle: FileHandle
    private var buffer = Data()
    weak var webView: WKWebView?
    /// Which vocabulary this connection speaks, decided by its first
    /// well-formed request and kept for the connection's life: `hello`
    /// makes it a subject connection (`SubjectDoorConnection.swift`),
    /// anything else a test connection. The harness's first request is
    /// always `version`, so it never meets the subject door, and a subject
    /// client never reaches a test verb.
    private enum Vocabulary { case undecided, test, subject }
    private var vocabulary: Vocabulary = .undecided
    /// A subject connection's `hello` found the launch isolated. Until it
    /// has, the door answers every other verb `IsolationError`, so a client
    /// that skips `hello` or carries on past its refusal never reaches a
    /// staging verb on an instance that would write the user's ledgers.
    /// Read and written on the reading queue, where requests dispatch.
    var subjectIsolated = false
    /// Serializes writes to the socket: answers are written from the main
    /// queue, from the reading queue and from background queues, and two
    /// lines written at once could interleave.
    private let writeLock = NSLock()
    /// The one composite burst a connection may have running.
    private var captureBurst: CaptureBurst?
    /// The input source this connection's first `selectInputSource`
    /// replaced, selected again at `close()` so a test that throws cannot
    /// leave the lab guest on AZERTY. Main thread only, as TIS is.
    private var inputSourceToRestore: String?

    /// Per-connection tugcode subprocess lifecycle holder. Spawned
    /// via `startTugcode` RPC and torn down on `close()` so a
    /// disconnect (or graceful Tug.app quit) doesn't leak a child.
    private let tugcodeLifecycle = TugcodeLifecycleHandlers()

    var onDisconnect: (() -> Void)?

    /// Called once, on the main queue, when the runner on the far end of
    /// the socket is gone: a response could not be written, or the socket
    /// reached EOF. The listener accepts one client and stops listening, so
    /// an instance whose runner is gone can never be driven again; the
    /// bridge ends it through the ordinary quit rather than leaving it to
    /// die on a raised exception or idle until somebody sweeps it.
    var onRunnerGone: ((String) -> Void)?
    private var runnerGoneReported = false
    private let runnerGoneLock = NSLock()

    init(fd: Int32) {
        // A write to a socket whose peer has gone answers EPIPE rather than
        // raising SIGPIPE, so the writer below sees the error and can act on it.
        var on: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
        self.fileHandle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    }

    /// Report the runner gone, once.
    private func reportRunnerGone(_ reason: String) {
        runnerGoneLock.lock()
        let first = !runnerGoneReported
        runnerGoneReported = true
        runnerGoneLock.unlock()
        guard first else { return }
        NSLog("tughost.test-harness.runner-gone: %@", reason)
        // The handler is taken now, not on the main queue: the EOF that
        // reports the runner gone also drops this connection (the bridge's
        // `onDisconnect`), so a weak read there finds nothing and the app
        // never quits.
        let handler = onRunnerGone
        DispatchQueue.main.async { handler?(reason) }
    }

    /// Attach a WKWebView for `evalJS` / `waitForCondition` dispatch.
    /// Called by `TestHarnessBridge` after the MainWindow is up.
    func attach(webView: WKWebView) {
        self.webView = webView
        startReading()
    }

    /// Start reading NDJSON from the client. Called once the webView
    /// is attached so we never try to dispatch before there's anything
    /// to evaluate against.
    private func startReading() {
        fileHandle.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty {
                // EOF: the runner closed the socket or died.
                self?.reportRunnerGone("the harness socket reached EOF")
                DispatchQueue.main.async { self?.onDisconnect?() }
                handle.readabilityHandler = nil
                return
            }
            self?.processData(data)
        }
    }

    private func processData(_ data: Data) {
        buffer.append(data)
        while let newlineIndex = buffer.firstIndex(of: UInt8(ascii: "\n")) {
            let lineData = buffer[buffer.startIndex..<newlineIndex]
            buffer = Data(buffer[(newlineIndex + 1)...])
            dispatchLine(Data(lineData))
        }
    }

    private func dispatchLine(_ line: Data) {
        guard let obj = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else {
            // Malformed line — cannot extract an id; log and drop.
            NSLog("tughost.test-harness.malformed-request")
            return
        }
        guard let method = obj["method"] as? String else {
            NSLog("tughost.test-harness.missing-id-or-method")
            return
        }
        // An `id` that is not an integer (a fraction, a string, a boolean,
        // which `as? Int` would read as 1) cannot be answered by its own id:
        // it is refused under a null one.
        guard let id = SubjectDoor.requestId(obj["id"]) else {
            NSLog("tughost.test-harness.missing-id-or-method")
            writeLine(["id": NSNull(), "ok": false, "error": [
                "name": "ProtocolError", "message": "a request's id is an integer",
            ] as [String: Any]])
            return
        }

        if vocabulary == .undecided {
            vocabulary = method == "hello" ? .subject : .test
        }
        if vocabulary == .subject {
            dispatchSubject(id: id, method: method, obj: obj)
            return
        }

        // Remember what the harness last asked, so a beep the tripwire catches
        // can name the verb that provoked it.
        BeepTripwire.shared.noteVerb(method)

        switch method {
        case "version":
            respond(id: id, ok: true, payload: ["value": Self.surfaceVersion])
        case "beepReport":
            // The no-responder beeps caught since the last read, and reset.
            respond(id: id, ok: true, payload: ["value": BeepTripwire.shared.drain()])
        case "getHostPid":
            // PID of this GUI app process. The harness launches Tug.app
            // via `open -n -W`, so the subprocess handle it holds is the
            // `open` wrapper, not the app — it has no other way to learn
            // the app's PID. Reporting it here lets `App.close()` signal
            // the app directly, which is race-free (works before tugcast
            // has registered in the instance registry) and tears down the
            // window the user sees; tugcast then self-exits via its
            // parent-watch.
            respond(id: id, ok: true, payload: ["value": Int(ProcessInfo.processInfo.processIdentifier)])
        case "windowState":
            // What the keyboard would find: whether the harness window is
            // key, whether the app is active, and who the first responder
            // is. In pid mode `TugApplication` has the app believe it is
            // active so the window is really key with no activation, and
            // this is how a test reads that — beside the user's frontmost
            // app and keyboard input source, at launch and now, which a
            // background launch must leave alone.
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let window = self.webView?.window
                let responder = window?.firstResponder
                let payload: [String: Any] = [
                    "isKeyWindow": window?.isKeyWindow ?? false,
                    "isMiniaturized": window?.isMiniaturized ?? false,
                    "appKeyWindow": NSApp.keyWindow != nil,
                    "isActive": NSApp.isActive,
                    "firstResponder": responder.map { String(describing: type(of: $0)) } ?? NSNull(),
                    "frontmostAtLaunch": TugApplication.frontmostAtLaunch ?? NSNull(),
                    "frontmostNow": TugApplication.frontmostNow() ?? NSNull(),
                    "inputSourceAtLaunch": TugApplication.inputSourceAtLaunch ?? NSNull(),
                    "inputSourceNow": TugApplication.inputSourceNow() ?? NSNull(),
                ]
                self.respond(id: id, ok: true, payload: ["value": payload])
            }
        case "miniaturizeWindow":
            // Send the window to the Dock, as the yellow button does, and
            // answer once AppKit says it is there — the miniaturise animates.
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.webView?.window?.miniaturize(nil)
                self.answerMiniaturized(id: id, value: true, deadline: Date().addingTimeInterval(5))
            }
        case "awaitMiniaturized":
            let value = (obj["value"] as? Bool) ?? false
            let timeoutMs = (obj["timeoutMs"] as? Int) ?? 5000
            let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000)
            DispatchQueue.main.async { [weak self] in
                self?.answerMiniaturized(id: id, value: value, deadline: deadline)
            }
        case "sessionTapProbe":
            dispatchSessionTapProbe(id: id)
        case "evalJS":
            guard let script = obj["script"] as? String else {
                respondError(id: id, name: "ProtocolError", message: "evalJS: missing 'script'")
                return
            }
            let timeoutMs = (obj["timeoutMs"] as? Int) ?? 5000
            guard let view = targetView(id: id, obj: obj, verb: method) else { return }
            dispatchEvalJS(id: id, script: script, timeoutMs: timeoutMs, in: view)
        case "waitForCondition":
            guard let script = obj["script"] as? String else {
                respondError(id: id, name: "ProtocolError", message: "waitForCondition: missing 'script'")
                return
            }
            let timeoutMs = (obj["timeoutMs"] as? Int) ?? 2000
            let pollMs = (obj["pollMs"] as? Int) ?? 16
            guard let view = targetView(id: id, obj: obj, verb: method) else { return }
            dispatchWaitForCondition(id: id, script: script, timeoutMs: timeoutMs, pollMs: pollMs, in: view)
        case "nativeClick",
             "nativeDoubleClick",
             "nativeRightClick",
             "nativeDrag",
             "nativeDragWithoutRelease",
             "nativeMouseDown",
             "nativeMouseUp",
             "nativeKey",
             "nativeKeyCode",
             "nativeType",
             "nativeScroll",
             "holdModifier",
             "pressHeldModifiers",
             "releaseHeldModifiers":
            guard let view = targetView(id: id, obj: obj, verb: method) else { return }
            dispatchNativeVerb(id: id, verbObj: obj, in: view)
        case "nativeFileDrag":
            guard let view = targetView(id: id, obj: obj, verb: method) else { return }
            dispatchNativeFileDrag(id: id, verbObj: obj, in: view)
        case "checkAccessibilityPermission":
            dispatchCheckAccessibilityPermission(id: id, verbObj: obj)
        case "selectInputSource",
             "inputSources",
             "setKeyboardType",
             "menuKeyProbe":
            dispatchKeyboardLayoutVerb(id: id, method: method, verbObj: obj)
        case "simulateAppResign",
             "simulateAppBecomeActive",
             "simulateAppHide",
             "simulateAppUnhide",
             "quitGracefully":
            dispatchAppLifecycleVerb(id: id, method: method, verbObj: obj)
        case "startTugcode",
             "stopTugcode",
             "writeTugcodeStdin":
            dispatchTugcodeLifecycleVerb(id: id, method: method, verbObj: obj)
        case "stopTugcast",
             "startTugcast":
            dispatchTugcastLifecycleVerb(id: id, method: method)
        case "getElementScreenBounds":
            guard let selector = obj["selector"] as? String else {
                respondError(id: id, name: "ProtocolError", message: "getElementScreenBounds: missing 'selector'")
                return
            }
            guard let view = targetView(id: id, obj: obj, verb: method) else { return }
            dispatchGetElementScreenBounds(id: id, selector: selector, in: view)
        case "menuSnapshot":
            dispatchMenuSnapshot(id: id)
        case "menuItemState":
            guard let identifier = obj["identifier"] as? String else {
                respondError(id: id, name: "ProtocolError", message: "menuItemState: missing 'identifier'")
                return
            }
            dispatchMenuItemState(id: id, identifier: identifier)
        case "performMenuItem":
            guard let identifier = obj["identifier"] as? String else {
                respondError(id: id, name: "ProtocolError", message: "performMenuItem: missing 'identifier'")
                return
            }
            dispatchPerformMenuItem(id: id, identifier: identifier)
        case "screenshot":
            guard let view = targetView(id: id, obj: obj, verb: method) else { return }
            dispatchScreenshot(id: id, in: view)
        case "captureWindow":
            dispatchCaptureWindow(id: id)
        case "captureBurst":
            dispatchCaptureBurst(id: id, verbObj: obj)
        case "setWindowContentSize":
            let width = (obj["width"] as? Double) ?? (obj["width"] as? Int).map(Double.init)
            let height = (obj["height"] as? Double) ?? (obj["height"] as? Int).map(Double.init)
            dispatchSetWindowContentSize(id: id, width: width, height: height)
        case "setPageZoom":
            let zoom = (obj["zoom"] as? Double) ?? (obj["zoom"] as? Int).map(Double.init)
            dispatchSetPageZoom(id: id, zoom: zoom)
        case "hostFrames":
            dispatchHostFrames(id: id, verbObj: obj)
        case "spikeBody":
            dispatchSpikeBody(id: id, verbObj: obj)
        case "bodies":
            dispatchBodies(id: id)
        case "stages":
            dispatchStages(id: id)
        case "bodyLayers":
            dispatchBodyLayers(id: id, verbObj: obj)
        case "accessibilityOrder":
            dispatchAccessibilityOrder(id: id)
        case "simulateMemoryPressure":
            dispatchSimulateMemoryPressure(id: id, verbObj: obj)
        default:
            respondError(id: id, name: "NotImplemented", message: "Unknown method: \(method)")
        }
    }

    // MARK: - Which view a verb runs in

    /// The view a view verb runs in: the shell when the request names no
    /// `card`, else that card's body view. Responds with the error and
    /// returns nil when there is no such view. Body lookup reads the window's
    /// `BodyViewController`, which is main-thread state, so it hops there.
    func targetView(id: Int, obj: [String: Any], verb: String) -> WKWebView? {
        guard let shell = webView else {
            respondError(id: id, name: "AppCrashedError", message: "WKWebView unavailable")
            return nil
        }
        guard let card = obj["card"], !(card is NSNull) else { return shell }
        guard let cardId = card as? String else {
            respondError(id: id, name: "ProtocolError", message: "\(verb): 'card' must be a string")
            return nil
        }
        let lookup = { (shell.window as? MainWindow)?.bodies?.view(for: cardId) }
        let view = Thread.isMainThread ? lookup() : DispatchQueue.main.sync(execute: lookup)
        guard let view else {
            respondError(id: id, name: "NoSuchBody", message: "\(verb): no body for card '\(cardId)'")
            return nil
        }
        return view
    }

    /// `bodies {}` → every body view the host holds, the spare included with
    /// a null `cardId`: its state, frame (shell viewport coordinates),
    /// whether it is placed visible, its presented opacity, and its URL.
    private func dispatchBodies(id: Int) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let mainWindow = self.webView?.window as? MainWindow, let bodies = mainWindow.bodies else {
                self.respondError(id: id, name: "WindowError", message: "no window")
                return
            }
            self.respond(id: id, ok: true, payload: ["value": bodies.snapshot().map(\.foundation)])
        }
    }

    /// `stages` → `{active, stages, rail, cuts, parkCovers}`: the host's
    /// stages, the window's rail, its last cuts and the park covers kept.
    private func dispatchStages(id: Int) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let mainWindow = self.webView?.window as? MainWindow, let bodies = mainWindow.bodies else {
                self.respondError(id: id, name: "WindowError", message: "no window")
                return
            }
            self.respond(id: id, ok: true, payload: ["value": bodies.stagesAccount().foundation])
        }
    }

    /// `bodyLayers {op: "arm", windowMs}` samples every body's host layers
    /// on each host frame for the window; `{op: "read"}` → `{done, rows}`.
    private func dispatchBodyLayers(id: Int, verbObj: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let mainWindow = self.webView?.window as? MainWindow, let bodies = mainWindow.bodies else {
                self.respondError(id: id, name: "WindowError", message: "no window")
                return
            }
            switch verbObj["op"] as? String {
            case "arm":
                let windowMs = (verbObj["windowMs"] as? NSNumber)?.intValue ?? 2000
                bodies.armBodyLayers(windowMs: windowMs)
                self.respond(id: id, ok: true, payload: ["value": ["armed": true, "windowMs": windowMs]])
            case "read":
                self.respond(id: id, ok: true, payload: ["value": bodies.readBodyLayers().foundation])
            default:
                self.respondError(id: id, name: "ProtocolError", message: "bodyLayers: op must be 'arm' or 'read'")
            }
        }
    }

    /// `simulateMemoryPressure {level}` → the body controller hears `level`
    /// (`normal`, `warning` or `critical`) as it hears the dispatch source,
    /// and acts on it the same way. Answers once the level is taken; the
    /// evictions it starts finish on their own clocks, and a row reads them
    /// through `bodies` and the shell's `evicted` marks.
    private func dispatchSimulateMemoryPressure(id: Int, verbObj: [String: Any]) {
        guard let raw = verbObj["level"] as? String,
              let level = BodyViewController.PressureLevel(rawValue: raw) else {
            respondError(id: id, name: "ProtocolError", message: "simulateMemoryPressure: 'level' must be normal, warning or critical")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let mainWindow = self.webView?.window as? MainWindow, let bodies = mainWindow.bodies else {
                self.respondError(id: id, name: "WindowError", message: "no window")
                return
            }
            bodies.memoryPressure(level)
            self.respond(id: id, ok: true, payload: ["value": level.rawValue])
        }
    }

    /// The window's accessibility tree, walked from the window the way
    /// VoiceOver walks it, down to the first web view on each branch: each
    /// as `shell` or its body's card id, in the order the tree gives them. A
    /// hidden view is skipped, as AppKit skips it. Read in process through
    /// `accessibilityChildren()`, which is what AppKit answers VoiceOver with;
    /// an `AXUIElement` query of this process from its own main thread would
    /// wait on itself.
    private func dispatchAccessibilityOrder(id: Int) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let mainWindow = self.webView?.window as? MainWindow else {
                self.respondError(id: id, name: "WindowError", message: "no window")
                return
            }
            let shell = mainWindow.testHarnessWebView()
            var order: [String] = []
            func walk(_ element: Any, depth: Int) {
                guard depth < 16 else { return }
                if let view = element as? NSView, view.isHidden { return }
                if let webView = element as? WKWebView {
                    if webView === shell {
                        order.append("shell")
                    } else if webView === mainWindow.bodies?.overlayView {
                        order.append("overlay")
                    } else {
                        order.append(mainWindow.bodies?.body(for: webView)?.cardId ?? "spare")
                    }
                    return
                }
                let children: [Any]
                if let view = element as? NSView {
                    children = view.accessibilityChildren() ?? []
                } else if let window = element as? NSWindow {
                    children = window.accessibilityChildren() ?? []
                } else {
                    return
                }
                for child in children { walk(child, depth: depth + 1) }
            }
            walk(mainWindow, depth: 0)
            self.respond(id: id, ok: true, payload: ["value": order])
        }
    }

    // MARK: - Accessibility preflight ([D03])

    /// Answer the window's `isMiniaturized` once it equals `value`, or at
    /// `deadline` with whatever it is then. Main thread; re-checks every
    /// 50 ms.
    private func answerMiniaturized(id: Int, value: Bool, deadline: Date) {
        let now = webView?.window?.isMiniaturized ?? false
        if now == value || Date() >= deadline {
            respond(id: id, ok: true, payload: ["value": now])
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
            self.answerMiniaturized(id: id, value: value, deadline: deadline)
        }
    }

    /// Pid mode only: post a Shift down/up to the *session* event tap — the
    /// user's keyboard, as WindowServer routes it — and report whether this
    /// app received it. A real key window in an inactive app must not pull
    /// the keyboard; if the probe ever sees the key, the fake-active regime
    /// (`TugApplication`) is wrong and the native smoke says so. A Shift is
    /// harmless wherever it lands. `trusted` is `AXIsProcessTrusted()`: an
    /// untrusted post is dropped by the system, so a run that is not trusted
    /// has proven nothing and the smoke reads that bit first. Refused outside
    /// pid mode, where the session tap is the mode's own channel and the key
    /// would arrive by design.
    private func dispatchSessionTapProbe(id: Int) {
        guard AppDelegate.harnessPidMode else {
            respondError(id: id, name: "ProtocolError", message: "sessionTapProbe: pid mode only")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            var received: [String] = []
            let monitor = NSEvent.addLocalMonitorForEvents(matching: [.flagsChanged, .keyDown, .keyUp]) { event in
                received.append("\(event.type.rawValue):\(event.keyCode)")
                return event
            }
            let source = CGEventSource(stateID: .privateState)
            for down in [true, false] {
                guard let event = CGEvent(keyboardEventSource: source, virtualKey: 56, keyDown: down) else { continue }
                event.flags = down ? .maskShift : []
                event.post(tap: .cgSessionEventTap)
            }
            // Long enough for WindowServer to route the pair wherever it goes
            // and for the queue here to drain if it came this way.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
                if let monitor = monitor { NSEvent.removeMonitor(monitor) }
                let payload: [String: Any] = [
                    "trusted": AXIsProcessTrusted(),
                    "received": received,
                    "frontmost": TugApplication.frontmostNow() ?? NSNull(),
                ]
                self.respond(id: id, ok: true, payload: ["value": payload])
            }
        }
    }

    /// Probe the macOS Accessibility-permission bit for this process
    /// and return `{ trusted, bundlePath, bundleId }`.
    ///
    /// On first call per launch, `prompt: true` instructs macOS to
    /// show the "open System Settings → Privacy & Security →
    /// Accessibility" dialog if the grant is missing. The call itself
    /// returns immediately with the current state; the dialog is
    /// non-blocking. Subsequent calls within the same process skip
    /// the dialog (macOS rate-limits it).
    ///
    /// `bundlePath` / `bundleId` are echoed back so the TS side can
    /// render an actionable error message naming exactly which binary
    /// the user must grant. Bundle path ≠ the Mach-O exec path the
    /// user usually sees — TCC keys grants on the bundle, not the
    /// exec, and the user needs to drag the `.app` (not the inner
    /// binary) into the Accessibility list.
    private func dispatchCheckAccessibilityPermission(id: Int, verbObj: [String: Any]) {
        // Must be on the main thread — `AXIsProcessTrustedWithOptions`
        // with `prompt: true` spins up UI on the main run loop. The
        // readabilityHandler that invokes us runs on a background
        // thread, so hop explicitly.
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            // `prompt` defaults to true so a fresh install sees the
            // System Settings dialog on the first preflight call.
            // Tests that want a silent probe (to re-check after a
            // grant without nuisance-popup) can pass `{ prompt: false }`.
            let prompt = (verbObj["prompt"] as? Bool) ?? true
            let key = "AXTrustedCheckOptionPrompt"
            let options: NSDictionary = [key: prompt]
            // Re-invoke the Accessibility API with the prompt option.
            // The CF cast matches `AXIsProcessTrustedWithOptions`'
            // signature (takes a CFDictionary).
            let trusted = AXIsProcessTrustedWithOptions(options as CFDictionary)

            let bundle = Bundle.main
            let bundlePath = bundle.bundlePath
            let bundleId = bundle.bundleIdentifier ?? "<unknown>"

            let payload: [String: Any] = [
                "value": [
                    "trusted": trusted,
                    "bundlePath": bundlePath,
                    "bundleId": bundleId,
                ] as [String: Any],
            ]
            self.respond(id: id, ok: true, payload: payload)
        }
    }

    // MARK: - Swift-side introspection: getElementScreenBounds

    /// Resolve `selector` → `getBoundingClientRect()` via `evalJS`,
    /// then convert the rect's corners into screen CG coords via
    /// `CoordMapping.viewportToScreen`.
    ///
    /// Response shape: `{ x, y, width, height }` in CG screen coords,
    /// where `{x, y}` is the top-left corner. Dimensions come from the
    /// corner-to-corner difference after both corners are converted
    /// (so a width/height derived directly from viewport units gets
    /// applied AFTER the Y-flip, not before — the top/bottom corners
    /// swap on the CG axis, so the Y-span is preserved exactly).
    ///
    /// Error modes:
    /// - No matching element → `EvalError` from the inner `evalJS` (the
    ///   JS throws a recognizable error the harness translates).
    /// - Element's rect has a corner outside the WKWebView viewport →
    ///   `CoordinateOutOfBoundsError` with the offending viewport
    ///   corner. Useful signal: the element is offscreen due to scroll
    ///   or a layout bug.
    /// - WKWebView detached → `AppCrashedError`.
    private func dispatchGetElementScreenBounds(id: Int, selector: String, in webView: WKWebView) {
        // Inline script: query selector, throw on miss, serialize rect
        // as a plain object. JSON-stringify-safe. The `Array` return
        // shape wraps x/y/width/height so the WKWebView marshals them
        // consistently across versions (some 10.x WebKits flatten Float
        // fields awkwardly when returned as objects at top level).
        let escaped = selector
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
        let script = """
        (function() {
          var el = document.querySelector("\(escaped)");
          if (el === null) {
            throw new Error("[tug] getElementScreenBounds: selector matched no element: \(escaped)");
          }
          var r = el.getBoundingClientRect();
          return [r.left, r.top, r.width, r.height];
        })()
        """
        let completionState = EvalCompletionState()
        DispatchQueue.main.async { [weak self] in
            webView.evaluateJavaScript(script) { [weak self] result, error in
                guard let self = self else { return }
                guard completionState.markCompleted() else { return }
                if let error = error as NSError? {
                    let jsMessage = error.userInfo["WKJavaScriptExceptionMessage"] as? String
                        ?? error.localizedDescription
                    self.respondError(id: id, name: "EvalError", message: jsMessage)
                    return
                }
                guard let arr = result as? [Any], arr.count == 4,
                      let x = (arr[0] as? NSNumber)?.doubleValue ?? (arr[0] as? Double),
                      let y = (arr[1] as? NSNumber)?.doubleValue ?? (arr[1] as? Double),
                      let w = (arr[2] as? NSNumber)?.doubleValue ?? (arr[2] as? Double),
                      let h = (arr[3] as? NSNumber)?.doubleValue ?? (arr[3] as? Double) else {
                    self.respondError(
                        id: id,
                        name: "ProtocolError",
                        message: "getElementScreenBounds: expected [x,y,w,h] from page, got: \(result ?? "nil")",
                    )
                    return
                }
                // Convert top-left and bottom-right corners. The CG
                // top-left corner is the AppKit point whose Y is the
                // smallest (flip inverts Y ordering), so we take the
                // min of the two converted Ys to get the real "top".
                let topLeft = CGPoint(x: x, y: y)
                let bottomRight = CGPoint(x: x + w, y: y + h)
                guard let cgTL = CoordMapping.viewportToScreen(topLeft, in: webView) else {
                    self.respondError(
                        id: id,
                        name: "CoordinateOutOfBoundsError",
                        message: "top-left viewport corner (\(x), \(y)) is outside the WKWebView's visible frame",
                    )
                    return
                }
                guard let cgBR = CoordMapping.viewportToScreen(bottomRight, in: webView) else {
                    self.respondError(
                        id: id,
                        name: "CoordinateOutOfBoundsError",
                        message: "bottom-right viewport corner (\(x + w), \(y + h)) is outside the WKWebView's visible frame",
                    )
                    return
                }
                let outX = min(cgTL.x, cgBR.x)
                let outY = min(cgTL.y, cgBR.y)
                let outW = abs(cgBR.x - cgTL.x)
                let outH = abs(cgBR.y - cgTL.y)
                let rect: [String: Any] = [
                    "x": outX,
                    "y": outY,
                    "width": outW,
                    "height": outH,
                ]
                self.respond(id: id, ok: true, payload: ["value": rect])
            }
        }
    }

    // MARK: - Screenshot capture

    /// Render the WKWebView's current contents to a PNG and write it to a
    /// temp file, returning the file path. Uses `WKWebView.takeSnapshot`,
    /// which captures the rendered web content directly — no Screen
    /// Recording permission, no separate display capture. The harness
    /// reads the file and is responsible for deleting it.
    private func dispatchScreenshot(id: Int, in webView: WKWebView) {
        let completionState = EvalCompletionState()
        DispatchQueue.main.async { [weak self] in
            let config = WKSnapshotConfiguration()
            config.afterScreenUpdates = true
            webView.takeSnapshot(with: config) { [weak self] image, error in
                guard let self = self else { return }
                guard completionState.markCompleted() else { return }
                if let error = error {
                    self.respondError(id: id, name: "ScreenshotError", message: error.localizedDescription)
                    return
                }
                guard let image = image,
                      let tiff = image.tiffRepresentation,
                      let rep = NSBitmapImageRep(data: tiff),
                      let png = rep.representation(using: .png, properties: [:]) else {
                    self.respondError(id: id, name: "ScreenshotError", message: "PNG encoding failed")
                    return
                }
                let path = (NSTemporaryDirectory() as NSString)
                    .appendingPathComponent("tugapp-screenshot-\(UUID().uuidString).png")
                do {
                    try png.write(to: URL(fileURLWithPath: path))
                } catch {
                    self.respondError(
                        id: id, name: "ScreenshotError",
                        message: "write failed: \(error.localizedDescription)")
                    return
                }
                self.respond(id: id, ok: true, payload: ["value": ["path": path]])
            }
        }
    }

    /// Capture the harness window as the window server composited it. This
    /// is UI-process side: a frozen or busy web process does not stall it,
    /// and an animation the compositor is driving is seen where it actually
    /// is, which `takeSnapshot` — a web-process paint — cannot show. An app
    /// may capture its own window without a Screen Recording grant.
    private func dispatchCaptureWindow(id: Int) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let window = self.webView?.window else {
                self.respondError(id: id, name: "CaptureError", message: "no window")
                return
            }
            let wid = CGWindowID(window.windowNumber)
            guard let cg = captureOwnWindowImage(wid) else {
                self.respondError(id: id, name: "CaptureError", message: "window capture returned nil")
                return
            }
            let rep = NSBitmapImageRep(cgImage: cg)
            guard let png = rep.representation(using: .png, properties: [:]) else {
                self.respondError(id: id, name: "CaptureError", message: "PNG encoding failed")
                return
            }
            let path = (NSTemporaryDirectory() as NSString)
                .appendingPathComponent("tugapp-capture-\(UUID().uuidString).png")
            do {
                try png.write(to: URL(fileURLWithPath: path))
            } catch {
                self.respondError(id: id, name: "CaptureError", message: "write failed: \(error.localizedDescription)")
                return
            }
            let content = window.contentView?.bounds.size ?? .zero
            self.respond(id: id, ok: true, payload: ["value": [
                "path": path,
                "width": cg.width,
                "height": cg.height,
                "contentWidth": Double(content.width),
                "contentHeight": Double(content.height),
            ]])
        }
    }

    /// `{op: "arm", durationMs, intervalMs?, crop?, outDir?}` starts a burst of
    /// composited captures of the harness window — every `intervalMs`
    /// (default 16, floor 8) for `durationMs` (cap 30 000), each cropped to
    /// `crop` (content points, top-left origin) when given and written as a
    /// PNG — and answers at once. With `outDir` the frames are written there
    /// as `frame-NNNN.png` with a `reading.json` beside them once the burst
    /// is done. `{op: "mark", name}` stamps the index of the next frame
    /// captured under `name`. `{op: "read"}` answers the frames so far
    /// with `done` once the burst has ended and every PNG is on disk, plus
    /// the marks and the window's scale, content size and background colour,
    /// so a reader can place and classify what each frame shows. Re-arming
    /// replaces a running burst's record; files in the temporary location are
    /// the test's to reclaim, and files under an `outDir` are its to keep.
    private func dispatchCaptureBurst(id: Int, verbObj: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            switch verbObj["op"] as? String {
            case "arm":
                guard let window = self.webView?.window else {
                    self.respondError(id: id, name: "CaptureError", message: "no window")
                    return
                }
                let durationMs = (verbObj["durationMs"] as? NSNumber)?.intValue ?? 2000
                let intervalMs = (verbObj["intervalMs"] as? NSNumber)?.intValue ?? 16
                var crop: CGRect?
                if let c = verbObj["crop"] as? [String: Any],
                   let x = (c["x"] as? NSNumber)?.doubleValue, let y = (c["y"] as? NSNumber)?.doubleValue,
                   let w = (c["width"] as? NSNumber)?.doubleValue, let h = (c["height"] as? NSNumber)?.doubleValue {
                    crop = CGRect(x: x, y: y, width: w, height: h)
                }
                let outDir = verbObj["outDir"] as? String
                let burst = CaptureBurst(window: window, crop: crop, durationMs: durationMs, intervalMs: intervalMs, outDir: outDir)
                self.captureBurst = burst
                burst.start()
                self.respond(id: id, ok: true, payload: ["value": ["armed": true, "durationMs": durationMs, "intervalMs": intervalMs]])
            case "mark":
                guard let burst = self.captureBurst else {
                    self.respondError(id: id, name: "ProtocolError", message: "captureBurst: nothing armed")
                    return
                }
                guard let name = verbObj["name"] as? String, !name.isEmpty else {
                    self.respondError(id: id, name: "ProtocolError", message: "captureBurst: mark needs a name")
                    return
                }
                let index = burst.mark(name)
                self.respond(id: id, ok: true, payload: ["value": ["marked": name, "index": index]])
            case "read":
                guard let burst = self.captureBurst else {
                    self.respondError(id: id, name: "ProtocolError", message: "captureBurst: nothing armed")
                    return
                }
                self.respond(id: id, ok: true, payload: ["value": burst.read().harnessJSON])
            default:
                self.respondError(id: id, name: "ProtocolError", message: "captureBurst: op must be 'arm', 'mark' or 'read'")
            }
        }
    }

    /// Size the window's CONTENT to `width` × `height` (either may be
    /// omitted to keep the current value), clamped to the visible frame of
    /// the screen the window is on, inset the way `MainWindow` insets its
    /// own fit region, and moved so the whole frame stays on that screen.
    /// Responds with the content size the window actually ended up at, so
    /// a test can state its fixture against the real number rather than
    /// the one it asked for.
    func dispatchSetWindowContentSize(id: Int, width: Double?, height: Double?) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let window = self.webView?.window else {
                self.respondError(id: id, name: "WindowError", message: "no window")
                return
            }
            let current = window.contentView?.bounds.size ?? window.frame.size
            let requested = NSSize(
                width: CGFloat(width ?? Double(current.width)),
                height: CGFloat(height ?? Double(current.height))
            )
            var frame = window.frameRect(forContentRect: NSRect(origin: window.frame.origin, size: requested))
            if let screen = window.screen ?? NSScreen.main {
                let fit = screen.visibleFrame.insetBy(
                    dx: MainWindow.screenEdgeMargin, dy: MainWindow.screenEdgeMargin
                )
                frame.size.width = min(frame.size.width, fit.width)
                frame.size.height = min(frame.size.height, fit.height)
                frame.origin.x = min(max(frame.origin.x, fit.minX), fit.maxX - frame.size.width)
                frame.origin.y = min(max(frame.origin.y, fit.minY), fit.maxY - frame.size.height)
            }
            window.setFrame(frame, display: true)
            let content = window.contentView?.bounds.size ?? .zero
            self.respond(id: id, ok: true, payload: ["value": [
                "width": Double(content.width),
                "height": Double(content.height),
            ]])
        }
    }

    /// Set the page zoom for this launch, clamped to the app's own range,
    /// through the host's own path (`MainWindow.applyPageZoom`) and never
    /// persisted: the user's persisted zoom is the View menu's
    /// (`MainWindow.setPageZoom`), and a launch under the harness pins 1.0 at
    /// start, so nothing set here reaches the next launch. Responds once the
    /// deck's apply has resolved — the new factor painted — with the factor
    /// taken, so no test waits on a ratio.
    func dispatchSetPageZoom(id: Int, zoom: Double?) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let mainWindow = self.webView?.window as? MainWindow, let zoom = zoom else {
                self.respondError(id: id, name: "ZoomError", message: "no web view or no zoom")
                return
            }
            mainWindow.applyPageZoom(CGFloat(zoom)) { [weak self] in
                self?.respond(id: id, ok: true, payload: ["value": Double(mainWindow.currentPageZoom)])
            }
        }
    }

    // MARK: - Host frames and the spike

    /// `{op: "arm", windowMs, layer?}` arms the window's display-link meter
    /// for `windowMs`, sampling the named container's presentation layer
    /// (`"spike"` is the spike's; `"spare"` is the warm spare's, which is the
    /// container the next card to arrive takes; a card id is that card's
    /// body) per tick;
    /// `{op: "read"}` returns the reading so far. The meter stops itself at
    /// the window's end.
    private func dispatchHostFrames(id: Int, verbObj: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let mainWindow = self.webView?.window as? MainWindow else {
                self.respondError(id: id, name: "WindowError", message: "no window")
                return
            }
            switch verbObj["op"] as? String {
            case "arm":
                let windowMs = (verbObj["windowMs"] as? NSNumber)?.intValue ?? 2000
                var layer: CALayer?
                if let name = verbObj["layer"] as? String {
                    let named: CALayer?
                    switch name {
                    case "spike": named = mainWindow.spikeBody.containerLayer
                    case "spare": named = mainWindow.bodies?.spare?.container.layer
                    default: named = mainWindow.bodies?.body(forCard: name)?.container.layer
                    }
                    guard let named else {
                        self.respondError(id: id, name: "NoSuchLayer", message: "hostFrames: no layer named '\(name)'")
                        return
                    }
                    layer = named
                }
                mainWindow.hostFrameMeter.arm(windowMs: windowMs, sampling: layer)
                self.respond(id: id, ok: true, payload: ["value": ["armed": true, "windowMs": windowMs]])
            case "read":
                self.respond(id: id, ok: true, payload: ["value": mainWindow.hostFrameMeter.read().harnessJSON])
            default:
                self.respondError(id: id, name: "ProtocolError", message: "hostFrames: op must be 'arm' or 'read'")
            }
        }
    }

    /// `{op: "create"}`, `{op: "run", stallMs, translatePx}`, `{op: "destroy"}`
    /// — see `SpikeBodyHandlers`.
    private func dispatchSpikeBody(id: Int, verbObj: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let mainWindow = self.webView?.window as? MainWindow else {
                self.respondError(id: id, name: "WindowError", message: "no window")
                return
            }
            let spike = mainWindow.spikeBody
            let answer: (Result<[String: Any], SpikeBodyHandlers.SpikeError>) -> Void = { [weak self] result in
                switch result {
                case .success(let value): self?.respond(id: id, ok: true, payload: ["value": value])
                case .failure(let error): self?.respondError(id: id, name: error.name, message: error.message)
                }
            }
            switch verbObj["op"] as? String {
            case "create":
                spike.create(completion: answer)
            case "run":
                let stallMs = (verbObj["stallMs"] as? NSNumber)?.intValue ?? 3000
                let translatePx = (verbObj["translatePx"] as? NSNumber)?.doubleValue ?? 120
                spike.run(stallMs: stallMs, translatePx: translatePx, completion: answer)
            case "destroy":
                spike.destroy()
                self.respond(id: id, ok: true, payload: ["value": ["destroyed": true]])
            default:
                self.respondError(id: id, name: "ProtocolError", message: "spikeBody: op must be 'create', 'run' or 'destroy'")
            }
        }
    }

    // MARK: - Native menu introspection

    /// Full recursive snapshot of `NSApp.mainMenu` as a nested tree. Each
    /// node reports its title, identifier, *validated* enabled state (run
    /// through the same NSMenuItemValidation path AppKit uses at display /
    /// key-equivalent time), hidden flag, key equivalent, and submenu. Lets
    /// the harness assert menu-validation outcomes without entering a real
    /// tracking session.
    private func dispatchMenuSnapshot(id: Int) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let mainMenu = NSApp.mainMenu else {
                self.respondError(id: id, name: "NoMainMenu", message: "NSApp.mainMenu is nil")
                return
            }
            let tree = self.snapshotMenu(mainMenu)
            self.respond(id: id, ok: true, payload: ["value": tree])
        }
    }

    /// Targeted lookup of a single menu item by its
    /// `NSUserInterfaceItemIdentifier`. Returns `{ found: false }` when no
    /// item carries the identifier, else the item's snapshot node merged
    /// with `found: true` (submenu children trimmed for a compact payload).
    private func dispatchMenuItemState(id: Int, identifier: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let mainMenu = NSApp.mainMenu else {
                self.respondError(id: id, name: "NoMainMenu", message: "NSApp.mainMenu is nil")
                return
            }
            let tree = self.snapshotMenu(mainMenu)
            if var found = Self.findByIdentifier(tree, identifier) {
                found["found"] = true
                found.removeValue(forKey: "submenu")
                self.respond(id: id, ok: true, payload: ["value": found])
            } else {
                self.respond(id: id, ok: true, payload: ["value": ["found": false]])
            }
        }
    }

    /// Perform one menu item the way the menu performs it: find the real
    /// `NSMenuItem` by identifier, let its menu update as it would on open,
    /// validate it (`validatedEnabled`, the same sweep `menuItemState`
    /// reports), and when it is enabled send its action with
    /// `NSApp.sendAction(_:to:from:)` — the responder-chain resolution a
    /// menu uses, so an item with a nil target reaches the first responder's
    /// chain exactly as a user's click does. A disabled item is not
    /// performed, which is also what a menu does. Answers `{found, enabled,
    /// performed}`; a missing identifier is `{found: false}`.
    private func dispatchPerformMenuItem(id: Int, identifier: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            guard let value = self.performMenuItemCore(identifier: identifier) else {
                self.respondError(id: id, name: "NoMainMenu", message: "NSApp.mainMenu is nil")
                return
            }
            self.respond(id: id, ok: true, payload: ["value": value])
        }
    }

    /// The work `performMenuItem` does, shared with the subject door's
    /// `act menu`: `{found, identifier, title, enabled, performed}`, or
    /// `{found: false}` for a missing identifier, or nil when the app has no
    /// main menu. Main thread only.
    func performMenuItemCore(identifier: String) -> [String: Any]? {
        guard let mainMenu = NSApp.mainMenu else { return nil }
        guard let item = Self.findMenuItem(in: mainMenu, identifier: identifier) else {
            return ["found": false]
        }
        let enabled = validatedEnabled(item)
        var performed = false
        if enabled, let action = item.action {
            performed = NSApp.sendAction(action, to: item.target, from: item)
        }
        return [
            "found": true,
            "identifier": identifier,
            "title": item.title,
            "enabled": enabled,
            "performed": performed,
        ]
    }

    /// The `NSMenuItem` carrying `identifier`, depth-first through every
    /// submenu, with each menu's delegate given its `menuNeedsUpdate` first so
    /// a lazily built submenu holds its items before it is searched.
    static func findMenuItem(in menu: NSMenu, identifier: String) -> NSMenuItem? {
        menu.delegate?.menuNeedsUpdate?(menu)
        for item in menu.items {
            if item.identifier?.rawValue == identifier { return item }
            if let submenu = item.submenu, let hit = findMenuItem(in: submenu, identifier: identifier) {
                return hit
            }
        }
        return nil
    }

    /// Recursively serialize a menu. Must run on the main thread.
    ///
    /// Run the delegate's `menuNeedsUpdate` first: menus with an
    /// `NSMenuDelegate` build their contents there, and AppKit calls it when
    /// the menu is about to be displayed. Without it the View body, the theme
    /// list, Open Recent's entries, and the `window.pane.*` slice are absent
    /// from every snapshot — `menuItemState` answers `found: false` for items
    /// that plainly exist on screen. Calling the delegate directly rather
    /// than `NSMenu.update()` because `update()` does not run the callout
    /// synchronously, so a snapshot taken in the same turn still sees the
    /// stale tree.
    private func snapshotMenu(_ menu: NSMenu) -> [[String: Any]] {
        menu.delegate?.menuNeedsUpdate?(menu)
        var items: [[String: Any]] = []
        for item in menu.items {
            // Validate before reading `state`: validators may refresh
            // radio checkmarks as part of the sweep (the permission-mode
            // submenu does), exactly as they would on a real menu open.
            let enabled = validatedEnabled(item)
            var entry: [String: Any] = [
                "title": item.title,
                "enabled": enabled,
                "hidden": item.isHidden,
                "separator": item.isSeparatorItem,
                "keyEquivalent": item.keyEquivalent,
                "modifierMask": Int(item.keyEquivalentModifierMask.rawValue),
                "state": item.state.rawValue,
            ]
            if let ident = item.identifier?.rawValue { entry["identifier"] = ident }
            if let action = item.action { entry["action"] = NSStringFromSelector(action) }
            if let submenu = item.submenu {
                entry["submenu"] = snapshotMenu(submenu)
            }
            items.append(entry)
        }
        return items
    }

    /// The *validated* enabled state of a menu item — what AppKit would
    /// compute when the menu opens or the key equivalent fires. For an
    /// auto-enabling menu (the default) with a nil-target action, this
    /// resolves the responder-chain target exactly as AppKit does and asks
    /// its `NSMenuItemValidation`. Items in a manual-enabling menu, or with
    /// no resolvable target, fall back to their stored / disabled state.
    func validatedEnabled(_ item: NSMenuItem) -> Bool {
        if item.isSeparatorItem { return false }
        let autoenables = item.menu?.autoenablesItems ?? true
        // A parent item carries AppKit's own `submenuAction:`, which resolves
        // to a target that implements no validator — so the action path below
        // would answer `true` for every submenu in the bar, including one
        // standing over an empty list. AppKit's actual rule for an
        // auto-enabling menu is that a submenu item is enabled when its
        // submenu holds at least one enabled item; model that instead.
        if autoenables, let submenu = item.submenu {
            submenu.delegate?.menuNeedsUpdate?(submenu)
            return submenu.items.contains { validatedEnabled($0) }
        }
        guard autoenables, let action = item.action else {
            return item.isEnabled
        }
        guard let target = NSApp.target(forAction: action, to: item.target, from: item) else {
            return false
        }
        if let validator = target as? NSMenuItemValidation {
            return validator.validateMenuItem(item)
        }
        // Target handles the action but offers no validator → AppKit
        // leaves it enabled.
        return true
    }

    /// Depth-first search of a snapshot tree for the node whose
    /// `identifier` matches.
    private static func findByIdentifier(
        _ items: [[String: Any]],
        _ identifier: String,
    ) -> [String: Any]? {
        for item in items {
            if (item["identifier"] as? String) == identifier {
                return item
            }
            if let sub = item["submenu"] as? [[String: Any]],
               let hit = findByIdentifier(sub, identifier) {
                return hit
            }
        }
        return nil
    }

    // MARK: - Tugcode subprocess lifecycle verbs

    /// Top-level dispatch for `startTugcode` / `stopTugcode`. The
    /// underlying `Process` API blocks briefly during `run()` /
    /// `terminate()` (waitUntilExit on SIGKILL fallback), so we
    /// hop to a background queue to keep the WebKit run loop
    /// responsive. Errors translate via `TugcodeLifecycleError`'s
    /// `wireName` to the typed `TugcodeLaunchError` on the harness
    /// side.
    private func dispatchTugcodeLifecycleVerb(
        id: Int,
        method: String,
        verbObj: [String: Any],
    ) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            do {
                switch method {
                case "startTugcode":
                    let mode = (verbObj["mode"] as? String) ?? "stub"
                    let binaryPath = verbObj["binaryPath"] as? String
                    let logFilePath = verbObj["logFilePath"] as? String
                    // The harness ferries the transcript as a JSON
                    // dict (already parsed JS-side); re-encode it
                    // here so Swift can drop a single string into
                    // the temp file. Avoids piping bytes through a
                    // separate fd-inheritance path.
                    let transcriptJson: String?
                    if let transcriptObj = verbObj["transcript"] {
                        guard JSONSerialization.isValidJSONObject(transcriptObj) else {
                            self.respondError(
                                id: id,
                                name: "ProtocolError",
                                message: "startTugcode: transcript is not a JSON-serializable object",
                            )
                            return
                        }
                        do {
                            let data = try JSONSerialization.data(
                                withJSONObject: transcriptObj,
                            )
                            transcriptJson = String(data: data, encoding: .utf8)
                        } catch {
                            self.respondError(
                                id: id,
                                name: "ProtocolError",
                                message: "startTugcode: transcript re-serialize failed: \(error)",
                            )
                            return
                        }
                    } else {
                        transcriptJson = nil
                    }
                    let dir = verbObj["dir"] as? String
                    let pid = try self.tugcodeLifecycle.start(
                        mode: mode,
                        binaryPath: binaryPath,
                        logFilePath: logFilePath,
                        transcriptJson: transcriptJson,
                        dir: dir,
                    )
                    self.respond(id: id, ok: true, payload: ["value": ["pid": Int(pid)] as [String: Any]])
                case "stopTugcode":
                    self.tugcodeLifecycle.stop()
                    self.respond(id: id, ok: true, payload: ["value": NSNull()])
                case "writeTugcodeStdin":
                    guard let line = verbObj["line"] as? String else {
                        self.respondError(
                            id: id,
                            name: "ProtocolError",
                            message: "writeTugcodeStdin: missing 'line' string",
                        )
                        return
                    }
                    try self.tugcodeLifecycle.writeStdinLine(line)
                    self.respond(id: id, ok: true, payload: ["value": NSNull()])
                default:
                    self.respondError(
                        id: id,
                        name: "ProtocolError",
                        message: "unsupported tugcode-lifecycle method: \"\(method)\"",
                    )
                }
            } catch let error as TugcodeLifecycleError {
                self.respondError(id: id, name: error.wireName, message: error.description)
            } catch {
                self.respondError(
                    id: id,
                    name: "TugcodeLifecycleError",
                    message: "\(error)",
                )
            }
        }
    }

    // MARK: - Tugcast outage verbs

    /// Top-level dispatch for `stopTugcast` / `startTugcast` — the two
    /// halves of one deliberate tugcast outage, with the window between
    /// them belonging to the test rather than to a timer.
    ///
    /// Tug.app, its window and the loaded page all survive: `onReady`'s
    /// restart branch re-authenticates in place, so what a test observes
    /// across the window is the deck's own reconnect healing (the
    /// `connectionDidOpen` re-`watch` in `file-watch-client.ts`) rather
    /// than a fresh page that would have re-read everything anyway.
    ///
    /// Reaches the private `ProcessManager` through the AppDelegate's two
    /// DEBUG-only passthroughs. `stopTugcast` blocks for as long as the
    /// quiesce ladder takes (up to the 4 s drain deadline), which is why
    /// the work hops to a background queue and marshals onto main with
    /// `sync` — the response is not written until the child is actually
    /// gone, so a test that writes the watched file next knows nothing was
    /// watching it.
    private func dispatchTugcastLifecycleVerb(id: Int, method: String) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let reached: Bool = DispatchQueue.main.sync {
                guard let delegate = NSApp.delegate as? AppDelegate else { return false }
                if method == "stopTugcast" {
                    delegate.harnessStopTugcast()
                } else {
                    delegate.harnessStartTugcast()
                }
                return true
            }
            if reached {
                self.respond(id: id, ok: true, payload: ["value": NSNull()])
            } else {
                self.respondError(
                    id: id,
                    name: "ProtocolError",
                    message: "\(method): no AppDelegate to reach the ProcessManager through",
                )
            }
        }
    }

    // MARK: - App-lifecycle verbs

    /// Top-level dispatch for the `simulateApp*` verb family. Each
    /// verb invokes the matching `NSApp` primitive on main and waits
    /// up to 1000ms (or the wire-supplied `timeoutMs`) for the
    /// corresponding `NSApplication.did...Notification` to fire.
    ///
    /// Bounces through `DispatchQueue.global(qos: .userInitiated).async`
    /// so the main run loop stays free to deliver the notification —
    /// the helper inside `AppLifecycleHandlers` marshals the trigger
    /// onto main synchronously and parks on a `DispatchSemaphore`
    /// from the background queue while the notification fires on
    /// main and signals.
    func dispatchAppLifecycleVerb(
        id: Int,
        method: String,
        verbObj: [String: Any],
    ) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            do {
                try AppLifecycleHandlers.dispatch(method: method, verbObj: verbObj)
                self.respond(id: id, ok: true, payload: ["value": NSNull()])
            } catch let error as AppLifecycleError {
                self.respondError(id: id, name: error.wireName, message: error.description)
            } catch {
                self.respondError(
                    id: id,
                    name: "AppLifecycleError",
                    message: "\(error)",
                )
            }
        }
    }

    // MARK: - Native verbs

    /// Top-level dispatch for the native-event verb family. Builds a
    /// `NativeEventHandlers` instance, runs the verb on the main
    /// thread, and writes a single response based on the outcome.
    ///
    /// Every native verb bounces through `DispatchQueue.main.async`
    /// — the verbs touch `NSApp.activate`, `CGEvent.post`, and the
    /// shared `webView` reference, all of which require the main
    /// thread (Cocoa contract). The Bun-side `waitForCondition`
    /// that follows most verb calls also runs against the same
    /// main-thread `evaluateJavaScript` path, so queuing in order
    /// keeps event delivery and JS polling naturally sequenced.
    private func dispatchNativeVerb(id: Int, verbObj: [String: Any], in webView: WKWebView) {
        // CRITICAL: native verbs post CGEvents and sleep between them
        // (see `nativeDrag`'s interpolation loop). Running them on the
        // main thread blocks WebKit's run loop — which means WebKit
        // cannot dispatch the posted events to JS until our handler
        // returns. That causes all events in a burst to arrive
        // coalesced by WebKit's event merger (documented behavior for
        // rapid consecutive mousemoves), collapsing an 8-step drag
        // into one `mousemove` at the destination and breaking drag-
        // selection extension.
        //
        // Post from a background queue so the main thread stays on
        // the run loop and WebKit can dispatch events as they arrive.
        // CGEvent.post is thread-safe — it goes to the windowserver
        // via an IOHIDEventTap, not through any app-local state.
        //
        // Coord resolution and `NSApp.activate` still need the main
        // thread (see `NativeEventHandlers.activateSelf` /
        // `resolveScreenPoint`). Those calls marshal onto main
        // synchronously via DispatchQueue.main.sync inside
        // `NativeEventHandlers`.
        let handlers = NativeEventHandlers(webView: webView)
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            do {
                try self.executeNativeVerb(verbObj, handlers: handlers)
                self.respond(id: id, ok: true, payload: ["value": NSNull()])
            } catch let error as NativeEventError {
                self.respondError(id: id, name: error.wireName, message: error.description)
            } catch {
                self.respondError(
                    id: id,
                    name: "NativeEventError",
                    message: "\(error)",
                )
            }
        }
    }

    /// `nativeFileDrag` posts like the other native verbs, from a background
    /// queue, and answers with what the drag session's source was told.
    private func dispatchNativeFileDrag(id: Int, verbObj: [String: Any], in webView: WKWebView) {
        let handlers = NativeEventHandlers(webView: webView)
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            do {
                guard let path = verbObj["path"] as? String else {
                    throw NativeEventError.protocolError("nativeFileDrag: missing 'path'")
                }
                let to = try Self.parsePoint(verbObj["to"], field: "to")
                let result = try handlers.nativeFileDrag(
                    path: path,
                    to: to,
                    interpolationSteps: (verbObj["interpolationSteps"] as? Int) ?? 16,
                    interpolationDelayMs: (verbObj["interpolationDelayMs"] as? Int) ?? 30,
                    dwellMs: (verbObj["dwellMs"] as? Int) ?? 300,
                )
                self.respond(id: id, ok: true, payload: ["value": result])
            } catch let error as NativeEventError {
                self.respondError(id: id, name: error.wireName, message: error.description)
            } catch {
                self.respondError(id: id, name: "NativeEventError", message: "\(error)")
            }
        }
    }

    /// The keyboard-layout verbs. They post nothing, so they run on the main
    /// thread, where TIS wants them, and answer with what they read.
    ///
    /// - `inputSources` → `{ current, sources: [{ id, name, enabled, selected }] }`
    /// - `selectInputSource { sourceId }` → `{ previous, current }`, or `LabOnlyError`
    ///   outside a lab run. The connection's first replaced source is kept
    ///   and selected again at `close()`.
    /// - `setKeyboardType { type }` with `"ansi"`, `"iso"`, `"jis"`, a raw
    ///   keyboard type number, or null for the system's →
    ///   `{ previous, current, system }`; `previous` is null when nothing was
    ///   declared.
    private func dispatchKeyboardLayoutVerb(id: Int, method: String, verbObj: [String: Any]) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            do {
                switch method {
                case "inputSources":
                    self.respond(id: id, ok: true, payload: ["value": [
                        "current": LabInputSource.current() ?? NSNull(),
                        "sources": LabInputSource.installed(),
                    ] as [String: Any]])
                case "selectInputSource":
                    // `sourceId`, not `id`: `id` is the request's own.
                    guard let sourceId = verbObj["sourceId"] as? String else {
                        throw NativeEventError.protocolError("selectInputSource: missing 'sourceId'")
                    }
                    let previous = try LabInputSource.select(sourceId)
                    if self.inputSourceToRestore == nil {
                        self.inputSourceToRestore = previous
                    }
                    self.respond(id: id, ok: true, payload: ["value": [
                        "previous": previous,
                        "current": LabInputSource.current() ?? NSNull(),
                    ] as [String: Any]])
                case "menuKeyProbe":
                    switch verbObj["op"] as? String {
                    case "arm":
                        MenuKeyProbe.arm()
                        self.respond(id: id, ok: true, payload: ["value": ["armed": true]])
                    case "take":
                        self.respond(id: id, ok: true, payload: ["value": ["fired": MenuKeyProbe.take()]])
                    case "disarm":
                        MenuKeyProbe.disarm()
                        self.respond(id: id, ok: true, payload: ["value": ["armed": false]])
                    default:
                        throw NativeEventError.protocolError("menuKeyProbe: 'op' is arm, take or disarm")
                    }
                default: // "setKeyboardType"
                    guard verbObj.keys.contains("type") else {
                        throw NativeEventError.protocolError("setKeyboardType: missing 'type' (null for the system's)")
                    }
                    let type = try Self.parseKeyboardType(verbObj["type"])
                    let previous = NativeEventHandlers.setKeyboardType(type)
                    self.respond(id: id, ok: true, payload: ["value": [
                        "previous": previous.map { Int($0) as Any } ?? NSNull(),
                        "current": Int(NativeEventHandlers.effectiveKeyboardType),
                        "system": Int(NativeEventHandlers.systemKeyboardType),
                    ] as [String: Any]])
                }
            } catch let error as NativeEventError {
                self.respondError(id: id, name: error.wireName, message: error.description)
            } catch {
                self.respondError(id: id, name: "NativeEventError", message: "\(error)")
            }
        }
    }

    /// `"ansi"` / `"iso"` / `"jis"` are the Apple keyboard types 40 / 41 / 42
    /// (`LMGetKbdType`'s values for those boards); a number is taken as given;
    /// null clears the declaration.
    static func parseKeyboardType(_ raw: Any?) throws -> CGEventSourceKeyboardType? {
        if raw == nil || raw is NSNull { return nil }
        if let name = raw as? String {
            switch name.lowercased() {
            case "ansi": return 40
            case "iso": return 41
            case "jis": return 42
            default:
                throw NativeEventError.protocolError(
                    "setKeyboardType: unknown type \"\(name)\" (ansi, iso, jis, a number, or null)"
                )
            }
        }
        if let number = raw as? Int, number >= 0 {
            return CGEventSourceKeyboardType(number)
        }
        throw NativeEventError.protocolError("setKeyboardType: 'type' must be ansi, iso, jis, a number, or null")
    }

    /// Execute a single native verb given its wire-form JSON and a
    /// pre-built `NativeEventHandlers`. Throws `NativeEventError`
    /// for typed failures; callers (top-level dispatch OR
    /// `holdModifier`'s inner-verb loop) translate to RPC responses.
    ///
    /// Two callers:
    ///   1. `dispatchNativeVerb` — top-level; writes a response.
    ///   2. `executeHoldModifier` — inner; re-throws so the parent's
    ///      response reflects any inner failure, with the modifier-
    ///      release `defer` still running to avoid stuck modifiers.
    func executeNativeVerb(
        _ verbObj: [String: Any],
        handlers: NativeEventHandlers,
    ) throws {
        guard let method = verbObj["method"] as? String else {
            throw NativeEventError.protocolError("missing 'method' in inner verb")
        }

        switch method {
        case "nativeClick":
            let vp = try Self.parsePoint(verbObj["viewportPoint"], field: "viewportPoint")
            let button = try Self.parseButton(verbObj["button"])
            let clickCount = (verbObj["clickCount"] as? Int) ?? 1
            let downDelay = (verbObj["mouseDownDelayMs"] as? Int) ?? 20
            let upDelay = (verbObj["mouseUpDelayMs"] as? Int) ?? 20
            let activateFirst = (verbObj["activateFirst"] as? Bool) ?? true
            try handlers.nativeClick(
                viewportPoint: vp,
                button: button,
                clickCount: clickCount,
                mouseDownDelayMs: downDelay,
                mouseUpDelayMs: upDelay,
                activateFirst: activateFirst,
            )

        case "nativeDoubleClick":
            let vp = try Self.parsePoint(verbObj["viewportPoint"], field: "viewportPoint")
            let button = try Self.parseButton(verbObj["button"])
            try handlers.nativeDoubleClick(viewportPoint: vp, button: button)

        case "nativeRightClick":
            let vp = try Self.parsePoint(verbObj["viewportPoint"], field: "viewportPoint")
            try handlers.nativeRightClick(viewportPoint: vp)

        case "nativeDrag":
            let from = try Self.parsePoint(verbObj["from"], field: "from")
            let to = try Self.parsePoint(verbObj["to"], field: "to")
            let button = try Self.parseButton(verbObj["button"])
            let downDelay = (verbObj["mouseDownDelayMs"] as? Int) ?? 20
            let upDelay = (verbObj["mouseUpDelayMs"] as? Int) ?? 20
            let steps = (verbObj["interpolationSteps"] as? Int) ?? 8
            let stepDelay = (verbObj["interpolationDelayMs"] as? Int) ?? 20
            try handlers.nativeDrag(
                from: from,
                to: to,
                button: button,
                mouseDownDelayMs: downDelay,
                mouseUpDelayMs: upDelay,
                interpolationSteps: steps,
                interpolationDelayMs: stepDelay,
            )

        case "nativeDragWithoutRelease":
            // Same wire shape as nativeDrag — `mouseUpDelayMs` is
            // accepted for symmetry but unused (no mouseUp posted).
            let from = try Self.parsePoint(verbObj["from"], field: "from")
            let to = try Self.parsePoint(verbObj["to"], field: "to")
            let button = try Self.parseButton(verbObj["button"])
            let downDelay = (verbObj["mouseDownDelayMs"] as? Int) ?? 20
            let upDelay = (verbObj["mouseUpDelayMs"] as? Int) ?? 20
            let steps = (verbObj["interpolationSteps"] as? Int) ?? 8
            let stepDelay = (verbObj["interpolationDelayMs"] as? Int) ?? 20
            try handlers.nativeDragWithoutRelease(
                from: from,
                to: to,
                button: button,
                mouseDownDelayMs: downDelay,
                mouseUpDelayMs: upDelay,
                interpolationSteps: steps,
                interpolationDelayMs: stepDelay,
            )

        case "nativeMouseDown":
            let vp = try Self.parsePoint(verbObj["viewportPoint"], field: "viewportPoint")
            let button = try Self.parseButton(verbObj["button"])
            try handlers.nativeMouseDown(viewportPoint: vp, button: button)

        case "nativeMouseUp":
            let vp = try Self.parsePoint(verbObj["viewportPoint"], field: "viewportPoint")
            let button = try Self.parseButton(verbObj["button"])
            try handlers.nativeMouseUp(viewportPoint: vp, button: button)

        case "nativeKey":
            guard let key = verbObj["key"] as? String else {
                throw NativeEventError.protocolError("nativeKey: missing 'key'")
            }
            let modifiers = try Self.parseModifiers(verbObj["modifiers"])
            try handlers.nativeKey(key: key, modifiers: modifiers)

        case "nativeKeyCode":
            guard let code = verbObj["code"] as? String else {
                throw NativeEventError.protocolError("nativeKeyCode: missing 'code'")
            }
            let modifiers = try Self.parseModifiers(verbObj["modifiers"])
            try handlers.nativeKeyCode(code: code, modifiers: modifiers)

        case "nativeType":
            guard let text = verbObj["text"] as? String else {
                throw NativeEventError.protocolError("nativeType: missing 'text'")
            }
            try handlers.nativeType(text: text)

        case "nativeScroll":
            let vp = try Self.parsePoint(verbObj["viewportPoint"], field: "viewportPoint")
            guard let raw = verbObj["events"] as? [[String: Any]] else {
                throw NativeEventError.protocolError("nativeScroll: missing 'events'")
            }
            let number = { (value: Any?) -> Double in
                (value as? Double) ?? Double((value as? Int) ?? 0)
            }
            let steps = raw.map { e in
                NativeEventHandlers.ScrollStep(
                    dx: number(e["dx"]),
                    dy: number(e["dy"]),
                    phase: (e["phase"] as? Int) ?? 0,
                    momentum: (e["momentum"] as? Int) ?? 0,
                    atMs: e["atMs"] == nil ? nil : number(e["atMs"])
                )
            }
            try handlers.nativeScroll(
                viewportPoint: vp,
                steps: steps,
                gapMs: (verbObj["gapMs"] as? Int) ?? 16
            )

        case "holdModifier":
            try executeHoldModifier(verbObj: verbObj, handlers: handlers)

        // The persistent-hold pair ([#chord-ring]'s test dependency): unlike
        // `holdModifier`, these are two separate round trips, so the test can
        // `evalJS` the UI while the modifier is down.
        case "pressHeldModifiers":
            handlers.pressHeldModifiers(try Self.parseModifiers(verbObj["modifiers"]))

        case "releaseHeldModifiers":
            handlers.releaseHeldModifiers(try Self.parseModifiers(verbObj["modifiers"]))

        default:
            throw NativeEventError.protocolError(
                "unsupported inner verb method: \"\(method)\"",
            )
        }
    }

    /// Press the requested modifiers, dispatch each inner verb in
    /// order via `executeNativeVerb` (recursive), release modifiers
    /// in reverse order. Inner-verb failures propagate up; the
    /// modifier release still runs via `defer` inside
    /// `handlers.holdModifier`, so a failed inner leaves no modifier
    /// held.
    ///
    /// Recursion depth is bounded in practice (inner `holdModifier`
    /// scopes are unusual for test harnesses), but we don't enforce
    /// a depth limit — a test that hits infinite recursion crashes
    /// with a stack overflow and the test author notices.
    private func executeHoldModifier(
        verbObj: [String: Any],
        handlers: NativeEventHandlers,
    ) throws {
        let modifiers = try Self.parseModifiers(verbObj["modifiers"])
        guard let innerVerbs = verbObj["innerVerbs"] as? [[String: Any]] else {
            throw NativeEventError.protocolError(
                "holdModifier: missing 'innerVerbs' (expected array of verb objects)",
            )
        }
        try handlers.holdModifier(modifiers: modifiers) { [self] in
            for inner in innerVerbs {
                try self.executeNativeVerb(inner, handlers: handlers)
            }
        }
    }

    // MARK: - Native verb arg parsers

    /// Parse a `{ x, y }` point from a wire dict. Accepts both
    /// `NSNumber`-backed JSON numbers and Swift `Double`s — both
    /// shapes survive `JSONSerialization` depending on magnitude
    /// and fractional part.
    private static func parsePoint(_ raw: Any?, field: String) throws -> CGPoint {
        guard let dict = raw as? [String: Any] else {
            throw NativeEventError.protocolError(
                "missing or malformed '\(field)' (expected {x, y} object)",
            )
        }
        let xNum = (dict["x"] as? NSNumber)?.doubleValue ?? (dict["x"] as? Double)
        let yNum = (dict["y"] as? NSNumber)?.doubleValue ?? (dict["y"] as? Double)
        guard let x = xNum, let y = yNum else {
            throw NativeEventError.protocolError(
                "'\(field)' missing x/y numeric fields",
            )
        }
        return CGPoint(x: x, y: y)
    }

    /// Parse a `"left"` / `"right"` button string. Missing field
    /// defaults to `.left` so bare click/drag calls don't need to
    /// specify it.
    private static func parseButton(_ raw: Any?) throws -> MouseButton {
        guard let str = raw as? String else {
            return .left
        }
        guard let button = MouseButton(rawValue: str) else {
            throw NativeEventError.protocolError(
                "invalid button \"\(str)\" (expected \"left\" or \"right\")",
            )
        }
        return button
    }

    /// Parse an array of modifier names into `[ModifierKey]`. Missing
    /// field defaults to an empty array.
    private static func parseModifiers(_ raw: Any?) throws -> [ModifierKey] {
        guard let arr = raw as? [String] else {
            if raw == nil {
                return []
            }
            throw NativeEventError.protocolError(
                "'modifiers' must be an array of strings (cmd/shift/alt/ctrl)",
            )
        }
        return try arr.map { name in
            guard let mod = ModifierKey(rawValue: name) else {
                throw NativeEventError.protocolError(
                    "invalid modifier \"\(name)\" (expected one of: cmd, shift, alt, ctrl)",
                )
            }
            return mod
        }
    }

    // MARK: - evalJS

    func dispatchEvalJS(id: Int, script: String, timeoutMs: Int, in webView: WKWebView) {
        let completionState = EvalCompletionState()
        DispatchQueue.main.async { [weak self] in
            webView.evaluateJavaScript(script) { [weak self] result, error in
                guard let self = self else { return }
                guard completionState.markCompleted() else {
                    return // Timer already fired; drop the belated completion.
                }
                if let error = error as NSError? {
                    // `localizedDescription` is always the generic
                    // "A JavaScript exception occurred"; the useful
                    // details live in the WKJavaScriptException* keys.
                    let jsMessage = error.userInfo["WKJavaScriptExceptionMessage"] as? String
                    let line = error.userInfo["WKJavaScriptExceptionLineNumber"] as? Int
                    let column = error.userInfo["WKJavaScriptExceptionColumnNumber"] as? Int
                    let detailed: String
                    if let jsMessage = jsMessage {
                        if let line = line, let column = column {
                            detailed = "\(jsMessage) (line \(line), col \(column))"
                        } else {
                            detailed = jsMessage
                        }
                    } else {
                        detailed = error.localizedDescription
                    }
                    self.respondError(
                        id: id,
                        name: "EvalError",
                        message: detailed,
                        stack: error.userInfo["WKJavaScriptExceptionStackTrace"] as? String
                    )
                    return
                }
                self.respondWithSerialized(id: id, jsValue: result)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(timeoutMs)) { [weak self] in
            guard let self = self else { return }
            guard completionState.markTimedOut() else { return }
            self.respondError(
                id: id,
                name: "TimeoutError",
                message: "evalJS exceeded \(timeoutMs)ms"
            )
        }
    }

    // MARK: - waitForCondition

    func dispatchWaitForCondition(id: Int, script: String, timeoutMs: Int, pollMs: Int, in webView: WKWebView) {
        let pollState = PollState()
        let deadline = DispatchTime.now() + .milliseconds(timeoutMs)

        func poll() {
            guard !pollState.isCompleted else { return }
            if DispatchTime.now() >= deadline {
                guard pollState.markCompleted() else { return }
                respondError(
                    id: id,
                    name: "TimeoutError",
                    message: "waitForCondition exceeded \(timeoutMs)ms"
                )
                return
            }
            DispatchQueue.main.async { [weak self] in
                webView.evaluateJavaScript(script) { [weak self] result, error in
                    guard let self = self else { return }
                    if pollState.isCompleted { return }
                    if let error = error as NSError? {
                        guard pollState.markCompleted() else { return }
                        self.respondError(
                            id: id,
                            name: "EvalError",
                            message: error.localizedDescription
                        )
                        return
                    }
                    if Self.isTruthy(result) {
                        guard pollState.markCompleted() else { return }
                        self.respondWithSerialized(id: id, jsValue: result)
                        return
                    }
                    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(pollMs)) {
                        poll()
                    }
                }
            }
        }
        poll()
    }

    /// JS truthiness for the values `evaluateJavaScript` returns.
    /// Returns `false` for nil, `NSNull`, `false`, `0`, `""`.
    static func isTruthy(_ value: Any?) -> Bool {
        guard let v = value else { return false }
        if v is NSNull { return false }
        if let b = v as? Bool { return b }
        if let n = v as? NSNumber {
            // NSNumber may carry a boolean; treat 0 and false as falsy.
            if CFNumberGetType(n) == .charType { return n.boolValue }
            return n.doubleValue != 0
        }
        if let s = v as? String { return !s.isEmpty }
        return true
    }

    // MARK: - Response writers

    func respond(id: Int, ok: Bool, payload: [String: Any]) {
        var obj: [String: Any] = ["id": id, "ok": ok]
        for (k, v) in payload { obj[k] = v }
        writeLine(obj)
    }

    /// Writes one answer as a line, one writer at a time.
    private func writeLine(_ obj: [String: Any]) {
        guard let jsonData = try? JSONSerialization.data(withJSONObject: obj),
              var payloadStr = String(data: jsonData, encoding: .utf8) else {
            NSLog("tughost.test-harness.response-serialize-failed id=%@", "\(obj["id"] ?? NSNull())")
            return
        }
        payloadStr.append("\n")
        guard let data = payloadStr.data(using: .utf8) else { return }
        // `write(contentsOf:)` throws where `write(_:)` raises an Objective-C
        // exception: a write to a closed pipe is the runner having gone away,
        // which ends the instance in order instead of aborting it.
        writeLock.lock()
        defer { writeLock.unlock() }
        do {
            try fileHandle.write(contentsOf: data)
        } catch {
            reportRunnerGone("a response could not be written: \(error.localizedDescription)")
        }
    }

    func respondError(id: Int, name: String, message: String, stack: String? = nil) {
        var error: [String: Any] = ["name": name, "message": message]
        if let stack = stack { error["stack"] = stack }
        respond(id: id, ok: false, payload: ["error": error])
    }

    /// Serialize a JS return value into the `{ ok: true, value }`
    /// shape. Non-serializable values become `SerializationError`.
    func respondWithSerialized(id: Int, jsValue: Any?) {
        let normalized: Any = jsValue ?? NSNull()
        // JSONSerialization accepts only arrays or dictionaries at the
        // top level; wrap into a dictionary so we can extract the
        // encoded scalar safely.
        let wrapper: [String: Any] = ["value": normalized]
        if !JSONSerialization.isValidJSONObject(wrapper) {
            respondError(
                id: id,
                name: "SerializationError",
                message: "evalJS return value is not JSON-serializable"
            )
            return
        }
        respond(id: id, ok: true, payload: ["value": normalized])
    }

    func close() {
        // A test that threw mid-hold never issued its release, and a modifier
        // left down at the windowserver outlives this process — the next
        // keystroke on the machine becomes a system chord. Backstop the pair
        // here, where every disconnect passes.
        if let webView = webView {
            NativeEventHandlers(webView: webView).releaseAllHeldModifiers()
        }
        // The same backstop for what a layout test changes: the keyboard type
        // the harness declares, and the session-global input source, which a
        // test that threw would otherwise leave selected for whatever runs
        // next in the guest.
        NativeEventHandlers.setKeyboardType(nil)
        if Thread.isMainThread {
            MenuKeyProbe.disarm()
        } else {
            DispatchQueue.main.sync { MenuKeyProbe.disarm() }
        }
        if let previous = inputSourceToRestore {
            inputSourceToRestore = nil
            if Thread.isMainThread {
                LabInputSource.restore(previous)
            } else {
                DispatchQueue.main.sync { LabInputSource.restore(previous) }
            }
        }
        // Tear down any running tugcode child first so a graceful
        // disconnect (or AppDelegate.applicationShouldTerminate)
        // doesn't leak a zombie subprocess past the test.
        tugcodeLifecycle.stop()
        fileHandle.readabilityHandler = nil
        fileHandle.closeFile()
    }
}

// MARK: - The host frame reading

extension HostFrameReading {
    /// The reading as a harness response carries it: what it encodes for the
    /// page's `onHostFrames`, read back as Foundation values, so the harness's
    /// `hostFrames` verb and the page's reply are one shape.
    var harnessJSON: Any {
        guard let data = try? JSONEncoder().encode(self),
              let object = try? JSONSerialization.jsonObject(with: data) else { return NSNull() }
        return object
    }
}

extension CaptureBurst.Reading {
    /// The reading as a harness response carries it, read back as Foundation values.
    var harnessJSON: Any {
        guard let data = try? JSONEncoder().encode(self),
              let object = try? JSONSerialization.jsonObject(with: data) else { return NSNull() }
        return object
    }
}

// MARK: - Completion-state guards
//
// Both `evalJS` and `waitForCondition` have a race between a timer
// (fires timeout) and a completion handler (fires value/error). We
// need exactly one winner; the loser drops silently.

final class EvalCompletionState {
    private var completed = false
    private let lock = NSLock()

    /// Returns true if we won the race to report completion.
    func markCompleted() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if completed { return false }
        completed = true
        return true
    }

    func markTimedOut() -> Bool { markCompleted() }
}

final class PollState {
    private var completed = false
    private let lock = NSLock()

    var isCompleted: Bool {
        lock.lock()
        defer { lock.unlock() }
        return completed
    }

    func markCompleted() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        if completed { return false }
        completed = true
        return true
    }
}
#endif
