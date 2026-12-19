import XCTest

// `SubjectDoor` is the pure half of the subject door: the grammar a filming
// client writes, the coordinate flip between a recording's space and
// AppKit's, the scripts the door sends a page, the isolation a shoot launch
// must have, and the verb object each `act` becomes. A wrong answer here is
// a wrong answer on the wire, so each is pinned against the shape the
// protocol states.
final class SubjectDoorTests: XCTestCase {

    // MARK: Anchors

    func testAnchorParsesShellAndCardSelectors() throws {
        XCTAssertEqual(try SubjectDoor.Anchor.parse("css:.a b"), .css(selector: ".a b"))
        XCTAssertEqual(try SubjectDoor.Anchor.parse("card:A css:#x"), .cardCSS(card: "A", selector: "#x"))
    }

    func testAnchorRefusesWhatIsNotAnAnchor() {
        for text in ["card:A", "xpath:/a", "", "css:", "card: css:#x"] {
            XCTAssertThrowsError(try SubjectDoor.Anchor.parse(text), text) { error in
                XCTAssertEqual((error as? SubjectDoor.DoorError)?.name, "AnchorError", text)
            }
        }
    }

    // MARK: Conditions

    func testConditionParsesEachForm() throws {
        XCTAssertEqual(try SubjectDoor.Condition.parse("settled"), .settled)
        XCTAssertEqual(try SubjectDoor.Condition.parse("js:1 === 1"), .js(expression: "1 === 1"))
        XCTAssertEqual(try SubjectDoor.Condition.parse("card:B js:true"), .cardJS(card: "B", expression: "true"))
    }

    func testConditionRefusesACardWithNoExpression() {
        XCTAssertThrowsError(try SubjectDoor.Condition.parse("card:B")) { error in
            XCTAssertEqual((error as? SubjectDoor.DoorError)?.name, "ConditionError")
        }
    }

    // MARK: Window points

    func testFlipRoundTrips() {
        let base = SubjectDoor.windowBase(fromTopLeft: CGPoint(x: 10, y: 28), frameHeight: 928)
        XCTAssertEqual(base, CGPoint(x: 10, y: 900))
        XCTAssertEqual(SubjectDoor.windowTopLeft(fromBase: base, frameHeight: 928), CGPoint(x: 10, y: 28))
    }

    // MARK: Script composition

    func testSurfaceCallIsTheHarnessCallSurface() throws {
        let expression = "window.__tug.seedDeckState(" + (try SubjectDoor.literal(["state": ["cards": [Any]()]])) + ")"
        let expected = "(function(){\n  if (typeof window.__tug === \"undefined\") {\n    throw new Error(\"[tug] window.__tug is not attached (is the page in test mode?)\");\n  }\n  var __r = window.__tug.seedDeckState({\"state\":{\"cards\":[]}});\n  return typeof __r === \"undefined\" ? null : __r;\n})()"
        XCTAssertEqual(SubjectDoor.surfaceCall(expression), expected)
    }

    func testConditionScriptMapsUndefinedToNull() {
        let expected = "(function(){\n  var __r = (\nwindow.ready // set late\n  );\n  return typeof __r === \"undefined\" ? null : __r;\n})()"
        XCTAssertEqual(SubjectDoor.conditionScript("window.ready // set late"), expected)
    }

    func testLiteralRoundTripsAWkwardString() throws {
        let value = "say \"hi\"\nthen\u{2028}stop"
        let text = try SubjectDoor.literal(value)
        let decoded = try JSONSerialization.jsonObject(with: Data(text.utf8), options: [.fragmentsAllowed])
        XCTAssertEqual(decoded as? String, value)
    }

    // MARK: Isolation

    private let dataDir = "/Users/u/Library/Application Support/Tug/instances/apptest-shoot-x"

    private func isolatedEnv(_ dir: String) -> [String: String] {
        [
            "TUG_CHANGES_DB": "\(dir)/changes.db",
            "TUG_PROMPT_HISTORY_DB": "\(dir)/prompt_history.db",
            "TUG_SESSIONS_DB": "\(dir)/sessions.db",
            "TUG_SESSION_INDEX_DB": "\(dir)/session_index.db",
            "TUG_SEMANTIC_DB": "\(dir)/semantic.db",
            "TUG_REPORT_GAPS_DB": "\(dir)/report_gaps.db",
            "TUG_EMBLEM_ROTATION_DB": "\(dir)/emblem_rotation.db",
        ]
    }

