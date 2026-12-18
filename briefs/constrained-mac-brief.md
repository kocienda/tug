# Tug on a constrained Mac

**Purpose:** Tug stalls and lags on a Mac with four performance cores and a ten-core GPU in ways it does not on the Mac it is built on. This brief holds what three pieces of work share: the report, what was read from it and from the code, and how every reading is to be taken.

---

## Purpose {#purpose}

Issue 182, from Rayan Hassaïne, on an M5 MacBook Pro (Mac17,2, 4 performance and 6 efficiency cores, 10-core GPU, macOS 27.2.1) on its built-in ProMotion display. After 0.9.13: "it's better, but the bursts are still there in fullscreen, and I don't feel them at all when Tug is windowed."

The user, on 2026-12-17, asked for three things: to get to the bottom of Rayan's issue on his setup; to learn why windowed and fullscreen differ, "and we don't know that yet. And we need to know"; and "general across the board optimizations … to just make tug run faster in the general use case", for "a more constrained computer environment" than the M4 Max this checkout lives on.

---

## Evidence {#evidence}

**[F01] 0.9.13's two fixes worked on the reporter's Mac** — his three Session cards draw at a median 8 ms interval, and `tugembed` read 0% of a core through every reading. Neither the 60 fps hold (`84db1f294`) nor the indexer's priority (`5eaecb06c`) is the remaining cause. **(his readings, in the issue)**

**[F02] The long stalls are fullscreen's** — bucketing every gap his `deck motion frames` loop listed: 386 s of fullscreen hold 9 gaps of 40 to 60 ms, 242 s windowed hold 1, five seconds after leaving fullscreen. All gaps: 88 fullscreen, 16 windowed. Two of his loops overlapped for about 75 s of the fullscreen period, so its counts are slightly high. **(verified by counting his raw output)**

**[F03] The gaps read as the display's cadence, not a late thread** — the meter appends the display link's own `timestamp` on each tick (`tugapp/Sources/HostFrameMeter.swift:117`), and counts a gap past 1.5 periods (`tugapp/Sources/FrameMeterStats.swift`). A main thread that was merely late would produce gaps of a whole number of 8.33 ms periods. 60 of the 104 listed gaps are exactly 16.7 or 20.8 ms, and the long ones come as pairs such as 52.8 + 13.9, 53.4 + 13.3 and 52.4 + 14.2 ms, each pair summing to 8 periods. **The code reading is verified; that this means WindowServer or the GPU missed 120 Hz deadlines is inference.** A system trace of display intervals would confirm or refute it.

**[F04] The late frames are shared across processes** — his per-card gesture readings put frames of 35 to 60 ms at the same instants in three cards, each its own WebContent process, and at the same instants as the window's meter. **(his readings)**

**[F05] The host has no fullscreen code** — one notification bracket sends the shell a resize phase at each transition edge (`tugapp/Sources/MainWindow.swift:902`). No presentation options, no window delegate, no child windows, no visual-effect views. What differs in fullscreen is AppKit's and WindowServer's doing. **(read by sweep of `tugapp/Sources/`)**

**[F06] What the host hands WindowServer** — bottom to top: a native ground view; a full-window shell web view with `drawsBackground` false (`tugapp/Sources/MainWindow.swift:977`); one web view per card, each non-opaque (`tugapp/Sources/BodyViewController.swift:784`); and a full-window transparent overlay web view above everything (`tugapp/Sources/BodyViewController.swift:595`). One empty full-window stage view per workspace, the inactive ones at opacity 0 and not hidden. **(read by sweep)**

**[F07] Bodies not on screen are often kept painting** — `applyVisibility` (`tugapp/Sources/BodyViewController.swift:1002`) holds a pane's tab siblings, parked bodies not yet dormant, and bodies not yet shown at layer opacity 0 with the view unhidden, each for a stated reason. Since `84db1f294` every web view renders at the display's rate. **(verified by reading the function)**

**[F08] WindowServer is busy with the deck still** — the reporter measured it at a third of a core at rest on 0.9.12 with the deck reporting 0 updates a second; the owner saw a similar level. `deck motion rest --card` read one card. The shell page, the overlay page and the other cards were never read. **(unexplained)**

**[F09] One burst came two minutes after relaunch** — his worst burst on 0.9.13 was at 10:41 after a 10:39 relaunch. What tugcast does at launch is in `briefs/background-work-diet-brief.md`. That the two are linked is inference.

**[F10] Every budget in the doctrine was calibrated on an M4 Max** — `tuglaws/animation-doctrine.md` says its budgets are "not calibrated for the slowest machine". **(read by sweep)**

---

## Decisions {#decisions}

**[B01] The target is the constrained Mac, and its stand-in here is Low Power Mode on battery.** Every before-and-after reading in the three arcs is taken on this Mac's built-in display with Low Power Mode on and the charger out, at 120 Hz. It is the one lever on this machine that takes both CPU and GPU down together, and it needs no hardware. The reporter's Mac is the confirmation, never the bench.

**[B02] A cut is claimed only with its reading.** Each change states what it read before and after, in the unit the complaint is felt in: share of a core per process from two `ps` snapshots, WindowServer's share, GPU utilization, and the frame meter's gaps. "Under budget" is not a reading.

**[B03] The order is background work first, then the fullscreen cause, then the compositor.** The user's call on 2026-12-17: "Can we do the general speedups first?" The fullscreen readings are then taken on a Tug whose own background work is out of them. The compositor work was to wait on the fullscreen finding. That arc was discarded on 2026-12-17 with no findings kept, so the compositor work runs on its own and reads each cut as it goes (`briefs/compositor-at-rest-brief.md` [B07]).

**[B04] The reply to the reporter is the user's to post.** A draft with four comparison runs and a trace request was written in the conversation. It belongs to no arc.

---

## Non-goals {#non-goals}

- **A lower-fidelity mode for slower Macs.** Nothing here adds a setting that turns features off. The work is to stop paying for what nobody sees.
- **Reverting the 120 Hz change.** [F01] says it did its job.
- **New hardware or a lab machine as the bench.** [B01] names the stand-in.

---

## Exit {#exit}

The briefs written from it, in the order their arcs are meant to run:

1. `briefs/background-work-diet-brief.md`
2. `briefs/fullscreen-stall-cause-brief.md` (discarded 2026-12-17)
3. `briefs/compositor-at-rest-brief.md`
