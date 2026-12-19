#if DEBUG
import CoreGraphics
import Foundation

// MARK: - SubjectDoor
//
// The pure half of the subject door: the second vocabulary a debug Tug
// answers on its harness socket, for a client that films Tug rather than
// tests it. A connection whose first request is `hello` speaks this
// vocabulary for its whole life; any other first request keeps the test
// vocabulary (`TestHarnessConnection`).
//
// Everything here needs no AppKit and no WebKit — anchor and condition
// grammar, the window-point flip, script composition, the isolation check,
// the `settled` reduction over body rows, and the `act` → harness-verb
// mapping — so it compiles into `TugTests` and is unit-tested there. The
// glue that reaches the window and the web views is
// `SubjectDoorConnection.swift`, in the app target only.

enum SubjectDoor {

    /// The subject protocol's version. A protocol verb's request or answer
    /// shape changes only with this number, which moves independently of
    /// `TestHarnessConnection.surfaceVersion`: the test surface changes
    /// whenever a test needs it to, and a filming client must not break
    /// when it does.
    ///
    /// History:
    /// - 1: `hello`, `window.get`, `window.setContentSize`, `locate`, `act`,
    ///   `wait`, `quit`, and the eleven `tug.` verbs.
    ///   Still 1 after the door began refusing what version 1 never
    ///   admitted (a non-integer `id`, a `timeoutMs` that is no wait, a verb
    ///   before `hello` passed, a boolean for a number) and putting a
    ///   deadline on every page evaluation: a conforming client sees no
    ///   change.
    static let protocolVersion = 1

    /// The protocol's core verbs, in the order `hello` lists them.
    static let coreVerbs: [String] = [
        "hello", "window.get", "window.setContentSize", "locate", "act", "wait", "quit",
    ]

    /// Tug's own verbs, in the order `hello` lists them.
    static let tugVerbs: [String] = [
        "tug.evalJS", "tug.waitForCondition", "tug.dispatchControlAction", "tug.setPageZoom",
        "tug.spawnSessionNew", "tug.ingestSessionMetadata", "tug.driveSession", "tug.seedLedger",
        "tug.seedDeckState", "tug.seedSessionState", "tug.seedDeck",
    ]

    /// Each `tug.` verb's `window.__tug` methods. `hello` lists a verb only
    /// when every method it needs is a function on the live page, so a
    /// renamed test-surface method shows as a missing verb rather than as a
    /// failure in the middle of a shoot. A verb absent here needs none. The
    /// check reads the shell; a verb that runs in a card's body page needs
    /// the same methods there, which every page's test surface carries.
    static let tugVerbSurfaceNeeds: [String: [String]] = [
        "tug.dispatchControlAction": ["dispatchControlAction"],
        "tug.spawnSessionNew": ["spawnSessionNew"],
        "tug.ingestSessionMetadata": ["ingestSessionMetadata"],
        "tug.driveSession": ["driveSession", "sessionSettled"],
        "tug.seedDeckState": ["seedDeckState"],
        "tug.seedSessionState": ["seedSessionRow"],
        "tug.seedDeck": ["seedDeckState", "dispatchControlAction", "isGestureScopePending"],
    ]

    /// What a `tug.` verb reads off the shell page beyond `window.__tug`,
    /// each a dotted path from `window` that must name a function: checked
    /// by `hello` beside `tugVerbSurfaceNeeds`.
    static let tugVerbPageNeeds: [String: [String]] = [
        "tug.seedDeck": ["tugdeck.diag.getDeckState"],
    ]

    /// The longest wait a request may ask for, in milliseconds: ten minutes.
    /// A longer `timeoutMs` is held to it rather than refused.
    static let longestTimeoutMs = 600_000

    /// How long one page evaluation may take before the door answers for it:
    /// an `evaluateJavaScript` whose page has wedged never calls back, and a
    /// verb waiting on it would never answer [L33].
    static let evaluationDeadlineMs = 10_000

    /// How long `tug.seedLedger` gives `tugcast --seed-ledger` to finish.
    static let seedLedgerDeadlineMs = 60_000

    /// The instance-id prefix a shoot launch must carry. It sits under the
    /// `apptest-` prefix every sweep and self-reclaim already guards.
    static let shootInstancePrefix = "apptest-shoot-"

    /// The ledger variables a shoot launch must point inside its own data
    /// directory, in the launch contract's order.
    static let isolationVariables: [String] = [
        "TUG_CHANGES_DB", "TUG_PROMPT_HISTORY_DB", "TUG_SESSIONS_DB",
        "TUG_SESSION_INDEX_DB", "TUG_SEMANTIC_DB", "TUG_REPORT_GAPS_DB",
        "TUG_EMBLEM_ROTATION_DB",
    ]

