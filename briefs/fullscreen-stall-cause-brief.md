<!-- tug-brief: 805d239c -->
# The cause of the fullscreen stalls

**Purpose:** Tug stalls for 40 to 60 ms in fullscreen and not when windowed, nobody knows why, and no instrument Tug has can catch a stall when it happens. This brief settles what gets built to find out, and what counts as an answer.

---

## Purpose {#purpose}

The reporter: "the bursts are still there in fullscreen, and I don't feel them at all when Tug is windowed", and of the loop he was given, "this counter … under-reports what I see". The user: "I want to get to the bottom of why windowed and full screen are different in their behavior, and we don't know that yet. And we need to know."

The report and the shared findings are in `briefs/constrained-mac-brief.md`, cited here as direction [F01] to [F10] and [B01] to [B04].

---

## Evidence {#evidence}

**[F01] Three explanations are open, and nothing read so far tells them apart.** The cost grows with pixels and fullscreen is the most pixels; a fullscreen Space is composited or paced differently by the system; or AppKit's own fullscreen title bar and menu-bar reveal adds a layer. Direction [F05] rules out the fourth, that Tug does something in fullscreen. The reporter never said how large his window is when windowed. **(the gap, stated)**

**[F02] The meter cannot say which kind of gap it saw** — it keeps display timestamps and the period per tick, and its summary reports missed ticks and the worst gap (`tugapp/Sources/HostFrameMeter.swift`, `tugapp/Sources/FrameMeterStats.swift`). The period samples that would show a cadence change are recorded and never reported. Direction [F03] had to be worked out by hand from the gap list. **(verified)**

**[F03] The meter runs only when asked, for at most 60 s** — it is made per request and stops after its window (`tugapp/Sources/MainWindow.swift:3588`). The reporter's bursts fell between his windows on 0.9.12, and on 0.9.13 the windows that covered a burst he felt showed 1 to 7 missed frames. **(read by sweep; the readings are his)**

**[F04] The host already watches its main run loop, and logs only stretches of 250 ms** — `tugapp/Sources/HostRunLoopWatch.swift`, always on, release included. A 50 ms block is invisible to it. **(read by sweep)**

**[F05] One switch already exists** — `TUG_WK_FEATURES` replaces the WebKit feature spec wholesale (`tugapp/Sources/MainWindow.swift:29`), so pages can be put back near 60 fps without a build. **(verified in code; not tried on a release build)**

