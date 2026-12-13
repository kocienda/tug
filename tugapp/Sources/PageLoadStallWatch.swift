import Foundation

// The decisions behind a page-load stall reading and the GPU-wedge notice.
//
// When macOS's shared WebKit GPU service wedges, the shell's navigation
// is the first thing in Tug to show it: a page that loads in about a third
// of a second takes fifteen, and the content process dies under it. The
// broken state cannot be proved from logs after the fact, so the host takes
// a reading of the machine while it is happening.
//
// WebKit's public API reports content-process termination but not a GPU
// process going unresponsive, so the trigger is the two signals the host
// does get: a navigation running past its budget, and a content process
// terminating while a navigation is in flight.
//
// The same signals make the machine suspect, and never more. One hang —
// one overrun, or one terminated content process — is recovered from by
// today's single reload. A second within the window, with no healthy load
// between them, asks the canary: a tiny page in a fresh web view that must
// load, draw a canvas and read a pixel back, and snapshot, inside a deadline
// (`GpuCanary`). Hangs alone are not proof — WebKit kills and relaunches a
// GPU process that stalls for its own reasons, and the machine is fine — so
// only a canary that fails is a wedge: then the graphics service is stuck, a
// reload only adds to its load, and the honest act is to stop and say so.
// While the canary runs the window reloads nothing.
//
// This type is the whole decision and nothing else — no clock, no timer,
// no IO — so it is tested over plain numbers. The window feeds it the
// navigation's events with the time they happened, takes a reading when it
// says to, runs the canary when it asks, and stops reloading while it holds.

/// What made the watch ask for a reading.
enum PageLoadStallTrigger: Equatable {
    /// The navigation was still in flight when its budget ran out.
    case budgetElapsed(elapsed: TimeInterval)
    /// The navigation finished, but after its budget, and no reading had
    /// been taken for it yet.
    case finishedLate(elapsed: TimeInterval)
    /// The content process terminated while a navigation was in flight.
    case terminatedDuringLoad(elapsed: TimeInterval)

    /// The trigger's name as it is written into `stall.json`.
    var name: String {
        switch self {
        case .budgetElapsed: return "budget-elapsed"
        case .finishedLate: return "finished-late"
        case .terminatedDuringLoad: return "terminated-during-load"
        }
    }

    /// How long the navigation had been in flight when the trigger fired.
    var elapsed: TimeInterval {
        switch self {
        case let .budgetElapsed(elapsed), let .finishedLate(elapsed), let .terminatedDuringLoad(elapsed):
            return elapsed
        }
    }
}

/// What the evidence so far says about the machine's graphics service.
enum GpuWedgeVerdict: Equatable {
    /// A navigation finished inside its budget: whatever was suspected is over.
    case healthy
    /// One hang since the last healthy load: recover as usual.
    case suspect
    /// A second hang inside the window: hold reloads and run the canary.
    case needsCanary
    /// The canary failed: stop reloading and say so.
    case wedged
}

/// What one navigation event means: a reading to take, a new verdict, both,
/// or neither.
struct PageLoadStallEvent: Equatable {
    var reading: PageLoadStallTrigger?
    var verdict: GpuWedgeVerdict?

    static let nothing = PageLoadStallEvent(reading: nil, verdict: nil)
}

/// Decides when a shell navigation has stalled badly enough to read the
/// machine, makes sure one incident is read once, and decides when the
/// stalls add up to a wedged graphics service.
///
/// An incident begins with the first trigger and lasts until a navigation
/// finishes inside its budget: the reloads and terminations a wedge throws
/// off in between are the same incident, and reading the machine again for
/// each would only add load to a machine that is already stuck.
struct PageLoadStallWatch {
    /// How long a shell navigation may run before it counts as stalled.
    /// A healthy load takes about 0.3 s; the wedged loads this exists for
    /// took 15–17 s. Eight seconds sits far above the first and well under
    /// the second, so a slow machine is not read as a wedge.
    static let loadBudget: TimeInterval = 8.0

    /// How close together two hangs must be to count as one wedge. The
    /// incident this was written from threw off its hangs fifteen seconds
    /// apart; two minutes holds a reload's worth of retries without reaching
    /// back to an unrelated hang earlier in the session.
    static let wedgeWindow: TimeInterval = 120.0

