<!-- brief-skeleton v1 -->

# Auto-resume after a usage limit

**Purpose:** When Claude Code refuses a turn at a usage limit, the work stops and stays stopped until the user comes back and presses Resume. That holds for an arc, which offers a single **Resume** button, and for a plain session, which offers no button at all. The user wants the work to pick itself back up when the limit resets, for every kind of work, and to keep doing so across relaunches.

---

## Purpose {#purpose}

The user's request:

> When claude session limit is reached, a dialog is display with a single "Resume" button. Make a plan to add a "Auto-Resume" button that wait for when the end of the limit is reached and relaunch the work. This should be persisted accross launches if possible.

And, widening it:

> And if there is something like that for non-arc session, take that also into account please, make that universal for all kind of work.

When asked how auto-resume should be turned on, the user went further than a button:

> In fact, why not make that the auto-resume mode is auto-armed (with a settings to disable it), the dialog shows it with a clear message (and a countdown would be nice), and a button to cancel this auto mode, which would lead (after user confirmation to disable it) to the current "Resume" Button, and a "Auto-Resume" button to re-enable it.

On sleep: "Add a settings alongside the auto-mode setting that says that auto-mode keeps the mac alive (with caption saying that closing the lid will break that)". Then: "The keep awake should also have a setting to choose a threshold of battery under which the keep awake is disabled. Let's have 20%, 10%, 5% and Never." On a reset missed while Tug was not running, the user chose **ask on launch**. For a plain session, the user chose to resume by sending a **"continue" message**.

---

## Evidence {#evidence}

**[F01] The "dialog with a single Resume button" is the arc stop receipt's `ArcResumeOffer`.** `tugdeck/src/components/tugways/cards/session-arc-receipt-block.tsx` renders a `TugInlineDialog` with one **Resume** `TugPushButton`. The press goes through `arcPressStore.send(arc, "resume", binding)` to `arc_api::arc_resume` (`tugrust/crates/tugcast/src/arc_api.rs`). That call writes `arc-resume <stage>` and binds the arc, and the stage starts again on the card's next idle. A press on an arc that is no longer stopped only binds it, so pressing twice is safe. **(verified, read out of the code)**

**[F02] A plain session refused at a limit shows a notice with no action.** `SessionUsageLimitNotice` (`tugdeck/src/components/tugways/cards/session-usage-limit-notice.tsx`) draws a caution `TugInlineAlert`: a title from `usageLimitTitle` and a reset line from `usageLimitResetLine` (`tugdeck/src/lib/rate-limit.ts`). It has no buttons, so a plain session has nothing to resume from. **(verified)**

**[F03] tugcode already knows a turn was refused at a limit, and when the limit resets.** In `tugcode/src/event-mapping.ts`, a synthetic assistant message carrying `error: "rate_limit"` gets its text block tagged `api_error: { error, rate_limit_info }`. The `rate_limit_info` comes from the turn's latest `rate_limit_event` (`ActiveTurn.rateLimitInfo`, `tugcode/src/active-turn.ts`) and carries `resetsAt` in epoch seconds and `rateLimitType` (`five_hour`, `seven_day`, …). Only the transcript block carries that tag. Nothing on `turn_complete` says the turn ended at a limit. **(verified)**

**[F04] tugcast's only "API error" signal is a text match that a limit refusal probably does not satisfy.** tugcode sets `is_api_error` on `turn_complete` only when the result text starts with `API Error:` (`event-mapping.ts`, `case "result"`). The supervisor reads exactly that flag (`turn_ended_in_api_error`, `agent_supervisor/mod.rs`) into `LedgerEntry.turn_api_error`, which the arc runner feeds to `arc_action` as `stage_api_error`. A limit refusal's text is "You've hit your session limit · resets 9:10pm". So an arc hitting a limit either stops as `ArcStopReason::ApiError` ("its turn ended in an API error, not a response") or is read as a stage that went quiet. **(the code is verified; which of the two happens on a real refusal is inference, and a recorded refusal frame would confirm it)**

