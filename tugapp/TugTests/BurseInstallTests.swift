import XCTest

final class BurseInstallTests: XCTestCase {
    private func installs(
        profile: String = "release",
        environment: [String: String] = [:],
        isVirtualMachine: Bool = false
    ) -> Bool {
        BurseInstallDecision.installs(
            profile: profile, environment: environment, isVirtualMachine: isVirtualMachine)
    }

    func testTheReleasedAppInstalls() {
        XCTAssertTrue(installs())
        XCTAssertTrue(installs(environment: ["TUG_LAB": "0", "PATH": "/usr/bin"]))
    }

    func testADebugBuildNeverInstalls() {
        XCTAssertFalse(installs(profile: "debug"))
    }

    func testAnAppTestsAppNeverInstalls() {
        XCTAssertFalse(installs(environment: ["TUGAPP_APP_TEST": "1"]))
    }

    func testAnAppInALabGuestNeverInstalls() {
        XCTAssertFalse(installs(environment: ["TUG_LAB": "1"]))
        XCTAssertFalse(installs(isVirtualMachine: true))
    }
}
