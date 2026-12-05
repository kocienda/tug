import XCTest

// A body's lifecycle is one state moved only by its table: each fault a
// stray flag once allowed — a closed card failed at its deadline, an
// eviction finishing on a reloaded page, a closed card's page reloaded, an
// unseen page reloaded outside the lane, a declined page asked for the
// whole of an episode — is a move the table refuses or an answer it gives.
final class BodyStateTests: XCTestCase {
    /// A state reached by `moves` from a new body, each of which must be made.
    private func state(_ moves: BodyState.Move...) -> BodyState {
        var state = BodyState()
        for move in moves {
            XCTAssertTrue(state.apply(move), "\(move) from \(state.phase)")
        }
        return state
    }

    // MARK: - What a page is told

    /// A dormant declaration made while the page could not hear reaches it
    /// the first time it can: the host's half and tugcast's never part.
    func testADeclarationThePageCouldNotHearIsSaidOnceItCan() {
        let hidden: (value: Bool, since: Double) = (false, 1_000)
        XCTAssertNil(
            visibilityToTell(shown: hidden, canHear: false, declaredDormant: true, kept: false, toldShown: false, toldDormant: false, toldKept: false),
            "nothing reaches a page that cannot hear"
        )
        XCTAssertEqual(
            visibilityToTell(shown: hidden, canHear: true, declaredDormant: true, kept: false, toldShown: false, toldDormant: false, toldKept: false),
            BodyVisibility(shown: false, since: 1_000, dormant: true, kept: false),
            "once it can, it is told it is dormant, though its shown has not moved"
        )
        XCTAssertNil(
            visibilityToTell(shown: hidden, canHear: true, declaredDormant: true, kept: false, toldShown: false, toldDormant: true, toldKept: false),
            "and told once"
        )
    }

    /// Shown again withdraws the declaration, and the page hears both halves
    /// in one message; a page never shown has nothing to hear.
    func testShownAgainIsNotDormantAndANeverPlacedPageHearsNothing() {
        XCTAssertEqual(
            visibilityToTell(shown: (true, 2_000), canHear: true, declaredDormant: true, kept: false, toldShown: false, toldDormant: true, toldKept: false),
            BodyVisibility(shown: true, since: 2_000, dormant: false, kept: false)
        )
        XCTAssertNil(visibilityToTell(shown: nil, canHear: true, declaredDormant: true, kept: false, toldShown: nil, toldDormant: nil, toldKept: false))
    }

    /// A hidden body's dormant clock counts from when it began to rest: when
    /// it was hidden, or when the shell let it go, whichever is later.
    func testDormancyCountsFromTheLaterOfHiddenAndLetGo() {
        XCTAssertEqual(dormancyDelay(after: 400, hiddenSince: 1_000, keptEndedAt: nil, now: 1_100), 300, "from hidden")
        XCTAssertEqual(dormancyDelay(after: 400, hiddenSince: 1_000, keptEndedAt: 5_000, now: 5_100), 300, "from let go")
        XCTAssertEqual(dormancyDelay(after: 400, hiddenSince: 6_000, keptEndedAt: 5_000, now: 6_100), 300, "an older let-go is passed over")
        XCTAssertEqual(dormancyDelay(after: 400, hiddenSince: 1_000, keptEndedAt: nil, now: 9_000), 0, "a clock past is due now")
    }

    /// A spare that has sat hidden past the dormant delay is not handed a
    /// card: its socket may be gone, and it would miss its ready deadline.
    func testASpareOlderThanTheDormantDelayIsPassedOver() {
        XCTAssertTrue(spareUsable(loadedAt: 1_000, now: 1_300, limit: 400), "a young spare takes the card")
        XCTAssertTrue(spareUsable(loadedAt: 1_000, now: 1_400, limit: 400), "at the delay it still does")
        XCTAssertFalse(spareUsable(loadedAt: 1_000, now: 1_401, limit: 400), "past it, it is passed over")
        XCTAssertTrue(spareUsable(loadedAt: nil, now: 9_000, limit: 400), "a spare still loading has not sat")
    }

