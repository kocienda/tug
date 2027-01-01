import CoreGraphics
import XCTest

// The main window fits the screen it is on: never larger than the screen's
// visible frame inset by the margin, with a resize minimum the screen can
// hold, and the origin clamped onto it.
final class ScreenFitTests: XCTestCase {
    private let preferred = CGSize(width: 1200, height: 1000)
    private let fraction: CGFloat = 0.8
    private let margin: CGFloat = 3

    /// A 27" display's visible frame, below a menu bar.
    private let large = CGRect(x: 0, y: 0, width: 2560, height: 1415)
    /// A 13" laptop's visible frame at its default resolution.
    private let laptop = CGRect(x: 0, y: 0, width: 1470, height: 880)
    /// The same laptop at a reduced resolution.
    private let reduced = CGRect(x: 0, y: 0, width: 1024, height: 640)

    private func fit(
        _ frame: CGRect, on visible: CGRect, _ occasion: ScreenFit.Occasion, clampOrigin: Bool = true
    ) -> ScreenFit.Result {
        ScreenFit.fit(
            frame: frame, visible: visible, occasion: occasion,
            preferredMinimum: preferred, fraction: fraction, margin: margin,
            clampOrigin: clampOrigin
        )
    }

    func testTheMinimumIsThePreferredSizeWhereTheScreenHoldsIt() {
        let result = fit(CGRect(x: 100, y: 100, width: 1500, height: 1100), on: large, .refit)
        XCTAssertEqual(result.minSize, preferred)
    }

    func testTheMinimumIsTheScreenWhereTheScreenIsSmaller() {
        let result = fit(CGRect(x: 0, y: 0, width: 1200, height: 1000), on: laptop, .refit)
        XCTAssertEqual(result.minSize, CGSize(width: 1200, height: 874))
        let small = fit(CGRect(x: 0, y: 0, width: 1200, height: 1000), on: reduced, .refit)
        XCTAssertEqual(small.minSize, CGSize(width: 1018, height: 634))
    }

    func testFirstLaunchTakesTheFractionAndCentres() {
        let result = fit(CGRect(x: 0, y: 0, width: 1, height: 1), on: large, .firstLaunch)
        XCTAssertEqual(result.frame.size, CGSize(width: 2048, height: 1132))
        XCTAssertTrue(result.center)
    }

    func testFirstLaunchOnASmallScreenFillsTheRegion() {
        let result = fit(CGRect(x: 0, y: 0, width: 1, height: 1), on: reduced, .firstLaunch)
        XCTAssertEqual(result.frame.size, CGSize(width: 1018, height: 634))
    }

    func testARestoredFrameIsCappedToTheFraction() {
        let result = fit(CGRect(x: 0, y: 0, width: 2500, height: 1400), on: large, .restored)
        XCTAssertEqual(result.frame.size, CGSize(width: 2048, height: 1132))
        XCTAssertFalse(result.center)
    }

    func testARefitKeepsAUserSizeTheScreenStillHolds() {
        let frame = CGRect(x: 10, y: 10, width: 2500, height: 1400)
        let result = fit(frame, on: large, .refit)
        XCTAssertEqual(result.frame, frame)
    }

    func testARefitShrinksAWindowLargerThanItsNewScreen() {
        // A window sized on a large display after the resolution drops.
        let frame = CGRect(x: 300, y: 200, width: 1600, height: 1100)
        let result = fit(frame, on: reduced, .refit)
        XCTAssertEqual(result.frame, CGRect(x: 3, y: 3, width: 1018, height: 634))
        XCTAssertTrue(ScreenFit.region(visible: reduced, margin: margin).contains(result.frame))
    }

    func testARefitOnAnotherDisplayLandsOnIt() {
        // A second display to the right, with its own origin.
        let right = CGRect(x: 2560, y: 0, width: 1470, height: 880)
        let frame = CGRect(x: 2400, y: 100, width: 1300, height: 1000)
        let result = fit(frame, on: right, .refit)
        XCTAssertEqual(result.frame, CGRect(x: 2563, y: 3, width: 1300, height: 874))
    }

    func testARefitDuringADragLeavesTheOriginAlone() {
        let frame = CGRect(x: 2400, y: 100, width: 1300, height: 1000)
        let right = CGRect(x: 2560, y: 0, width: 1470, height: 880)
        let result = fit(frame, on: right, .refit, clampOrigin: false)
        XCTAssertEqual(result.frame.origin, frame.origin)
        XCTAssertEqual(result.frame.size, CGSize(width: 1300, height: 874))
    }