    let budget: TimeInterval
    let window: TimeInterval

    /// When the navigation now in flight started, or `nil` when none is.
    private(set) var loadStartedAt: TimeInterval?

    /// Whether the navigation in flight has already counted as a hang, so
    /// its late finish does not count it twice.
    private var overrunCounted = false

    /// Whether this incident has already had its reading.
    private(set) var incidentRead = false

    /// When each hang since the last healthy load happened.
    private var hangs: [TimeInterval] = []

    /// Whether the evidence has said the graphics service is wedged. Held
    /// until a healthy load or `clearWedge`, so a wedge is not reloaded
    /// into by the next termination.
    private(set) var isWedged = false

    /// Whether a canary was asked for and has not finished. Hangs while it
    /// runs ask for no second one.
    private(set) var canaryPending = false

    /// Whether the window must not reload: the service is wedged, or the
    /// canary deciding whether it is has not finished.
    var isHolding: Bool { isWedged || canaryPending }

    init(budget: TimeInterval = PageLoadStallWatch.loadBudget, window: TimeInterval = PageLoadStallWatch.wedgeWindow) {
        self.budget = budget
        self.window = window
    }

    /// A shell navigation started. A navigation that starts while another
    /// is in flight replaces it: WebKit has abandoned the first.
    mutating func navigationStarted(at now: TimeInterval) {
        loadStartedAt = now
        overrunCounted = false
    }

    /// The navigation finished loading. Inside its budget, the incident (if
    /// there was one) is over and the service is healthy; past it, the late
    /// finish is a hang and a trigger when nothing has counted it yet.
    mutating func navigationFinished(at now: TimeInterval) -> PageLoadStallEvent {
        guard let started = loadStartedAt else { return .nothing }
        loadStartedAt = nil
        let elapsed = now - started
        if elapsed < budget {
            incidentRead = false
            clearWedge()
            return PageLoadStallEvent(reading: nil, verdict: .healthy)
        }
        let verdict = overrunCounted ? nil : hang(at: now)
        return PageLoadStallEvent(reading: fire(.finishedLate(elapsed: elapsed)), verdict: verdict)
    }

    /// Forget the hangs, the canary and the wedge: the user asked to try
    /// again, or a healthy load said it is over. The next hang only raises
    /// suspicion.
    mutating func clearWedge() {
        hangs = []
        isWedged = false
        canaryPending = false
    }

    /// The canary the watch asked for finished. A pass clears the hangs, so
    /// the next one is only a suspicion again; a failure is the wedge. A
    /// canary whose question was already settled — a healthy load or a
    /// retry cleared the watch while it ran — changes nothing and returns
    /// `nil`.
    mutating func canaryFinished(passed: Bool, at now: TimeInterval) -> GpuWedgeVerdict? {
        guard canaryPending else { return nil }
        canaryPending = false
        if passed {
            hangs = []
            return .healthy
        }
        isWedged = true
        return .wedged
    }

    /// The navigation failed. A failure is not a stall — the launch screen
    /// already says it — so it ends the navigation and fires nothing.
    mutating func navigationFailed() {
        loadStartedAt = nil
    }

    /// The budget timer for the navigation that started at `startedAt`
    /// fired. A timer left over from a navigation that has since been
    /// replaced or finished fires nothing.
    mutating func budgetElapsed(forNavigationStartedAt startedAt: TimeInterval, at now: TimeInterval) -> PageLoadStallEvent {
        guard let started = loadStartedAt, started == startedAt else { return .nothing }
        let elapsed = now - started
        guard elapsed >= budget, !overrunCounted else { return .nothing }
        overrunCounted = true
        let verdict = hang(at: now)
        return PageLoadStallEvent(reading: fire(.budgetElapsed(elapsed: elapsed)), verdict: verdict)
    }

    /// The shell's content process terminated. Every termination is a hang
    /// for the wedge — a single one is recovered from by a reload, and a
    /// healthy reload clears it. Only one during a navigation is a reading's
    /// trigger; with the page idle it is ordinary jetsam or a crash.
    mutating func contentProcessTerminated(at now: TimeInterval) -> PageLoadStallEvent {
        let verdict = hang(at: now)
        guard let started = loadStartedAt else { return PageLoadStallEvent(reading: nil, verdict: verdict) }
        return PageLoadStallEvent(reading: fire(.terminatedDuringLoad(elapsed: now - started)), verdict: verdict)
    }

