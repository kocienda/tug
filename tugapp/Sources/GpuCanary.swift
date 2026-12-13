import AppKit
import WebKit

// The GPU canary: the one judge of whether the Mac's web-content graphics
// service is stuck.
//
// Log lines and stalled loads only make the machine suspect — WebKit kills
// and relaunches a GPU process that hangs for its own reasons, and the
// machine is fine afterwards. So before anything says "wedged", this asks the
// service directly: a tiny page in a fresh web view must load, fill a canvas
// and read a pixel back through the GPU process, and come back in a snapshot,
// all inside a deadline. The first stage that does not complete is the one a
// failure names.
//
// One source, compiled twice: into the app, where `MainWindow` runs it on the
// watch's second hang, and into the `tug-gpu-canary` helper the app-test
// runner spawns (`tugrust/scripts/compile-gpu-canary.sh`). A helper process
// gets a GPU process of its own, so each run tests the machine rather than one
// stuck process. The helper compiles only this file and
// `PageLoadStallWatch.swift`, so this file names nothing else of the app's;
// the caller logs.
//
// Placement: the window sits off screen, at (-10000, -10000), ordered in but
// never made key. The page draws and reads back synchronously in its own
// script, so nothing waits on `requestAnimationFrame`, which a covered window
// does not get; `takeSnapshot` forces its own rendering update. Measured on
// 2026-12-13, five helper runs off screen on a healthy machine all passed,
// in 354, 266, 262, 264 and 253 ms, so the near-invisible on-screen fallback
// was not needed.
//
// The runner's kill rung reads which app each WebKit GPU process is charged
// to through the helper's `--list-gpu` (`tugapp/tuggpucanary/GpuProcesses.swift`).
// Verified on 2026-12-13 while app-test instances ran: their GPU processes
// were each attributed to a responsible process whose bundle id is
// `dev.tugapp.app.apptest`, and other apps' to theirs (Safari, Mail, the
// release and debug Tug builds).

/// What one canary run found.
struct GpuCanaryResult {
    var outcome: GpuCanaryOutcome
    /// WebKit's GPU process for the canary's web view, when WebKit says.
    var gpuPid: pid_t?
    /// A sentence on how it went: what failed, or the pixel it read.
    var detail: String
}

/// Runs one canary on the main thread and reports once.
final class GpuCanary: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
    /// How long a canary may take before it fails. A healthy run takes well
    /// under a second.
    static let defaultDeadline: TimeInterval = 10

    /// The page: fill a 4×4 canvas, read one pixel back, post it.
    static let page = """
        <!doctype html><meta charset="utf-8"><canvas id="c" width="4" height="4"></canvas>
        <script>
        const c = document.getElementById("c").getContext("2d");
        c.fillStyle = "rgb(0,128,255)"; c.fillRect(0, 0, 4, 4);
        const p = Array.from(c.getImageData(1, 1, 1, 1).data);
        webkit.messageHandlers.canary.postMessage({ pixel: p });
        </script>
        """

    /// The canaries in flight, held until each reports.
    private static var running: [ObjectIdentifier: GpuCanary] = [:]

    /// Run one canary. `completion` is called once, on the main queue.
    static func run(deadline: TimeInterval = defaultDeadline, completion: @escaping (GpuCanaryResult) -> Void) {
        dispatchPrecondition(condition: .onQueue(.main))
        let canary = GpuCanary(deadline: deadline, completion: completion)
        running[ObjectIdentifier(canary)] = canary
        canary.start()
    }

    private let deadline: TimeInterval
    private let completion: (GpuCanaryResult) -> Void
    private var progress = GpuCanaryProgress()
    private var startedAt: TimeInterval = 0
    private var finished = false
    private var failure: String?
    private var window: NSWindow?
    private var webView: WKWebView?
    private var deadlineTimer: DispatchWorkItem?

    private init(deadline: TimeInterval, completion: @escaping (GpuCanaryResult) -> Void) {
        self.deadline = deadline
        self.completion = completion
    }

    private func start() {
        startedAt = ProcessInfo.processInfo.systemUptime
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.add(self, name: "canary")
        let frame = NSRect(x: 0, y: 0, width: 64, height: 64)
        let webView = WKWebView(frame: frame, configuration: config)
        webView.navigationDelegate = self
        let window = NSWindow(contentRect: frame, styleMask: .borderless, backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.ignoresMouseEvents = true
        window.collectionBehavior = [.transient, .ignoresCycle, .stationary]
        window.contentView = webView
        window.setFrameOrigin(NSPoint(x: -10000, y: -10000))
        window.orderFrontRegardless()
        self.window = window
        self.webView = webView

        let timer = DispatchWorkItem { [weak self] in
            self?.finish(failure: "no answer inside \(Int(self?.deadline ?? 0)) s")
        }
        deadlineTimer = timer
        DispatchQueue.main.asyncAfter(deadline: .now() + deadline, execute: timer)
        webView.loadHTMLString(GpuCanary.page, baseURL: nil)
    }

    // MARK: Stages

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        progress.loaded()
        snapshotWhenReady()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "canary",
              let body = message.body as? [String: Any],
              let pixel = body["pixel"] as? [NSNumber] else {
            finish(failure: "the page posted no pixel")
            return
        }
        progress.drew(pixel: pixel.map { $0.intValue })
        guard progress.done.contains(.canvas) else {
            finish(failure: "the canvas read back \(progress.pixel ?? [])")
            return
        }
        snapshotWhenReady()
    }

    private func snapshotWhenReady() {
        guard progress.done.contains(.load), progress.done.contains(.canvas), let webView else { return }
        webView.takeSnapshot(with: nil) { [weak self] image, error in
            guard let self else { return }
            self.progress.snapshotted(ok: image != nil)
            self.finish(failure: image == nil ? "the snapshot came back empty\(error.map { ": \($0.localizedDescription)" } ?? "")" : nil)
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        finish(failure: "the load failed: \(error.localizedDescription)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        finish(failure: "the load failed: \(error.localizedDescription)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        finish(failure: "the content process terminated")
    }

    // MARK: The report

    private func finish(failure: String?) {
        guard !finished else { return }
        finished = true
        deadlineTimer?.cancel()
        deadlineTimer = nil
        let elapsed = ProcessInfo.processInfo.systemUptime - startedAt
        var outcome = progress.result(elapsed: elapsed, deadline: deadline)
        if failure != nil, outcome.passed {
            outcome = GpuCanaryOutcome(passed: false, failedStage: .snapshot, elapsed: elapsed)
        }
        let detail: String
        if outcome.passed {
            detail = "every stage completed"
        } else {
            detail = failure ?? "too late: \(String(format: "%.1f", elapsed)) s against \(Int(deadline)) s"
        }
        let result = GpuCanaryResult(outcome: outcome, gpuPid: gpuProcessIdentifier(), detail: detail)
        tearDown()
        GpuCanary.running[ObjectIdentifier(self)] = nil
        completion(result)
    }

    /// WebKit's GPU process for this web view, read the way `MainWindow`
    /// reads it, through SPI that may not answer.
    private func gpuProcessIdentifier() -> pid_t? {
        let key = "_gpuProcessIdentifier"
        guard let webView, webView.responds(to: NSSelectorFromString(key)),
              let pid = (webView.value(forKey: key) as? NSNumber)?.int32Value,
              pid > 0 else { return nil }
        return pid
    }

    private func tearDown() {
        webView?.stopLoading()
        webView?.navigationDelegate = nil
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "canary")
        window?.orderOut(nil)
        window?.contentView = nil
        window?.close()
        webView = nil
        window = nil
    }
}
