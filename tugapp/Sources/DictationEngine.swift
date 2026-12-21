import AVFoundation
import AudioToolbox
import Foundation

/// A recogniser, as the engine needs one.
///
/// Two of these exist — `SpeechAnalyzerRecognizer` for macOS 26 and up,
/// `LegacySpeechRecognizer` below it — and the engine cannot tell them apart.
/// Both report the recogniser's *whole current reading* and a final flag, and
/// nothing else: the transcript arithmetic is `DictationTranscriptReducer`'s,
/// which is the one part of dictation a test can reach (Risk R01). An adapter
/// that computed its own deltas would be a second reducer nothing tests.
///
/// `prepare` fails with an `Error`. A `DictationRefusal` thrown as itself is a
/// condition the adapter recognised and mapped (Table T02); anything else is
/// an SDK error the engine reports as `refused { error }` with its
/// `localizedDescription`, which is Table T02's last row.
protocol DictationRecognizer: AnyObject {
    /// Get ready to listen. `progress(true)` says work is happening that the
    /// user should be told about — an asset download, in practice — and the
    /// engine turns it into a `preparing` event.
    func prepare(progress: @escaping (Bool) -> Void, completion: @escaping (Result<Void, Error>) -> Void)
    /// One buffer off the input tap.
    func append(_ buffer: AVAudioPCMBuffer)
    /// No more audio is coming, and the recogniser's settled reading of what
    /// it already heard is wanted. `onTranscript` keeps firing until
    /// `completion` runs, which is the whole point: the SDKs produce their
    /// last finals *on* finalization, and cancelling the reader in the same
    /// breath as asking for them is what threw them away ([F04], [F06]).
    /// `completion` arrives on whatever queue the recogniser feels like.
    func finish(completion: @escaping () -> Void)
    /// No more audio is coming and nothing more is wanted. Late results are
    /// the engine's to drop.
    func cancel()
    /// The whole current reading, and whether it is settled. Called on
    /// whatever queue the recogniser feels like; the engine hops.
    var onTranscript: ((_ cumulativeText: String, _ isFinal: Bool) -> Void)? { get set }
}

/// The one microphone, the one live dictation session, and the mapping from
/// what the host can fail at to what the deck's button can say.
///
/// One session at a time, ever. A second `start` supersedes the first rather
/// than queueing behind it or running beside it, because the deck's rule is
/// that one composer holds the mic and the host is where that is enforced —
/// a deck that lost track (a reload, a crashed card) must not be able to
/// leave two taps on the input node.
///
/// Every state mutation here happens on the main queue. `handle` is called
/// from the `WKScriptMessage` handler, which is main; the audio and recogniser
/// callbacks arrive on arbitrary queues and hop before they touch anything.
/// That is not tidiness: `emit` ends in `evaluateJavaScript`, which is main-only.
///
/// References: [P01] harness no-audio, [P02] one protocol, [P06] no automated
/// mic, Spec S01, Spec S02, Spec S03, Table T02, Risk R02, (#host-engine).
final class DictationEngine {
    /// True under the app-test harness, where the microphone is never
    /// engaged ([P01]). A `start` records its id and answers `ready`, a
    /// `stop` answers `ended { stopped }`, and a second `start` supersedes the
    /// first — so the ordering rules in Spec S03 are exercisable by a test
    /// that makes no sound and asks for no permission ([P06]).
    private let audioDisabled: Bool

    /// Where an event goes. `MainWindow` supplies the closure that pushes it
    /// across the bridge.
    private let emit: (DictationEvent) -> Void

    /// The session the engine is working on, from the moment `start` is
    /// accepted until its terminal event. Every asynchronous continuation
    /// guards on it: a permission sheet or an asset download that finishes
    /// after the session was superseded or stopped lands nowhere.
    private var liveId: String?

    /// The recogniser for `liveId`, or nil in no-audio mode and while the
    /// session is still being prepared.
    private var recognizer: DictationRecognizer?

    /// The transcript arithmetic for `liveId`. Reset at every accepted start.
    private var reducer = DictationTranscriptReducer()

    /// Built at the first real start and kept, because building one is not
    /// free and a user who dictates once will dictate again.
    private var audioEngine: AVAudioEngine?

