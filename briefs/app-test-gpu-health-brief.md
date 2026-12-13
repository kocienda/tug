<!-- tug-brief: 11a7d364 -->
# App-test GPU health: probe, recover in place, explain, stop the overload

**Purpose:** The app-test runner calls the Mac's graphics service "wedged" on log lines alone and prescribes a restart, when the stalls it saw on 2026-12-13 were transient, self-healed, and rooted in audio setup under load. It should test the machine, repair what it can without a restart, say where a stall was stuck, and stop adding the load that causes the stalls.

---

## Purpose {#purpose}

The user: "Why are we getting wedged GPU services? This is ridiculous. We need to get to the bottom of this. And even if we do, for reasons outside of our control, wind up with a wedged GPU service, we must have means to clear it without restarting."

On 2026-12-13 the runner stopped an arc's app-test verdict (`tug/kooky-vista`, the `library-cleanup` arc) and refused every run after it until the Mac was restarted. After the restart it refused again, because its 10-minute log window still reached back across the reboot. The only remedy the system knows is a restart, and it reaches for that on evidence that does not show the machine is stuck.

---

## Evidence {#evidence}

**[F01] The three "hangs" were Tug-apptest's own GPU processes stalling in CoreAudio setup, not in graphics.** GPU processes 91700, 98964 and 1846 (06:12:13, 06:13:01, 06:13:17) each logged CoreAudio voice-I/O "chat flavor" setup and HAL plug-in registration (`HALPlugInManagement::RegisterPlugIns`) as their last lines, went silent, and were declared unresponsive exactly 3 s later and terminated by WebKit (`gpuProcessExited: reason=Unresponsive`). Healthy GPU processes in the same minute passed the same lines in about 25 ms. Read from `/usr/bin/log show` for each pid. **(verified)**

**[F02] No graphics fault and no other app.** For 06:11:30–06:13:30 the unified log has no kernel AGX/IOGPU/GPU fault lines, and every `didBecomeUnresponsive` in the last 7 days of retained log came from a Tug-apptest process. **(verified)**

**[F03] Every WebKit GPU process initializes CoreAudio at launch, though `tugdeck` uses no audio API.** Healthy GPU processes log the same HAL registration (30 in one minute), and a grep of `tugdeck/src` finds no `AudioContext`, `getUserMedia`, `<audio>` or `HTMLAudioElement`. Why WebKit does this on macOS 27 is not established. **(verified that it happens; the cause is unread)**

**[F04] The load was the runner's 4 files at a time beside a cargo build.** About 35 Tug-apptest GPU processes started between 06:11 and 06:13 at `TUG_APPTEST_JOBS=4` (`tests/app-test/scripts/app-test.sh`), and the load average just after the restart was still 40 on 16 cores, with `rustc` running. **(verified for the launches and the load; that the load caused the stalls is inference)**

**[F05] `coreaudiod` hosts third-party HAL plug-ins that hook every new audio client.** `/Library/Audio/Plug-Ins/HAL` held Rogue Amoeba's `ARK.driver` 13.6.1 (dated 2026-12-11, so the hangs ran on the new version), Microsoft Teams', Zoom's, an orphaned Reincubate Camo driver, and Apple's own `ParrotAudioPlugin.driver`. `coreaudiod`'s log shows ARK muting each new `com.apple.WebKit.GPU` as it arrives. Teams, Zoom and Camo were moved to `~/Removed-HAL-Plugins` on 2026-12-13; ARK and Parrot remain. Whether ARK, `coreaudiod` itself or CPU starvation blew the 3 s deadline is **not established**: `coreaudiod` kept no lines from before the restart.

**[F06] WebKit had already recovered, and nothing tested the machine before the restart.** No GPU process launched between 06:13:17 and the 06:18 restart, so the claim that the machine was stuck was never checked. **(verified)**

**[F07] The detector counts log lines, from any app, across reboots.** `tests/app-test/scripts/gpu-health.ts` returns `wedged` on two `GPUProcessProxy::didBecomeUnresponsive` lines in the window (`WEDGE_HANGS = 2`) or on one page-load stall reading. Before the batch the window is the last 10 minutes regardless of boot time, which is why run 12871 at 06:22 was refused on pre-restart hangs. Its only remedy text is "a restart is the remedy". **(verified)**

**[F08] The app applies the same rule.** `tugapp/Sources/PageLoadStallWatch.swift` treats a shell load past 8 s or a content-process termination as a hang, and two hangs within 120 s as a wedge, after which `MainWindow.swift` stops reloading and shows a notice telling the user to restart the Mac. **(verified)**

