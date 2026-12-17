<!-- tug-brief: 64685dd4 -->
# Idle pages run the render-cost probe

**Purpose:** Every visible card page pays about half a percent of a core at rest for a diagnostic nobody reads, because hidden progress glyphs keep the motion registry held. Stop that, and prove the deck is quiet afterwards.

---

## Purpose {#purpose}

The `background-work-diet` arc reported WebContent at 0.4 % of a core at rest. On the user's `release-main` deck the same script read 21.1 % across 16 processes after a minute with nobody touching the Mac. The user asked where every percent goes, and then, of the dots: "do these dots cost nothing as I think they do or are they costly?" and "why would we ever be animating dots that are not visible on the display?"

The dots are cleared ([F05], [F06]). What costs is the render-cost probe, armed permanently in every body page by holds that stand for no motion at all. This brief covers that defect and the measurements that say whether anything else in an idle page needs work.

---

## Evidence {#evidence}

All readings are a share of one core. Scratch readings come from a Release build of `6b8cdb477` on its own instance; live readings come from `release-main` with one to three sessions working, because no true-idle window was available.

**[F01] An idle page with zero animations holds motion.** On the live deck, idle Text cards held 2, idle session cards 4, and rail cards 1, each with `document.getAnimations()` empty and the probe armed. The shell and the spare page held 0. Read through `window.__tugMotion.probe()`. **(verified)**

**[F02] The holders are three progress indicators mounted `running` inside `display:none`.** They are the lid wave (`tugdeck/src/components/chrome/content-lid-wave.tsx`, hidden by `tugdeck/src/body/body-page.css` once `data-content-painted` is set), the button activity glyph (`tugdeck/src/components/tugways/internal/tug-button.tsx:1300`), and the "Loading earlier turns" bar (`tugdeck/src/components/tugways/cards/session-load-control-bar.tsx:351`). Each is shown and hidden by a CSS attribute with no React render, so its `state` prop is `running` for its whole life, and `useMotionHold(effectiveState === "running" && variant !== "pulsing-dot")` at `tugdeck/src/components/tugways/tug-progress-indicator.tsx:547` never releases. Their computed `animation-name` is `none`, their size is 0×0, and every one already carries `data-tug-offscreen`. A fresh deck shows the same holds, so this is not an artefact of a long-lived deck. **(verified)**

**[F03] The probe costs 0.47 % per visible page, and nothing else does at rest.** Scratch deck, window visible, 60 s each: with the probe as built, the seven armed body pages read 0.48–0.55 % each and the three unarmed pages 0.03 %, for 3.68 % in all. With `arm()` patched to return early under `tugtool file probe`, every page read 0.02–0.10 %, for 0.45 % in all. **(verified)**

**[F04] The cost is the at-rest timer chain.** `sampleRest` in `tugdeck/src/lib/motion-guard/render-cost-probe.ts` runs a 1 ms `setTimeout` and `MessageChannel` chain for 1 s in every 4.02 s. Running the same chain continuously for 20 s in an idle live Text card moved that process from 0.85 % to 3.30 % and back to 0.90 %, at 836 fires a second. That is 2.42 % at full duty and 0.60 % at the probe's 24.9 % duty. **(verified)**

**[F05] A covered window hides the cost, which is how the bench read 0.4 %.** The unpatched scratch deck read 0.32 % while the user's window covered it and every page reported `visibilityState: "hidden"`, with the same holds and the probe armed but stalled on `requestAnimationFrame`. It read 3.68 % once visible. The arc's own bench was not re-run, so that its window was covered is inference. **(verified for the scratch deck)**

**[F06] No dot animates off screen, and three breathing dots cost about 0.7 %.** On every visible live page, every element with a running animation was on screen (0 of 62 off screen or zero-sized), and only 11 of 379 mounted dots on the busiest card were animating. Pausing only the dot animations on the rail "cards" page with `deck motion pause` read 4.13 % and 4.77 %, against 5.07 %, 5.30 % and 5.17 % running. The paused readings differ by 0.6 %, so the figure is between 0.3 % and 1 %. The probe's own ring on that page read a median cost of 0 ms. **(verified)**

**[F07] The probe's readings have no consumer in the product.** `renderCostProbe.onSample` has no subscriber outside tests, and `samples()` is read only by `cost()` and `probe()` in `tugdeck/src/lib/motion-guard/diagnostics.ts`, reached through the eval door. `tugdeck/src/lib/motion-guard/index.ts` says the breaker "used to throw itself on the probe's readings; it no longer does". `installMotionGuard()` runs unconditionally in the shell and in every body. Read from the code by a sweep; the `onSample` grep was not repeated by hand. **(read from code)**

**[F08] The record switch does not reach the probe.** `tugdeck/src/lib/motion-guard/record-switch.ts` says the deck's motion instruments are "off by default, by the user's ruling", and it switches the deck trace, the commit census and the lead recorder. The probe is outside it. **(verified)**

**[F09] The frame fan-out to idle pages is small.** Counting `window.__tugIngest.tasks` over 60 s with three sessions working: idle Text and jots pages applied 0.8–1.0 batches a second, idle session cards 2.5–2.6, and the shell 7.8. The shell cost 0.45 % with its probe disarmed, which bounds batch handling near 0.06 % per batch a second. Which feeds make up the batches was not measured, and hidden pages do not answer the eval door. **(verified for visible pages)**