    /// True while a tap is installed, so teardown removes it exactly once —
    /// `removeTap` on a bus with no tap is a no-op, but the bookkeeping is
    /// what tells `teardown` whether the engine is running at all.
    private var tapInstalled = false

    /// The route-change observation, alive only while a session is.
    private var configObserver: NSObjectProtocol?

    /// The session a `finish` is waiting on, from the moment the request is
    /// accepted until its `ended` goes out. Non-nil is what makes a second
    /// `finish` a no-op, which is what the deck's `finishing` phase leans on.
    private var finishingId: String?

    /// The bounded wait armed by a `finish` ([B04]), cancelled by whichever
    /// of the recogniser and the clock gets there first.
    private var finishDeadline: DispatchWorkItem?

    /// The session whose begin cue has played and whose end cue has not.
    /// Set in `listen`, so a session refused before the microphone went live
    /// makes no sound at either end.
    private var cuedId: String?

    init(audioDisabled: Bool, emit: @escaping (DictationEvent) -> Void) {
        self.audioDisabled = audioDisabled
        self.emit = emit
    }

    // MARK: - The deck's three verbs

    /// Spec S01's message, arrived. A verb the declaration does not name was
    /// refused before it got here.
    func handle(verb: DictationRequest.Verb, id: String) {
        switch verb {
        case .start:
            start(id)
        case .stop:
            stop(id)
        case .finish:
            finish(id)
        }
    }

    /// Tear everything down without emitting. For `MainWindow`'s teardown,
    /// where the deck is going away and has nobody left to tell.
    func shutdown() {
        recognizer?.cancel()
        teardown()
        liveId = nil
        cuedId = nil
    }

    // MARK: - Starting

    private func start(_ id: String) {
        // The supersede rule first, and synchronously: A's terminal event is
        // on the wire before anything of B's, so the deck never sees two
        // sessions overlap even by one event.
        if let previous = liveId {
            recognizer?.cancel()
            teardown()
            liveId = nil
            // No end cue: the new session's begin cue follows at once, and
            // two tones back to back would say nothing the second does not.
            cuedId = nil
            send(.ended(id: previous, reason: .superseded))
        }

        liveId = id
        reducer = DictationTranscriptReducer()

        if audioDisabled {
            // No device, no permission, no recogniser. The session exists,
            // answers `ready`, and can be stopped or superseded — which is
            // the whole of what an automated test needs from it ([P01]).
            send(.ready(id: id))
            return
        }

        let engine = audioEngine ?? AVAudioEngine()
        audioEngine = engine

        // Before asking for permission, because a machine with no input at
        // all should say so rather than put up a sheet the user cannot make
        // useful.
        guard engine.inputNode.inputFormat(forBus: 0).channelCount > 0 else {
            refuse(id, .noInputDevice)
            return
        }

        AVCaptureDevice.requestAccess(for: .audio) { [weak self] granted in
            DispatchQueue.main.async {
                guard let self, self.liveId == id else { return }
                guard granted else {
                    self.refuse(id, .microphonePermission)
                    return
                }
                self.prepareRecognizer(id)
            }
        }
    }

    private func prepareRecognizer(_ id: String) {
        let recognizer: DictationRecognizer
        if #available(macOS 26.0, *) {
            recognizer = SpeechAnalyzerRecognizer()
        } else {
            recognizer = LegacySpeechRecognizer()
        }
        self.recognizer = recognizer

        recognizer.onTranscript = { [weak self] cumulative, isFinal in
            DispatchQueue.main.async {
                self?.consume(id: id, cumulative: cumulative, isFinal: isFinal)
            }
        }