    /// The shell keeping a card awake, or letting it go, is told alone: the
    /// page's own dormant clock reads it.
    func testKeptAloneMovingIsTold() {
        let hidden: (value: Bool, since: Double) = (false, 1_000)
        XCTAssertEqual(
            visibilityToTell(shown: hidden, canHear: true, declaredDormant: false, kept: true, toldShown: false, toldDormant: false, toldKept: false),
            BodyVisibility(shown: false, since: 1_000, dormant: false, kept: true)
        )
        XCTAssertNil(
            visibilityToTell(shown: hidden, canHear: true, declaredDormant: false, kept: true, toldShown: false, toldDormant: false, toldKept: true),
            "and told once"
        )
        XCTAssertEqual(
            visibilityToTell(shown: hidden, canHear: true, declaredDormant: false, kept: false, toldShown: false, toldDormant: false, toldKept: true),
            BodyVisibility(shown: false, since: 1_000, dormant: false, kept: false),
            "let go is told too"
        )
    }

    // MARK: - The table

    func testABodyGoesFromLoadingToReadyByItsMoves() {
        let ready = state(.hello, .bind, .ready)
        XCTAssertEqual(ready.phase, .ready)
        XCTAssertFalse(ready.painted)
    }

    func testMovesOutOfOrderAreRefusedAndChangeNothing() {
        var state = BodyState()
        XCTAssertFalse(state.apply(.bind), "bound before hello")
        XCTAssertFalse(state.apply(.ready), "ready before bind")
        XCTAssertFalse(state.apply(.evict), "evicted before ready")
        XCTAssertFalse(state.apply(.decline), "declined with no eviction")
        XCTAssertEqual(state, BodyState())
    }

    func testAPageIsPaintedOnce() {
        var state = self.state(.hello, .bind, .paint)
        XCTAssertTrue(state.painted)
        XCTAssertFalse(state.apply(.paint))
        XCTAssertFalse(BodyState().after(.paint) != nil, "a loading page has nothing to paint")
    }

    func testAPageThatSaysHelloAgainIsBoundAfresh() {
        let state = self.state(.hello, .bind, .ready, .bind)
        XCTAssertEqual(state.phase, .bound)
    }

    /// The page that said hello again is a new page: it has painted nothing
    /// and been shown never, so its own `painted` is heard and the cover over
    /// it comes down at that paint rather than at once.
    func testAPageBoundAgainHasNotPaintedOrBeenShown() {
        var state = self.state(.hello, .bind, .ready, .paint, .show)
        XCTAssertTrue(state.painted)
        XCTAssertTrue(state.shownOnce)
        XCTAssertTrue(state.apply(.bind))
        XCTAssertFalse(state.painted, "a page bound again has painted nothing")
        XCTAssertFalse(state.shownOnce)
        XCTAssertTrue(state.apply(.ready))
        XCTAssertTrue(state.apply(.paint), "its first paint is heard")
    }

    /// A crossing's solve is answered by a page's script, which a bound page
    /// has up as a live one does; a body still loading, or connected and not
    /// yet told its card, is not asked. Live — what may be told things and
    /// asked to save — still waits for ready.
    func testABoundOrLiveBodyCanAnswerACrossingsSolve() {
        XCTAssertFalse(state().canSolve)
        XCTAssertFalse(state(.hello).canSolve)
        XCTAssertTrue(state(.hello, .bind).canSolve)
        XCTAssertTrue(state(.hello, .bind, .ready).canSolve)
        XCTAssertTrue(state(.hello, .bind, .ready, .evict).canSolve)
        XCTAssertTrue(state(.hello, .bind, .ready, .bind).canSolve, "a page bound again solves before it is ready")
        XCTAssertFalse(state(.hello, .bind).isLive)
        XCTAssertFalse(state(.hello, .bind, .ready, .bind).isLive, "a page bound again is not live until ready")
    }