    // MARK: Errors

    /// A refusal the door answers as `{ok: false, error: {name, message}}`.
    struct DoorError: Error, Equatable {
        let name: String
        let message: String
    }

    // MARK: Request fields

    /// A request's `id`: an integer JSON number, never a boolean or a
    /// fraction. Nil for anything else, which is answered `ProtocolError`
    /// with a `null` id.
    static func requestId(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let double = number.doubleValue
        guard double.isFinite, double == double.rounded(), abs(double) < 9.0e15 else { return nil }
        return Int(double)
    }

    /// A request's `timeoutMs`, read the same way by every verb: absent is
    /// `fallback`; a number past `longestTimeoutMs` is held to it; a boolean,
    /// a string, a negative number or one that is not finite is refused.
    static func timeoutMs(_ value: Any?, fallback: Int, verb: String) throws -> Int {
        guard let value, !(value is NSNull) else { return fallback }
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
            throw protocolError("\(verb): timeoutMs must be a number of milliseconds")
        }
        let double = number.doubleValue
        guard double.isFinite, double >= 0 else {
            throw protocolError("\(verb): timeoutMs must be 0 or more")
        }
        return Int(min(double.rounded(), Double(longestTimeoutMs)))
    }

    // MARK: Anchors

    /// Where `locate` measures: a selector in the shell, or a selector in
    /// one card's body view.
    enum Anchor: Equatable {
        case css(selector: String)
        case cardCSS(card: String, selector: String)

        /// `css:<selector>` or `card:<id> css:<selector>`; the selector is
        /// the rest of the string, verbatim.
        static func parse(_ text: String) throws -> Anchor {
            if let selector = SubjectDoor.suffix(of: text, after: "css:") {
                guard !selector.isEmpty else { throw anchorError(text) }
                return .css(selector: selector)
            }
            if let (card, rest) = SubjectDoor.splitCard(text),
               let selector = SubjectDoor.suffix(of: rest, after: "css:"), !selector.isEmpty {
                return .cardCSS(card: card, selector: selector)
            }
            throw anchorError(text)
        }

        private static func anchorError(_ text: String) -> DoorError {
            DoorError(
                name: "AnchorError",
                message: "not an anchor: \(text.debugDescription) (want css:<selector> or card:<id> css:<selector>)"
            )
        }
    }

    // MARK: Conditions

    /// What `wait` waits for.
    enum Condition: Equatable {
        case settled
        case js(expression: String)
        case cardJS(card: String, expression: String)

        /// `settled`, `js:<expression>` or `card:<id> js:<expression>`.
        static func parse(_ text: String) throws -> Condition {
            if text == "settled" { return .settled }
            if let expression = SubjectDoor.suffix(of: text, after: "js:") {
                guard !expression.isEmpty else { throw conditionError(text) }
                return .js(expression: expression)
            }
            if let (card, rest) = SubjectDoor.splitCard(text),
               let expression = SubjectDoor.suffix(of: rest, after: "js:"), !expression.isEmpty {
                return .cardJS(card: card, expression: expression)
            }
            throw conditionError(text)
        }

        private static func conditionError(_ text: String) -> DoorError {
            DoorError(
                name: "ConditionError",
                message: "not a condition: \(text.debugDescription) (want settled, js:<expression> or card:<id> js:<expression>)"
            )
        }
    }

    /// The text after `prefix`, or nil when `text` does not start with it.
    private static func suffix(of text: String, after prefix: String) -> String? {
        guard text.hasPrefix(prefix) else { return nil }
        return String(text.dropFirst(prefix.count))
    }

    /// `card:<id> <rest>` split at the first space, or nil.
    private static func splitCard(_ text: String) -> (card: String, rest: String)? {
        guard let body = suffix(of: text, after: "card:"),
              let space = body.firstIndex(of: " ") else { return nil }
        let card = String(body[..<space])
        let rest = String(body[body.index(after: space)...])
        guard !card.isEmpty else { return nil }
        return (card, rest)
    }

    // MARK: Window points

    /// A point in AppKit window-base coordinates (origin bottom-left, y up)
    /// as a window point: origin at the window frame's top-left, y down,
    /// title bar included — the space a recording of the window shares.
    static func windowTopLeft(fromBase point: CGPoint, frameHeight: CGFloat) -> CGPoint {
        CGPoint(x: point.x, y: frameHeight - point.y)
    }

    /// The inverse of `windowTopLeft(fromBase:frameHeight:)`.
    static func windowBase(fromTopLeft point: CGPoint, frameHeight: CGFloat) -> CGPoint {
        CGPoint(x: point.x, y: frameHeight - point.y)
    }

    // MARK: Script composition

    /// The test harness's `callSurface`, byte for byte: an IIFE that throws
    /// when `window.__tug` is not attached and maps an `undefined` result
    /// to `null`, which `evaluateJavaScript` would otherwise reject.
    static func surfaceCall(_ expression: String) -> String {
        "(function(){\n  if (typeof window.__tug === \"undefined\") {\n    throw new Error(\"[tug] window.__tug is not attached (is the page in test mode?)\");\n  }\n  var __r = \(expression);\n  return typeof __r === \"undefined\" ? null : __r;\n})()"
    }

    /// A `wait js:` expression as a script `evaluateJavaScript` can answer
    /// on every poll. `evaluateJavaScript` rejects an `undefined` result
    /// as an unsupported type, so an expression naming something not yet
    /// there would end the wait as an error instead of keeping it going;
    /// here `undefined` reads as `null`, which is falsy. The expression
    /// sits on lines of its own so a trailing `//` comment cannot swallow
    /// the closing parenthesis.
    static func conditionScript(_ expression: String) -> String {
        "(function(){\n  var __r = (\n\(expression)\n  );\n  return typeof __r === \"undefined\" ? null : __r;\n})()"
    }

    /// The test harness's `lit()`: a value as a JavaScript literal, by JSON.
    /// Every value spliced into a script goes through this.
    static func literal(_ value: Any) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed])
        guard let text = String(data: data, encoding: .utf8) else {
            throw DoorError(name: "ProtocolError", message: "value is not encodable as JSON")
        }
        return text
    }

    // MARK: Isolation

    /// What keeps a shoot launch from being isolated, in a stable order:
    /// `TUG_INSTANCE_ID` when the instance id lacks the shoot prefix, then
    /// each ledger variable that is unset, empty, or outside `dataDir`.
    /// Empty means isolated. Both sides are compared with their symlinks
    /// resolved, so `/var/…` and `/private/var/…`, or a data directory
    /// reached through a link, are one place.
    static func isolationFailures(env: [String: String], instanceId: String, dataDir: String) -> [String] {
        var failures: [String] = []
        if !instanceId.hasPrefix(shootInstancePrefix) {
            failures.append("TUG_INSTANCE_ID")
        }
        let root = standardized(dataDir)
        let inside = root.hasSuffix("/") ? root : root + "/"
        for name in isolationVariables {
            guard let value = env[name], !value.isEmpty else {
                failures.append(name)
                continue
            }
            if !standardized(value).hasPrefix(inside) {
                failures.append(name)
            }
        }
        return failures
    }

    /// `path` absolute, with `.` and `..` gone and every symlink resolved.
    /// A ledger's file need not exist yet, so the deepest part of it that
    /// does is resolved and the rest laid back on top.
    static func standardized(_ path: String) -> String {
        let plain = URL(fileURLWithPath: (path as NSString).expandingTildeInPath).standardizedFileURL.path
        var existing = plain
        var rest: [String] = []
        while !FileManager.default.fileExists(atPath: existing), existing != "/" {
            rest.insert((existing as NSString).lastPathComponent, at: 0)
            existing = (existing as NSString).deletingLastPathComponent
        }
        var resolved = existing
        if let real = realpath(existing, nil) {
            resolved = String(cString: real)
            free(real)
        }
        return rest.reduce(resolved) { ($0 as NSString).appendingPathComponent($1) }
    }

    // MARK: Settled

    /// Whether every shown card body has painted and come to rest. Rows are
    /// the body snapshot's: a row with no `cardId` is a spare and a row that
    /// is not `visible` is not on screen, and neither holds the window back.
    /// A shown row holds it while it is unpainted, while beats run on it
    /// (`beatsPlanId`), while it is in the hand, while it is part way through
    /// a fade (`opacity` between 0 and 1) and while its presented frame is
    /// not yet its frame. `expected` names every card the deck shows, and one
    /// with no row at all holds the window too: its body is not made yet.
    static func bodiesPainted(_ rows: [[String: Any]], expected: [String] = []) -> Bool {
        var present = Set<String>()
        for row in rows {
            guard let card = row["cardId"], !(card is NSNull) else { continue }
            if let id = card as? String { present.insert(id) }
            guard (row["visible"] as? Bool) == true else { continue }
            if (row["painted"] as? Bool) != true { return false }
            if let plan = row["beatsPlanId"], !(plan is NSNull) { return false }
            if (row["inHand"] as? Bool) == true { return false }
            if let opacity = (row["opacity"] as? NSNumber)?.doubleValue, opacity > 0.001, opacity < 0.999 { return false }
            if let frame = rect(row["frame"]), let presented = rect(row["presentedFrame"]),
               zip(frame, presented).contains(where: { abs($0 - $1) > 0.5 }) {
                return false
            }
        }
        return expected.allSatisfy(present.contains)
    }

    /// A snapshot rect, `{x, y, width, height}`, as four numbers.
    private static func rect(_ value: Any?) -> [Double]? {
        guard let object = value as? [String: Any] else { return nil }
        let numbers = ["x", "y", "width", "height"].compactMap { (object[$0] as? NSNumber)?.doubleValue }
        return numbers.count == 4 ? numbers : nil
    }

    // MARK: Acts

    /// An `act` request as the harness verb object `executeNativeVerb` and
    /// `performMenuItem` read, `method` included. Click and drag points stay
    /// in window points under the act's own names; the glue converts them
    /// into a view's viewport before it runs the verb.
    static func harnessVerb(forAct act: [String: Any]) throws -> [String: Any] {
        guard let kind = act["kind"] as? String else {
            throw protocolError("act needs a kind (key, type, click, drag or menu)")
        }
        switch kind {
        case "key":
            var verb: [String: Any] = ["method": "nativeKey", "key": try string(act, "key", kind)]
            if let modifiers = act["modifiers"] {
                guard let list = modifiers as? [String] else {
                    throw protocolError("act key: modifiers must be a list of cmd, shift, alt or ctrl")
                }
                verb["modifiers"] = list
            }
            return verb
        case "type":
            return ["method": "nativeType", "text": try string(act, "text", kind)]
        case "click":
            var verb: [String: Any] = [
                "method": "nativeClick", "x": try number(act, "x", kind), "y": try number(act, "y", kind),
            ]
            if let button = act["button"] { verb["button"] = button }
            if let count = act["clickCount"] {
                guard let n = integer(count) else { throw protocolError("act click: clickCount must be an integer") }
                verb["clickCount"] = n
            }
            return verb
        case "drag":
            var verb: [String: Any] = [
                "method": "nativeDrag", "from": try point(act, "from", kind), "to": try point(act, "to", kind),
            ]
            if let steps = act["steps"] {
                guard let n = integer(steps) else { throw protocolError("act drag: steps must be an integer") }
                verb["interpolationSteps"] = n
            }
            if let delay = act["stepDelayMs"] {
                guard let n = integer(delay) else { throw protocolError("act drag: stepDelayMs must be an integer") }
                verb["interpolationDelayMs"] = n
            }
            return verb
        case "menu":
            return ["method": "performMenuItem", "identifier": try string(act, "identifier", kind)]
        default:
            throw protocolError("act kind \(kind.debugDescription) is not one of key, type, click, drag or menu")
        }
    }

    static func protocolError(_ message: String) -> DoorError {
        DoorError(name: "ProtocolError", message: message)
    }

    /// An integer JSON number, refusing a boolean, which `as? Int` takes.
    private static func integer(_ value: Any) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue == number.doubleValue.rounded() else { return nil }
        return number.intValue
    }

    private static func string(_ act: [String: Any], _ field: String, _ kind: String) throws -> String {
        guard let value = act[field] as? String, !value.isEmpty else {
            throw protocolError("act \(kind) needs \(field) (a non-empty string)")
        }
        return value
    }

    private static func number(_ act: [String: Any], _ field: String, _ kind: String) throws -> Double {
        guard let value = act[field] as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID() else {
            throw protocolError("act \(kind) needs \(field) (a number of window points)")
        }
        return value.doubleValue
    }

    private static func point(_ act: [String: Any], _ field: String, _ kind: String) throws -> [String: Double] {
        guard let object = act[field] as? [String: Any],
              let x = object["x"] as? NSNumber, let y = object["y"] as? NSNumber,
              CFGetTypeID(x) != CFBooleanGetTypeID(), CFGetTypeID(y) != CFBooleanGetTypeID() else {
            throw protocolError("act \(kind) needs \(field) as {x, y} in window points")
        }
        return ["x": x.doubleValue, "y": y.doubleValue]
    }
}
#endif
