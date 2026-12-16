<!-- tug-brief: 0b390b3f -->
# Flow swipe: one driver from first touch to rest

**Purpose:** A swipe across the flow strip still pauses before its animation finishes, and the Layout card's miniature judders back and forth on a flick. Both must go: the strip should move the way swiping has moved on every gestural surface for twenty years.

---

## Purpose {#purpose}

The user's reports, in order, after each round of fixes in the session this brief comes from:

> "If I give a very slight swipe, there is a noticeable pause and then the deck slides to the next card."

> "It still gets stuck on mid-strength swipes, there's a *noticeable pause* before the animation finishes. … This is *BOG STANDARD* swipe and flick behavior."

> "I also notice that the miniature in the layout card *judders* back and forth when I flick. That can't happen either."

And the instruction this brief answers:

> "BACK UP and give me a plan that will make this work smoothly. Reverse any and all decisions. Open this up so we get it *right*."

Several rounds of tuning the release slide made recorded swipes pass their tests and did not remove the pause the user sees. The work is to stop tuning and change how the gesture is built.

---

## Evidence {#evidence}

**[F01] The pause persists after `dd7269e23`.** The user reports a noticeable pause on mid-strength swipes after the threshold rule and the release-slide fixes. This is the user's observation on their own app; it was not reproduced. Which build they were swiping when they said it was not established.

**[F02] The strip is moved by two animation systems, with a handoff at the lift.** While the fingers are down, the gesture code in `tugdeck/src/components/chrome/deck-canvas.tsx` calls `previewFlowOffset` (`tugdeck/src/deck-manager.ts`) on each wheel event; card bodies follow because `CardPlacer` (`tugdeck/src/lib/card-placement.ts`) measures the page after paint and posts boxes to the host. At the lift, `endGesture` commits a stop to the store, and the settle engine's prelaunch (`tugdeck/src/components/chrome/settle-engine.ts`) starts a different motion: a CSS tween for the page and a host card plan (`runCardPlan`) for the bodies, on the curve from `releaseSlideCurve` (`tugdeck/src/lib/imposer-motion.ts`). The second system must start at the position, speed and instant the first stopped. **(verified, read from the code)**

**[F03] The first system runs slow and late.** A preview takes about two frames to reach the host, and the shell page's previews draw at about 60 Hz on a 120 Hz display, so tracking ticks alternate between moving and still. Measured in this session with the host frame meter on a test instance, per display tick. **(verified)**

**[F04] The hand's speed is estimated from poor data.** The deck reads speed from the last few DOM wheel deltas. On the user's recorded swipes those deltas read about 1 px/ms where macOS's own momentum opened at about 2 px/ms; pairs of deltas arrive 3–4 ms apart, and a reading over such a pair came out double (a 43 px swipe was thrown two cards) or half (a flick read under its threshold). `dd7269e23` floors the time per delta at one frame, which bounds the error and does not remove the estimate. **(verified, from the recorded trains in `tests/app-test/flow-swipe-recorded-trains.ts` and the at0975 runs)**

**[F05] The lift arrives on a separate channel.** A DOM `WheelEvent` carries no phase. The host (`tugapp/Sources/MainWindow.swift`) sees the scroll events' phases and sends `touched`, `lifted` and `momentum` edges over `__tugBridge.onScrollPhase`, asynchronously, so an edge and the delta beside it are not ordered. The host holds the raw events, with exact timestamps and uncoalesced deltas, and sends none of that. **(verified, read from the code)**

**[F06] A swipe that starts over a card starts in another web view.** The card's page decides the swipe is the strip's (`tugdeck/src/body/body-swipe-claim.ts`), the host latches the rest of the gesture to the shell, and the travel so far arrives as one lump (`swipeHeld`) followed by deltas a millisecond or two apart. **(verified, read from the code and seen in the recordings)**

**[F07] The miniature's position has two writers and a gap.** `publishFlowOffset` (`tugdeck/src/lib/imposer-gauges.ts`) is called by `previewFlowOffset` on every preview, with the hand's position, and by a layout effect in `deck-canvas.tsx`, with the store's committed offset. Nothing publishes while the release slide runs, because the host and a CSS tween run it. So the miniature gets the hand's position and the destination from two sources whose order is not fixed, and no position in between. **(verified, read from the code.)** That this is what the user sees as judder is inference; the judder itself was not reproduced.

**[F08] The tests pass while the user sees a pause.** `at0975-flow-swipe-recorded-release` replays the user's recorded events in a test instance and asserts the strip stands no more than three display periods after the lift; its last runs read 8–25 ms. The user still sees a pause. The tests are measuring something other than what the user sees; what, is not known. **(the passing runs are verified; the gap is unexplained)**

**[F09] Card frames and card bodies are different kinds of thing.** A card's frame is DOM in the shell page; its body is a native `WKWebView` the host positions. Anything that moves the strip has to move both, and the host-run slide exists partly to keep them in step. **(verified, read from the code)**

**[F10] Why the page draws at 60 Hz is not known.** A lead, not a finding: WebKit caps page rendering updates near 60 fps by default. Nothing in this session confirmed it for Tug's web views.

**[F11] What `dd7269e23` landed and this work builds on.** The release rule `flowReleaseStop` (`tugdeck/src/lib/layout-imposer.ts`): the stop nearest where the hand's speed would carry the strip, so a small slow move goes back. The store's commit slides back from where the screen stands when the stop is the store's own offset. The harness replays a scroll train on its own clock (`atMs`), and four of the user's swipes are recorded as trains. **(verified)**

---

## Decisions {#decisions}