        recognizer.prepare(
            progress: { [weak self] busy in
                DispatchQueue.main.async {
                    guard let self, self.liveId == id, busy else { return }
                    self.send(.preparing(id: id))
                }
            },
            completion: { [weak self] result in
                DispatchQueue.main.async {
                    guard let self, self.liveId == id else { return }
                    switch result {
                    case .failure(let error):
                        let (refusal, message) = Self.refusal(from: error)
                        self.refuse(id, refusal, message: message)
                    case .success:
                        self.listen(id)
                    }
                }
            }
        )
    }

    /// Tap, run, and say so. The last step of a start, and the only one that
    /// can still fail after the recogniser said it was ready.
    private func listen(_ id: String) {
        guard let engine = audioEngine, let recognizer else {
            refuse(id, .unavailable)
            return
        }

        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in
            recognizer.append(buffer)
        }
        tapInstalled = true

        // A route change — headphones out, an interface unplugged — stops the
        // engine under us, and a tap on a dead node reports nothing forever.
        // Ending the session is the honest answer: the deck puts the button
        // back and the user can press it again on whatever device is now
        // there (Risk R02).
        configObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: engine,
            queue: .main
        ) { [weak self] _ in
            guard let self, self.liveId == id else { return }
            self.recognizer?.cancel()
            self.teardown()
            self.liveId = nil
            self.endCue(id)
            self.send(.ended(id: id, reason: .deviceLost))
        }

        do {
            engine.prepare()
            try engine.start()
        } catch {
            refuse(id, .error, message: error.localizedDescription)
            return
        }

        // The cue that the user may start talking. It plays here, after the
        // engine is running and the tap is feeding the recogniser, and
        // nowhere earlier: a permission sheet or an asset download can sit
        // between the press and this line, and a sound at the press would
        // promise a microphone that was not yet listening. Never in the
        // no-audio harness, which returns before reaching `listen`.
        DictationCue.begin.play()
        cuedId = id

        send(.ready(id: id))
    }

    // MARK: - Running and stopping

    private func consume(id: String, cumulative: String, isFinal: Bool) {
        guard liveId == id else { return }
        for output in reducer.feed(cumulative: cumulative, isFinal: isFinal) {
            send(.transcript(id, output))
        }
    }

    /// A `stop` for the live id. A `stop` for any other id is ignored — the
    /// deck posts one per session and a stale one must not reach a session
    /// that superseded it.
    private func stop(_ id: String) {
        guard liveId == id else { return }

        recognizer?.cancel()
        _ = reducer.finish()
        teardown()
        liveId = nil
        endCue(id)
        send(.ended(id: id, reason: .stopped))

        // Anything the recogniser reports after this arrives with `liveId`
        // already nil and is dropped, which is Spec S03 rule 5: a tail the
        // recogniser never called final is not text the user asked to keep,
        // and nothing may follow `ended` on the wire either way.
    }

    // MARK: - Finishing

    /// How long a finish waits for the recogniser's settled reading before
    /// ending the session anyway ([B04]). A recogniser that never finalizes
    /// must not leave a composer waving forever.
    private static let finishDeadlineSeconds: TimeInterval = 2

    /// A `finish` for the live id: the user is done talking and wants the
    /// words. Unlike `stop`, the session stays live — `liveId` is kept and
    /// every `final` the recogniser produces on its way out is still
    /// forwarded — until the recogniser settles or the deadline expires
    /// ([B03], [B04]). A `finish` for any other id is ignored for the same
    /// reason a stale `stop` is, and a second one for this id is ignored
    /// because the deck is meant to be able to press through `finishing`.
    private func finish(_ id: String) {
        guard liveId == id, finishingId == nil else { return }
        finishingId = id

        // The microphone goes back now rather than at `ended`: the user
        // stopped talking when they asked to finish, and buffers recorded
        // after that are not part of what they said.
        releaseAudio()
        endCue(id)

        guard let recognizer else {
            // Nothing to finalize — the no-audio harness ([P01]), or a
            // session still preparing. The finish is its own completion,
            // which is what lets an app-test drive this path.
            completeFinish(id)
            return
        }

        let deadline = DispatchWorkItem { [weak self] in self?.completeFinish(id) }
        finishDeadline = deadline
        DispatchQueue.main.asyncAfter(
            deadline: .now() + Self.finishDeadlineSeconds,
            execute: deadline
        )

        recognizer.finish { [weak self] in
            DispatchQueue.main.async { self?.completeFinish(id) }
        }
    }

    /// The end of a finish, from whichever got there first — the recogniser
    /// settling or the deadline. The guard is what makes the loser a no-op,
    /// and what makes this safe to call from a session that has already been
    /// stopped or superseded out from under the wait.
    private func completeFinish(_ id: String) {
        guard finishingId == id, liveId == id else { return }

        // A tail the recogniser still never settled is dropped here, as on
        // every other end; promoting it is the deck's answer ([B04]).
        _ = reducer.finish()
        teardown()
        liveId = nil
        endCue(id)
        send(.ended(id: id, reason: .stopped))
    }

    private func refuse(_ id: String, _ refusal: DictationRefusal, message: String? = nil) {
        recognizer?.cancel()
        teardown()
        liveId = nil
        send(.refused(id: id, reason: refusal, message: message))
    }

    /// The end cue, once per session that had its begin cue: the microphone
    /// has stopped listening. A finish plays it at the request, when the
    /// microphone goes back, and its completion then finds nothing to play.
    private func endCue(_ id: String) {
        guard cuedId == id else { return }
        cuedId = nil
        DictationCue.end.play()
    }

    /// Give the microphone back. Safe to call with nothing running.
    private func teardown() {
        releaseAudio()
        recognizer?.onTranscript = nil
        recognizer = nil
        finishingId = nil
        finishDeadline?.cancel()
        finishDeadline = nil
    }

    /// The tap, the route observation and the audio engine — everything but
    /// the recogniser, which a finish keeps alive past the last buffer.
    private func releaseAudio() {
        if let configObserver {
            NotificationCenter.default.removeObserver(configObserver)
            self.configObserver = nil
        }
        if let audioEngine {
            if tapInstalled {
                audioEngine.inputNode.removeTap(onBus: 0)
                tapInstalled = false
            }
            if audioEngine.isRunning { audioEngine.stop() }
        }
    }

    // MARK: - Plumbing

    /// Table T02's last row: a condition an adapter recognised travels as a
    /// `DictationRefusal`, and anything else is an SDK error the user is told
    /// about in its own words.
    private static func refusal(from error: Error) -> (DictationRefusal, String?) {
        if let refusal = error as? DictationRefusal { return (refusal, nil) }
        return (.error, error.localizedDescription)
    }

    /// Every event out of here goes through this, so every event is logged
    /// once and delivered on main. The log line is `dictation <id> <kind>`,
    /// which is what a session's whole lifecycle reads as in `tugapp.log` —
    /// and what Step 2's checkpoint reads to confirm a mere boot touches
    /// nothing.
    private func send(_ event: DictationEvent) {
        let emit = self.emit
        DispatchQueue.main.async {
            TugLog.debug("dictation", "\(event.id) \(event.kind.rawValue)")
            emit(event)
        }
    }
}

