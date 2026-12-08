import XCTest

// The claim: whichever way tugcast says why it is dying, the stall message
// gets it as one line (issue #178): a panic with both where it happened and
// what it said, a fatal error as tugcast wrote it, and never a warning.
final class TugcastCauseLineTests: XCTestCase {
    private func causes(in lines: [String]) -> [String] {
        var reader = TugcastCauseLine()
        return lines.compactMap { reader.take($0) }
    }

    func testRustsTwoLineReportIsJoined() {
        XCTAssertEqual(
            causes(in: [
                "thread 'main' (26278465) panicked at crates/tugcast/src/boot/feeds.rs:313:10:",
                "bootstrap workspace must be a valid directory",
                "note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace",
            ]),
            ["thread 'main' (26278465) panicked at crates/tugcast/src/boot/feeds.rs:313:10: "
                + "bootstrap workspace must be a valid directory"]
        )
    }

    func testTheGuardsOneLineReportIsTakenWhole() {
        let line = "tugcast: error: startup step \"moving snippets to jots\" panicked at "
            + "crates/tugcast/src/boot/supervisor.rs:1128:49: boom (thread main); tugcast starts without it"
        XCTAssertEqual(causes(in: [line]), [line])
    }

    func testAFatalErrorIsAReasonAndAWarningIsNot() {
        let fatal = "tugcast: error: tugbank unavailable at /x, cannot start without it"
        XCTAssertEqual(
            causes(in: [
                "tugcast: warning: failed to send ready message: Broken pipe",
                fatal,
            ]),
            [fatal]
        )
    }

    func testTheLastReasonIsTheOneThatEndedTheRun() {
        // A panic the guard caught, then the error tugcast exited on.
        let fatal = "tugcast: error: tugcode not found at /x; tugcast cannot run without it"
        XCTAssertEqual(
            causes(in: [
                "thread 'main' (1) panicked at a.rs:1:1:",
                "caught",
                fatal,
            ]).last,
            fatal
        )
    }
}
