import AppKit

// tug-gpu-canary — run one GPU canary in a process of its own and say how it
// went, for the app-test runner (`tests/app-test/scripts/gpu-health.ts canary`).
//
//     tug-gpu-canary [--deadline <secs>]
//     tug-gpu-canary --list-gpu
//
// Prints one JSON line,
// `{"result":"pass"|"fail","stage":null|"load"|"canvas"|"snapshot","ms":<int>,"gpu_pid":<int|null>,"detail":<string>}`,
// and exits 0 on a pass, 1 on a failure, 2 on a usage error. The app never
// activates and never takes the keyboard.
//
// `--list-gpu` runs no canary: it prints one JSON line per WebKit GPU process
// on the machine, `{"pid","responsible_pid","responsible_alive","responsible_bundle_id"}`
// with nulls where unknown (`GpuProcesses.swift`), and exits 0.
//
// `TUG_GPU_CANARY_FORCE=fail:<stage>` reports that failure without running a
// web view, so the runner's failure paths are testable without a real stall.
// It is read here only, never by the app.
//
// Checkout-only, like the runner: built by `tugrust/scripts/compile-gpu-canary.sh`
// and never placed in the bundle.

func emit(result: String, stage: String?, ms: Int, gpuPid: pid_t?, detail: String) {
    let object: [String: Any] = [
        "result": result,
        "stage": stage ?? NSNull(),
        "ms": ms,
        "gpu_pid": gpuPid.map { Int($0) } ?? NSNull(),
        "detail": detail,
    ]
    let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

func usage(_ why: String) -> Never {
    FileHandle.standardError.write(Data("tug-gpu-canary: \(why)\nusage: tug-gpu-canary [--deadline <secs>] | --list-gpu\n".utf8))
    exit(2)
}

var deadline = GpuCanary.defaultDeadline
var args = CommandLine.arguments.dropFirst()
while let arg = args.popFirst() {
    switch arg {
    case "--deadline":
        guard let value = args.popFirst(), let secs = TimeInterval(value), secs > 0 else { usage("--deadline needs a positive number of seconds") }
        deadline = secs
    case "--list-gpu":
        for entry in gpuProcesses() {
            print(entry.json)
        }
        exit(0)
    default:
        usage("unknown argument \(arg)")
    }
}

if let force = ProcessInfo.processInfo.environment["TUG_GPU_CANARY_FORCE"], !force.isEmpty {
    guard force.hasPrefix("fail:"), let stage = GpuCanaryStage(rawValue: String(force.dropFirst("fail:".count))) else {
        usage("TUG_GPU_CANARY_FORCE must be fail:<load|canvas|snapshot>, not \(force)")
    }
    emit(result: "fail", stage: stage.rawValue, ms: 0, gpuPid: nil, detail: "forced by TUG_GPU_CANARY_FORCE")
    exit(1)
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
DispatchQueue.main.async {
    GpuCanary.run(deadline: deadline) { result in
        emit(
            result: result.outcome.passed ? "pass" : "fail",
            stage: result.outcome.failedStage?.rawValue,
            ms: Int((result.outcome.elapsed * 1000).rounded()),
            gpuPid: result.gpuPid,
            detail: result.detail
        )
        exit(result.outcome.passed ? 0 : 1)
    }
}
app.run()
