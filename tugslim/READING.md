# The slim spike's reading

What slim costs to draw, what its Metal layer holds, how much code each primitive took, whether a plain resize stays clean, and which web processes cost the most on the user's aged deck. Every number says how it was taken. The readings were taken on 2026-12-19 on one Apple-silicon Mac at macOS 27, its main display at 60 Hz and a backing scale of 2.

## The first read-only surface: the Workspaces card

Of the read-only cards on the aged deck, the **Workspaces** card (`componentId` `cards`) ranks highest. It holds 260 MB of physical footprint, within 7% of the Overview card's 279 MB, and it burns 4.55% of a core while idle: four times Overview's 1.12%, and more than any other process the deck runs, session cards included. Memory alone would rank Overview first by 19 MB. Idle CPU breaks the near-tie, because it is paid all day whether or not the card is looked at. The Workspaces card is also a list of list rows, a primitive slim already draws. Overview comes second and Arcs (`dashes`) third.

The census below is what this rests on.

## The web-process census

**How it was taken.** Only the running app's processes were read; the app was never driven.

- **The deck.** The user's `release-main` instance, Tug pid 47134, had been up for 2 h 04 m.
- **Process to app.** `lsappinfo` names each of its WebContent processes `"Tug Web Content"`, which separates them from the debug build's (`"Tug-debug Web Content"`) and every other app's.
- **Process to card.**
  - The app's log writes `page loaded card=<id>` when a card's page finishes loading. WebKit's unified log writes `WebPageProxy::didFinishLoadForFrame … PID=<pid>` for each main-frame load.
  - Each pair was matched one-to-one by time across the whole session, with no pair more than 7 ms apart.
  - A warm `ready` adopts the current spare's pid, and an aged-out spare is dropped.
  - The two near-simultaneous launch pairs keep their order in both logs to the millisecond: Arcs and Workspaces 5 ms apart, Jots and Overview 1 ms apart.
- **Card to kind.** Kinds come from `dev.tugapp.deck.layout` in a copy of the instance's `tugbank.db`, read through `just db-inspect`.
- **Memory.** Resident memory is `ps` RSS, and footprint is `footprint -p <pid>`.
- **Idle CPU.** The `ps` CPU-time delta over a 60.065 s window starting 2026-12-19T23:25:52Z. "Idle" means the user was not typing at the deck during it, though sessions may have been streaming.

**By card kind**