**[F09] Stopped runs are recent and rare.** `apptest_results.db` records three runs ever with a `stopped_reason`, all on 2026-12-13, and one `STALLED` file row. The detector landed in `a34061901` (2026-11-22), after an incident its commit describes as affecting other apps too; that incident was not re-examined here. **(verified)**

---

## Decisions {#decisions}

**[B01] Only a failed canary can call the machine wedged.** A canary is a minimal web view that loads a page and must report a first frame within a deadline. `didBecomeUnresponsive` lines and page-load stall readings make the machine *suspect* and nothing more, because WebKit recovers from each one on its own ([F06]) and the lines were not graphics failures ([F01], [F02]). The log window starts no earlier than boot time. Revisit only if a canary can pass on a machine where real loads still fail.

**[B02] The app follows the same rule.** `PageLoadStallWatch`'s wedge verdict, and the restart notice it raises, go through the same canary judgement, so the app never tells the user to restart on evidence the runner would not accept ([F08]).

**[B03] Recovery escalates in place, and a restart is the last answer.** On suspect: stop launching and let running files finish, then run the canary. On each failure, take the next step and run the canary again: kill leftover `com.apple.WebKit.GPU` processes belonging to `apptest-*` instances (ours to kill), then restart `coreaudiod` when the reading places the stall in CoreAudio. Only when the canary still fails does the run end STOPPED with "restart", and that message names the stage the stall was stuck in. A passing canary at any step resumes the run.

**[B04] Root is asked for, never held.** The `coreaudiod` restart goes through the macOS administrator prompt (`osascript … with administrator privileges`) at the moment it is needed, and the user authenticates. There is no sudoers rule and no stored privilege; the user decided this explicitly. A declined prompt, or one unanswered within a deadline, ends the run STOPPED with the reason and the command to run by hand, so an unattended run never hangs on it.

**[B05] Every suspected stall leaves a reading that says where it was stuck.** The reading records the hung GPU process's last log stage (CoreAudio, Metal, IPC), a `sample` of that process if it can be caught inside WebKit's 3 s window, and samples of `coreaudiod` and `WindowServer`. The aim is a classification the recovery in [B03] can act on, and evidence good enough to send Rogue Amoeba a bug report if ARK is implicated ([F05]).

**[B06] A stress script settles the trigger.** It starts N web views at once and counts GPU timeouts and the stage each stalled in. Run with and without Audio Hijack and SoundSource running, it decides between ARK, `coreaudiod` and CPU starvation ([F05]), and it is where the question of why a page with no audio starts CoreAudio ([F03]) gets its answer. It belongs with the readings in [B05], since it consumes them.

**[B07] The runner stops adding to an overloaded machine.** New launches are held while the machine's load is past a threshold, for example beside a cargo build, and resume when it eases ([F04]). Staggering instance starts within a batch is allowed if the stress script shows startup bunching matters.

**[B08] ARK and Audio Hijack/SoundSource stay.** The user relies on them, so removing ARK is never a remedy this work may propose. If ARK is the trigger, the answer is the readings and a bug report, plus [B03] and [B07].

**[B09] One arc, four steps, in this order:** the canary and the detector change ([B01], [B02]); recovery in place ([B03], [B04]); readings and the stress script ([B05], [B06]); the load hold ([B07]). The user chose one arc over four.

---

## Open Questions {#open-questions}

- **Where the canary lives.** A small Swift helper the runner spawns, or a verb on the host? The runner is bash and bun, and nothing in `tests/app-test/scripts` builds Swift today; the app needs the same judgement ([B02]), which argues for code the app and the helper share. Settled by whoever lays out the first step, from the code.
- **The load threshold for [B07]** and how it is measured (load average, or a running `cargo`/`rustc`). Settled by measuring a clean run beside a build.

---

## Non-goals {#non-goals}

- **A sudoers rule or any stored privilege for restarting `coreaudiod`.** Rejected by the user; see [B04].
- **Removing ARK, Audio Hijack or SoundSource.** See [B08].
- **Changing WebKit's 3 s GPU responsiveness timeout.** It is WebKit's, not ours.
- **Restarting `WindowServer`.** That logs the user out, which is no better than a restart.
- **Re-examining the 2026-11-22 incident.** The canary judges any future one on its merits.

---

## Exit {#exit}

One arc, `app-test-gpu-health`, walking the four steps in [B09]. The first step replaces `gpu-health.ts`'s log-count verdict with the canary and the boot-clipped window, and brings `PageLoadStallWatch` onto the same rule. The second builds the escalation in `app-test.sh` around it, including the administrator prompt for `coreaudiod`. The third adds the stage-naming readings and the stress script. The fourth adds the load hold.
