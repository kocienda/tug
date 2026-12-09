#if DEBUG
import AppKit
import WebKit

// MARK: - The subject door's dispatch
//
// A connection whose first request is `hello` is a subject connection for
// its whole life (`TestHarnessConnection.dispatchLine`), and every request
// on it lands here. The protocol's verbs are built over the harness's own
// handlers, so a subject verb and the test verb beneath it share one
// implementation; the pure half — grammar, coordinates, scripts, the
// isolation check — is `SubjectDoor.swift`.
//
// Every page evaluation here has a horizon [L33]: an `evaluateJavaScript`
// on a wedged page never calls back, so each one is raced against
// `SubjectDoor.evaluationDeadlineMs` (`subjectEvaluate`), and a poll against
// its own deadline plus that much (`subjectPoll`). A verb never waits on a
// page without an answer at the end of it.

extension TestHarnessConnection {

    func dispatchSubject(id: Int, method: String, obj: [String: Any]) {
        // Nothing but `hello` is answered until `hello` has found the launch
        // isolated: a client that skipped it, or carried on past its
        // refusal, would otherwise stage an instance writing the user's own
        // ledgers.
        if method != "hello", !subjectIsolated {
            respondError(
                id: id, name: "IsolationError",
                message: "\(method): the door answers nothing until hello has found the launch isolated"
            )
            return
        }
        switch method {
        case "hello":
            subjectHello(id: id)
        case "window.get":
            subjectWindowGet(id: id)
        case "window.setContentSize":
            guard let width = Self.subjectNumber(obj["width"]), let height = Self.subjectNumber(obj["height"]) else {
                respondError(id: id, name: "ProtocolError", message: "window.setContentSize needs numeric width and height")
                return
            }
            dispatchSetWindowContentSize(id: id, width: width, height: height)
        case "quit":
            TestHarnessBridge.reclaimAtTerminate = true
            dispatchAppLifecycleVerb(id: id, method: "quitGracefully", verbObj: obj)
        case "locate":
            subjectLocate(id: id, obj: obj)
        case "act":
            subjectAct(id: id, obj: obj)
        case "wait":
            subjectWait(id: id, obj: obj)
        default:
            if SubjectDoor.tugVerbs.contains(method) {
                subjectTug(id: id, method: method, obj: obj)
            } else {
                respondError(id: id, name: "NotImplemented", message: "not a subject-protocol verb: \(method)")
            }
        }
    }

    // MARK: hello

    /// Refuses an un-isolated launch, waits for the shell's `window.__tug`,
    /// then lists every verb whose test-surface methods the page has.
    private func subjectHello(id: Int) {
        let failures = SubjectDoor.isolationFailures(
            env: ProcessInfo.processInfo.environment,
            instanceId: InstanceConfig.instanceId,
            dataDir: InstanceConfig.dataDir.path
        )
        guard failures.isEmpty else {
            subjectIsolated = false
            respondError(
                id: id,
                name: "IsolationError",
                message: "a shoot must run as an \(SubjectDoor.shootInstancePrefix)<uuid> instance with its ledgers inside its data directory (\(InstanceConfig.dataDir.path)); not isolated: \(failures.joined(separator: ", "))"
            )
            return
        }
        subjectIsolated = true
        guard let shell = webView else {
            respondError(id: id, name: "AppCrashedError", message: "WKWebView unavailable")
            return
        }
        subjectPoll(
            script: "typeof window.__tug === \"object\"",
            in: { [weak shell] in shell },
            timeoutMs: 20_000,
            pollMs: 50
        ) { [weak self] outcome in
            guard let self else { return }
            switch outcome {
            case .failed(let message):
                self.respondError(id: id, name: "EvalError", message: message)
            case .timedOut:
                self.respondError(id: id, name: "NotReady", message: "window.__tug did not attach within 20 s")
            case .held:
                self.subjectHelloAnswer(id: id, shell: shell)
            }
        }
    }