| Kind | Processes | Footprint (MB) | Per process (MB) | RSS (MB) | Idle CPU (% of a core) |
|---|---:|---:|---:|---:|---:|
| session | 10 | 4,244 | 424 | 10,712 | 18.26 |
| text (File) | 3 | 577 | 192 | 1,215 | 1.54 |
| shell (the deck's own page) | 1 | 495 | 495 | 493 | 0.50 |
| overlay | 1 | 465 | 465 | 949 | 0.43 |
| overview | 1 | 279 | 279 | 673 | 1.12 |
| cards (Workspaces) | 1 | 260 | 260 | 688 | 4.55 |
| dashes (Arcs) | 1 | 186 | 186 | 520 | 0.87 |
| jots | 1 | 146 | 146 | 414 | 0.12 |
| spare | 1 | 121 | 121 | 247 | 0.10 |
| **all** | **20** | **6,773** | | | **27.49** |

**By process**

| pid | Kind | Footprint (MB) | RSS (MB) | Idle CPU (%) |
|---:|---|---:|---:|---:|
| 47431 | session | 565 | 1,122 | 0.85 |
| 65854 | session | 556 | 1,935 | 3.95 |
| 47436 | session | 535 | 1,120 | 0.28 |
| 48837 | session | 513 | 1,480 | 4.03 |
| 47212 | shell | 495 | 493 | 0.50 |
| 47350 | overlay | 465 | 949 | 0.43 |
| 25522 | session | 431 | 592 | 3.41 |
| 64545 | session | 385 | 1,219 | 4.20 |
| 84704 | session | 373 | 756 | 0.63 |
| 91458 | session | 326 | 891 | 0.30 |
| 91468 | session | 303 | 845 | 0.33 |
| 47407 | overview | 279 | 673 | 1.12 |
| 47383 | cards (Workspaces) | 260 | 688 | 4.55 |
| 48641 | session | 257 | 753 | 0.28 |
| 48283 | text | 204 | 401 | 0.42 |
| 48453 | text | 200 | 402 | 0.45 |
| 47390 | dashes (Arcs) | 186 | 520 | 0.87 |
| 48454 | text | 173 | 412 | 0.67 |
| 47408 | jots | 146 | 414 | 0.12 |
| 26371 | spare | 121 | 247 | 0.10 |

**What the census does not count.**

- WebKit's shared GPU process for the app (pid 47141), at 399 MB RSS and 8.4% `ps` CPU, and its networking process (pid 47142), at 157 MB. These serve every card and belong to no single one.
- `tugcast` (433 MB RSS) and the `tugcode` bridges.

**Which surfaces are candidates.**

- Session cards are three-fifths of the footprint and two-thirds of the idle CPU, but they are not read-only.
- The text card is an editor (`tugdeck/src/components/tugways/cards/text-card.tsx` carries `readOnly` only as an option), so it is not a candidate either.
- Jots edits.
- The read-only candidates are therefore Overview, Workspaces and Arcs.

## Slim's frame time

**How it was taken.**

- **The command.** `tugslim-gallery --page list-row --measure <json>` opens the spike's own window at 1600×1000 points (3200×2000 pixels).
- **The run.** It draws every frame the `CAMetalDisplayLink` offers, discards the first 30 as warm-up, and reads the next 600.
- **CPU time** is building the display list and encoding it, timed around the encode.
- **GPU time** is the command buffer's `GPUEndTime − GPUStartTime`.
- **The interval** is between consecutive drawables' `presentedTime`.

Two runs:

| | p50 | p95 | p99 | max |
|---|---:|---:|---:|---:|
| CPU per frame, run 1 (ms) | 2.06 | 2.82 | 3.92 | 5.01 |
| CPU per frame, run 2 (ms) | 2.13 | 3.63 | 4.29 | 4.75 |
| GPU per frame, run 1 (ms) | 0.345 | 0.350 | 0.363 | 2.27 |
| GPU per frame, run 2 (ms) | 0.345 | 0.360 | 1.56 | 2.57 |

**Presentation.** 599 intervals in run 1, all within 1.5× the nominal 16.67 ms (p50 16.667 ms, max 16.667 ms), so not one frame was late at 60 Hz. The whole list-row page costs about an eighth of the frame on the CPU and a fiftieth on the GPU.

## The Metal layer's memory

**How it was taken.** The gallery reads its own physical footprint (`task_info` `TASK_VM_INFO` `phys_footprint`) and the device's `currentAllocatedSize` at four points:

- after the renderer is made and before the window;
- at the first presented frame;
- after the 630 continuous frames;
- half a second later, at idle.

At idle it runs `/usr/bin/footprint` on itself.

| | Footprint | Metal allocated |
|---|---:|---:|
| Before the window | 83.2 MB | 17.4 MB |
| First frame | 388.6 MB | 69.7 MB |
| After 630 frames | 466.3 MB | 121.5 MB |
| Idle | 466.4 MB | 121.5 MB |

`footprint`'s breakdown at idle, run 1 (444 MB in all; run 2 read 467 MB):

| Category | Size |
|---|---:|
| Owned physical footprint (unmapped) (graphics) | 229 MB |
| IOSurface | 99 MB |
| Malloc Large | 52 MB |
| Malloc Small | 30 MB |
| IOAccelerator (graphics) | 19 MB |

**What the arithmetic accounts for.**

- The estimate the spike started from, three drawables of tens of megabytes each, holds for the drawables. The layer keeps `maximumDrawableCount` 3 drawables of 3200×2000×4 bytes, 25.6 MB each and 76.8 MB together. That is most of the 99 MB of IOSurface; the rest is the window's other surfaces.
- The renderer adds its own resources:
  - one 2048×2048 RGBA atlas, holding both the glyphs and the boxes Core Graphics draws: 16 MB;
  - the group-opacity layer, a private texture the size of the target (25.6 MB here), made only when a list draws a group. The list-row page draws none, so this reading holds no such layer.

**What it does not account for.** About 300 MB arrives with the first frame, and only about 93 MB of it is the drawables and the renderer's own atlas. The rest of the graphics-owned memory is not attributed yet, and it has to be before slim goes into the app. As measured, one full-window slim view costs more than any one rail-card web process (146–279 MB). The web processes, though, also lean on the shared GPU process, which the census does not charge to them.

## Lines of code per primitive

Non-blank lines, counted with `grep -cv '^\s*$'`.

| Primitive | Slim (`tugslim/core/components/`) | Deck (`.tsx` + `.css`) |
|---|---:|---:|
| push button | 98 | 140 (`tug-push-button` alone; it composes the deck's button) |
| switch | 111 | 500 |
| chip | 38 | 121 |
| badge | 66 | 1,073 |
| list row | 127 | 1,472 |
| segmented control | 114 | 1,300 |
| **six primitives** | **554** | **4,606** |

Shared by all six in slim:

- `slim_ui.c` and `slim_ui.h`: 157 lines.
- The display list and core: 679 lines.
- The Metal renderer, fonts, offscreen and shaders: 1,342 lines.
- The AppKit view: 263 lines.
- The generated token table, `tugslim/core/gen/tokens.c`: 19,456 lines, compiled rather than written.

## Live resize

**The question.** The brief asks whether a Metal layer redraws cleanly through a plain resize.

**How it was taken.** `tugslim-gallery --measure` resizes its window from 1600×1000 points to 900×560 and back in 240 steps. Each step:
- was taken with `-setContentSize:`, which keeps the bottom-left fixed. The tool now holds the top-left fixed, as a corner drag does, but its run was stopped before it finished. Which corner is fixed moves the content on screen; it does not change which frames Core Animation shows;
- records the pixel size asked for;
- reads which drawables of exactly that size reached the glass, by their `presentedTime`. Core Animation reports zero for a drawable it never showed.

Four passes, plus a control:

| Pass | Frames drawn | Never shown | Ask to glass p50 / p95 |
|---|---:|---:|---|
| Display link, a step per display frame | 239 | 238 | — (only the last step reached the glass) |
| Display link, a step per four display frames | 239 | 203 | 58 / 58 ms |
| Drawn in the size change, presented with its transaction, a step per frame | 240 | 239 | — |
| The same, a step per four frames | 240 | 3 | 49 / 65 ms |
| Control: transaction presents at an unchanged size | 240 | 1 | — |

The control shows that a zero during a resize is a frame Core Animation threw away, not a quirk of transaction presents.

**The answer: no.** On the `CAMetalDisplayLink` slim draws by, a resize shows almost none of the frames slim draws for it.

- Under the layer's default `contentsGravity` the stale frame is stretched to the new size. The user saw content move and scale that never relaid out.
- Pinned to the top-left instead, the stale frame stays put and the window's own white shows in a band at the growing right and bottom edges. The user saw that band flash through the slow pass.
- Drawing the frame inside the size change and presenting it with the transaction is the standard repair, and it cannot coexist with that link. A layer with a `CAMetalDisplayLink` throws `CAMetalLayerInvalidOperation` ("-nextDrawable should not be called when using CAMetalDisplayLink"), so the link has to be detached for the resize. Detached, the frames reach the glass at a slow pace, but about 49 ms after the window's edge moves, which the eye reads as judder. At a step per display frame they are dropped like the link's.

**What changed in slim because of it.**

- `SlimView` pins its layer's contents to the top-left, so a stale frame is never stretched.
- It gives the layer the page's background colour, so the strip a stale frame leaves is the page's ground rather than white. That colour has not been looked at through a resize yet.
- It can draw in the size change with the transaction (`drawsInResize`), detaching and reattaching the link around it.

**What this does not settle.** The resize was driven programmatically, not by a mouse. AppKit paces a real drag through live resize, which is a different path, and the canvas must be read there before it goes into the app.

**What it does settle.** A display link with no fallback cannot be the whole story for a window that resizes. A drag needs frames drawn in step with AppKit's own redraw, and that needs the link out of the way while it lasts.
