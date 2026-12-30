import Foundation

/// Installs the bundled `burse` when the released app starts.
///
/// burse tells a build or a test run how much of this Mac it may use, so that
/// several projects working at once do not each take every core. `tugtool test
/// run` and the build scripts ask it; they find it on `PATH`, where the
/// bundle's `Contents/MacOS/` is first for everything Tug starts. Asking needs
/// burse's agent, and `burse install` is what starts one: it copies the
/// program to `~/Library/Application Support/burse/bin/`, loads a launchd
/// agent that runs from that copy, and keeps a newer burse that is there
/// already. It is safe to run at every launch.
///
/// Only the released app installs. A debug build, an app-test's app and an
/// app in a lab guest never touch the Mac's agent: the first two would
/// replace the user's burse with whatever a checkout built, and a guest has
/// no work to share its cores with. Nothing here ever uninstalls it.
enum BurseInstall {
    /// Whether this Mac is a virtual machine, which is what a lab guest is.
    static func isVirtualMachine() -> Bool {
        var value: Int32 = 0
        var size = MemoryLayout<Int32>.size
        guard sysctlbyname("kern.hv_vmm_present", &value, &size, nil, 0) == 0 else { return false }
        return value != 0
    }

    /// Runs `burse install` off the main thread and returns at once. A failure
    /// is one line in the log and nothing else: every asker runs as it would
    /// with no burse on the Mac.
    static func runAtLaunch() {
        guard BurseInstallDecision.installs(
            profile: BuildInfo.profile,
            environment: ProcessInfo.processInfo.environment,
            isVirtualMachine: isVirtualMachine()
        ) else { return }
        guard let executableURL = Bundle.main.executableURL else { return }
        let burse = executableURL.deletingLastPathComponent().appendingPathComponent("burse")
        guard FileManager.default.isExecutableFile(atPath: burse.path) else {
            TugLog.warn("burse", "not installed: the bundle holds no burse")
            return
        }
        DispatchQueue.global(qos: .utility).async {
            let process = Process()
            process.executableURL = burse
            process.arguments = ["install"]
            process.standardInput = FileHandle.nullDevice
            process.standardOutput = FileHandle.nullDevice
            let errors = Pipe()
            process.standardError = errors
            do {
                try process.run()
            } catch {
                TugLog.warn("burse", "not installed: \(error.localizedDescription)")
                return
            }
            let said = errors.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            guard process.terminationStatus != 0 else { return }
            let text = String(decoding: said, as: UTF8.self)
                .split(separator: "\n").last.map(String.init) ?? ""
            TugLog.warn("burse", "not installed: burse install exited \(process.terminationStatus)", [
                TugLog.field("said", text),
            ])
        }
    }
}
