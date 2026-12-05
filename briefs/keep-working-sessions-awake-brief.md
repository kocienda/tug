<!-- tug-brief: 6669519f -->
# Keep Working Sessions Awake While Hidden

**Purpose:** Switching to a workspace whose sessions were working shows an old picture, then a jump as the page catches up, and the first visit to a workspace after a launch shows skeletons. A card whose session is not Idle should be live the moment it is shown, through every door.

---

## Purpose {#purpose}

The user's report: "I get a lot of flicker and reloads as I switch workspaces. It seems that we have a pretty small window when it comes to keeping sessions in memory/cached/ready-to-display. Can we add some kind of caching policy that favors *active sessions*? By this I mean sessions that are not Idle. … I want those to be flick-free when I switch to them, as much as possible, in *all* situations: activating cards, switching workspaces with the Workspaces sidebar card, the back/forward navigation, etc."

Two further asks were settled in the conversation: after a launch, every card in every workspace is made in the background as low-priority work that never gets in the way of what the user is doing; and the loop in which an evicted card is made again at once is closed.

---

## Evidence {#evidence}

All log readings are from the user's `release-main` instance, `tugapp.log` and `tugcast.log` for 2026-12-01 through 2026-12-05: 653 stage cuts, 33 launches.

**[F01] A hidden card has a five-minute window before it sleeps.** A card parked by a cut stays transparent, painting and subscribed (`parkedPainting`, `tugapp/Sources/BodyViewController.swift`) until `BodyLifecycle.dormantAfter` (300 s, mirrored by `DORMANT_AFTER_MS` in `tugdeck/src/lib/body-visibility-store.ts`). Then the host takes one last frame and declares it dormant: tugcast sends it nothing of its session (`admits_while_dormant`, `tugrust/crates/tugcast/src/router.rs`), the view is hidden so WebKit throttles it, and `StagePicture.choose` (`tugapp/Sources/BodyStages.swift`) picks the last frame at the next cut because the page `slept`. **(verified, read from the code)**