**[F05] The reset time is not durable in tugcast.** `LedgerEntry.latest_rate_limit` holds the last `rate_limit_event` frame in memory only, by design (`agent_supervisor/ledger_entry.rs`). After a tugcast restart, nothing on the server knows when a past refusal's limit resets. **(verified)**

**[F06] A stopped arc stays in the runner's sweep, and that sweep runs every minute.** `run_arc_engine` sweeps at startup and then on a 60 s clock (`CLOCK_POLL`), on turn ends, on changeset recomputes and on settles (`tugrust/crates/tugcast/src/feeds/arc_runner.rs`). A stopped record stays bound, reaches `evaluate`, and goes down the stopped-record path, which already has one arm (`ArcAction::Reverse`) that acts on a stopped arc. **(verified)**

**[F07] The server can already open a turn on its own.** `deliver_prompt` in `arc_runner.rs` publishes a notice with origin `wheel` to `CODE_OUTPUT`, sends a user message with `supervisor.dispatch_one(user_message_payload(…))`, and records it with `sessions_recorder.record_wheel_prompt`. A plain session's "continue" can take the same path. **(verified)**

**[F08] A receipt is frozen text, but it may read live state beside that text.** `tugdeck/src/lib/arc-press-store.ts` states that a receipt must not read whether its arc is still stopped ([F05] of that doctrine). It names the one precedent: an ask's receipt reads whether its question is still pending from the live arc model, alongside the frozen text and never written into it. **(verified)**

**[F09] `sessions.db` takes new tables by `CREATE TABLE IF NOT EXISTS`, with self-healing `ALTER`s.** See `bootstrap_schema` in `tugrust/crates/tugcast/src/session_ledger.rs`. `wheel_prompts` is keyed by **line** rather than session id, because an arc moves a card through several session ids. **(verified)**

**[F10] tugcast already has a control socket to Tug.app.** It is in `tugrust/crates/tugcast/src/control.rs` and is connected in `boot/bind.rs`. Nothing in `tugapp/Sources` holds a power assertion today. **(verified, by grep)**

---

## Decisions {#decisions}

**[B01] Every limit refusal is named on the wire.** tugcode adds `usage_limit: { resets_at, rate_limit_type }` to the `turn_complete` of a turn whose synthetic message carried `error: "rate_limit"`. The field goes into `tugproto`'s outbound types and decoders. The supervisor keeps it as `LedgerEntry.turn_usage_limit` and clears it when the next turn starts, as it does `turn_api_error`. Matching on the refusal's English text was the alternative. It was rejected because the CLI's wording is not a contract, and tugcode already has the structured fact ([F03]).

**[B02] An arc stopped by a limit gets its own stop reason.** `ArcStopReason::UsageLimit` ("its turn was refused at your usage limit") is resumable and is checked before the `ApiError` arm in `arc_action`. Its reset time is written as a separate `arc-limit <resets_at> <type>` line just before `arc-stop`. It is not added to `arc-stop` itself, because `arc-stop` is read as `<stage> <reason>` and older readers would take any extra word as part of the reason. The stop receipt gets a marked `limit resets <epoch>` line, so a reopened transcript can show the reset time with no live frame.

**[B03] Auto-resume turns itself on, behind a setting that is on by default.** When a limit refuses a turn and **Auto-resume after a usage limit** is on, an auto-resume is armed with no press. With the setting off, the refusal arrives in the Off state.

**[B04] One offer with four states serves arcs and plain sessions alike.**

| State | Says | Buttons |
|---|---|---|
| Armed | "Resumes automatically in 2h 14m (9:10 PM)", with a live countdown | **Cancel auto-resume**, which asks for confirmation first |
| Off | "Resets at 9:10 PM" | **Resume**, **Auto-Resume** (arms it again) |
| Missed | "The limit reset at 9:10 PM while Tug was closed" | **Resume now**, **Not now** (goes to Off) |
| Done | "Resumed automatically at 9:11 PM" | none |

With no reset time on the refusal there is nothing to count down to, so the offer shows Off with **Resume** alone. A plain session's **Resume** sends the "continue" message now. An arc's **Resume** is the existing `arc_resume` press.

