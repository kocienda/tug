import Foundation

// The GPU process listing behind `tug-gpu-canary --list-gpu`, which the
// runner's kill rung reads (`gpu-health.ts recover kill-gpu`). Helper-only:
// the app never lists GPU processes, so it carries neither this nor its
// `dlsym` of a private symbol.
//
// Each `com.apple.WebKit.GPU` process is attributed to the app whose web view
// it serves through the process's *responsible* process, the one macOS
// charges it to for TCC, read with `responsibility_get_pid_responsible_for_pid`.
// That symbol is private, so it is resolved at run time; where it is missing,
// or names no app, the entry's responsible fields are null and the kill rung
// kills nothing.

/// One WebKit GPU process and the app it is charged to.
struct GpuProcessEntry {
    var pid: pid_t
    var responsiblePid: pid_t?
    var responsibleAlive: Bool?
    var responsibleBundleId: String?

    /// The entry as the one JSON line `--list-gpu` prints.
    var json: String {
        let object: [String: Any] = [
            "pid": Int(pid),
            "responsible_pid": responsiblePid.map { Int($0) } ?? NSNull(),
            "responsible_alive": responsibleAlive ?? NSNull(),
            "responsible_bundle_id": responsibleBundleId ?? NSNull(),
        ]
        let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }
}

private typealias ResponsiblePidFn = @convention(c) (pid_t) -> pid_t

/// The private responsibility lookup, or `nil` when this macOS lacks it.
private let responsiblePidFor: ResponsiblePidFn? = {
    let rtldDefault = UnsafeMutableRawPointer(bitPattern: -2)
    guard let symbol = dlsym(rtldDefault, "responsibility_get_pid_responsible_for_pid") else { return nil }
    return unsafeBitCast(symbol, to: ResponsiblePidFn.self)
}()

/// Every live pid on the machine.
private func allPids() -> [pid_t] {
    let count = proc_listallpids(nil, 0)
    guard count > 0 else { return [] }
    var pids = [pid_t](repeating: 0, count: Int(count) + 64)
    let filled = pids.withUnsafeMutableBufferPointer { buffer in
        proc_listallpids(buffer.baseAddress, Int32(buffer.count * MemoryLayout<pid_t>.size))
    }
    return Array(pids.prefix(Int(max(filled, 0)))).filter { $0 > 0 }
}

private func processName(_ pid: pid_t) -> String? {
    var buffer = [CChar](repeating: 0, count: 256)
    let length = proc_name(pid, &buffer, UInt32(buffer.count))
    guard length > 0 else { return nil }
    return String(cString: buffer)
}

private func processPath(_ pid: pid_t) -> String? {
    var buffer = [CChar](repeating: 0, count: 4 * 1024)
    let length = proc_pidpath(pid, &buffer, UInt32(buffer.count))
    guard length > 0 else { return nil }
    return String(cString: buffer)
}

/// The bundle id of the `.app` an executable path sits inside, or `nil`.
func enclosingAppBundleId(executablePath: String) -> String? {
    var url = URL(fileURLWithPath: executablePath)
    while url.path != "/" {
        if url.pathExtension == "app" {
            return Bundle(url: url)?.bundleIdentifier
        }
        url.deleteLastPathComponent()
    }
    return nil
}

private func isAlive(_ pid: pid_t) -> Bool {
    kill(pid, 0) == 0 || errno == EPERM
}

/// Every WebKit GPU process, each with the app it is charged to where that
/// can be read.
func gpuProcesses() -> [GpuProcessEntry] {
    allPids().compactMap { pid -> GpuProcessEntry? in
        guard processName(pid) == "com.apple.WebKit.GPU" else { return nil }
        var entry = GpuProcessEntry(pid: pid)
        guard let lookup = responsiblePidFor else { return entry }
        let responsible = lookup(pid)
        guard responsible > 0, responsible != pid else { return entry }
        entry.responsiblePid = responsible
        entry.responsibleAlive = isAlive(responsible)
        entry.responsibleBundleId = processPath(responsible).flatMap(enclosingAppBundleId(executablePath:))
        return entry
    }
}
