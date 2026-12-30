import Foundation

/// Whether an app installs the burse it carries: only the released app, and
/// never an app-test's app or one in a lab guest. `BurseInstall` says why.
enum BurseInstallDecision {
    static func installs(
        profile: String,
        environment: [String: String],
        isVirtualMachine: Bool
    ) -> Bool {
        guard profile == "release" else { return false }
        if environment["TUGAPP_APP_TEST"] == "1" { return false }
        if environment["TUG_LAB"] == "1" { return false }
        return !isVirtualMachine
    }
}
