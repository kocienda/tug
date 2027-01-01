import CoreGraphics
import Foundation

/// The main window's fit to the screen it is on: the frame it may occupy and
/// the smallest size it may be resized to, given that screen's visible frame.
///
/// The window never stands larger than its screen and never has a resize
/// minimum the screen cannot hold. The minimum is the deck's preferred size
/// where the screen has room for it, and the screen itself where it does not,
/// so a small or reduced-resolution display always yields a window that fits.
///
/// Pure arithmetic over rects in screen points, Foundation and CoreGraphics
/// only, so `TugTests` compiles it. `MainWindow.applyScreenFitConstraints`
/// reads the window's own screen and applies what this returns, at launch and
/// whenever that screen, or the window's choice of screen, changes.
enum ScreenFit {
    /// Why the fit is being taken.
    enum Occasion: Equatable {
        /// First launch, no saved frame: size to `fraction` of the visible
        /// frame and centre.
        case firstLaunch
        /// A frame restored from the autosave at launch: capped to
        /// `fraction` of the visible frame, so a frame saved on a large
        /// monitor opens comfortably on a laptop.
        case restored
        /// The screen changed under a window already on it (resolution,
        /// display added or removed, Dock or menu bar, or the window moving
        /// to another display): capped to the fit region only, so a size the
        /// user chose survives whenever the screen still holds it.
        case refit
    }

    /// What the window should be.
    struct Result: Equatable {
        /// The frame to set.
        var frame: CGRect
        /// The resize minimum to set.
        var minSize: CGSize
        /// Whether the window should be centred on its screen after the
        /// frame is set (first launch only).
        var center: Bool
    }

    /// The region a window may occupy on a screen whose visible frame is
    /// `visible`: that frame inset by `margin` on every side, so a fitted
    /// window keeps a small gap from the screen edges instead of sitting
    /// flush.
    static func region(visible: CGRect, margin: CGFloat) -> CGRect {
        visible.insetBy(dx: margin, dy: margin)
    }

    /// The resize minimum: `preferred`, capped to the fit region so the
    /// window can always be made to fit the screen.
    static func minimum(preferred: CGSize, region: CGRect) -> CGSize {
        CGSize(
            width: min(preferred.width, region.width),
            height: min(preferred.height, region.height)
        )
    }

    /// The fitted frame and minimum for a window at `frame` on a screen whose
    /// visible frame is `visible`.
    ///
    /// - `preferredMinimum`: the size the window keeps where the screen has
    ///   room for it.
    /// - `fraction`: the share of the visible frame a first-launch window
    ///   takes, and the cap on a restored one.
    /// - `margin`: the gap kept from every edge of the visible frame.
    /// - `clampOrigin`: whether to move the window wholly onto the region. A
    ///   refit taken while the user is dragging the window between displays
    ///   leaves the origin alone, so the fit never fights the drag.
    static func fit(
        frame: CGRect,
        visible: CGRect,
        occasion: Occasion,
        preferredMinimum: CGSize,
        fraction: CGFloat,
        margin: CGFloat,
        clampOrigin: Bool = true
    ) -> Result {
        let region = region(visible: visible, margin: margin)
        let minSize = minimum(preferred: preferredMinimum, region: region)

        switch occasion {
        case .firstLaunch:
            // `fraction` of the visible frame, floored at the (already
            // screen-capped) minimum and capped at the fit region.
            let size = CGSize(
                width: min(region.width, max(visible.width * fraction, minSize.width)),
                height: min(region.height, max(visible.height * fraction, minSize.height))
            )
            return Result(frame: CGRect(origin: frame.origin, size: size), minSize: minSize, center: true)

        case .restored, .refit:
            let capW = occasion == .restored
                ? min(region.width, max(visible.width * fraction, minSize.width))
                : region.width
            let capH = occasion == .restored
                ? min(region.height, max(visible.height * fraction, minSize.height))
                : region.height
            var fitted = frame
            // Capped to the region and floored at the minimum, which the
            // region already holds, so the size is always one the screen can
            // show and the window can be resized to.
            fitted.size.width = max(minSize.width, min(frame.width, capW))
            fitted.size.height = max(minSize.height, min(frame.height, capH))
            if clampOrigin {
                fitted.origin = Self.clampOrigin(frame: fitted, into: region)
            }
            return Result(frame: fitted, minSize: minSize, center: false)
        }
    }

    /// Shift `frame`'s origin so the whole rect lies within `region`.
    /// `frame` is assumed no larger than `region` in either dimension (the
    /// caller caps the size first), so the clamp can always satisfy both
    /// edges.
    static func clampOrigin(frame: CGRect, into region: CGRect) -> CGPoint {
        var x = frame.origin.x
        var y = frame.origin.y
        x = min(x, region.maxX - frame.width)
        x = max(x, region.minX)
        y = min(y, region.maxY - frame.height)
        y = max(y, region.minY)
        return CGPoint(x: x, y: y)
    }

    // MARK: - The deck's fit factor

    /// The factor a window's content must scale the deck by so the deck,
    /// laid out at `floor` layout px, is drawn whole inside `content`: 1 when
    /// the content holds the floor, below 1 by whichever side binds when it
    /// does not. Derived from the window, never persisted.
    static func fitFactor(content: CGSize, floor: CGSize) -> CGFloat {
        guard content.width > 0, content.height > 0, floor.width > 0, floor.height > 0 else { return 1 }
        return min(1, content.width / floor.width, content.height / floor.height)
    }

    /// The factor the deck is drawn at: the user's own zoom × the fit
    /// factor, clamped to the zoom bounds. A screen too small for even the
    /// lower bound draws at it, and the window is still fit to the screen.
    /// Taken down to a whole percent, the grid the deck reads factors on
    /// (`normalizeFactor` in `tugdeck/src/lib/page-zoom-store.ts`), so the
    /// host's ground and the deck draw one number and the deck never stands
    /// a fraction past the window.
    static func drawnZoom(user: CGFloat, fit: CGFloat, lowest: CGFloat, highest: CGFloat) -> CGFloat {
        let percent = (user * fit * 100 + 1e-6).rounded(.down) / 100
        return min(highest, max(lowest, percent))
    }

    /// The device scale a page drawn at `factor` rasterizes its layers at:
    /// the size they are shown, or a whole number above it.
    ///
    /// WebKit snaps a rounded box's right and bottom edges to device px from
    /// the fraction of its position alone, which is only right when a layout
    /// px is a whole number of them. At any other scale its outer and inner
    /// edges can land a device px apart from where they should, so a 1 px
    /// border, one device px below a scale of 2, is drawn double or not at
    /// all. Under 2 the scale is therefore whole, and the least that is 1.4
    /// times the size shown: a raster only just larger than its picture reads
    /// soft, and one over twice it is sampled with gaps, so a line's weight
    /// varies. From 2 up a border is two device px and is never lost, and the
    /// scale is the size shown exactly.
    static func rasterScale(backing: CGFloat, factor: CGFloat) -> CGFloat {
        let shown = backing * factor
        let whole = shown.rounded()
        if whole >= 1, abs(shown - whole) < 1e-4 { return whole }
        return shown >= 2 ? shown : (shown * 1.4 - 1e-4).rounded(.up)
    }
}