    /// A page that reloads itself over a ready one that had painted is
    /// rebound until its own paint, through any further bind, so a card on
    /// show is not told it is hidden for the gap; a page that had painted
    /// nothing, a host reload, a failure or a close carries no such fact.
    func testAPageThatReloadsItselfOverAPaintedOneIsReboundUntilItPaints() {
        var state = self.state(.hello, .bind, .ready, .paint, .bind)
        XCTAssertTrue(state.rebound)
        XCTAssertTrue(state.apply(.ready))
        XCTAssertTrue(state.apply(.bind))
        XCTAssertTrue(state.rebound, "a second bind before the paint keeps it")
        XCTAssertTrue(state.apply(.paint))
        XCTAssertFalse(state.rebound)

        XCTAssertFalse(self.state(.hello, .bind, .ready, .bind).rebound, "nothing painted, nothing on show")
        XCTAssertFalse(self.state(.hello, .bind, .ready, .paint, .bind, .reload).rebound)
        XCTAssertFalse(self.state(.hello, .bind, .ready, .paint, .bind, .fail).rebound)
        XCTAssertFalse(self.state(.hello, .bind, .ready, .paint, .bind, .close).rebound)
    }

    func testAnEvictingBodyReadsAsALiveReadyPage() {
        let evicting = state(.hello, .bind, .ready, .evict)
        XCTAssertEqual(evicting.phase, .evicting)
        XCTAssertEqual(evicting.reported, "ready")
        XCTAssertTrue(evicting.isLive)
        XCTAssertFalse(evicting.after(.evict) != nil, "no second eviction over the first")
    }

    func testADeclinedEvictionLeavesTheBodyReady() {
        let kept = state(.hello, .bind, .ready, .evict, .decline)
        XCTAssertEqual(kept.phase, .ready)
        XCTAssertFalse(kept.evicting(since: kept.eviction))
    }

    func testKeptAcrossAReloadIsReportedOnce() {
        var state = self.state(.hello, .bind, .ready, .keepAcrossReload)
        XCTAssertTrue(state.keptAcrossShellReload)
        XCTAssertTrue(state.apply(.reportKept))
        XCTAssertFalse(state.keptAcrossShellReload)
        XCTAssertFalse(state.apply(.reportKept))
    }

    // MARK: - The faults

    /// A closed card's ready deadline, firing after the close, finds a move
    /// it cannot make, so the shell is never told a closed card failed.
    func testAClosedBodyCannotFail() {
        var state = self.state(.hello, .bind, .close)
        XCTAssertEqual(state.phase, .gone)
        XCTAssertFalse(state.apply(.fail))
        XCTAssertFalse(state.apply(.ready))
        XCTAssertFalse(state.apply(.reload), "a closed card's page is never loaded again")
        XCTAssertTrue(state.apply(.close), "closing twice is closing once")
    }

    func testAFailedBodyIsNotFailedAgain() {
        var state = self.state(.fail)
        XCTAssertFalse(state.apply(.fail))
        XCTAssertTrue(state.apply(.close))
    }

    /// A reload or a close in the middle of an eviction leaves it: the
    /// eviction in flight finds the body no longer evicting under its count,
    /// and lets it be.
    func testAReloadAbandonsAnEvictionInFlight() {
        var state = self.state(.hello, .bind, .ready, .paint, .show, .evict)
        let begun = state.eviction
        XCTAssertTrue(state.evicting(since: begun))
        XCTAssertTrue(state.apply(.reload))
        XCTAssertEqual(state.phase, .loading)
        XCTAssertFalse(state.painted)
        XCTAssertFalse(state.shownOnce)
        XCTAssertFalse(state.evicting(since: begun))
    }

    func testANewerEvictionIsNotTheOldOnes() {
        var state = self.state(.hello, .bind, .ready, .evict)
        let first = state.eviction
        XCTAssertTrue(state.apply(.decline))
        XCTAssertTrue(state.apply(.evict))
        XCTAssertFalse(state.evicting(since: first))
        XCTAssertTrue(state.evicting(since: state.eviction))
    }

    /// A close in the middle of an eviction leaves it too: the eviction's
    /// end finds the body gone, keeps no cover and tells the shell nothing,
    /// and the close alone removes it.
    func testACloseAbandonsAnEvictionInFlight() {
        var state = self.state(.hello, .bind, .ready, .evict)
        let begun = state.eviction
        XCTAssertTrue(state.apply(.close))
        XCTAssertEqual(state.phase, .gone)
        XCTAssertFalse(state.evicting(since: begun))
        XCTAssertFalse(state.apply(.decline), "a closed body is never handed back from its eviction")
    }

