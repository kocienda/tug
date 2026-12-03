import XCTest

final class KeepAwakeDecisionTests: XCTestCase {
    private func hold(
        wanted: Bool = true,
        onCharger: Bool = false,
        level: Int? = 50,
        floor: Int? = 20,
        wasHeld: Bool = true
    ) -> Bool {
        KeepAwakeDecision.hold(
            wanted: wanted, onCharger: onCharger, level: level, floor: floor, wasHeld: wasHeld)
    }

    func testNothingIsHeldWhenTugcastDoesNotAsk() {
        XCTAssertFalse(hold(wanted: false))
        XCTAssertFalse(hold(wanted: false, onCharger: true))
    }

    func testTheBatteryAboveTheFloorHolds() {
        XCTAssertTrue(hold(level: 50))
        XCTAssertTrue(hold(level: 20), "at the floor is not below it")
    }

    func testTheBatteryBelowTheFloorLetsGo() {
        XCTAssertFalse(hold(level: 19))
        XCTAssertFalse(hold(level: 4, floor: 5))
    }

    func testTheChargerOverridesTheFloor() {
        XCTAssertTrue(hold(onCharger: true, level: 3))
        XCTAssertTrue(hold(onCharger: true, level: 3, wasHeld: false))
    }

    func testNeverAndAMacWithNoBatteryAlwaysHold() {
        XCTAssertTrue(hold(level: 2, floor: nil))
        XCTAssertTrue(hold(level: nil, floor: 20, wasHeld: false))
    }

    func testOnceLetGoTheHoldReturnsOnlyFivePointsAboveTheFloor() {
        XCTAssertFalse(hold(level: 20, wasHeld: false))
        XCTAssertFalse(hold(level: 24, wasHeld: false))
        XCTAssertTrue(hold(level: 25, wasHeld: false))
        XCTAssertEqual(KeepAwakeDecision.rearmMargin, 5)
    }
}
