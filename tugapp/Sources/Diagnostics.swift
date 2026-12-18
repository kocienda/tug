import Foundation

/// The Diagnostics switch as the host reads it, and the host's report to
/// Settings → Diagnostics.
///
/// The switch is one per-instance tugbank domain, `dev.tugapp.diagnostics`,
/// whose `enabled` key is the master; tugcast and the deck read the same key.
/// The host's own doors answer to it as well:
///
/// - **At launch**, read once from the bank, before anything is made: the
///   `TUG_WK_FEATURES` override of the web views' features and the Sparkle
///   overrides (`TUG_SPARKLE_FEED` and the two read beside it) are honoured
///   only when the master was on at launch, because what they change is made
///   once and cannot be unmade when the switch goes off.
/// - **While running**, told by tugcast over the control socket, once the
///   socket is attached and on each change: the page's frame meter
///   (`hostFrames`), the harness's body clocks (`bodyDelays`) and Capture
///   frames answer only while it is on.
///
/// The section's state rows are facts only the host has — what the
/// environment asked for at launch, and whether the harness socket is armed —
/// so the host writes them, once per launch, into its own domain,
/// `dev.tugapp.diagnostics-host`, which every page reads like any setting.
/// That domain is a report and never a switch: nothing gates on it.
enum Diagnostics {
    /// The domain the switch lives in.
    static let domain = "dev.tugapp.diagnostics"
    /// The master key in ``domain``.
    static let enabledKey = "enabled"
    /// Where the host writes its report for the Settings section.
    static let reportDomain = "dev.tugapp.diagnostics-host"

    /// The master as the bank held it at launch: what the launch-time doors
    /// answer to. Main thread.
    private(set) static var onAtLaunch = false

    /// The master now, as tugcast last told it. Main thread.
    private(set) static var enabled = false

    /// Read the master once, at launch, before any launch-time door is
    /// passed.
    static func readAtLaunch(_ bank: TugbankClient?) {
        let on = bank?.getBool(domain: domain, key: enabledKey) ?? false
        onAtLaunch = on
        enabled = on
        if on { TugLog.info("diagnostics", "on at launch") }
    }

    /// tugcast's word on where the master stands.
    static func update(enabled on: Bool) {
        guard on != enabled else { return }
        enabled = on
        TugLog.info("diagnostics", on ? "turned on" : "turned off")
    }

    /// What the host knows at launch that a state row shows.
    struct LaunchFacts: Equatable {
        /// `TUG_WK_FEATURES`, when set and not empty.
        var webKitFeatures: String?
        /// `TUG_SPARKLE_FEED`, when set and not empty.
        var updateFeed: String?
        /// Whether the test harness socket is armed; nil in a build without
        /// the harness.
        var testHarnessArmed: Bool?
    }

    /// The state rows' sentences, by tool id, for `facts` with the master
    /// `onAtLaunch`.
    static func reportSentences(_ facts: LaunchFacts, onAtLaunch: Bool) -> [String: String] {
        let ignored = "Set for this launch, and ignored because Diagnostics was off at launch."
        func override(_ value: String?, none: String) -> String {
            guard let value else { return none }
            return onAtLaunch ? "In force for this launch: \(value)" : ignored
        }
        let harness: String
        switch facts.testHarnessArmed {
        case nil: harness = "Not in this build: the test harness ships only in debug builds."
        case false?: harness = "Not armed: no harness socket was given at launch."
        case true?:
            harness = onAtLaunch
                ? "Armed for this launch."
                : "Given at launch, and ignored because Diagnostics was off at launch."
        }
        return [
            "webkit-features": override(facts.webKitFeatures, none: "None: every web view takes Tug's default features."),
            "update-feed": override(facts.updateFeed, none: "None: updates come from Tug's own feed."),
            "test-harness": harness,
        ]
    }

    /// This launch's facts, read from the environment.
    static func launchFacts(_ environment: [String: String] = ProcessInfo.processInfo.environment) -> LaunchFacts {
        func nonEmpty(_ key: String) -> String? {
            guard let value = environment[key], !value.isEmpty else { return nil }
            return value
        }
        #if DEBUG
        let harness: Bool? = nonEmpty("TUGAPP_TEST_SOCKET") != nil
        #else
        let harness: Bool? = nil
        #endif
        return LaunchFacts(
            webKitFeatures: nonEmpty("TUG_WK_FEATURES"),
            updateFeed: nonEmpty(UpdateController.feedOverrideEnvVar),
            testHarnessArmed: harness
        )
    }

    /// Write this launch's report for the Settings section: each state row's
    /// sentence, and that Capture frames is a button this host carries out.
    static func writeReport(_ bank: TugbankClient?, facts: LaunchFacts) {
        guard let bank else { return }
        for (tool, sentence) in reportSentences(facts, onAtLaunch: onAtLaunch) {
            bank.setString(domain: reportDomain, key: tool, value: sentence)
        }
        bank.setBool(domain: reportDomain, key: "capture-frames", value: true)
    }
}