**[F02] A quarter of cuts showed a picture in place of a live page.** 155 of 653 cuts showed at least one last frame and 53 at least one skeleton; by card, 1,879 live, 531 last frame, 154 skeleton (the `stage cut` log line's own counts). **(verified, measured)**

**[F03] Dormancy is the switching flicker, and it is visible on sessions that worked.** 510 `picture down kind=lastFrame` lines were for a page that had slept: median 129 ms under the frame, p90 191 ms, then the page, then a catch-up replay. Of 764 `catch-up answered` and `catch-up nothing` records in four days, 492 were for a session mid-turn when it slept or one that had moved since, and 272 found nothing new. For the 272 the frame, the page and the session agree, so the swap changes nothing on screen; for the 492 the frame and the DOM both predate the sleep. **(verified, measured; that the 272 are invisible is inference from the frame matching the page)**

**[F04] The body cannot be the authority on whether its session is working.** The shell learns a card's session phase from the body's `card.facts` `activity` (`tugdeck/src/bus/declarations/deck.ts`), and a dormant body hears nothing, so it cannot report that its session started or stopped. The shell's `SessionActivityStore` (`tugdeck/src/lib/session-activity-store.ts`) holds one app-scoped subscription to the ACTIVITY feed and routes by each frame's session id. **(verified, read from the code)**

**[F05] Whether the shell hears ACTIVITY for a parked workspace's sessions is not established.** `listens_to_activity` in `router.rs` sends a session's activity only to a connection bound to it or watching it, so the shell's coverage depends on its watch set. Whether the ACTIVITY feed carries a phase that tells Idle from waiting-on-the-user was not read either. **(not verified; [B07] settles both first)**

**[F06] Half the skeletons are first visits to a parked workspace, and bound Session cards are why.** 638 skeletons were a card's first show since a launch: 316 within 30 s of the launch, 320 later (median 97 ms, p90 1.6 s). `tugdeck/src/lib/body-make-ahead.ts` already makes parked workspaces' pages ahead, one workspace at a time, once nothing has moved for a second, pausing for a switch. It leaves out a Session card the ledger binds: that page is made by the session restore pass when its workspace is first shown, because that pass decides whether the session resumes or spawns, and a page made ahead of it would spawn a second session. **(counts measured; the exclusion read from the module's own header)**

**[F07] The two-hour eviction clock frees nothing: every eviction is undone within thirty seconds.** All 78 evictions were `cause=hidden` (`BodyLifecycle.evictAfter`, two hours); memory pressure fired none. All 78 cards were `ready` again within 30 s, because `body-make-ahead.ts` makes a time-evicted parked card again by design (`timeEvicted`, `askAgain`). Twelve of those remakes first logged `failed cause=deadline` about 11 s after the eviction and loaded cold within a second after it. One card went round this loop every two hours for a day. **(verified, measured; why the twelve missed their deadline was not read)**

**[F08] Every door ends at one cut, and a tab behind its pane's active card never sleeps.** 648 of 653 cuts arrived by `door=shell`, the rest by `door=page`. A sibling behind its pane's active card is reported shown and has no dormant clock (`armDormancy`, `tugapp/Sources/BodyLifecycle.swift`). An inactive tab that was never activated stands `unmade` until first wanted (`tugdeck/src/lib/body-handoff.ts`). **(verified for the cut and the sibling; the back/forward path itself was not traced)**

---

## Decisions {#decisions}

**[B01] A card is kept while its session is not Idle.** Kept is a property of the card's session, not of how recently the card was seen: the five-minute window in [F01] is the wrong measure for a session still producing output. This is the user's definition, and it holds through every door because the policy lives in the host, where every door meets ([F08]).

**[B02] Waiting on the user is not Idle.** A session stopped on a permission or a question is kept. The user settled this: it is the card they are about to switch to.

**[B03] The shell names the kept cards, and the host carries the policy out.** The shell is the one page that can know a hidden card's session state ([F04]); the host owns the dormant and eviction clocks and the picture choice ([F01]). So the shell posts the kept set over the host channel and the host reads it wherever it decides whether a body sleeps or goes. The body's own report is not used for this.

**[B04] The host never declares a kept card dormant, and takes it last under memory pressure.** A kept hidden card stays parked and painting, so the cut to it shows its live page with no frame over it and no catch-up after it. A memory warning takes every unkept hidden body before any kept one; critical pressure is unchanged and still takes every body that is not visible, because a machine that short must get its memory back. The cost of keeping is the painting and the session traffic only: a dormant page holds its memory already.

**[B05] A dormant card wakes when its session starts.** When a session leaves Idle while its card sleeps (an arc run or a scheduled job in a parked workspace), the host withdraws the dormancy and the page catches up off screen. Without this the policy covers only sessions that were working when they were hidden.

**[B06] When a kept session goes Idle, the page paints, a fresh last frame is taken, and the five-minute clock starts from that moment.** A card that then sleeps has a frame that matches its content, which is the case [F03] shows to be invisible. The clock counts from the session going Idle, not from the card being hidden.

**[B07] The work opens with a short spike on what the shell hears.** Before any policy code, establish by reading the code and one reading off a running deck: whether the shell receives ACTIVITY for sessions in parked workspaces, and which shell-side source tells Idle, working and waiting-on-the-user apart for a card whose body is dormant ([F05]). If no such source exists the spike says what tugcast must send, and [B03] stands on that. The user asked for this as the first step.

**[B08] After a launch, every card in every workspace is made in the background, bound Session cards included.** The make-ahead pass in [F06] is the mechanism and keeps its manners: it starts only when nothing is loading, makes one workspace at a time, and pauses for a switch, so it never stands in front of what the user is doing. What changes is that bound Session cards are no longer left out, which means the resume-or-spawn decision is made ahead of the visit without spawning a second session. Cards whose sessions are not Idle go first, then workspaces most recently shown.

**[B09] The two-hour eviction clock is retired, and memory pressure is the only thing that evicts a hidden body.** [F07] shows the clock and the make-ahead pass undo each other: a rebuild every two hours per parked card, twelve logged failures, and no memory returned. The user asked for the hole to be plugged, and of the two ways to plug it (stop the remake, or stop the eviction) retiring the clock is the one that agrees with [B08], which wants every page made and kept. Pressure-evicted cards are still not made again, as today. This would be revisited if a long-lived page were shown to grow without bound, which is a leak to fix in the page, not a reason for a clock.

---

## Open Questions {#open-questions}

- Whether making a bound Session card ahead ([B08]) must start its session's child process at launch, or can resume the page from the ledger and leave the process until the session is used. A process per restored session at every launch is a cost the user has not been asked about; reading the session restore pass settles which it is.
- Why twelve hidden remakes missed their load deadline ([F07]). With the clock retired that path no longer runs, but [B08] makes many more pages while hidden, and a hidden make that can miss its deadline would show there as a failed card. It needs reading before [B08] is built.

---

## Non-goals {#non-goals}

- **Keeping idle cards awake.** An idle card's reveal already matches its content ([F03]), and dormancy still spares a hidden page's wire and loops. Only the not-Idle case is changed.
- **A fixed cap on kept cards.** The kept set is the user's own concurrent sessions, and memory pressure remains the governor ([B04]). A cap would put a working session to sleep, which is the fault being fixed.
- **Lengthening the five-minute window for everyone.** A longer clock moves the edge without removing it: a session that works for an hour would still sleep.
- **Changing critical-pressure eviction.** It takes every body that is not visible, kept or not.
- **Making pressure-evicted cards again.** A machine short of memory gets the skeletons, as the make-ahead pass already holds.

---

## Exit {#exit}

**An arc.** Its first step is the spike in [B07], and its findings decide the shape of [B03]. After it, roughly in this order: the kept set posted from the shell to the host; the host holding dormancy off kept cards and ordering pressure eviction ([B04]); the wake on a session's start and the fresh frame on its going Idle ([B05], [B06]); the eviction clock's retirement with the make-ahead pass's remake of time-evicted cards removed beside it ([B09]); and the make-ahead pass extended to bound Session cards, ordered kept-first, once the two open questions are read ([B08]). The verdict on the whole is the same log reading this brief opens with: last frames over slept pages for not-Idle sessions should fall to none.