    /// A page that reloads itself while its eviction saves — WebKit's own
    /// reload, which says hello again without the host's `reload` — is bound,
    /// and the eviction in flight finds it no longer evicting under its
    /// count and lets it be.
    func testAPageBoundAgainMidEvictionAbandonsTheEviction() {
        var state = self.state(.hello, .bind, .ready, .evict)
        let begun = state.eviction
        XCTAssertTrue(state.apply(.bind), "the page that said hello again is bound")
        XCTAssertEqual(state.phase, .bound)
        XCTAssertFalse(state.painted, "the new page has painted nothing")
        XCTAssertFalse(state.shownOnce)
        XCTAssertFalse(state.evicting(since: begun))
        XCTAssertFalse(state.apply(.decline), "the abandoned eviction cannot hand the body back")
        XCTAssertTrue(state.apply(.ready))
        XCTAssertTrue(state.apply(.evict), "once ready pressure may ask it again")
    }

    func testATerminationOfAClosedBodyDoesNothing() {
        let gone = state(.hello, .bind, .ready, .close)
        XCTAssertEqual(gone.onTermination(hasCard: true, seen: true, again: false), .ignore)
        XCTAssertEqual(gone.onTermination(hasCard: true, seen: false, again: true), .ignore)
    }

    func testATerminationOfAnUnseenCardIsAnEvictionNotAReload() {
        let ready = state(.hello, .bind, .ready)
        XCTAssertEqual(ready.onTermination(hasCard: true, seen: false, again: false), .evict)
        XCTAssertEqual(ready.onTermination(hasCard: true, seen: true, again: false), .reload)
        let loading = BodyState()
        XCTAssertEqual(loading.onTermination(hasCard: true, seen: false, again: false), .evict, "a page still loading too")
    }

    func testASecondTerminationFailsAndASparesIsDropped() {
        let ready = state(.hello, .bind, .ready)
        XCTAssertEqual(ready.onTermination(hasCard: true, seen: true, again: true), .fail)
        XCTAssertEqual(state(.hello).onTermination(hasCard: false, seen: false, again: false), .dropSpare)
    }

    // MARK: - A pressure episode

    func testAStepAsksTheOldestHiddenBodyThatHasNotDeclined() {
        var episode = PressureEpisode()
        episode.decline(1)
        XCTAssertEqual(episode.next(among: [(1, 10), (2, 20), (3, 30)]), 2)
        XCTAssertTrue(episode.passesOver(1))
        XCTAssertFalse(episode.passesOver(2))
    }

    /// Once only declined bodies are left, each is asked once more and never
    /// again in the same episode.
    func testADeclinedBodyIsAskedAgainAtMostOnce() {
        var episode = PressureEpisode()
        episode.decline(1)
        episode.decline(2)
        let left: [(serial: Int, hiddenSince: Double)] = [(1, 10), (2, 20)]
        XCTAssertEqual(episode.next(among: left), 1)
        episode.decline(1)
        XCTAssertEqual(episode.next(among: left), 2)
        episode.decline(2)
        XCTAssertNil(episode.next(among: left), "the episode has asked each declined body once more")
    }

    /// The source may say one level more than once: the episode goes on, so
    /// a declined body is not asked afresh by a delivery; a new level starts
    /// a new one.
    func testALevelSaidAgainContinuesItsEpisodeAndOnlyAChangeStartsOne() {
        var episode = PressureEpisode()
        episode.decline(1)
        let left: [(serial: Int, hiddenSince: Double)] = [(1, 10)]
        XCTAssertEqual(episode.next(among: left), 1)
        episode = episode.after(.warning, .warning)
        XCTAssertTrue(episode.passesOver(1), "the repeated warning keeps what the episode heard")
        XCTAssertNil(episode.next(among: left), "and asks the declined body no third time")
        XCTAssertEqual(episode.after(.warning, .critical), PressureEpisode())
        XCTAssertEqual(episode.after(.critical, .warning), PressureEpisode())
    }

