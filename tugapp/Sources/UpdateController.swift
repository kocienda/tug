import AppKit
import Foundation
import Sparkle

/// Sparkle wrapper. Owns the `SPUUpdater` and Tug's own user driver, and
/// decides whether this bundle is allowed to update itself at all.
///
/// The updater is a bare `SPUUpdater` rather than an
/// `SPUStandardUpdaterController` because Tug presents every update state
/// itself — the pill, the popover, and the app-menu item — and Sparkle's
/// standard windows are gone [B01]. Everything below the presentation is
/// untouched: the same feed, the same signature verification, the same
/// installer.
///
/// Only the stable release identity (`dev.tugapp.app`) self-updates.
/// Debug and branch builds get rewritten bundle identifiers from
/// `assign-bundle-id.sh` and run out of DerivedData, and the nightly
/// identity has no feed of its own yet. `TUG_SPARKLE_FEED` overrides
/// both the gate and the feed URL so the update path can be exercised
/// against a locally served appcast.
///
/// References: the self-update design record, [P01], [P06], [P07]; the
/// non-modal update brief, [B01], [B07], [B09], [F04].
final class UpdateController: NSObject {
    /// Environment variable that both enables the updater and supplies
    /// the appcast URL, bypassing the bundle-identity gate.
    static let feedOverrideEnvVar = "TUG_SPARKLE_FEED"

    /// Rehearsal seam: a local file to hand Sparkle in place of the
    /// appcast's enclosure URL.
    ///
    /// This is the instrument the `file:` spike is run with, and the spike's
    /// answer is **no**: `SPUDownloader` refuses any scheme but http and
    /// https, in both downloader modes, so a host that owns the archive
    /// cannot hand it to Sparkle as a file path. The seam stays because the
    /// question is worth re-asking of a new Sparkle, and because the shape
    /// the refusal leaves standing — serving the local file over loopback
    /// http — arrives through this same delegate method.
    /// `tests/update/spike-file-enclosure.sh` runs it and records what
    /// happened. Read only alongside `TUG_SPARKLE_FEED`, so a shipping
    /// bundle pointed at the real feed cannot be aimed elsewhere by an
    /// environment variable.
    static let localEnclosureEnvVar = "TUG_SPARKLE_LOCAL_ENCLOSURE"

    /// Rehearsal seam: answer `install` to a found update without a person.
    ///
    /// The rehearsal's whole point is that a person watches it, so this is
    /// not for the rehearsal — it is for the scripted pass that has to reach
    /// `readyToInstall` unattended and report whether it got there. It stops
    /// *at* `readyToInstall`: nothing here ever answers install-and-relaunch,
    /// so the scripted pass never installs anything. Gated on the feed
    /// override for the same reason as the enclosure path above.
    static let autopilotEnvVar = "TUG_SPARKLE_AUTOPILOT"

    private static let stableBundleIdentifier = "dev.tugapp.app"

    private var updater: SPUUpdater?
    private let driver: TugUpdateDriver

    /// Sparkle's `SPUUpdater` and `SPUUserDriver` are both declared
    /// `NS_SWIFT_UI_ACTOR`, so `TugUpdateDriver` is `@MainActor` and every
    /// touch of either has to be isolated. `AppDelegate` is not, and making
    /// it so to reach one updater would be a concurrency refactor of a
    /// three-thousand-line file that nothing else here asks for. So the
    /// isolation stops at this class: every caller is already on the main
    /// thread — app launch, a menu action, a Sparkle callback — and
    /// `assumeIsolated` says so rather than hoping.
    override init() {
        driver = MainActor.assumeIsolated { TugUpdateDriver() }
        super.init()
    }

    /// A check asked for while Sparkle was still winding down the previous
    /// session. Fired from `didFinishUpdateCycleFor`; see `requestCheck()`.
    private var pendingCheck = false

    /// Called with every update snapshot that differs from the last. The
    /// app-menu item's title reads from it today; the deck's pill reads from
    /// it once the bridge lands.
    var onSnapshot: ((UpdateSnapshot) -> Void)?

    /// Called when Sparkle asks for a user-initiated update to be brought
    /// into focus — the one place in the whole flow that may raise anything
    /// [B06].
    var onFocusRequested: (() -> Void)?

    /// The current update state. Safe to read before the updater starts, in
    /// which case it is `idle`.
    var snapshot: UpdateSnapshot { MainActor.assumeIsolated { driver.snapshot } }

    /// True once Sparkle has been started. The "Check for Updates…" menu
    /// item is hidden while this is false.
    var isActive: Bool { updater != nil }

    private var feedOverride: String? {
        guard
            Diagnostics.onAtLaunch,
            let value = ProcessInfo.processInfo.environment[Self.feedOverrideEnvVar],
            !value.isEmpty
        else { return nil }
        return value
    }

    /// The local file to substitute for the enclosure, if the rehearsal
    /// asked for one and a feed override is in force.
    private var localEnclosure: URL? {
        guard
            feedOverride != nil,
            let path = ProcessInfo.processInfo.environment[Self.localEnclosureEnvVar],
            !path.isEmpty
        else { return nil }
        return URL(fileURLWithPath: path)
    }