    func testAWindowSmallerThanTheMinimumIsRaisedToIt() {
        let result = fit(CGRect(x: 50, y: 50, width: 800, height: 600), on: large, .refit)
        XCTAssertEqual(result.frame.size, preferred)
    }

    // MARK: - The deck's fit factor

    private let floor = CGSize(width: 1200, height: 800)

    func testAWindowAtOrAboveTheFloorFitsAtOne() {
        XCTAssertEqual(ScreenFit.fitFactor(content: CGSize(width: 1200, height: 800), floor: floor), 1)
        XCTAssertEqual(ScreenFit.fitFactor(content: CGSize(width: 2500, height: 1400), floor: floor), 1)
    }

    func testTheSideThatBindsSetsTheFactor() {
        // Height binds: 640 ÷ 800.
        XCTAssertEqual(ScreenFit.fitFactor(content: CGSize(width: 1400, height: 640), floor: floor), 0.8, accuracy: 1e-9)
        // Width binds: 900 ÷ 1200.
        XCTAssertEqual(ScreenFit.fitFactor(content: CGSize(width: 900, height: 780), floor: floor), 0.75, accuracy: 1e-9)
    }

    func testAnEmptyContentOrFloorFitsAtOne() {
        XCTAssertEqual(ScreenFit.fitFactor(content: .zero, floor: floor), 1)
        XCTAssertEqual(ScreenFit.fitFactor(content: CGSize(width: 900, height: 600), floor: .zero), 1)
    }

    func testTheDrawnFactorIsTheUsersZoomTimesTheFit() {
        XCTAssertEqual(ScreenFit.drawnZoom(user: 1, fit: 0.8, lowest: 0.5, highest: 2), 0.8, accuracy: 1e-9)
        XCTAssertEqual(ScreenFit.drawnZoom(user: 1.25, fit: 0.8, lowest: 0.5, highest: 2), 1, accuracy: 1e-9)
        XCTAssertEqual(ScreenFit.drawnZoom(user: 0.9, fit: 1, lowest: 0.5, highest: 2), 0.9, accuracy: 1e-9)
    }

    func testTheDrawnFactorStaysInsideTheZoomBounds() {
        XCTAssertEqual(ScreenFit.drawnZoom(user: 0.5, fit: 0.6, lowest: 0.5, highest: 2), 0.5)
        XCTAssertEqual(ScreenFit.drawnZoom(user: 3, fit: 1, lowest: 0.5, highest: 2), 2)
    }

    func testTheDrawnFactorIsTakenDownToAWholePercent() {
        // 1 × 640 ÷ 873 = 0.7331…
        XCTAssertEqual(ScreenFit.drawnZoom(user: 1, fit: 640.0 / 873.0, lowest: 0.5, highest: 2), 0.73, accuracy: 1e-9)
        // 0.7 × 1 stays 0.7 despite 0.7 × 100 = 69.99…
        XCTAssertEqual(ScreenFit.drawnZoom(user: 0.7, fit: 1, lowest: 0.5, highest: 2), 0.7, accuracy: 1e-9)
    }

    // A 1 px border is one device px under a scale of 2, and WebKit loses it
    // at a scale that is not whole.
    func testEveryRasterUnderTwoIsWholeAndNoCoarserThanItIsShown() {
        for backing: CGFloat in [1, 2] {
            for percent in 50...200 {
                let factor = CGFloat(percent) / 100
                let scale = ScreenFit.rasterScale(backing: backing, factor: factor)
                XCTAssertGreaterThanOrEqual(scale, backing * factor - 1e-4, "\(percent)% at \(backing)x")
                XCTAssertLessThanOrEqual(scale, max(3, backing * factor), "\(percent)% at \(backing)x")
                if scale < 2 || backing * factor < 2 - 1e-4 {
                    XCTAssertEqual(scale, scale.rounded(), "\(percent)% at \(backing)x")
                }
            }
        }
    }

    func testTheRasterAtTheZoomLevels() {
        XCTAssertEqual(ScreenFit.rasterScale(backing: 2, factor: 0.5), 1)
        XCTAssertEqual(ScreenFit.rasterScale(backing: 2, factor: 0.7), 2)
        XCTAssertEqual(ScreenFit.rasterScale(backing: 2, factor: 0.8), 3)
        XCTAssertEqual(ScreenFit.rasterScale(backing: 2, factor: 0.9), 3)
        XCTAssertEqual(ScreenFit.rasterScale(backing: 2, factor: 1.25), 2.5)
        XCTAssertEqual(ScreenFit.rasterScale(backing: 2, factor: 2), 4)
        XCTAssertEqual(ScreenFit.rasterScale(backing: 1, factor: 0.8), 2)
    }
}