    private func subjectHelloAnswer(id: Int, shell: WKWebView) {
        let needed = Array(Set(SubjectDoor.tugVerbSurfaceNeeds.values.joined())).sorted()
        let pageNeeded = Array(Set(SubjectDoor.tugVerbPageNeeds.values.joined())).sorted()
        guard let names = try? SubjectDoor.literal(needed), let paths = try? SubjectDoor.literal(pageNeeded) else {
            respondError(id: id, name: "ProtocolError", message: "hello: could not compose the surface check")
            return
        }
        // The names that are not functions: each `window.__tug` method, then
        // each dotted path from `window`.
        let script = SubjectDoor.surfaceCall(
            "\(names).filter(function (n) { return typeof window.__tug[n] !== \"function\"; }).concat("
                + "\(paths).filter(function (p) { var v = window; p.split(\".\").forEach(function (k) { v = v == null ? v : v[k]; }); return typeof v !== \"function\"; }))"
        )
        subjectEvaluate(script, in: shell) { [weak self] result in
            guard let self else { return }
            let missing: Set<String>
            switch result {
            case .failure(let failure):
                let message = failure.message
                self.respondError(id: id, name: "EvalError", message: message)
                return
            case .success(let value):
                missing = Set((value as? [String]) ?? [])
            }
            var verbs = SubjectDoor.coreVerbs
            for verb in SubjectDoor.tugVerbs {
                let needs = (SubjectDoor.tugVerbSurfaceNeeds[verb] ?? []) + (SubjectDoor.tugVerbPageNeeds[verb] ?? [])
                let gaps = needs.filter(missing.contains)
                if gaps.isEmpty {
                    verbs.append(verb)
                } else {
                    NSLog("tughost.subject-door.verb-missing verb=%@ needs=%@", verb, gaps.joined(separator: ","))
                }
            }
            var capabilities: [String] = []
            if AppDelegate.harnessPidMode { capabilities.append("background") }
            if ProcessInfo.processInfo.environment["TUGAPP_CLIP_MODE"] == "1" { capabilities.append("clip") }
            let info = Bundle.main.infoDictionary ?? [:]
            self.respond(id: id, ok: true, payload: ["value": [
                "protocol": SubjectDoor.protocolVersion,
                "name": (info["CFBundleName"] as? String) ?? "Tug",
                "bundleId": Bundle.main.bundleIdentifier ?? "",
                "version": (info["CFBundleShortVersionString"] as? String) ?? "",
                "pid": Int(ProcessInfo.processInfo.processIdentifier),
                "capabilities": capabilities,
                "verbs": verbs,
            ] as [String: Any]])
        }
    }

    // MARK: window.get