**[F06] The baseline moved after this brief was first written, and nobody has read it since** — `14299f56a` and `009a6265e` quieted the pages: WebContent at rest on a visible Release build fell from 10.85% to 0.70% of a core, and every body page reads 0.03 to 0.05%. WindowServer and the GPU were not read in either arc, so direction [F08]'s third of a core is a reading of a deck that no longer exists. An earlier reading here while a turn streamed (WindowServer 43%, Tug's WebKit GPU process 84%, tugcast 58%) predates both. **(the page readings are those arcs'; the gap is stated)**

**[F07] A covered window hides the cost** — `briefs/idle-page-probe-brief.md` [F05]: a scratch deck read 0.32% of a core while another window covered it and every page reported `visibilityState: "hidden"`, and 3.68% once visible. The first arc's at-rest bench read low for this reason. **(verified in that arc)**

**[F08] Half the rest census exists** — `tests/app-test/at0980-idle-pages-hold-no-motion.test.ts` reads every page of a deck at rest for motion holds and probe state, and the idle-page arc read each page's share of a core with a script that was never checked in. Nothing yet reads WindowServer, the GPU, or the shell and overlay pages' compositing. **(read from `009a6265e`)**

**[F09] Two of the switches this brief asks for already exist** — `tugtool deck motion demote on` stills every long-running loop the motion registry holds, and `TUG_WK_FEATURES` ([F05]) puts pages back near 60 fps. Whether the caret blink is among the registry's loops was not checked. **(read by sweep)**

**[F10] The deck's instruments are off by default** — since `009a6265e` the render-cost probe arms only while the motion record switch is on, by the user's ruling. **(read from that commit)**

**[F11] No reading under direction [B01] exists** — the first arc's readings were taken on AC, and its typing and scrolling readings used "a synthetic drive that does not exercise real input". **(read from `14299f56a`)**

**[F12] The burst after relaunch has had its fix** — `14299f56a` moved the launch's backups and checks to a daily idle pass, staggered session restores behind a gate of three, and held the semantic settle until the user is away. Direction [F09]'s 10:41 burst is that work's to have fixed, and is unconfirmed on the reporter's Mac. **(read from that commit)**

---

## Decisions {#decisions}

**[B01] A recorder that is armed once and catches the stall when it comes.** `tugtool deck motion watch` runs until stopped. It keeps a ring of the last seconds of display ticks and, on a gap past a threshold, writes one record: the gap, whether the display's period changed around it or the tick was merely late, what the host's run loop was doing, each page's late frames in the same span, and each process's CPU over it. Arming it turns the motion record switch on and stopping it turns the switch off, so the per-page reading rides the one switch [F10] names and nothing new runs while it is off. A window that must happen to cover a burst has failed twice; this is its replacement, and it ships so the reporter can run it.

**[B02] The meter says which kind of gap it saw.** A gap is a cadence change when the display's reported period moved or the gap is not a whole number of periods, and a late tick otherwise. `deck motion frames` prints the split. This turns direction [F03] from an inference into a column.

**[B03] The host's run-loop watch reads at the recorder's threshold while the recorder is armed.** Its always-on 250 ms floor is unchanged.

**[B04] Lab switches remove one layer at a time: five built, two reused.** Built, read at launch from the environment in the manner of `TUG_WK_FEATURES`, each off by default: the overlay page absent; bodies held at opacity 0 hidden instead; inactive stage views hidden; the standing `will-change` on panes off; the pane blend pseudo-elements off. Reused ([F09]): `deck motion demote on` for the at-rest loops, with the caret blink added to what it stills if it is not there already, and `TUG_WK_FEATURES` for pages near 60 fps. They exist to take readings and they ship, so the reporter can flip one. None is a setting and none is documented to users.

**[B05] The matrix is three window states by two rates.** Fullscreen, windowed and resized to fill the screen, and windowed small; at 120 and 60 Hz; under direction [B01]. The middle state is the one that separates area from mode. Each cell reads the display-period split, WindowServer's share of a core, GPU utilization and the WebKit GPU process's share, with the deck at rest, scrolling and typing. Then each switch in [B04], in the cell that stalls worst. No cell is read in the first three minutes after a launch ([F12]), and no cell counts unless the instance was frontmost and every page reported `visibilityState: "visible"` for the whole of it ([F07]); a cell that cannot show that is taken again.

**[B06] The rest census adds what is missing and keeps the script.** Per-page holds and probe state are `at0980`'s already ([F08]). The census adds WindowServer's share of a core, GPU utilization and the WebKit GPU process, read with Tug fullscreen at rest and again with Tug hidden, and each page's share of a core. The script that takes these is checked in as part of the recorder, so the next reading is the same reading. Direction [F08] is answered by it on today's tip or named as still open with what was ruled out.

**[B07] The answer is a named cause with the switch that removes it.** Or, failing that, each of the three explanations in [F01] ruled in or out by a reading, and what is left. The finding is written into `briefs/compositor-at-rest-brief.md` as its evidence, which is the gate that brief waits on.

**[B08] Scrolling and typing in the matrix are the user's hands.** The app-test harness can drive a scratch instance for the at-rest cells and the census; the cells that need a human's scroll are asked for, never synthesized on the user's running app. A scratch instance's at-rest cell is valid only under [B05]'s visibility rule, which in fullscreen means it holds the display for the length of the cell.

**[B09] The arc takes its own baseline first.** Before anything is built: WindowServer, GPU and the frame meter, fullscreen and windowed, at rest, under direction [B01], on the tip the arc forks from. [F06] and [F11] say no such reading exists, and every later cell is judged against it.

---

## Open Questions {#open-questions}

- **Does Low Power Mode on an M4 Max reproduce the stalls at all?** If no cell stalls here, the matrix is the reporter's to run with the shipped recorder and switches, and the arc's finding waits on his readings. That would be said plainly at the arc's end, with what was ruled out here.
- **The recorder's threshold.** 25 ms is where the reporter's per-card readings drew the line; whether that floods on a busy deck is read on the first run.

---

## Non-goals {#non-goals}

- **Fixing the stalls.** This arc finds the cause. The cuts are `briefs/compositor-at-rest-brief.md`.
- **A setting for any switch.** [B04] says what they are.
- **An always-on recorder.** It is armed by a command and stopped by one; nothing new runs at rest.

---

## Exit {#exit}

An arc, `fullscreen-stall-cause`. A shape for its steps:

1. The baseline under direction [B01], on today's tip ([B09]).
2. The meter's split of a gap into cadence change or late tick ([B02]).
3. The recorder and its ring, riding the record switch, with the run-loop watch at its threshold ([B01], [B03]).
4. The five lab switches, and the caret blink under `demote` if it is not there ([B04]).
5. The rest census and its checked-in script ([B06]).
6. The matrix under direction [B01], each cell visible and past the launch, with the user's hands where a cell needs them ([B05], [B08]).
7. The switches, in the worst cell.
8. The finding, written into the compositor brief ([B07]).

The user reads the finding before the next arc opens.