    /// True when the scripted pass is driving this run.
    private var isAutopilot: Bool {
        feedOverride != nil
            && ProcessInfo.processInfo.environment[Self.autopilotEnvVar] == "install"
    }

    /// Start Sparkle if this bundle is eligible, otherwise do nothing.
    func startIfEligible() {
        MainActor.assumeIsolated { startIfEligibleOnMainActor() }
    }

    @MainActor
    private func startIfEligibleOnMainActor() {
        guard updater == nil else { return }

        if let feed = feedOverride {
            NSLog("UpdateController: starting with feed override \(feed)")
        } else {
            guard Bundle.main.bundleIdentifier == Self.stableBundleIdentifier else {
                NSLog(
                    "UpdateController: inactive — bundle identifier "
                        + "'\(Bundle.main.bundleIdentifier ?? "nil")' is not the stable release identity"
                )
                return
            }
            guard hasFeedConfiguration else {
                NSLog("UpdateController: inactive — SUFeedURL / SUPublicEDKey are not both set in Info.plist")
                return
            }
        }

        driver.onSnapshot = { [weak self] snapshot in
            // Logged for the same reason the consent floor below is: this
            // flow has no window of its own any more, so without a line per
            // transition the only way to watch an update run is a debugger
            // — and the end-to-end pass against a local appcast is run on a
            // release bundle, where there is not one.
            //
            // Both facilities, and they are not redundant. `NSLog` is what the
            // rehearsal watches, because `just update-rehearse` runs the bundle
            // in the foreground and reads these lines in the terminal. `TugLog`
            // is what `tugapp.log` gets, and every instruction about diagnosing
            // this flow says to read that file — so a transition that only ever
            // reached Console left the file silent for the whole of an update.
            TugLog.info("update", "stage", [
                TugLog.field("stage", snapshot.stage.rawValue),
                TugLog.field("version", snapshot.version.isEmpty ? "-" : snapshot.version),
                TugLog.field("build", snapshot.build.isEmpty ? "-" : snapshot.build),
                TugLog.field("percent", snapshot.percent.map(String.init) ?? "-"),
                TugLog.field("user_initiated", snapshot.userInitiated ? "yes" : "no"),
                TugLog.field("message", snapshot.message.isEmpty ? "-" : snapshot.message),
            ])
            NSLog(
                "UpdateController: %@ (version=%@ build=%@ percent=%@ userInitiated=%@)%@",
                snapshot.stage.rawValue,
                snapshot.version.isEmpty ? "-" : snapshot.version,
                snapshot.build.isEmpty ? "-" : snapshot.build,
                snapshot.percent.map(String.init) ?? "-",
                snapshot.userInitiated ? "yes" : "no",
                snapshot.message.isEmpty ? "" : " — \(snapshot.message)"
            )
            self?.onSnapshot?(snapshot)
            // The scripted pass's one decision. `available` is the only
            // stage that holds an `install` reply Sparkle is waiting on;
            // every later stage runs itself.
            if snapshot.stage == .available, self?.isAutopilot == true {
                NSLog("UpdateController: autopilot — answering install")
                self?.perform(.install)
            }
        }
        driver.onFocusRequested = { [weak self] in
            self?.onFocusRequested?()
        }
        driver.onCheckRequested = { [weak self] in
            self?.requestCheck()
        }

        let updater = SPUUpdater(
            hostBundle: Bundle.main,
            applicationBundle: Bundle.main,
            userDriver: driver,
            delegate: self
        )

        do {
            try updater.start()
        } catch {
            // Sparkle refuses to start on a misconfigured bundle. There is
            // no alert to raise — the standard controller's job was to put
            // one up, and this work removed it — so the updater simply stays
            // inactive and the menu item stays hidden, as it does for every
            // ineligible identity.
            NSLog("UpdateController: inactive — Sparkle refused to start: %@", error.localizedDescription)
            return
        }

        // Consent is not negotiable, and it must not rest on the
        // driver-delegate handoff alone: a release-configuration bundle was
        // observed downloading and installing a scheduled update in place,
        // with no bulletin and no Sparkle window, while the identical code
        // in a debug bundle correctly deferred. Whatever explains that
        // divergence, an updater that is explicitly forbidden from
        // downloading unattended cannot reach the install path. Set after
        // the updater has started so it survives Sparkle's own defaults
        // reading, and logged so the state is observable in a release
        // bundle without a debugger.
        updater.automaticallyDownloadsUpdates = false
        NSLog(
            "UpdateController: started (automaticallyDownloadsUpdates=%@, automaticallyChecksForUpdates=%@)",
            updater.automaticallyDownloadsUpdates ? "yes" : "no",
            updater.automaticallyChecksForUpdates ? "yes" : "no"
        )

        self.updater = updater

        if isAutopilot {
            // Nobody is going to pick Check for Updates…, and the scheduled
            // check is up to two hours away. Asking once is not enough: a
            // check that lands while Sparkle's launch cycle is still open is
            // held for `didFinishUpdateCycleFor`, and a cycle that ended
            // before the ask was recorded never releases it. So ask again
            // until the flow moves off `idle`, which is the one thing that
            // says a session took.
            NSLog("UpdateController: autopilot — asking for a check")
            autopilotCheck()
        }
    }

