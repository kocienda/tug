import XCTest

// The filesystem half of the interface build, driven against a temp
// directory laid out like a checkout: the staleness rule against its
// build stamp, and the staged swap that leaves `dist` untouched unless a
// build succeeded.
final class DistBuildTests: XCTestCase {
    private var root: URL!
    private var deck: URL!
    private var proto: URL!
    private var capabilities: URL!
    private let fm = FileManager.default

    override func setUpWithError() throws {
        root = fm.temporaryDirectory.appendingPathComponent("DistBuildTests-\(UUID().uuidString)")
        deck = root.appendingPathComponent("tugdeck")
        proto = root.appendingPathComponent("tugproto/src")
        capabilities = root.appendingPathComponent("capabilities")
        for dir in [deck, proto, capabilities] {
            try fm.createDirectory(at: dir!, withIntermediateDirectories: true)
        }
        try write("tugdeck/src/main.tsx", "main")
        try write("tugdeck/postcss-tug-color.ts", "postcss")
        try write("tugproto/src/index.ts", "proto")
        try write("capabilities/LATEST", "1")
    }

    override func tearDownWithError() throws {
        try? fm.removeItem(at: root)
    }

    // MARK: - Helpers

    private func write(_ relative: String, _ text: String, age: TimeInterval = 600) throws {
        let url = root.appendingPathComponent(relative)
        try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try text.write(to: url, atomically: true, encoding: .utf8)
        try setAge(relative, age)
    }

    /// Set a file's modification date to `age` seconds before now.
    private func setAge(_ relative: String, _ age: TimeInterval) throws {
        let url = root.appendingPathComponent(relative)
        try fm.setAttributes([.modificationDate: Date().addingTimeInterval(-age)], ofItemAtPath: url.path)
    }

    /// A built dist whose stamp reads 60 s ago: older than nothing touched
    /// since, newer than every input `setUp` wrote.
    private func makeBuiltDist() throws {
        let dist = deck.appendingPathComponent("dist")
        try fm.createDirectory(at: dist, withIntermediateDirectories: true)
        try "<html>".write(to: dist.appendingPathComponent("index.html"), atomically: true, encoding: .utf8)
        try DistBuild.writeStamp(Date().addingTimeInterval(-60), in: dist)
    }

    private func isStale() -> Bool {
        DistBuild.isStale(deckDir: deck, extraRoots: [proto, capabilities], fileManager: fm)
    }

    // MARK: - Staleness

    func testStaleWithNoDist() {
        XCTAssertTrue(isStale())
    }

    func testStaleWithDistButNoStamp() throws {
        try fm.createDirectory(at: deck.appendingPathComponent("dist"), withIntermediateDirectories: true)
        XCTAssertTrue(isStale())
    }

    func testStaleWithUnreadableStamp() throws {
        try makeBuiltDist()
        try "not a time".write(to: deck.appendingPathComponent("dist/.tug-build-stamp"), atomically: true, encoding: .utf8)
        XCTAssertTrue(isStale())
    }

    func testFreshWhenEveryInputIsOlderThanTheStamp() throws {
        try makeBuiltDist()
        XCTAssertFalse(isStale())
    }

    func testStaleAfterASourceEdit() throws {
        try makeBuiltDist()
        try setAge("tugdeck/src/main.tsx", 1)
        XCTAssertTrue(isStale())
    }

    func testStaleAfterAnEditOutsideTheDeck() throws {
        try makeBuiltDist()
        try setAge("tugproto/src/index.ts", 1)
        XCTAssertTrue(isStale())
    }

    func testStaleAfterACapabilitiesEdit() throws {
        try makeBuiltDist()
        try setAge("capabilities/LATEST", 1)
        XCTAssertTrue(isStale())
    }

    func testStaleAfterATopLevelDeckFileEdit() throws {
        try makeBuiltDist()
        try setAge("tugdeck/postcss-tug-color.ts", 1)
        XCTAssertTrue(isStale())
    }

    func testFreshWhenOnlySkippedDirectoriesChanged() throws {
        try makeBuiltDist()
        try write("tugdeck/src/__tests__/a.test.ts", "test", age: 1)
        try write("tugdeck/node_modules/pkg/index.js", "dep", age: 1)
        try write("tugdeck/dist/assets/app.js", "built", age: 1)
        try write("tugdeck/.cache/x", "hidden", age: 1)
        XCTAssertFalse(isStale())
    }

    func testMissingExtraRootIsSkipped() throws {
        try makeBuiltDist()
        try fm.removeItem(at: capabilities)
        XCTAssertFalse(isStale())
    }

    func testStampRoundTripsToTheMillisecond() throws {
        let dir = root.appendingPathComponent("stamp")
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let time = Date(timeIntervalSince1970: 1_765_000_000.123)
        try DistBuild.writeStamp(time, in: dir)
        let read = try XCTUnwrap(DistBuild.readStamp(in: dir, fileManager: fm))
        XCTAssertEqual(read.timeIntervalSince1970, time.timeIntervalSince1970, accuracy: 0.0005)
    }

    // MARK: - The swap

    private func stage(_ contents: String) throws {
        let staging = deck.appendingPathComponent("dist.building")
        try fm.createDirectory(at: staging, withIntermediateDirectories: true)
        try contents.write(to: staging.appendingPathComponent("index.html"), atomically: true, encoding: .utf8)
    }

    private func distIndex() throws -> String {
        try String(contentsOf: deck.appendingPathComponent("dist/index.html"), encoding: .utf8)
    }

    func testPromoteReplacesAnExistingDist() throws {
        try makeBuiltDist()
        try stage("new")
        try DistBuild.promote(deckDir: deck, fileManager: fm)
        XCTAssertEqual(try distIndex(), "new")
        XCTAssertFalse(fm.fileExists(atPath: deck.appendingPathComponent("dist.previous").path))
        XCTAssertFalse(fm.fileExists(atPath: deck.appendingPathComponent("dist.building").path))
    }

    func testPromoteWithNoDistYet() throws {
        try stage("first")
        try DistBuild.promote(deckDir: deck, fileManager: fm)
        XCTAssertEqual(try distIndex(), "first")
        XCTAssertFalse(fm.fileExists(atPath: deck.appendingPathComponent("dist.building").path))
    }

    func testPromoteWithNothingStagedKeepsTheDist() throws {
        try makeBuiltDist()
        XCTAssertThrowsError(try DistBuild.promote(deckDir: deck, fileManager: fm))
        XCTAssertEqual(try distIndex(), "<html>")
        XCTAssertFalse(fm.fileExists(atPath: deck.appendingPathComponent("dist.previous").path))
    }

    func testDiscardStagingLeavesTheDistAsItWas() throws {
        try makeBuiltDist()
        let before = try Data(contentsOf: deck.appendingPathComponent("dist/index.html"))
        try stage("broken")
        DistBuild.discardStaging(deckDir: deck, fileManager: fm)
        XCTAssertFalse(fm.fileExists(atPath: deck.appendingPathComponent("dist.building").path))
        XCTAssertEqual(try Data(contentsOf: deck.appendingPathComponent("dist/index.html")), before)
    }
}