    /// A warning asks a body the shell does not keep while one is left, the
    /// oldest hidden first, and only then the oldest kept one.
    func testAWarningTakesKeptBodiesLast() {
        var episode = PressureEpisode()
        let all: [(serial: Int, hiddenSince: Double)] = [(1, 10), (2, 20), (3, 30)]
        XCTAssertEqual(episode.next(among: all, kept: [1, 2]), 3, "the unkept one, though hidden last")
        XCTAssertEqual(episode.next(among: [(1, 10), (2, 20)], kept: [1, 2]), 1, "then the oldest kept")
        XCTAssertNil(episode.next(among: [], kept: []))
    }

    /// A declined unkept body asked again still goes before a kept one, and
    /// the second ask counts no body twice.
    func testAWarningsSecondAskOverKeptCountsOnce() {
        var episode = PressureEpisode()
        episode.decline(3)
        let all: [(serial: Int, hiddenSince: Double)] = [(1, 10), (3, 30)]
        XCTAssertEqual(episode.next(among: all, kept: [1]), 3, "the declined unkept body, asked again")
        episode.decline(3)
        XCTAssertEqual(episode.next(among: all, kept: [1]), 1, "then the kept one")
        XCTAssertEqual(episode.reasked, [3], "only the body asked again is counted so")
    }

    // MARK: - The warning's step chain

    /// A warning's step sets the next when it finishes; one begun before a
    /// level change finishes into nothing, so warning → normal → warning
    /// inside one eviction's save runs one chain, not two.
    func testAStepTheLevelChangeEndedSetsNoNextStep() {
        var steps = WarningSteps()
        let first = steps.begin()
        XCTAssertTrue(steps.busy)
        // The warning lifts and comes back while the first step's eviction saves.
        steps.levelChanged()
        XCTAssertFalse(steps.busy, "a level change leaves no step under way")
        steps.levelChanged()
        let second = steps.begin()
        XCTAssertTrue(steps.busy)
        XCTAssertFalse(steps.finish(first), "the first step's finish, arriving now, sets no next")
        XCTAssertTrue(steps.busy, "and leaves the second step under way")
        XCTAssertTrue(steps.finish(second), "the second step's finish sets the next")
        XCTAssertFalse(steps.busy)
        XCTAssertFalse(steps.finish(second), "a step finishes once")
    }

    /// An eviction's snapshot that never answers ends at its deadline, with
    /// no cover; one that answers first is taken; and whichever comes second
    /// is dropped. The clock is a hand-run one.
    func testASnapshotThatNeverAnswersEndsAtItsDeadline() {
        var due: [(DispatchTimeInterval, () -> Void)] = []
        let clock: AnswerOrDeadline<Int>.Schedule = { delay, fire in due.append((delay, fire)) }

        var heard: [(Int?, Bool)] = []
        let silent = AnswerOrDeadline<Int>(deadline: .seconds(2), schedule: clock) { heard.append(($0, $1)) }
        XCTAssertEqual(due.count, 1, "the deadline is set when the question is asked")
        XCTAssertEqual(due[0].0, .seconds(2))
        XCTAssertTrue(heard.isEmpty)
        due[0].1()
        XCTAssertEqual(heard.count, 1)
        XCTAssertNil(heard[0].0)
        XCTAssertTrue(heard[0].1, "the deadline, not an answer, ended it")
        silent.answer(7)
        XCTAssertEqual(heard.count, 1, "an answer after the deadline is dropped")

        heard = []
        let prompt = AnswerOrDeadline<Int>(deadline: .seconds(2), schedule: clock) { heard.append(($0, $1)) }
        prompt.answer(5)
        due[1].1()
        XCTAssertEqual(heard.count, 1, "the deadline after an answer is dropped")
        XCTAssertEqual(heard[0].0, 5)
        XCTAssertFalse(heard[0].1)
    }

    /// Bodies are named by serial, which no later body takes: a new body
    /// that comes along is a stranger to the episode's declines.
    func testDeclinesAreKeptBySerial() {
        var episode = PressureEpisode()
        episode.decline(7)
        XCTAssertEqual(episode.next(among: [(7, 1), (8, 2)]), 8)
        XCTAssertEqual(episode.declined, [7])
    }
}