    /// Count a hang, and say what the hangs inside the window add up to:
    /// a second asks the canary once, and only the canary's failure wedges.
    private mutating func hang(at now: TimeInterval) -> GpuWedgeVerdict {
        hangs = hangs.filter { now - $0 <= window }
        hangs.append(now)
        if isWedged { return .wedged }
        if canaryPending { return .suspect }
        if hangs.count >= 2 {
            canaryPending = true
            return .needsCanary
        }
        return .suspect
    }

    private mutating func fire(_ trigger: PageLoadStallTrigger) -> PageLoadStallTrigger? {
        guard !incidentRead else { return nil }
        incidentRead = true
        return trigger
    }
}

/// The stages a GPU canary passes through, in order. `rawValue` is the name
/// the helper prints and the runner reads.
enum GpuCanaryStage: String, CaseIterable, Equatable {
    /// The page finished loading.
    case load
    /// The page filled a canvas and read its pixel back through the GPU
    /// process, and the pixel was right.
    case canvas
    /// A snapshot of the web view came back.
    case snapshot
}

/// How one canary went.
struct GpuCanaryOutcome: Equatable {
    var passed: Bool
    /// The first stage that did not complete, or `nil` on a pass.
    var failedStage: GpuCanaryStage?
    var elapsed: TimeInterval
}

/// The canary's progress through its stages, apart from the web view that
/// drives it, so the verdict is tested over plain values.
struct GpuCanaryProgress: Equatable {
    /// The pixel the canary page fills its canvas with, as RGBA bytes.
    static let expectedPixel = [0, 128, 255, 255]

    private(set) var done: Set<GpuCanaryStage> = []
    /// The pixel the page read back, when it posted one.
    private(set) var pixel: [Int]?

    mutating func loaded() { done.insert(.load) }

    mutating func drew(pixel: [Int]) {
        self.pixel = pixel
        if pixel == GpuCanaryProgress.expectedPixel { done.insert(.canvas) }
    }

    mutating func snapshotted(ok: Bool) {
        if ok { done.insert(.snapshot) }
    }

    /// The first stage not yet complete, in order.
    var firstMissing: GpuCanaryStage? {
        GpuCanaryStage.allCases.first { !done.contains($0) }
    }

    /// The verdict: a pass only when every stage completed inside the
    /// deadline. A canary that finished its stages too late fails at the last.
    func result(elapsed: TimeInterval, deadline: TimeInterval) -> GpuCanaryOutcome {
        if let missing = firstMissing {
            return GpuCanaryOutcome(passed: false, failedStage: missing, elapsed: elapsed)
        }
        if elapsed > deadline {
            return GpuCanaryOutcome(passed: false, failedStage: GpuCanaryStage.allCases.last, elapsed: elapsed)
        }
        return GpuCanaryOutcome(passed: true, failedStage: nil, elapsed: elapsed)
    }
}

/// The pure text a stall reading is named and read by, apart from the
/// reading itself so it is tested without the app around it.
enum StallReadingText {
    /// Executable name of WebKit's GPU process, the one service the
    /// reading is for.
    static let gpuProcessName = "com.apple.WebKit.GPU"

    /// The directory name for a reading taken at `date`: sortable UTC time,
    /// the same spelling as `tugtool`'s `stall_dir_name`.
    static func directoryName(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyy-MM-dd'T'HH-mm-ss'Z'"
        return formatter.string(from: date)
    }

    /// The pids whose command is `name`, from `ps -o pid=,ppid=,etime=,%cpu=,rss=,comm=`
    /// output, where the command is the last column and may be a path.
    static func pids(named name: String, in psOutput: Data) -> [pid_t] {
        guard let text = String(data: psOutput, encoding: .utf8) else { return [] }
        var found: [pid_t] = []
        for line in text.split(separator: "\n") {
            let columns = line.split(separator: " ", omittingEmptySubsequences: true)
            guard columns.count >= 6, let pid = pid_t(columns[0]) else { continue }
            let command = columns[5...].joined(separator: " ")
            if command == name || command.hasSuffix("/" + name) {
                found.append(pid)
            }
        }
        return found
    }
}