    /// Ask for a check, and keep asking every five seconds until the flow
    /// leaves `idle`. Scripted-pass only; see `autopilotEnvVar`.
    @MainActor
    private func autopilotCheck() {
        guard driver.snapshot.stage == .idle else { return }
        requestCheck()
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            MainActor.assumeIsolated { self?.autopilotCheck() }
        }
    }

    /// Apply a user decision — from the app menu today, from the deck's
    /// popover once the bridge lands. Safe to call when the updater never
    /// started, and safe to call with an action the current state has no
    /// reply for; both are ignored [B03].
    func perform(_ action: UpdateAction) {
        guard updater != nil else {
            // `tugapp.log`, not `NSLog`: this is the other way a press can
            // disappear without a trace, and the trace is the point.
            TugLog.warn("update", "action requested while the updater is inactive; ignoring", [
                TugLog.field("action", action.rawValue),
            ])
            return
        }
        MainActor.assumeIsolated { driver.perform(action) }
    }

    /// Ask the deck to show the update surface, in whatever state it holds.
    ///
    /// Publishes a snapshot whose reveal counter has moved and nothing else,
    /// so the flow is untouched: revealing is not something that happens to
    /// the update. The app-menu item calls this before it decides anything
    /// [B07], and Sparkle's own `showUpdateInFocus` reaches it through
    /// `onFocusRequested`.
    func requestReveal() {
        guard updater != nil else { return }
        MainActor.assumeIsolated { driver.requestReveal() }
    }

    /// Start a check, or hold it until Sparkle can accept one.
    ///
    /// Retry and Check for Updates both arrive here with a notice still
    /// standing — that is what the user is answering — and Tug's driver
    /// acknowledges that notice immediately before asking. Sparkle's
    /// acknowledgement does not end the session: it *dispatches* the abort to
    /// the next main-loop turn, so `sessionInProgress` is still true when the
    /// ask lands and `checkForUpdates()` logs and returns having done nothing.
    /// The visible symptom is a Retry button that clears the error and never
    /// checks again.
    ///
    /// So a check asked for mid-session is held rather than dropped, and
    /// `didFinishUpdateCycleFor` — Sparkle's own "the session is over" —
    /// releases it. No timer and no retry loop: the end of a cycle is an event
    /// Sparkle already reports.
    @MainActor
    private func requestCheck() {
        guard let updater else { return }
        guard !updater.sessionInProgress else {
            pendingCheck = true
            NSLog("UpdateController: check requested while a session is in progress — held until it ends")
            return
        }
        pendingCheck = false
        updater.checkForUpdates()
    }

    /// Both keys must be present for Sparkle to have a feed to fetch and a
    /// key to verify signatures against. A bundle built before the feed was
    /// configured stays inactive rather than starting a half-configured
    /// updater.
    private var hasFeedConfiguration: Bool {
        func nonEmptyString(_ key: String) -> Bool {
            let value = Bundle.main.object(forInfoDictionaryKey: key) as? String
            return !(value ?? "").isEmpty
        }
        return nonEmptyString("SUFeedURL") && nonEmptyString("SUPublicEDKey")
    }
}

// MARK: - SPUUpdaterDelegate

extension UpdateController: SPUUpdaterDelegate {
    /// Returning nil lets the Info.plist `SUFeedURL` rule, which is the
    /// sanctioned way to override the feed (`setFeedURL` is discouraged).
    func feedURLString(for updater: SPUUpdater) -> String? {
        feedOverride
    }

    /// Point Sparkle's enclosure download at a local file when one is named
    /// ([F11], [B10] of the wizard-downloads brief).
    ///
    /// Sparkle hands the request over mutable precisely so a delegate can
    /// re-point it, and the EdDSA signature is verified on whatever arrives,
    /// so a rewrite changes the route and not the trust. What it may not
    /// change is the *scheme*: `SPUDownloader` rejects anything but http and
    /// https before it starts, which is what the spike found. A `file:` URL
    /// set here fails the download immediately; see `localEnclosureEnvVar`.
    func updater(
        _ updater: SPUUpdater,
        willDownloadUpdate item: SUAppcastItem,
        with request: NSMutableURLRequest
    ) {
        guard let local = localEnclosure else { return }
        NSLog("UpdateController: rewriting the enclosure to %@", local.path)
        request.url = local
    }

    /// Sparkle's own signal that a session is over and a new one may start.
    /// Releases a check `requestCheck()` had to hold, on the next main-loop
    /// turn so Sparkle finishes unwinding this cycle before the next begins.
    func updater(
        _ updater: SPUUpdater,
        didFinishUpdateCycleFor updateCheck: SPUUpdateCheck,
        error: (any Error)?
    ) {
        guard pendingCheck else { return }
        pendingCheck = false
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated { self?.requestCheck() }
        }
    }
}