**[B05] What a resume does depends on the kind of work.** For an arc, it calls `arc_api::arc_resume` on the bound session, the path the button already takes ([F01]), and the stage starts again on the next idle. For a plain session, it sends a short "continue" message, labelled as sent by Tug, through the `deliver_prompt` path ([F07]). "continue" was chosen over re-sending the refused prompt because a limit can land mid-turn, among tool calls, where a re-send would duplicate the user's message. The refused prompt is already in Claude's history.

**[B06] The schedule lives in tugcast, stored in `sessions.db`.** A new `AutoResumeScheduler` (`tugcast/src/auto_resume.rs`) owns an `auto_resumes` table keyed by line_id, as `wheel_prompts` is ([F09]), with columns `session_id`, `kind` (`turn`|`arc`), `arc_name`, `project_dir`, `resets_at`, `rate_limit_type`, `anchor` (the notice it belongs to), `state` and `armed_at`. The server owns it, rather than the deck, because a resume must fire whether or not a deck is showing the card, and must survive a relaunch, which an in-memory slot cannot ([F05]). The arc log keeps its own `arc-limit` line ([B02]) as the arc's record. The table is the scheduler's.

**[B07] Each decision is a pure function, read against the wall clock.** `auto_resume_action(row, facts, now, boot_at)` decides Fire, Wait, MarkMissed or Drop, and is tested like `arc_action`. The scheduler checks every 30 s by comparing `SystemTime::now()` with `resets_at + 60 s`. A timer that sleeps until the deadline was rejected, because the clock behind tokio's timers stops while macOS sleeps, so it would fire late after a sleep. When several sessions fall due together, they are spaced a few seconds apart, because the limit is shared across the account.

**[B07a] The 30 s check is withdrawn (2026-12-03).** The product does not poll. The scheduler evaluates on events only: one deadline timer for the nearest due row, a wake notice from Tug.app for the sleep the timer's clock cannot see, and the session, arc-log and settings changes it otherwise read on the tick. The shape is sketch `eebe7692`.

**[B08] A resume fires only when the session is live and idle, and anything the user does first cancels it.** A typed turn on the line, a manual Resume, the arc being stopped by hand, discarded or joined, or the session closing or being trashed each remove the row. A resume refused at a limit again (a weekly limit, say) arms a fresh row from the new refusal, with no special case.

**[B09] A reset that passed while Tug was not running asks rather than fires.** At boot, any armed row whose due time is earlier than this tugcast's start is marked Missed, and the offer asks (**Resume now** / **Not now**). This was the user's choice.

**[B09a] Any late resume asks, whatever made it late (2026-12-03).** A reset that passed while the Mac slept with Tug running no longer fires on wake: a resume fires on its own only close to its due time, and past that it is Missed and asks on its row, quietly. Nobody returns from days away to a run of unasked "continue" turns. The window is in sketch `eebe7692`.

**[B10] The deck reads the scheduler's state beside the frozen notice and never writes into it.** tugcast publishes each session's auto-resume state on SESSION_SIDEBAND and sends it again when a card connects, the same way `latest_rate_limit` is sent. A new `AutoResumeStore` reads it through `useSyncExternalStore` [L02]. A shared `AutoResumeOffer` mounts in both `SessionUsageLimitNotice` and the arc stop receipt (in place of `ArcResumeOffer`). Only the row whose `anchor` matches gets controls, so older notices further up the transcript stay plain. This follows the ask-receipt precedent ([F08]). In an arc session, the receipt holds the controls and the usage notice above it stays passive. The countdown is a text node updated by a timer through a ref, not React state [L06]. The cancel confirmation uses the card's existing confirm pattern.

**[B11] Keep-awake is a separate setting, off by default, and is gated by battery.** The Sessions settings tab gets three rows:
- **Auto-resume after a usage limit**: on by default.
- **Keep the Mac awake while auto-resume is waiting**: off by default. Caption: "Closing the lid still puts the Mac to sleep; the resume then waits until it wakes."
- **Stop keeping awake below**: 20% / 10% / 5% / Never, 20% by default. It is greyed out while keep-awake is off and hidden on a Mac with no battery.

