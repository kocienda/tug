import Foundation

/// The process half of `DistBuild`: run `vite build` into the staging
/// directory and swap it into place on success. In the app target only,
/// since it logs through `TugLog` and reads `ProcessManager.shellPATH`
/// and `InstanceConfig`, none of which the unit-test target compiles.
extension DistBuild {

    /// How many trailing output lines a failure report carries.
    static let tailLineCount = 40

    /// Build `<sourceTree>/tugdeck` into `dist.building` and promote it to
    /// `dist` when the build exits 0. Runs off the main thread and calls
    /// `completion` on the main thread. On any failure `dist` is left
    /// untouched and the staging directory is removed.
    static func run(sourceTree: String, completion: @escaping (Outcome) -> Void) {
        let deckDir = URL(fileURLWithPath: sourceTree).appendingPathComponent("tugdeck")
        DispatchQueue.global(qos: .userInitiated).async {
            let outcome = buildAndPromote(deckDir: deckDir)
            DispatchQueue.main.async { completion(outcome) }
        }
    }

    private static func buildAndPromote(deckDir: URL) -> Outcome {
        let fileManager = FileManager.default
        prepareStaging(deckDir: deckDir, fileManager: fileManager)
        let startTime = Date()

        let vite = deckDir.appendingPathComponent("node_modules/.bin/vite")
        guard fileManager.isExecutableFile(atPath: vite.path) else {
            let message = "vite was not found at \(vite.path). Run `bun install` in tugdeck."
            TugLog.write(.warn, "dist-build", message)
            return .failure(outputTail: message, exitCode: -1)
        }

        let proc = Process()
        proc.executableURL = vite
        proc.arguments = ["build", "--outDir", stagingName, "--emptyOutDir"]
        proc.currentDirectoryURL = deckDir
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = ProcessManager.shellPATH
        env[InstanceConfig.envInstanceID] = InstanceConfig.instanceId
        proc.environment = env

        let tail = OutputTail(limit: tailLineCount)
        let out = Pipe()
        let err = Pipe()
        proc.standardOutput = out
        proc.standardError = err
        let group = DispatchGroup()
        drain(out, level: .info, into: tail, group: group)
        drain(err, level: .warn, into: tail, group: group)

        TugLog.write(.info, "dist-build", "vite build begun in \(deckDir.path)")
        do {
            try proc.run()
        } catch {
            out.fileHandleForReading.readabilityHandler = nil
            err.fileHandleForReading.readabilityHandler = nil
            discardStaging(deckDir: deckDir, fileManager: fileManager)
            let message = "vite build could not start: \(error.localizedDescription)"
            TugLog.write(.warn, "dist-build", message)
            return .failure(outputTail: message, exitCode: -1)
        }
        proc.waitUntilExit()
        // Wait for both streams to reach EOF so the tail is complete.
        _ = group.wait(timeout: .now() + 5)

        let status = proc.terminationStatus
        guard status == 0 else {
            discardStaging(deckDir: deckDir, fileManager: fileManager)
            TugLog.write(.warn, "dist-build", "vite build failed (exit \(status))")
            return .failure(outputTail: tail.text, exitCode: status)
        }

        let staging = deckDir.appendingPathComponent(stagingName)
        do {
            try writeStamp(startTime, in: staging)
            try promote(deckDir: deckDir, fileManager: fileManager)
        } catch {
            discardStaging(deckDir: deckDir, fileManager: fileManager)
            let message = "The built interface could not be put in place: \(error.localizedDescription)"
            TugLog.write(.warn, "dist-build", message)
            return .failure(outputTail: message, exitCode: 0)
        }
        let secs = Date().timeIntervalSince(startTime)
        TugLog.write(.info, "dist-build", String(format: "vite build ended in %.2fs", secs))
        return .success
    }

    /// Log every line of `pipe` to `tugapp.log` and keep it in `tail`.
    private static func drain(_ pipe: Pipe, level: TugLog.Level, into tail: OutputTail, group: DispatchGroup) {
        group.enter()
        var carry = Data()
        let ansi = try! NSRegularExpression(pattern: "\u{1B}\\[[0-9;]*[A-Za-z]")
        func emit(_ data: Data) {
            guard var line = String(data: data, encoding: .utf8) else { return }
            line = ansi.stringByReplacingMatches(
                in: line, range: NSRange(line.startIndex..., in: line), withTemplate: "")
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.isEmpty { return }
            TugLog.write(level, "dist-build", trimmed)
            tail.append(trimmed)
        }
        pipe.fileHandleForReading.readabilityHandler = { handle in
            let chunk = handle.availableData
            if chunk.isEmpty {
                if !carry.isEmpty { emit(carry) }
                handle.readabilityHandler = nil
                group.leave()
                return
            }
            carry.append(chunk)
            while let nl = carry.firstIndex(of: 0x0A) {
                let lineData = carry[carry.startIndex..<nl]
                carry.removeSubrange(carry.startIndex...nl)
                emit(Data(lineData))
            }
        }
    }
}

/// The last `limit` lines of a build's output, written from two pipe
/// queues at once.
private final class OutputTail: @unchecked Sendable {
    private let limit: Int
    private var lines: [String] = []
    private let lock = NSLock()

    init(limit: Int) { self.limit = limit }

    func append(_ line: String) {
        lock.lock(); defer { lock.unlock() }
        lines.append(line)
        if lines.count > limit { lines.removeFirst(lines.count - limit) }
    }

    var text: String {
        lock.lock(); defer { lock.unlock() }
        return lines.joined(separator: "\n")
    }
}