    /// The window in the two spaces a recording needs: the content view in
    /// window points (top-left origin, title bar included), and the frame in
    /// global screen points with a top-left origin on the primary display.
    private func subjectWindowGet(id: Int) {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            guard let window = self.webView?.window, let content = window.contentView else {
                self.respondError(id: id, name: "WindowError", message: "no window")
                return
            }
            let frame = window.frame
            let base = content.convert(content.bounds, to: nil)
            let topLeft = SubjectDoor.windowTopLeft(
                fromBase: CGPoint(x: base.minX, y: base.maxY), frameHeight: frame.height
            )
            let primaryHeight = NSScreen.screens.first?.frame.height ?? frame.maxY
            let visible = NSApp.windows.filter(\.isVisible).map(\.windowNumber)
            let numbers = [window.windowNumber] + visible.filter { $0 != window.windowNumber }
            self.respond(id: id, ok: true, payload: ["value": [
                "contentSize": ["width": Double(base.width), "height": Double(base.height)],
                "contentRect": [
                    "x": Double(topLeft.x), "y": Double(topLeft.y),
                    "width": Double(base.width), "height": Double(base.height),
                ],
                "frame": [
                    "x": Double(frame.minX), "y": Double(primaryHeight - (frame.minY + frame.height)),
                    "width": Double(frame.width), "height": Double(frame.height),
                ],
                "scale": Double(window.backingScaleFactor),
                "windowNumber": window.windowNumber,
                "windowNumbers": numbers,
            ] as [String: Any]])
        }
    }

    // MARK: locate

    /// An anchor's rect in window points: measured in the view the anchor
    /// names, each corner carried to the window and flipped to a top-left
    /// origin, so a rect and a recorded frame of the window share one space.
    private func subjectLocate(id: Int, obj: [String: Any]) {
        guard let text = obj["anchor"] as? String else {
            respondError(id: id, name: "ProtocolError", message: "locate needs anchor (a string)")
            return
        }
        let anchor: SubjectDoor.Anchor
        do {
            anchor = try SubjectDoor.Anchor.parse(text)
        } catch {
            respondDoor(id: id, error)
            return
        }
        let card: String?
        let selector: String
        switch anchor {
        case .css(let s): card = nil; selector = s
        case .cardCSS(let c, let s): card = c; selector = s
        }
        let target: [String: Any] = card.map { ["card": $0] } ?? [:]
        guard let view = targetView(id: id, obj: target, verb: "locate"),
              let literal = try? SubjectDoor.literal(selector) else { return }
        let script = """
        (function() {
          var el = document.querySelector(\(literal));
          if (el === null) { throw new Error("[tug] locate: matched no element: " + \(literal)); }
          var r = el.getBoundingClientRect();
          return [r.left, r.top, r.width, r.height];
        })()
        """
        subjectEvaluate(script, in: view) { [weak self] result in
            guard let self else { return }
            let value: Any?
            switch result {
            case .failure(let failure):
                let message = failure.message
                let name = message.contains("matched no element") ? "AnchorError" : "EvalError"
                self.respondError(id: id, name: name, message: "\(text): \(message)")
                return
            case .success(let answered):
                value = answered
            }
            guard let window = view.window,
                  let numbers = value as? [NSNumber], numbers.count == 4 else {
                self.respondError(id: id, name: "WindowError", message: "locate: no window, or no rect from the page")
                return
            }
            let (x, y, w, h) = (numbers[0].doubleValue, numbers[1].doubleValue, numbers[2].doubleValue, numbers[3].doubleValue)
            let height = window.frame.height
            let a = SubjectDoor.windowTopLeft(fromBase: view.convert(CGPoint(x: x, y: y), to: nil), frameHeight: height)
            let b = SubjectDoor.windowTopLeft(fromBase: view.convert(CGPoint(x: x + w, y: y + h), to: nil), frameHeight: height)
            self.respond(id: id, ok: true, payload: ["value": [
                "x": Double(min(a.x, b.x)), "y": Double(min(a.y, b.y)),
                "width": Double(abs(b.x - a.x)), "height": Double(abs(b.y - a.y)),
            ]])
        }
    }

    // MARK: act

    /// One act, delivered the way the matching test verb delivers it, and
    /// answered with when it was delivered on the epoch clock and on the
    /// host clock a recording's frames are stamped with.
    private func subjectAct(id: Int, obj: [String: Any]) {
        var verb: [String: Any]
        do {
            verb = try SubjectDoor.harnessVerb(forAct: obj)
        } catch {
            respondDoor(id: id, error)
            return
        }
        guard let shell = webView else {
            respondError(id: id, name: "AppCrashedError", message: "WKWebView unavailable")
            return
        }
        let method = verb["method"] as? String
        if method == "performMenuItem" {
            let identifier = verb["identifier"] as? String ?? ""
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                guard let value = self.performMenuItemCore(identifier: identifier) else {
                    self.respondError(id: id, name: "NoMainMenu", message: "NSApp.mainMenu is nil")
                    return
                }
                guard (value["found"] as? Bool) == true else {
                    self.respondError(id: id, name: "NoSuchMenuItem", message: "no menu item \(identifier.debugDescription)")
                    return
                }
                var answer = Self.subjectDeliveryClocks()
                answer["title"] = value["title"]
                answer["enabled"] = value["enabled"]
                answer["performed"] = value["performed"]
                self.respond(id: id, ok: true, payload: ["value": answer])
            }
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            do {
                if method == "nativeClick" {
                    let point = CGPoint(x: verb["x"] as? Double ?? 0, y: verb["y"] as? Double ?? 0)
                    verb["viewportPoint"] = try Self.subjectViewportPoint(point, in: shell)
                    verb.removeValue(forKey: "x")
                    verb.removeValue(forKey: "y")
                } else if method == "nativeDrag" {
                    for field in ["from", "to"] {
                        let raw = verb[field] as? [String: Double] ?? [:]
                        let point = CGPoint(x: raw["x"] ?? 0, y: raw["y"] ?? 0)
                        verb[field] = try Self.subjectViewportPoint(point, in: shell)
                    }
                }
            } catch {
                self.respondDoor(id: id, error)
                return
            }
            // Posted from a background queue, as `dispatchNativeVerb` does:
            // the verbs sleep between events, and main must stay on its run
            // loop for WebKit to dispatch them as they arrive.
            let handlers = NativeEventHandlers(webView: shell)
            let ready = verb
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                guard let self else { return }
                do {
                    try self.executeNativeVerb(ready, handlers: handlers)
                    self.respond(id: id, ok: true, payload: ["value": Self.subjectDeliveryClocks()])
                } catch let error as NativeEventError {
                    self.respondError(id: id, name: error.wireName, message: error.description)
                } catch {
                    self.respondError(id: id, name: "NativeEventError", message: "\(error)")
                }
            }
        }
    }

    /// A window point as a point in `view`'s viewport, refusing one outside
    /// the view (the title bar, or past the content). Main thread.
    private static func subjectViewportPoint(_ point: CGPoint, in view: WKWebView) throws -> [String: Double] {
        guard let window = view.window else {
            throw SubjectDoor.DoorError(name: "WindowError", message: "no window")
        }
        let base = SubjectDoor.windowBase(fromTopLeft: point, frameHeight: window.frame.height)
        let local = view.convert(base, from: nil)
        guard view.bounds.contains(local) else {
            throw SubjectDoor.DoorError(
                name: "PointOutOfContentError",
                message: "window point (\(point.x), \(point.y)) is outside the content"
            )
        }
        return ["x": Double(local.x), "y": Double(local.y)]
    }

    /// When an act was delivered: epoch milliseconds for logs, and host
    /// uptime milliseconds, the clock a recording's frames share.
    private static func subjectDeliveryClocks() -> [String: Any] {
        [
            "deliveredAt": Date().timeIntervalSince1970 * 1000,
            "uptimeMs": ProcessInfo.processInfo.systemUptime * 1000,
        ]
    }

    // MARK: wait

    /// The script the shell answers for `settled`: no gesture pending. The
    /// bodies' paint is read from the host. The document's font status is
    /// deliberately not read: lazily fetched unicode-range faces keep it
    /// `loading` long after the deck has drawn, so a client that needs a
    /// face waits on that face with `wait js:`.
    private static let subjectSettledScript = SubjectDoor.surfaceCall(
        "!window.__tug.isGestureScopePending()"
    )

    /// Wait for a condition; reaching the deadline is an answer, not an error.
    private func subjectWait(id: Int, obj: [String: Any]) {
        guard let text = obj["condition"] as? String else {
            respondError(id: id, name: "ProtocolError", message: "wait needs condition (a string)")
            return
        }
        let condition: SubjectDoor.Condition
        let timeoutMs: Int
        do {
            condition = try SubjectDoor.Condition.parse(text)
            timeoutMs = try SubjectDoor.timeoutMs(obj["timeoutMs"], fallback: 5000, verb: "wait")
        } catch {
            respondDoor(id: id, error)
            return
        }
        let answer: (SubjectPollOutcome) -> Void = { [weak self] outcome in
            guard let self else { return }
            switch outcome {
            case .held: self.respond(id: id, ok: true, payload: ["value": ["held": true]])
            case .timedOut: self.respond(id: id, ok: true, payload: ["value": ["held": false]])
            case .failed(let message): self.respondError(id: id, name: "EvalError", message: message)
            }
        }
        guard let shell = webView else {
            respondError(id: id, name: "AppCrashedError", message: "WKWebView unavailable")
            return
        }
        switch condition {
        case .settled:
            subjectPoll(
                script: Self.subjectSettledScript, in: { [weak shell] in shell }, timeoutMs: timeoutMs, pollMs: 16,
                alsoHolds: { Self.subjectBodiesPainted(shell) }, completion: answer
            )
        case .js(let expression):
            subjectPoll(script: SubjectDoor.conditionScript(expression), in: { [weak shell] in shell },
                        timeoutMs: timeoutMs, pollMs: 16, completion: answer)
        case .cardJS(let card, let expression):
            // The card must have a body when the wait starts; each poll then
            // reads the body as it stands, so a page remade mid-wait is read
            // and not the one torn down.
            guard targetView(id: id, obj: ["card": card], verb: "wait") != nil else { return }
            subjectPoll(script: SubjectDoor.conditionScript(expression),
                        in: { (shell.window as? MainWindow)?.bodies?.view(for: card) },
                        timeoutMs: timeoutMs, pollMs: 16, completion: answer)
        }
    }

    /// Whether every shown card body in the shell's window has painted and
    /// come to rest, and every card the deck shows has a body. Main thread.
    static func subjectBodiesPainted(_ shell: WKWebView) -> Bool {
        guard let bodies = (shell.window as? MainWindow)?.bodies else { return true }
        let rows = bodies.snapshot().compactMap { $0.foundation as? [String: Any] }
        let shown = bodies.cardPlacements.filter { $0.value.visible && !$0.value.folded }.map(\.key)
        return SubjectDoor.bodiesPainted(rows, expected: shown)
    }

    // MARK: Tug's verbs

    /// Tug's staging verbs: each is one test-surface call, wrapped as the
    /// harness's `callSurface` wraps it, run in the page the harness would
    /// run it in. `tug.seedDeck` composes two of them and waits for both.
    private func subjectTug(id: Int, method: String, obj: [String: Any]) {
        let refuse = { (message: String) in
            self.respondError(id: id, name: "ProtocolError", message: "\(method): \(message)")
        }
        let null: (Any?) -> Void = { [weak self] _ in
            self?.respond(id: id, ok: true, payload: ["value": NSNull()])
        }
        func lit(_ value: Any) -> String? {
            guard let text = try? SubjectDoor.literal(value) else {
                refuse("a field is not encodable as JSON")
                return nil
            }
            return text
        }
        func timeout(_ fallback: Int) -> Int? {
            do {
                return try SubjectDoor.timeoutMs(obj["timeoutMs"], fallback: fallback, verb: method)
            } catch {
                respondDoor(id: id, error)
                return nil
            }
        }
        switch method {
        case "tug.evalJS":
            guard let script = obj["script"] as? String else { return refuse("missing 'script'") }
            guard let timeoutMs = timeout(5000) else { return }
            guard let view = targetView(id: id, obj: obj, verb: method) else { return }
            dispatchEvalJS(id: id, script: script, timeoutMs: timeoutMs, in: view)
        case "tug.waitForCondition":
            guard let script = obj["script"] as? String else { return refuse("missing 'script'") }
            guard let timeoutMs = timeout(2000) else { return }
            let pollMs = SubjectDoor.requestId(obj["pollMs"]).map { max(1, $0) } ?? 16
            guard let view = targetView(id: id, obj: obj, verb: method) else { return }
            let card = obj["card"] as? String
            let shell = webView
            subjectPoll(
                script: script,
                in: { card.flatMap { (shell?.window as? MainWindow)?.bodies?.view(for: $0) } ?? (card == nil ? view : nil) },
                timeoutMs: timeoutMs, pollMs: pollMs
            ) { [weak self] outcome in
                guard let self else { return }
                switch outcome {
                case .held(let value): self.respondWithSerialized(id: id, jsValue: value)
                case .timedOut:
                    self.respondError(id: id, name: "TimeoutError", message: "waitForCondition exceeded \(timeoutMs)ms")
                case .failed(let message): self.respondError(id: id, name: "EvalError", message: message)
                }
            }
        case "tug.setPageZoom":
            let zoom = (obj["zoom"] as? Double) ?? (obj["zoom"] as? Int).map(Double.init)
            dispatchSetPageZoom(id: id, zoom: zoom)
        case "tug.dispatchControlAction":
            guard let action = obj["action"] as? String else { return refuse("missing 'action'") }
            var args: [Any] = [action]
            if let payload = obj["payload"], !(payload is NSNull) { args.append(payload) }
            guard let list = lit(args) else { return }
            subjectSurface(id: id, verb: method, card: nil,
                           expression: "(window.__tug.dispatchControlAction.apply(null, \(list)), null)", answer: null)
        case "tug.spawnSessionNew":
            guard let card = obj["card"] as? String, let session = obj["tugSessionId"] as? String,
                  let project = obj["projectDir"] as? String else {
                return refuse("needs card, tugSessionId and projectDir (strings)")
            }
            guard let c = lit(card), let opts = lit(["tugSessionId": session, "projectDir": project]) else { return }
            subjectSurface(id: id, verb: method, card: nil,
                           expression: "(window.__tug.spawnSessionNew(\(c), \(opts)), null)", answer: null)
        case "tug.ingestSessionMetadata":
            guard let card = obj["card"] as? String, let payload = obj["payload"], !(payload is NSNull) else {
                return refuse("needs card (a string) and payload")
            }
            guard let c = lit(card), let p = lit(payload) else { return }
            subjectSurface(id: id, verb: method, card: card,
                           expression: "(window.__tug.ingestSessionMetadata(\(c), \(p)), null)", answer: null)
        case "tug.driveSession":
            guard let card = obj["card"] as? String, let actions = obj["actions"] as? [Any], !actions.isEmpty else {
                return refuse("needs card (a string) and a non-empty actions array")
            }
            guard let c = lit(card), let a = lit(actions) else { return }
            guard let timeoutMs = timeout(5000) else { return }
            subjectSurface(
                id: id, verb: method, card: card,
                expression: "(\(a).forEach(function (a) { window.__tug.driveSession(\(c), a); }), null)"
            ) { [weak self] _ in
                guard let self else { return }
                // The page holding the card is read again on every poll: a
                // body made or remade while the session settles is the one
                // asked, not the shell it was read from before.
                self.subjectPoll(
                    script: SubjectDoor.surfaceCall("window.__tug.sessionSettled(\(c))"),
                    in: { [weak self] in self?.subjectPage(holding: card) }, timeoutMs: timeoutMs, pollMs: 16
                ) { outcome in
                    switch outcome {
                    case .held: null(nil)
                    case .timedOut:
                        self.respondError(id: id, name: "TimeoutError",
                                          message: "\(method): card \(card) did not settle within \(timeoutMs) ms")
                    case .failed(let message): self.respondError(id: id, name: "EvalError", message: "\(method): \(message)")
                    }
                }
            }
        case "tug.seedLedger":
            guard let spec = obj["spec"] as? [String: Any] else { return refuse("needs spec (an object)") }
            subjectSeedLedger(id: id, spec: spec)
        case "tug.seedDeckState":
            guard let state = obj["state"] as? [String: Any] else { return refuse("needs state (an object)") }
            guard let args = lit(Self.subjectSeedArgs(state: state, obj: obj)) else { return }
            subjectSurface(id: id, verb: method, card: nil,
                           expression: "(window.__tug.seedDeckState(\(args)), null)", answer: null)
        case "tug.seedSessionState":
            guard let card = obj["card"] as? String, let session = obj["sessionId"] as? String,
                  let fields = obj["fields"] as? [String: Any] else {
                return refuse("needs card and sessionId (strings) and fields (an object)")
            }
            guard let fieldsJSON = try? JSONSerialization.data(withJSONObject: fields),
                  let fieldsText = String(data: fieldsJSON, encoding: .utf8),
                  let s = lit(session), let f = lit(fieldsText) else { return refuse("fields are not encodable as JSON") }
            subjectSurface(id: id, verb: method, card: card,
                           expression: "window.__tug.seedSessionRow(\(s), \(f))") { [weak self] value in
                self?.respondWithSerialized(id: id, jsValue: value)
            }
        case "tug.seedDeck":
            guard let theme = obj["theme"] as? String,
                  let deck = obj["deck"] as? [String: Any], let cards = deck["cards"] as? [Any] else {
                return refuse("needs theme (a string) and deck (an object with a cards array)")
            }
            subjectSeedDeck(id: id, theme: theme, deck: deck, cardCount: cards.count, obj: obj)
        default:
            respondError(id: id, name: "NotImplemented", message: "not a subject-protocol verb: \(method)")
        }
    }

    /// `seedDeckState`'s argument: the deck, and the optional card-state
    /// bags and focus card, as the harness passes them.
    private static func subjectSeedArgs(state: [String: Any], obj: [String: Any]) -> [String: Any] {
        var args: [String: Any] = ["state": state]
        if let cardStates = obj["cardStates"], !(cardStates is NSNull) { args["cardStates"] = cardStates }
        if let focus = obj["focusCardId"], !(focus is NSNull) { args["focusCardId"] = focus }
        return args
    }

    /// The page that holds a card, as the harness's `pageOf` reads it: the
    /// card's body view unless it has none or its body failed, else the
    /// shell. Main thread.
    private func subjectPage(holding card: String) -> WKWebView? {
        guard let shell = webView else { return nil }
        guard let bodies = (shell.window as? MainWindow)?.bodies else { return shell }
        let row = bodies.snapshot()
            .compactMap { $0.foundation as? [String: Any] }
            .first { ($0["cardId"] as? String) == card }
        if let row, (row["state"] as? String) != "failed", let view = bodies.view(for: card) {
            return view
        }
        return shell
    }

    /// Evaluate one test-surface expression, wrapped as `callSurface` wraps
    /// it, in the shell (no `card`) or the page holding `card`; a thrown
    /// page error, or a page that does not answer in time, is `EvalError`.
    private func subjectSurface(
        id: Int, verb: String, card: String?, expression: String,
        answer: @escaping (Any?) -> Void
    ) {
        let script = SubjectDoor.surfaceCall(expression)
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let view = card.map { self.subjectPage(holding: $0) } ?? self.webView
            guard let view else {
                self.respondError(id: id, name: "AppCrashedError", message: "WKWebView unavailable")
                return
            }
            self.subjectEvaluate(script, in: view) { [weak self] result in
                guard let self else { return }
                switch result {
                case .failure(let failure):
                    let message = failure.message
                    self.respondError(id: id, name: "EvalError", message: "\(verb): \(message)")
                case .success(let value):
                    answer(value is NSNull ? nil : value)
                }
            }
        }
    }

    /// Seed this instance's session ledger through the bundle's own
    /// `tugcast --seed-ledger`, which refuses a non-app-test instance. The
    /// process is given `SubjectDoor.seedLedgerDeadlineMs`, and ended past it.
    private func subjectSeedLedger(id: Int, spec: [String: Any]) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            let file = URL(fileURLWithPath: NSTemporaryDirectory())
                .appendingPathComponent("tug-seed-ledger-\(UUID().uuidString).json")
            defer { try? FileManager.default.removeItem(at: file) }
            do {
                let data = try JSONSerialization.data(withJSONObject: spec)
                try data.write(to: file)
            } catch {
                self.respondError(id: id, name: "ProtocolError", message: "tug.seedLedger: could not write the spec: \(error)")
                return
            }
            let process = Process()
            process.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/tugcast")
            process.arguments = ["--seed-ledger", file.path]
            process.environment = ProcessInfo.processInfo.environment
            let stderr = Pipe()
            process.standardError = stderr
            process.standardOutput = FileHandle.nullDevice
            let exited = DispatchSemaphore(value: 0)
            process.terminationHandler = { _ in exited.signal() }
            do {
                try process.run()
            } catch {
                self.respondError(id: id, name: "SeedLedgerError", message: "tugcast did not start: \(error)")
                return
            }
            // Its stderr is read beside the wait, so a chatty run cannot fill
            // the pipe and stall on it.
            let collected = SubjectStderr()
            let reader = DispatchGroup()
            reader.enter()
            DispatchQueue.global(qos: .utility).async {
                collected.data = stderr.fileHandleForReading.readDataToEndOfFile()
                reader.leave()
            }
            if exited.wait(timeout: .now() + .milliseconds(SubjectDoor.seedLedgerDeadlineMs)) == .timedOut {
                process.terminate()
                if exited.wait(timeout: .now() + 2) == .timedOut { kill(process.processIdentifier, SIGKILL) }
                self.respondError(id: id, name: "TimeoutError",
                                  message: "tug.seedLedger: tugcast --seed-ledger did not finish within \(SubjectDoor.seedLedgerDeadlineMs / 1000) s and was ended")
                return
            }
            _ = reader.wait(timeout: .now() + 2)
            let message = String(data: collected.data, encoding: .utf8) ?? ""
            guard process.terminationStatus == 0 else {
                let trimmed = message.trimmingCharacters(in: .whitespacesAndNewlines)
                self.respondError(id: id, name: "SeedLedgerError",
                                  message: "tugcast --seed-ledger exited \(process.terminationStatus): \(trimmed)")
                return
            }
            self.respond(id: id, ok: true, payload: ["value": NSNull()])
        }
    }

    /// Seed the deck, then the theme, and answer once the deck holds every
    /// card asked for, the host's published on-screen theme is the theme,
    /// and the window is settled — all under one 15 s deadline.
    private func subjectSeedDeck(id: Int, theme: String, deck: [String: Any], cardCount: Int, obj: [String: Any]) {
        guard let args = try? SubjectDoor.literal(Self.subjectSeedArgs(state: deck, obj: obj)),
              let themeArg = try? SubjectDoor.literal(["theme": theme]) else {
            respondError(id: id, name: "ProtocolError", message: "tug.seedDeck: a field is not encodable as JSON")
            return
        }
        let deadline = Date().addingTimeInterval(15)
        subjectSurface(id: id, verb: "tug.seedDeck", card: nil,
                       expression: "(window.__tug.seedDeckState(\(args)), null)") { [weak self] _ in
            guard let self else { return }
            self.subjectSurface(id: id, verb: "tug.seedDeck", card: nil,
                                expression: "(window.__tug.dispatchControlAction(\"set-theme\", \(themeArg)), null)") { [weak self] _ in
                self?.subjectSeedDeckArrival(id: id, theme: theme, cardCount: cardCount, deadline: deadline)
            }
        }
    }

    /// Poll both halves of `tug.seedDeck`'s arrival, then wait `settled`,
    /// which is read at least once even when the arrival used the whole
    /// deadline. Main thread.
    private func subjectSeedDeckArrival(id: Int, theme: String, cardCount: Int, deadline: Date) {
        guard let shell = webView else {
            respondError(id: id, name: "AppCrashedError", message: "WKWebView unavailable")
            return
        }
        let countScript = "window.tugdeck.diag.getDeckState().cards.length"
        func poll() {
            subjectEvaluate(countScript, in: shell) { [weak self] result in
                guard let self else { return }
                let count: Int
                switch result {
                case .failure(let failure):
                    let message = failure.message
                    self.respondError(id: id, name: "EvalError", message: "tug.seedDeck: \(message)")
                    return
                case .success(let value):
                    count = (value as? NSNumber)?.intValue ?? 0
                }
                let onScreen = (NSApp.delegate as? AppDelegate)?.menuState.activeTheme ?? ""
                let cardsHere = count >= cardCount
                let themeHere = onScreen == theme
                if cardsHere && themeHere {
                    let remaining = max(0, Int(deadline.timeIntervalSinceNow * 1000))
                    self.subjectPoll(
                        script: Self.subjectSettledScript, in: { [weak shell] in shell }, timeoutMs: remaining, pollMs: 16,
                        alsoHolds: { Self.subjectBodiesPainted(shell) }
                    ) { outcome in
                        switch outcome {
                        case .held:
                            self.respond(id: id, ok: true, payload: ["value": ["cards": count, "theme": theme] as [String: Any]])
                        case .timedOut:
                            self.respondError(id: id, name: "TimeoutError",
                                              message: "tug.seedDeck: the deck and theme arrived but the window did not settle within 15 s")
                        case .failed(let message):
                            self.respondError(id: id, name: "EvalError", message: "tug.seedDeck: \(message)")
                        }
                    }
                    return
                }
                if Date() >= deadline {
                    var missing: [String] = []
                    if !cardsHere { missing.append("the deck holds \(count) of \(cardCount) cards") }
                    if !themeHere { missing.append("the theme on screen is \(onScreen.debugDescription), not \(theme.debugDescription)") }
                    self.respondError(id: id, name: "TimeoutError",
                                      message: "tug.seedDeck: within 15 s \(missing.joined(separator: "; "))")
                    return
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(16)) { poll() }
            }
        }
        poll()
    }

    // MARK: Evaluating

    /// Evaluate `script` in `view` on main and answer its value, or the
    /// page's error, or that the page did not answer within
    /// `SubjectDoor.evaluationDeadlineMs`, whichever comes first; a late
    /// answer after the deadline is dropped.
    func subjectEvaluate(_ script: String, in view: WKWebView,
                         completion: @escaping (Result<Any?, SubjectEvaluationError>) -> Void) {
        let state = PollState()
        DispatchQueue.main.async {
            view.evaluateJavaScript(script) { result, error in
                guard state.markCompleted() else { return }
                if let error {
                    completion(.failure(SubjectEvaluationError(Self.subjectMessage(error))))
                } else {
                    completion(.success(result))
                }
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(SubjectDoor.evaluationDeadlineMs)) {
            guard state.markCompleted() else { return }
            completion(.failure(SubjectEvaluationError(
                "the page did not answer within \(SubjectDoor.evaluationDeadlineMs / 1000) s"
            )))
        }
    }

    // MARK: Polling

    enum SubjectPollOutcome {
        /// The script was truthy, with the value it answered.
        case held(Any?)
        case timedOut
        case failed(String)
    }

    /// Evaluate `script` in the view `resolve` answers every `pollMs` until
    /// it is truthy and `alsoHolds` (read on main) is true beside it, or
    /// `timeoutMs` passes. The view is resolved again on every poll, so a
    /// page remade during the wait is the one read, and a poll with no view
    /// to read keeps waiting. It is evaluated at least once, even with no
    /// time left, and the deadline is read only after a falsy answer. A
    /// thrown page error ends the poll as `.failed`, and so does a page that
    /// has not answered `SubjectDoor.evaluationDeadlineMs` past the deadline.
    func subjectPoll(
        script: String,
        in resolve: @escaping () -> WKWebView?,
        timeoutMs: Int,
        pollMs: Int,
        alsoHolds: (() -> Bool)? = nil,
        completion: @escaping (SubjectPollOutcome) -> Void
    ) {
        let state = PollState()
        let deadline = DispatchTime.now() + .milliseconds(timeoutMs)
        func again() {
            if DispatchTime.now() >= deadline {
                if state.markCompleted() { completion(.timedOut) }
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(pollMs)) { poll() }
        }
        func poll() {
            guard !state.isCompleted else { return }
            guard let view = resolve() else { return again() }
            view.evaluateJavaScript(script) { result, error in
                if state.isCompleted { return }
                if let error {
                    if state.markCompleted() { completion(.failed(Self.subjectMessage(error))) }
                    return
                }
                if Self.isTruthy(result), alsoHolds?() ?? true {
                    if state.markCompleted() { completion(.held(result)) }
                    return
                }
                again()
            }
        }
        DispatchQueue.main.async { poll() }
        DispatchQueue.main.asyncAfter(deadline: deadline + .milliseconds(SubjectDoor.evaluationDeadlineMs)) {
            guard state.markCompleted() else { return }
            completion(.failed("the page did not answer within \(SubjectDoor.evaluationDeadlineMs / 1000) s of the wait's deadline"))
        }
    }

    // MARK: Helpers

    /// Answer a door refusal by its own name.
    func respondDoor(id: Int, _ error: Error) {
        if let door = error as? SubjectDoor.DoorError {
            respondError(id: id, name: door.name, message: door.message)
        } else {
            respondError(id: id, name: "ProtocolError", message: "\(error)")
        }
    }

    /// A page error's own message, which `localizedDescription` hides.
    static func subjectMessage(_ error: Error) -> String {
        let ns = error as NSError
        return (ns.userInfo["WKJavaScriptExceptionMessage"] as? String) ?? ns.localizedDescription
    }

    /// A JSON number as a `Double`, refusing a boolean.
    static func subjectNumber(_ value: Any?) -> Double? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        return number.doubleValue
    }
}

/// Why a page evaluation gave no value: the page's own error, or no answer
/// in time.
struct SubjectEvaluationError: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

/// `tug.seedLedger`'s stderr, read on one queue and handed to another.
private final class SubjectStderr: @unchecked Sendable {
    var data = Data()
}
#endif
