import Foundation

/// The interface build a maker launch serves with Hot Module Reload off:
/// the checkout's `tugdeck/dist`, built into a staging directory and
/// swapped into place only when the build succeeds, so a failed build
/// changes nothing on screen and nothing tugcast serves.
///
/// This file holds the filesystem half — the staleness rule, the build
/// stamp, staging and the swap — and imports Foundation alone, so the
/// unit tests compile it and drive it against a temp directory. The
/// process half (`run`) is in `DistBuildRun.swift`, in the app target
/// only, because it logs through `TugLog` and reads the shell PATH.
enum DistBuild {

    /// How a build ended. A failure carries the last lines of the
    /// build's output, for the alert that reports it.
    enum Outcome {
        case success
        case failure(outputTail: String, exitCode: Int32)
    }

    static let distName = "dist"
    static let stagingName = "dist.building"
    static let previousName = "dist.previous"
    static let stampName = ".tug-build-stamp"

    /// Directories the staleness walk never enters: build output,
    /// dependencies, native build products and tests the bundle never
    /// imports. Entries whose name begins with `.` are skipped as well.
    static let skippedDirectories: Set<String> = [
        "node_modules", distName, stagingName, previousName, "target", "full-lane", "__tests__",
    ]

    // MARK: - Staleness

    /// True when the dist at `deckDir/dist` has to be built before it is
    /// served: it is missing, it carries no readable build stamp, or a
    /// file the build reads is newer than the stamp.
    ///
    /// `deckDir` is `<tree>/tugdeck`, walked whole because the build reads
    /// more of it than `src/` (the Vite config's imports, each WASM
    /// crate's `pkg/`, `patches/`). `extraRoots` are the roots outside it
    /// the build reads (`tugproto/src`, `capabilities`); a missing root is
    /// skipped. Counting a file the bundle does not read costs one
    /// needless build; missing one it does read serves stale code, so the
    /// rule errs toward the first.
    static func isStale(deckDir: URL, extraRoots: [URL], fileManager: FileManager = .default) -> Bool {
        let dist = deckDir.appendingPathComponent(distName)
        var isDir: ObjCBool = false
        guard fileManager.fileExists(atPath: dist.path, isDirectory: &isDir), isDir.boolValue else {
            return true
        }
        guard let stamp = readStamp(in: dist, fileManager: fileManager) else { return true }
        for root in [deckDir] + extraRoots {
            if hasFile(under: root, newerThan: stamp, fileManager: fileManager) { return true }
        }
        return false
    }

    /// True when a regular file under `root`, outside the skipped
    /// directories and dot-entries, was modified after `date`.
    static func hasFile(under root: URL, newerThan date: Date, fileManager: FileManager = .default) -> Bool {
        var isDir: ObjCBool = false
        guard fileManager.fileExists(atPath: root.path, isDirectory: &isDir), isDir.boolValue else {
            return false
        }
        let keys: [URLResourceKey] = [.isDirectoryKey, .isRegularFileKey, .contentModificationDateKey, .nameKey]
        guard let walker = fileManager.enumerator(
            at: root, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles]
        ) else { return false }
        for case let url as URL in walker {
            guard let values = try? url.resourceValues(forKeys: Set(keys)) else { continue }
            let name = values.name ?? url.lastPathComponent
            if values.isDirectory == true {
                if name.hasPrefix(".") || skippedDirectories.contains(name) {
                    walker.skipDescendants()
                }
                continue
            }
            guard values.isRegularFile == true, !name.hasPrefix(".") else { continue }
            if let modified = values.contentModificationDate, modified > date { return true }
        }
        return false
    }

    // MARK: - Stamp

    /// Write `time` as decimal UNIX seconds, to the millisecond, into
    /// `dir/.tug-build-stamp`. The stamp is the build's *start*, so an
    /// edit made while the build ran reads as newer than it.
    static func writeStamp(_ time: Date, in dir: URL) throws {
        let text = String(format: "%.3f\n", time.timeIntervalSince1970)
        try text.write(to: dir.appendingPathComponent(stampName), atomically: true, encoding: .utf8)
    }

    /// The stamp in `dir`, or nil when it is missing or does not parse.
    static func readStamp(in dir: URL, fileManager: FileManager = .default) -> Date? {
        let url = dir.appendingPathComponent(stampName)
        guard let data = fileManager.contents(atPath: url.path),
              let text = String(data: data, encoding: .utf8),
              let seconds = Double(text.trimmingCharacters(in: .whitespacesAndNewlines)),
              seconds.isFinite, seconds > 0
        else { return nil }
        return Date(timeIntervalSince1970: seconds)
    }

    // MARK: - Staging and the swap

    /// Remove any `dist.building` a previous build left behind.
    static func prepareStaging(deckDir: URL, fileManager: FileManager = .default) {
        discardStaging(deckDir: deckDir, fileManager: fileManager)
    }

    /// Remove `dist.building`, leaving `dist` as it was.
    static func discardStaging(deckDir: URL, fileManager: FileManager = .default) {
        let staging = deckDir.appendingPathComponent(stagingName)
        if fileManager.fileExists(atPath: staging.path) {
            try? fileManager.removeItem(at: staging)
        }
    }

    /// Swap the staged build into place: `dist` moves aside to
    /// `dist.previous`, `dist.building` becomes `dist`, and the previous
    /// build is removed. A reader sees the old dist or the new one, never
    /// a half-written one. If the second rename fails, the previous dist
    /// is put back before the error is thrown.
    static func promote(deckDir: URL, fileManager: FileManager = .default) throws {
        let dist = deckDir.appendingPathComponent(distName)
        let staging = deckDir.appendingPathComponent(stagingName)
        let previous = deckDir.appendingPathComponent(previousName)

        if fileManager.fileExists(atPath: previous.path) {
            try fileManager.removeItem(at: previous)
        }
        let hadDist = fileManager.fileExists(atPath: dist.path)
        if hadDist {
            try fileManager.moveItem(at: dist, to: previous)
        }
        do {
            try fileManager.moveItem(at: staging, to: dist)
        } catch {
            if hadDist {
                try? fileManager.moveItem(at: previous, to: dist)
            }
            throw error
        }
        if hadDist {
            try? fileManager.removeItem(at: previous)
        }
    }
}