    func testIsolatedLaunchHasNoFailures() {
        XCTAssertEqual(
            SubjectDoor.isolationFailures(env: isolatedEnv(dataDir), instanceId: "apptest-shoot-x", dataDir: dataDir),
            []
        )
    }

    func testIsolationRefusesAnInstanceThatIsNotAShoot() {
        let failures = SubjectDoor.isolationFailures(env: isolatedEnv(dataDir), instanceId: "harness-1", dataDir: dataDir)
        XCTAssertTrue(failures.contains("TUG_INSTANCE_ID"))
    }

    func testIsolationRefusesALedgerOutsideTheDataDir() {
        var env = isolatedEnv(dataDir)
        env["TUG_CHANGES_DB"] = "/Users/u/Library/Application Support/Tug/changes.db"
        env.removeValue(forKey: "TUG_SEMANTIC_DB")
        let failures = SubjectDoor.isolationFailures(env: env, instanceId: "apptest-shoot-x", dataDir: dataDir)
        XCTAssertEqual(failures, ["TUG_CHANGES_DB", "TUG_SEMANTIC_DB"])
    }

    // MARK: Data root

    // A shoot that sets `TUG_DATA_DIR` puts its instance under that root, and
    // the isolation check measures the ledgers against the instance dir the
    // root gives — the same dir tugcast resolves from the same variable.

    private let platformRoot = URL(fileURLWithPath: "/Users/u/Library/Application Support/Tug", isDirectory: true)

    func testDataRootFollowsTugDataDirUnderTheHarness() {
        let root = DataRoot.resolve(
            env: ["TUGAPP_TEST_SOCKET": "/s.sock", "TUG_DATA_DIR": "/tmp/x/data"],
            platformRoot: platformRoot
        )
        XCTAssertEqual(root.path, "/tmp/x/data/Tug")
    }

    func testDataRootIgnoresTugDataDirWithoutTheHarness() {
        let root = DataRoot.resolve(env: ["TUG_DATA_DIR": "/tmp/x/data"], platformRoot: platformRoot)
        XCTAssertEqual(root, platformRoot)
    }

    func testDataRootIgnoresAnEmptyTugDataDir() {
        let root = DataRoot.resolve(
            env: ["TUGAPP_TEST_SOCKET": "/s.sock", "TUG_DATA_DIR": ""],
            platformRoot: platformRoot
        )
        XCTAssertEqual(root, platformRoot)
    }

    func testIsolationMeasuresLedgersAgainstTheMovedInstanceDir() {
        let moved = DataRoot.resolve(
            env: ["TUGAPP_TEST_SOCKET": "/s.sock", "TUG_DATA_DIR": "/tmp/x/data"],
            platformRoot: platformRoot
        ).appendingPathComponent("instances/apptest-shoot-x").path
        XCTAssertEqual(
            SubjectDoor.isolationFailures(env: isolatedEnv(moved), instanceId: "apptest-shoot-x", dataDir: moved),
            []
        )
        // Ledgers left under the live root are not inside the moved instance.
        XCTAssertEqual(
            SubjectDoor.isolationFailures(env: isolatedEnv(dataDir), instanceId: "apptest-shoot-x", dataDir: moved),
            SubjectDoor.isolationVariables
        )
    }

    func testIsolationRefusesASiblingSharingThePrefix() {
        var env = isolatedEnv(dataDir)
        env["TUG_SESSIONS_DB"] = "\(dataDir)2/sessions.db"
        let failures = SubjectDoor.isolationFailures(env: env, instanceId: "apptest-shoot-x", dataDir: dataDir)
        XCTAssertEqual(failures, ["TUG_SESSIONS_DB"])
    }

