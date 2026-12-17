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

**[F03] The meter runs only when asked, for at most 60 s** — it is made per request and stops after its window (`tugapp/Sources/MainWindow.swift:3578`). The reporter's bursts fell between his windows on 0.9.12, and on 0.9.13 the windows that covered a burst he felt showed 1 to 7 missed frames. **(read by sweep; the readings are his)**

**[F04] The host already watches its main run loop, and logs only stretches of 250 ms** — `tugapp/Sources/HostRunLoopWatch.swift`, always on, release included. A 50 ms block is invisible to it. **(read by sweep)**

**[F05] One switch already exists** — `TUG_WK_FEATURES` replaces the WebKit feature spec wholesale (`tugapp/Sources/MainWindow.swift:29`), so pages can be put back near 60 fps without a build. **(verified in code; not tried on a release build)**

**[F06] A reading taken here while a turn streamed** — WindowServer 43% of a core, Tug's WebKit GPU process 84%, tugcast 58%, over 20 s on the owner's M4 Max. Not an at-rest reading, and no at-rest reading of this Mac was taken. **(measured, 2026-12-17)**

---

## Decisions {#decisions}

**[B01] A recorder that is armed once and catches the stall when it comes.** `tugtool deck motion watch` runs until stopped. It keeps a ring of the last seconds of display ticks and, on a gap past a threshold, writes one record: the gap, whether the display's period changed around it or the tick was merely late, what the host's run loop was doing, each page's late frames in the same span, and each process's CPU over it. A window that must happen to cover a burst has failed twice; this is its replacement, and it ships so the reporter can run it.

**[B02] The meter says which kind of gap it saw.** A gap is a cadence change when the display's reported period moved or the gap is not a whole number of periods, and a late tick otherwise. `deck motion frames` prints the split. This turns direction [F03] from an inference into a column.

**[B03] The host's run-loop watch reads at the recorder's threshold while the recorder is armed.** Its always-on 250 ms floor is unchanged.

**[B04] Lab switches remove one layer at a time.** Read at launch from the environment, in the manner of `TUG_WK_FEATURES`, each off by default: the overlay page absent; bodies held at opacity 0 hidden instead; inactive stage views hidden; the standing `will-change` on panes off; the pane blend pseudo-elements off; the caret blink and arc breath stilled; pages near 60 fps. They exist to take readings and they ship, so the reporter can flip one. None is a setting and none is documented to users.

**[B05] The matrix is three window states by two rates.** Fullscreen, windowed and resized to fill the screen, and windowed small; at 120 and 60 Hz; under direction [B01]. The middle state is the one that separates area from mode. Each cell reads the display-period split, WindowServer's share of a core, GPU utilization and the WebKit GPU process's share, with the deck at rest, scrolling and typing. Then each switch in [B04], in the cell that stalls worst.

**[B06] A rest census reads every page.** The shell, the overlay and each card, not one card, plus WindowServer, with the deck still. Direction [F08] is answered by it or named as still open with what was ruled out.

**[B07] The answer is a named cause with the switch that removes it.** Or, failing that, each of the three explanations in [F01] ruled in or out by a reading, and what is left. The finding is written into `briefs/compositor-at-rest-brief.md` as its evidence, which is the gate that brief waits on.

**[B08] Scrolling and typing in the matrix are the user's hands.** The app-test harness can drive a scratch instance for the at-rest cells and the census; the cells that need a human's scroll are asked for, never synthesized on the user's running app.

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

1. The meter's split of a gap into cadence change or late tick ([B02]).
2. The recorder and its ring, with the run-loop watch at its threshold ([B01], [B03]).
3. The lab switches ([B04]).
4. The rest census ([B06]).
5. The matrix under direction [B01], with the user's hands where a cell needs them ([B05], [B08]).
6. The switches, in the worst cell.
7. The finding, written into the compositor brief ([B07]).

The user reads the finding before the next arc opens.