Keep-awake is off by default because it costs battery, and the user asked for a setting rather than a behaviour.

**[B12] Tug.app owns the power assertion and the battery check.**
- **What tugcast sends:** `keep_awake { on, battery_floor: 20|10|5|null }` over the control socket ([F10]), whenever "something is armed and keep-awake is on" changes or the threshold changes.
- **What Swift reads:** the charge level and power source from `IOPSCopyPowerSourcesInfo`, with change notifications from `IOPSNotificationCreateRunLoopSource`, so there is no polling.
- **When the assertion is held:** Swift holds `kIOPMAssertionTypePreventUserIdleSystemSleep` while keep-awake is wanted **and** one of these is true: the Mac is on the charger, the threshold is Never, or the battery is above the threshold.
- **Hysteresis:** after dropping below the threshold, the assertion comes back only once the Mac is plugged in or the battery climbs 5 points above the threshold.
- **Release:** the assertion is always released when the app quits.
- **Rationale:** the host owns the battery check because the host is where battery facts live. The charger overrides the threshold because a Mac that is plugged in loses nothing by staying awake.
- **The decision is a pure function:** `(wanted, onCharger, level, floor, wasHeld) → hold`.
- **Auto-resume itself is unaffected:** while the assertion is dropped for low battery, the armed offer adds a quiet line, "Mac may sleep, battery below 20%". The countdown keeps running, and a resume that falls due while the Mac is asleep fires on wake.

---

## Open Questions {#open-questions}

- **Is a night asleep the same as Tug being quit?** [B09] asks only when Tug was not running at the reset. A reset that passes while the Mac sleeps with Tug running fires on wake, possibly hours late and without asking. If that reads wrong, the rule becomes "more than N hours overdue → Missed" whatever the cause. **Settled 2026-12-03: it is not the same, and it must not fire. See [B09a].**
- **What does an arc hitting a limit do today?** [F04] has two possible readings. A recorded refusal frame, or one real refusal, settles which, and that tells the arc work whether it is fixing a misclassified stop or a misread silence. [B01] and [B02] make the behaviour well-defined either way, so this changes the tests rather than the design.

---

## Non-goals {#non-goals}

- **Waking a sleeping Mac or launching Tug at the reset time.** A scheduled wake through `pmset`, or a launchd agent, would make the resume fire with the lid closed or with Tug quit. Both reach outside the app into system scheduling, and the user's answers ([B09], [B11]) accept that a resume waits for a running, awake Tug.
- **Keeping the Mac awake with the lid closed.** No user-level assertion overrides a lid close, and the caption in [B11] says so instead of pretending otherwise.
- **Polling `/usage` to learn when a limit resets.** `claude -p "/usage"` (`feeds/claude_usage.rs`) costs seconds and walks every transcript on disk. The refusal already carries `resetsAt` ([F03]), and a refusal without one gets Resume alone ([B04]).
- **Re-sending the refused prompt.** Rejected in [B05].
- **A per-arm field for the resume message.** The user chose a fixed "continue".

---

## Exit {#exit}

**An arc.** The work falls into four parts, which land in this order because each one reads what the one before it writes:

1. **Detection** ([B01], [B02]): tugcode's `usage_limit` field, the supervisor's `turn_usage_limit`, `ArcStopReason::UsageLimit`, the `arc-limit` line, and the receipt's reset line. Tests: an `event-mapping` test, and an `arc_action` test for the new arm.
2. **Scheduler** ([B05]–[B09]): the `auto_resumes` table, `auto_resume_action` and its tests, the firing paths for both kinds of work, the cancellations, boot-time Missed, the three control actions (`auto_resume_cancel`, `auto_resume_arm`, `auto_resume_now`), and the sideband state.
3. **Deck** ([B03], [B04], [B10], [B11] settings rows): `AutoResumeStore`, `AutoResumeOffer` in both rows, the countdown, the confirmation, and the settings. A new app-test drives an injected refused turn (as `at0799` does) through the four states, with `@covers` on every new file.
4. **Host** ([B12]): the `keep_awake` control message, the power assertion, the battery gate and its pure-function tests.