    func testIsolationResolvesSymlinksAndPrivate() throws {
        // `/tmp` is a link to `/private/tmp`: a data dir named one way and
        // ledgers named the other are one place.
        let leaf = "subject-door-\(UUID().uuidString)"
        let real = "/private/tmp/\(leaf)"
        try FileManager.default.createDirectory(atPath: real, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(atPath: real) }
        XCTAssertEqual(
            SubjectDoor.isolationFailures(env: isolatedEnv("/tmp/\(leaf)"), instanceId: "apptest-shoot-x", dataDir: real),
            []
        )
        XCTAssertEqual(
            SubjectDoor.isolationFailures(env: isolatedEnv(real), instanceId: "apptest-shoot-x", dataDir: "/tmp/\(leaf)"),
            []
        )
        // A link inside the data dir that points out of it is outside.
        let outside = "/private/tmp/\(leaf)-outside"
        try FileManager.default.createDirectory(atPath: outside, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(atPath: outside) }
        try FileManager.default.createSymbolicLink(atPath: "\(real)/escape", withDestinationPath: outside)
        var env = isolatedEnv(real)
        env["TUG_CHANGES_DB"] = "\(real)/escape/changes.db"
        XCTAssertEqual(SubjectDoor.isolationFailures(env: env, instanceId: "apptest-shoot-x", dataDir: real), ["TUG_CHANGES_DB"])
    }

    // MARK: Request fields

    func testRequestIdIsAnIntegerAndNothingElse() {
        XCTAssertEqual(SubjectDoor.requestId(7), 7)
        XCTAssertEqual(SubjectDoor.requestId(NSNumber(value: 7.0)), 7)
        XCTAssertNil(SubjectDoor.requestId(7.5))
        XCTAssertNil(SubjectDoor.requestId(true))
        XCTAssertNil(SubjectDoor.requestId("7"))
        XCTAssertNil(SubjectDoor.requestId(nil))
    }

    func testTimeoutIsClampedOrRefusedNeverTrapped() throws {
        XCTAssertEqual(try SubjectDoor.timeoutMs(nil, fallback: 5000, verb: "wait"), 5000)
        XCTAssertEqual(try SubjectDoor.timeoutMs(250, fallback: 5000, verb: "wait"), 250)
        XCTAssertEqual(try SubjectDoor.timeoutMs(1e300, fallback: 5000, verb: "wait"), SubjectDoor.longestTimeoutMs)
        for bad: Any in [-1, Double.nan, Double.infinity, true, "100"] {
            XCTAssertThrowsError(try SubjectDoor.timeoutMs(bad, fallback: 5000, verb: "wait"), "\(bad)") { error in
                XCTAssertEqual((error as? SubjectDoor.DoorError)?.name, "ProtocolError")
            }
        }
    }

    // MARK: Settled

    func testBodiesPaintedIgnoresSparesAndHiddenBodies() {
        let rows: [[String: Any]] = [
            ["cardId": NSNull(), "visible": true, "painted": false],
            ["cardId": "hidden", "visible": false, "painted": false],
            ["cardId": "shown", "visible": true, "painted": true],
        ]
        XCTAssertTrue(SubjectDoor.bodiesPainted(rows))
    }

    func testBodiesPaintedWaitsOnAShownUnpaintedBody() {
        let rows: [[String: Any]] = [
            ["cardId": "shown", "visible": true, "painted": true],
            ["cardId": "late", "visible": true, "painted": false],
        ]
        XCTAssertFalse(SubjectDoor.bodiesPainted(rows))
    }

    func testBodiesPaintedWaitsOnACardWithNoBodyYet() {
        let rows: [[String: Any]] = [["cardId": "shown", "visible": true, "painted": true]]
        XCTAssertTrue(SubjectDoor.bodiesPainted(rows, expected: ["shown"]))
        XCTAssertFalse(SubjectDoor.bodiesPainted(rows, expected: ["shown", "coming"]))
    }