**[F10] Idle visible pages read higher on a busy machine, and the reason is not known.** The same idle Text card read 0.85 % in a quiet 20 s and 1.3–1.5 % with three sessions working, at about one batch a second. One idle session card read 4.9 %. The probe's chain costing more under load is the likely cause; no probe-absent reading was taken on a loaded live page. **(inference)**

**[F11] Five app-tests read the armed probe.** `tests/app-test/at0629-motion-render-cost-budget.test.ts`, `-offscreen`, `-pause`, `-rest` and `-stream` read the probe's ring on a deck with glyphs running. **(verified they exist; their dependence on background arming was not read line by line)**

---

## Decisions {#decisions}

**[B01] An indicator the off-screen rule has stilled holds no motion.** The off-screen observer already knows these glyphs are not on screen and already marks them ([F02]), so the crossing that sets `data-tug-offscreen` releases the hold and the crossing that clears it takes the hold again. One existing mechanism then covers a glyph hidden by `display:none` and a glyph scrolled out of view. The pulsing dot takes its own hold and gets the same rule. The observer reports a frame late, so a hold can lag the first frame of motion; that is accepted, because the hold exists only to arm a probe that samples every three seconds. This would be revisited if a hold ever came to gate something a user sees.

**[B02] The probe arms only while the record switch is on.** Its readings feed nothing ([F07]) and the user's ruling is that instruments are off by default ([F08]), so the motion edge arms the probe only when recording is on, and turning recording off disarms it. `deck motion cost` and `deck motion rest` take their own readings on demand and are unaffected. `deck motion probe` on a deck that is not recording reports the probe disarmed with an empty ring, and says recording is off.

**[B03] Both changes land, though either alone quiets an idle page.** [B01] restores the registry's meaning: a hold stands for motion. [B02] stops a page with real motion from paying 0.6 % for a diagnostic. Leaving out [B01] would leave the registry lying to its next reader; leaving out [B02] would leave working pages charged.

**[B04] The `at0629` tests keep their guarantees by turning recording on.** Each asserts something about render cost on a deck with motion. They switch recording on in their own setup and assert what they assert now. An assertion that cannot be kept that way is a decision being reversed, and is raised with the user, not rewritten.

**[B05] The testing regime has three layers, and the last is a measurement the user reads.**
- **Unit:** a `running` indicator marked off screen holds nothing, and holds again when it returns; the same for the pulsing dot; the probe does not arm on a motion edge while recording is off, arms when it is switched on with holds outstanding, and disarms when it is switched off.
- **App-test:** on a launched deck at rest with one session card and the rail cards, every page reports `holds == 0` and `armed == false`. With a glyph genuinely running and recording off, `holds > 0` and `armed == false`. The test carries `@covers` for the indicator, the registry and the probe.
- **Measurement:** a Release build on its own instance, window visible and confirmed `visibilityState: "visible"` on every page, 60 s at rest, read before and after the change with the same script. Pass is every body page at or under 0.10 % and the deck's WebContent total under 1 %, against 3.68 % before ([F03]). A reading taken with any page `hidden` is void ([F05]).

**[B06] The fan-out gets no work in this arc.** At one to three batches a second per idle page it is bounded under 2 % across the deck ([F09]). The arc ends with a reading of the user's real deck, and that reading decides whether a per-feed frame counter is worth building.

---

## Open Questions {#open-questions}

- **What the residue on a busy machine is ([F10]).** It cannot be settled before [B01] and [B02] land, because the probe is the confound. The closing reading of the real deck settles it: if idle pages fall to the fan-out bound, it was the probe.
- **Whether a `display:none` indicator's observer crossing fires on mount.** Every hidden glyph observed carried `data-tug-offscreen`, which says it does, but the order against the layout effect that takes the hold decides whether a glyph mounted hidden ever holds at all. Reading `observeOffscreen` and a unit test settle it.

---

## Non-goals {#non-goals}

- **Stilling or thinning the dots.** They animate only on screen and cost under 1 % for three ([F06]). A visible thing that is working animates.
- **Driving the hold from `animationstart` and `animationcancel`.** It follows the real animation more literally, but it adds a second mechanism beside the off-screen rule that already knows the answer.
- **Removing the probe.** It is still the instrument `deck motion` and the `at0629` tests read. It becomes opt-in.
- **Per-feed frame scoping.** Deferred on the evidence ([B06]).
- **tugcast and tugembed.** The `stored_blobs` query plan, the `call_times` prune, the `CHANGESET_ALL` compose cost and the transcript catch-up were found in the same investigation. They share no files with this work and are not part of it.
- **A working session card's own cost.** A card mid-turn with a long transcript read 5–11 %. That is transcript size and streaming render, a separate subject.

---

## Exit {#exit}

**An arc.** A sketch of its steps, in the order they must land:

1. Make the off-screen crossing release and re-take an indicator's hold, and the pulsing dot's, with the unit tests of [B05].
2. Gate the probe's arming on the record switch, with its unit tests, and make `deck motion probe` say when recording is off.
3. Turn recording on in the `at0629` tests' setup and confirm each still asserts what it did ([B04]).
4. Add the app-test of [B05].
5. Take the before-and-after measurement of [B05] on a visible Release instance and record both readings in the arc's notes.
6. Read the user's real deck once it runs the change, per page, and state whether a residue remains ([B06], [F10]). This is a reading and a report, not a gate on landing.