**[B01] One driver moves the strip from first touch to rest.** The lift stops starting a second animation. The loop that follows the fingers keeps running after they lift, and only what it computes changes: tracking, then a glide, then a land. A handoff that must match position, speed and time across two systems ([F02]) is where every pause in this work has come from, and no amount of matching has closed it ([F08]). Removing the seam is the fix; polishing it is what failed.

**[B02] The glide is computed from time, in the same per-frame path as tracking, to the stop the release rule chose.** Each frame the driver evaluates a curve that leaves at the release position and speed and ends at rest on the stop, and writes it through `previewFlowOffset`. Computing from time rather than from incoming momentum deltas keeps the motion even when events arrive in bunches ([F04], [F06]).

**[B03] The store is told once, at the land, as a cut.** The frames are already where the commit puts them, so no settle arms on it. The release slide in the settle engine, its host card plan and `releaseSlideCurve` leave the swipe's path. Commits no hand made — a strip segment click, the Center Card chord — keep the settle engine as they have it.

**[B04] Release speed comes from the host.** The host sends the velocity it reads off the raw scroll events with the lift edge, and the deck stops estimating it from DOM wheel deltas ([F04], [F05]). The same applies to a swipe latched from a card ([F06]): the host has the whole gesture whichever page it began over.

**[B05] The miniature reads the driver's position and nothing else while a gesture is live.** With the glide writing through `previewFlowOffset`, the per-frame publish covers the whole motion. The layout effect's publish of the store's offset stands down from the first touch until the land ([F07]).

**[B06] The user's own deck is measured before anything is built, and that measurement is the pass mark.** A read-only recorder on the user's running app takes, per display tick, where a card's frame and its body stand through the user's own swipes. The number the work is held to is the strip's speed across the lift: it does not fall and recover. The session's rule stands: nothing synthesizes input on the user's app. This comes first because the existing tests pass on the motion the user rejects ([F08]).

**[B07] The frame rate under the fingers is part of this work.** One driver makes tracking and glide consistent, at whatever rate and lag tracking has, and [F03] says that is 60 Hz and two frames late. A seamless motion at half the display's rate is not the result asked for, so the cause is found ([F10]) and removed here, not deferred.

**[B08] The swipe tests assert the measurement.** The recorded trains replay as now; what is asserted is [B06]'s number, read the same way it is read on the user's deck. Assertions written against the release slide's own shape (`at0974`, the still-time and peak-time bounds in `at0975`, the curve-shape case in `at0685-flow-swipe-speed-flick`) are replaced, and the brief says so here so the replacement is a reversal in the open: the decision those tests pinned, that a lift launches a separate slide, is the one [B01] reverses.

**[B09] The release rule stays.** `flowReleaseStop` chooses the stop; the driver only changes how the strip gets there ([F11]).

**[B10] Earlier decisions are open to reversal, by name.** The "one move" arc's design (`briefs/flow-swipe-one-move-brief.md`): the lift ends the gesture and a slide takes over — reversed by [B01]. This session's release-slide work: the ramp, the momentum read that makes a flick, the host plan's start fix — superseded by [B02] and [B04]. The 16 px hump before the strip tracks: kept or cut on what [B06] shows, see Open Questions.

---

## Open Questions {#open-questions}

- **Does a page-driven glide keep frames and bodies together?** Under [B02] the bodies follow by measurement, as they do under the fingers ([F09]). If [B06]'s recording shows the body trailing its frame visibly, the driver has to live in the host and tell the page, which is the same shape and a larger change. Only the recording settles it.
- **How does the recorder read the user's app?** The host frame meter this session used is a test-harness verb. Whether it, or an equal reading, is reachable on a release build without driving the app has to be read out of the host code first.
- **Why 60 Hz?** [F10] is a lead. The answer decides whether [B07] is a setting, a change to how the page schedules its writes, or a reason to move the driver into the host.
- **Does the hump stay at 16 px?** It exists so a resting hand moves nothing. A standard scroll view's dead zone is far smaller, and a mid-strength swipe that feels stuck may be feeling the hump. [B06]'s recording shows how long the strip stands at the start of a swipe; the user's feel on the built change decides.
- **What velocity does a flick inside the hump carry?** With the host sending release speed ([B04]) the wait to read momentum frames may no longer be needed. That is known once the host's reading exists.

---

## Non-goals {#non-goals}

- **More tuning of the release slide.** Its curve, its start position and its speed reading were each adjusted in the session this comes from; the tests went green and the pause stayed ([F08]). The slide is removed from the swipe, not improved.
- **Drawing macOS's momentum deltas.** Following momentum 1:1 was tried in this session and lurched, and the deltas arrive in bunches ([F04]). Momentum is at most a source for the release speed.
- **Moving the driver into the host now.** It is the fallback the first open question names, taken only if the recording shows the page cannot keep frames and bodies together.
- **Changing the release rule.** Where a swipe lands was settled in `dd7269e23` ([B09]).
- **The other flow commits.** A segment click, a scrub's release and the Center Card chord keep their settle.

---

## Exit {#exit}

**An arc.** Its work, in the order it has to land:

1. A read-only per-tick recorder on the user's app, and the user's swipes recorded with it: frame and body positions through tracking, lift and land. From it, the speed-across-the-lift number and the answers to the open questions on body lag, the hump and the frame rate. Nothing else is built until this is in.
2. The cause of 60 Hz tracking, found and removed.
3. Release velocity sent by the host with the lift.
4. The glide in the tracking loop, the land as a cut, and the release slide taken out of the swipe's path.
5. The miniature on the driver's position alone.
6. The swipe tests rewritten to assert the recorded number, and the user's hand on the built app as the acceptance.

If step 1 shows the body trailing its frame under a page-driven glide, the arc stops there and the host-owned driver is briefed on its own.