    func testBodiesPaintedWaitsWhileABodyFadesOrMoves() {
        let frame: [String: Any] = ["x": 0, "y": 0, "width": 100, "height": 100]
        let still: [String: Any] = ["cardId": "a", "visible": true, "painted": true, "opacity": 1,
                                    "frame": frame, "presentedFrame": frame, "beatsPlanId": NSNull(), "inHand": false]
        XCTAssertTrue(SubjectDoor.bodiesPainted([still]))
        var fading = still
        fading["opacity"] = 0.5
        XCTAssertFalse(SubjectDoor.bodiesPainted([fading]))
        var moving = still
        moving["presentedFrame"] = ["x": 12, "y": 0, "width": 100, "height": 100]
        XCTAssertFalse(SubjectDoor.bodiesPainted([moving]))
        var beating = still
        beating["beatsPlanId"] = 3
        XCTAssertFalse(SubjectDoor.bodiesPainted([beating]))
        var held = still
        held["inHand"] = true
        XCTAssertFalse(SubjectDoor.bodiesPainted([held]))
    }

    // MARK: Acts

    func testEachActKindBecomesItsHarnessVerb() throws {
        let key = try SubjectDoor.harnessVerb(forAct: ["kind": "key", "key": "k", "modifiers": ["cmd"]])
        XCTAssertEqual(key["method"] as? String, "nativeKey")
        XCTAssertEqual(key["modifiers"] as? [String], ["cmd"])

        let type = try SubjectDoor.harnessVerb(forAct: ["kind": "type", "text": "hello"])
        XCTAssertEqual(type["method"] as? String, "nativeType")
        XCTAssertEqual(type["text"] as? String, "hello")

        let click = try SubjectDoor.harnessVerb(forAct: ["kind": "click", "x": 12, "y": 40.5, "clickCount": 2])
        XCTAssertEqual(click["method"] as? String, "nativeClick")
        XCTAssertEqual(click["x"] as? Double, 12)
        XCTAssertEqual(click["y"] as? Double, 40.5)
        XCTAssertEqual(click["clickCount"] as? Int, 2)

        let drag = try SubjectDoor.harnessVerb(forAct: [
            "kind": "drag", "from": ["x": 1, "y": 2], "to": ["x": 3, "y": 4], "steps": 5, "stepDelayMs": 16,
        ])
        XCTAssertEqual(drag["method"] as? String, "nativeDrag")
        XCTAssertEqual(drag["from"] as? [String: Double], ["x": 1, "y": 2])
        XCTAssertEqual(drag["to"] as? [String: Double], ["x": 3, "y": 4])
        XCTAssertEqual(drag["interpolationSteps"] as? Int, 5)
        XCTAssertEqual(drag["interpolationDelayMs"] as? Int, 16)

        let menu = try SubjectDoor.harnessVerb(forAct: ["kind": "menu", "identifier": "tug.view.zoomIn"])
        XCTAssertEqual(menu["method"] as? String, "performMenuItem")
        XCTAssertEqual(menu["identifier"] as? String, "tug.view.zoomIn")
    }

    func testActRefusesAnUnknownKindAndAMissingField() {
        XCTAssertThrowsError(try SubjectDoor.harnessVerb(forAct: ["kind": "swipe"])) { error in
            let door = error as? SubjectDoor.DoorError
            XCTAssertEqual(door?.name, "ProtocolError")
            XCTAssertTrue(door?.message.contains("swipe") ?? false)
        }
        XCTAssertThrowsError(try SubjectDoor.harnessVerb(forAct: ["kind": "click", "x": 1])) { error in
            let door = error as? SubjectDoor.DoorError
            XCTAssertEqual(door?.name, "ProtocolError")
            XCTAssertTrue(door?.message.contains("y") ?? false)
        }
    }

    func testActRefusesBooleansWhereNumbersBelong() {
        XCTAssertThrowsError(try SubjectDoor.harnessVerb(forAct: ["kind": "drag", "from": ["x": true, "y": 2], "to": ["x": 3, "y": 4]]))
        XCTAssertThrowsError(try SubjectDoor.harnessVerb(forAct: ["kind": "click", "x": 1, "y": 2, "clickCount": true]))
        XCTAssertThrowsError(try SubjectDoor.harnessVerb(forAct: [
            "kind": "drag", "from": ["x": 1, "y": 2], "to": ["x": 3, "y": 4], "steps": false,
        ]))
    }
}