/// The tones macOS's own dictation plays as the microphone opens and closes,
/// `begin_record.caf` and `end_record.caf` from CoreAudio's system sounds.
///
/// They play through System Sound Services rather than `NSSound`, which is
/// what the OS's dictation does and what keeps them out of the app's own
/// audio graph: an `NSSound` played beside a running `AVAudioEngine` input
/// was heard on the first session and silent on every one after it. A
/// system without the file — a future macOS that moves it — creates no
/// sound and plays nothing, which costs dictation nothing.
enum DictationCue {
    case begin
    case end

    private static let directory =
        "/System/Library/Components/CoreAudio.component/Contents/SharedSupport/SystemSounds/system/"

    private static let beginSound = load("begin_record.caf")
    private static let endSound = load("end_record.caf")

    func play() {
        let sound = self == .begin ? Self.beginSound : Self.endSound
        guard let sound else { return }
        AudioServicesPlaySystemSoundWithCompletion(sound, nil)
    }

    private static func load(_ name: String) -> SystemSoundID? {
        let url = URL(fileURLWithPath: directory + name)
        var id: SystemSoundID = 0
        let status = AudioServicesCreateSystemSoundID(url as CFURL, &id)
        guard status == noErr else {
            TugLog.info("dictation", "cue \(name) unavailable (\(status))")
            return nil
        }
        // A created system sound is a UI sound unless told otherwise, and
        // macOS mutes UI sounds when "Play user interface sound effects" is
        // off — which silenced both cues on a Mac with that setting off.
        // The dictation tones are not interface chrome; they say whether the
        // microphone is listening, and macOS's own dictation plays them
        // whatever that setting says.
        var isUISound: UInt32 = 0
        AudioServicesSetProperty(
            kAudioServicesPropertyIsUISound,
            UInt32(MemoryLayout<SystemSoundID>.size), &id,
            UInt32(MemoryLayout<UInt32>.size), &isUISound
        )
        return id
    }
}
