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

**What it does not account for.** About 300 MB arrives with the first frame, and only about 93 MB of it is the drawables and the renderer's own atlas. The rest is the GPU driver's per-process context, which any Metal render pass makes and which a continuously drawing view never lets go of; *The canvas's memory* below attributes it. As measured, one full-window slim view drawing every frame costs more than any one rail-card web process (146–279 MB). The web processes, though, also lean on the shared GPU process, which the census does not charge to them.

## The canvas's memory

**The question.** What does a slim view cost that draws only the deck's ground, a fill and a grid, and what does today's Core Graphics ground cost measured the same way? Every megabyte is to be named. Taken 2026-12-19 on an Apple M4 Max at macOS 27, backing scale 2. MB here is 2²⁰ bytes, as `footprint` counts.

**How it was taken.** `tugslim-gallery --canvas slim|cg --memory <json>` opens one 1600×1000-point window (3200×2000 pixels) holding only the ground. Each side runs in its own process, twice:

- `slim` is an on-demand `SlimView`: no display link, two drawables, the layer opaque, drawing `slim_canvas_draw` and nothing else, so the renderer makes no glyph atlas and no font is registered.
- `cg` is a port of the host's former Core Graphics ground: the same rectangles filled by Core Graphics into the view's layer.

The process reads its own `phys_footprint` (and, for slim, the device's `currentAllocatedSize`) at each stage that could add to it. It draws twice, the second frame as a palette change would ask for it, and reads again one second after the last frame and six seconds after. Then it runs `/usr/bin/footprint` on itself.

| Stage | Core Graphics | Slim | Slim's Metal allocation |
|---|---:|---:|---:|
| Launched | 8.6 MB | 8.5 MB | — |
| Metal device made | — | 9.3 MB | 0.1 MB |
| Renderer made, shaders compiled | — | 10.0 MB | 0.5 MB |
| Window and ground view made | 12.9 MB | 13.6 MB | 0.5 MB |
| First frame | 66.2 MB | 281.2 MB | 25.6 MB |
| Second frame | 65.9 MB | 306.0 MB | 50.3 MB |
| One second later | 65.9 MB | 306.0 MB | 50.3 MB |
| **Six seconds later (settled)** | **65.8 MB** | **79.5 MB** | 50.3 MB |

Each figure is the mean of the two runs, which agreed within 1 MB at every stage.

**Settled, slim's ground costs 13.7 MB more than Core Graphics', and all of it is named.** `footprint`'s breakdown, settled:

| Category | Core Graphics | Slim | What it is |
|---|---:|---:|---|
| IOSurface | 49 MB | 49 MB | Two surfaces the size of the window, 24.4 MB each: for slim the layer's two drawables, for Core Graphics the window's and its layer's backing |
| Owned physical footprint (unmapped) | — | 7.0 MB | arrives with Metal's first frame; the bare Metal program below holds 2.9 MB of the same with no pipelines of its own |
| Owned physical footprint (unmapped) (graphics) | — | 4.8 MB dirty, 80 MB reclaimable | what the driver keeps of its context once it has handed the rest back; the reclaimable part does not count toward the footprint |
| IOAccelerator (graphics) | 16 KB | 1.0 MB | the driver's record of the queue, the pipelines and the resources it has seen |
| Everything else | 16.8 MB | 17.7 MB | the frameworks and the window, alike in both |

The renderer itself is 0.5 MB of Metal allocation: its four pipelines and a one-texel stand-in for the atlas. The glyph atlas (16 MB) is now made by the first glyph or Core Graphics box a list draws, and the canvas draws neither. Metal charges each drawable about 25 MB, half a megabyte over its 24.4 MB of pixels: 25.1 MB for the first and 24.7 MB for the second.

**While it draws, the GPU driver's context costs about 226 MB more.** That is the unattributed part of the spike's reading. It is not slim's, and its size does not depend on what is drawn:

- A bare Metal program, with no slim code, that clears a 64×64 texture once goes from 4.4 MB to 236.4 MB. A single blit takes it to 165.6 MB. The cost is the same at 800×500 pixels as at 3200×2000, apart from the target itself.
- Footprint names it `Owned physical footprint (unmapped) (graphics)`, 226–229 MB in 39–40 regions.
- A queue made with a smaller `maxCommandBufferCount` does not change it.
- **The driver hands it back about two seconds after the last command buffer completes.** In the bare program the footprint falls from 236.4 MB to 10.2 MB between the first and second second, and to 7.3 MB by the eleventh. The canvas readings show the same: 306 MB one second after the last frame, 79.5 MB six seconds after.

So an on-demand canvas pays the context only around a change: for each palette change, zoom change or workspace switch, about 226 MB for about two seconds. Through a resize it is held for the whole drag and two seconds after. A view on a display link never lets it go, which is the spike's 466 MB.

### In the app

**How it was taken.** Two app-test bundles were launched by the app-test harness under its gate: `main`'s, whose ground is the Core Graphics view, and one built with the slim ground. Each ran in its own instance, with the same deck: two workspaces of one Text card each. The `Tug` process was read with `/usr/bin/footprint` only, and the app was not driven beyond the harness's own workspace switch. Three readings were taken: eight seconds after the first card painted, one second after a switch to the other workspace, and eight seconds after that switch. Each bundle ran twice, and the two runs agreed within 1 MB at every reading. Both are Debug builds, so the totals are higher than a release build's would be. Taken 2026-12-19, on the same machine as above.

| Reading | Core Graphics ground | Slim ground |
|---|---:|---:|
| Settled after launch | 134 MB | 142 MB |
| One second after a workspace switch | 349 MB | 131 MB |
| **Settled after the switch** | **120 MB** | **118 MB** |

**Settled, the slim ground costs the app nothing it keeps.** Its 8 MB at launch are all named, and they are gone once the app has settled after a switch:

| Category, settled after launch | Core Graphics | Slim | What it is |
|---|---:|---:|---|
| IOSurface | 53 MB | 55 MB | the slim view's two drawables at the harness window's size, in place of the Core Graphics view's backing |
| Owned physical footprint (unmapped) | 10 MB | 13 MB | Metal's per-process state; 7 MB and 0 B respectively once settled after the switch |
| Owned physical footprint (unmapped) (graphics) | 8.6 MB | 12 MB | the driver's context, which `Tug` already holds without slim |
| IOAccelerator (graphics) | 1.6 MB | 1.7 MB | the driver's record of the queue, pipelines and resources |

**The estimate this replaces was wrong in both directions.** `Tug` was assumed to render nothing with Metal in its own process, so slim was expected to add the driver's whole context, about 226 MB around each change. It already holds one. Without slim, a workspace switch grows that context to 233 MB for about a second. With the slim ground, the same switch draws the arriving ground inside the switch's transaction, and the process reads 131 MB at that moment, with no rise at all.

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

## Slak beside Metal

**The question.** Slak draws slim's display list with Core Graphics into one bitmap per item and lets Core Animation hold and move the bitmaps, with no display link and no Metal in the process. What does that cost in memory, settled and while a long list scrolls, and in time to redraw, beside the Metal readings above? And should a still list stand in one layer or one per row? Taken 2026-12-19 on an Apple M4 Max at macOS 27.0.1, backing scale 2, a 60 Hz display. MB here is 2²⁰ bytes, as `footprint` counts.

**How it was taken.** `tugslim-gallery --backend slak --page <name> --measure <json>` shows a slak window without taking focus, reads it for about ten seconds and quits. It reads the process's `phys_footprint` before the page draws anything, a quarter second after the window is shown, and three seconds later, when it also runs `/usr/bin/footprint` on itself. It times every item drawn into its bitmap (playing the list with Core Graphics and making the image), and asks for a redraw of every drawn item twenty times over. Two windows, each read twice; the runs agreed within 1 MB and a few hundredths of a millisecond, and the figures are their means.

- **The `list-row` page as one item** in a window of 1600×1000 points, the size of the Metal reading's window, so its one bitmap is 3200×2000 pixels, 24.4 MB.
- **The scroll page**: 600 rows of 55.8 points in a 420×560-point `NSScrollView`, each row its own item and layer, drawn when it comes within a screen of what is seen and dropped past two. Each row's bitmap is 840×112 pixels, 0.36 MB. The reading then scrolls the list to the bottom and back in 180 steps, one per display frame, by moving the clip view's bounds as AppKit's scrolling does: 366 points a step, about 22,000 points a second, far faster than a fling, so rows come near as fast as they ever will.

**Memory.**

| Reading | `list-row`, one 1600×1000 item | Scroll page, 600 rows |
|---|---:|---:|
| Before the page draws | 75.5 MB | 93.1 MB |
| First frame | 161.2 MB | 122.2 MB |
| **Settled, three seconds later** | **161.2 MB** | **122.2 MB** |
| Most while scrolling | — | 143.0 MB |
| Settled after the scroll | — | 134.7 MB |

The two programs start 18 MB apart before either draws anything; that difference is not slak's and was not run down.

**What `footprint` names, settled.** Slak's own memory is its bitmaps, and each is held twice: once as the image slak made (`CG Raster Data`) and once as Core Animation's copy for the compositor (`CoreAnimation`).

| Category | `list-row` | Scroll page | What it is |
|---|---:|---:|---|
| CG Raster Data | 24 MB | 7.5 MB | the bitmaps slak drew: the window's one, or the 22 resident rows' (22 × 0.36 MB) |
| CoreAnimation | 25 MB | 8 MB | Core Animation's copy of the same pixels |
| IOAccelerator, both kinds | 80 KB | 80 KB | no GPU driver context: the process renders nothing with Metal |

**Settled, slak holds nothing but its pixels, and nothing rises around a change.** The first frame and the settled reading are the same to within a few kilobytes. Metal's on-demand canvas settles at 79.5 MB but holds the GPU driver's context, about 226 MB, for two seconds around every frame it draws; a Metal view on a display link never lets it go (466 MB at idle, above). Slak's process has no such context to hold. Its cost is pixels: a whole-window slak item costs about 49 MB, its 24.4 MB bitmap twice, where the Metal view's three drawables at the same size are 73.2 MB and the canvas's two are 49 MB. The rest of the `list-row` window's 86 MB rise is spread over the allocator's categories, chiefly `Malloc Large`, and was not run down; it is the same at the first frame as settled. Core Animation's compositing of slak's layers happens in the window server and is not charged to the process, as it is not charged for the Metal drawables either.

**While a long list scrolls, the bitmaps held stay bounded.** 22 rows are drawn at rest, at most 42 during the fling, and 32 once it stops, because a row is dropped only when it goes past twice the margin. The footprint rose 21 MB at its peak and kept 12.5 MB of it after the scroll; the 10 rows more than at rest account for 7 MB of that, and the rest is the allocator not handing back what it freed. Every row of the 600 kept would be 215 MB, twice over.

**Time.**

| Work | Slak | Metal (`list-row`, above) |
|---|---:|---:|
| The `list-row` page, whole window, drawn | 5.9 ms to draw, 23 ms with building and comparing its list and handing the image over | 2.1 ms CPU and 0.35 ms GPU per frame |
| One row redrawn | 0.065 ms | — |
| One row drawn as it comes near in a scroll | 0.12 ms | — |
| One scroll step, drawing about 7 rows | 1.4 ms p50, 1.8 ms p95, 2.5 ms max | — |

Slak's whole-window redraw costs several times Metal's frame, and it is paid only when something changes, never per frame; Metal's is paid every frame on a display link, or on demand with the driver's context held for two seconds after. A row is the size of what usually changes, a hover, a press, a selection, and it redraws in under a tenth of a millisecond. The fastest scroll the reading could ask for spent under 2.5 ms of a 16.7 ms frame drawing the rows that came near, so drawing on the main thread does not threaten a frame.

**What it does not read.** The physics of a real gesture, which no event made in the process reaches (the brief's first open question); the window server's own memory for slak's layers; and the feel, which is read by hand in `tugslim-gallery --backend slak --page scroll`.

**The layer question: one layer per row.** A still list as one layer holds the same pixels as its rows do, and gives back nothing for it:

- A long list cannot be one layer. The 600-row list would be one bitmap of 840×66,938 pixels, 215 MB held twice, and taller than the 16,384 pixels a texture may be. Splitting it into tiles to stay under that limit is one layer per row under another name.
- A short list as one layer redraws all of it for any change: a hover on one row of ten would draw ten rows' pixels, where one layer per row draws one in 0.065 ms.
- One layer per row costs nothing the reading can see beyond the pixels: 600 layers, 22 to 42 of them holding bitmaps, add no category to `footprint` of their own.

So every list stands in one layer per row, and a list longer than a few screens drops the bitmaps of rows far from what is seen. **What it leaves open** is the second copy. Each bitmap is held once by slak and once by Core Animation; drawing into the layer's own backing store instead of handing it an image would hold each once, and halve slak's memory. That is a change to how `SlakView` hands its pixels to Core Animation, not to how fine its layers are.

## AppKit beside slak

**The question.** What does AppKit do with each thing a person does to a window, and what does slak do with the same thing today? Each reading below is one gesture, made in a real window in an active app, once in AppKit's own controls and once in slak's, with both sides writing down what they saw in one line vocabulary. The decisions of `briefs/slak-events-brief.md` each wait on one or more of them.

**Where one is taken.** In the lab, never on the host. `just slim-reading <Rn>` builds once on the host and takes the reading in a Tart guest on each of macOS 15, 26 and 27, two guests at a time; each guest's logs come back under `tugslim/build/lab/<system>/`, and the run ends on one `VERDICT:` line naming each system's result. Running `tugslim/scripts/reading.sh` or `tugslim-drive` on the host takes this Mac's pointer and keyboard and reads one system only, so nothing does. `just slim-reading --list` and `just slim-reading <Rn> --by-hand` stay on the host, since neither posts input.

**How one is taken.** `just slim-reading <Rn>` takes it with no hand at the machine. For each window of the reading it opens `tugslim-reference`, or the slak gallery page the reading names with `SLAK_EVENT_TRACE` set, and `tugslim-drive` makes the gesture there and closes the window by its close button. The gesture is input posted where the system takes a device's (`kCGHIDEventTap`), into a window that is on screen in an app that is active, so each event passes the window server, hit testing, the application's dispatch and AppKit's own tracking. `tugslim/drive/readings.drive` says what each reading's gesture is, and the top of `tugslim/drive/main.m` how it is made. The logs are `<Rn>-native.log` and `<Rn>-slak.log`, written in the guest and brought back to `tugslim/build/lab/<system>/readings/`, with `<Rn>-native-legacy.log` for R1 to R6, which open the reference a second time with `--legacy-scroll` (every scroll event of a gesture, at the cost of responsive scrolling), and `<Rn>-kbd-…` for a reading taken again with macOS's Keyboard navigation on, which the script turns on while the window is open and puts back. Beside each log a `.steps` file gives the time of each step. R7 and R26 are slak's alone. A run takes the pointer and the keyboard for a few seconds a window and puts the pointer back; a key is posted only while the window's app is the active one, and a press or a scroll only while the window under the pointer is the reading's own. `just slim-reading --list` prints the readings, and `just slim-reading <Rn> --by-hand` opens the same windows and waits for a person. The logs are working material in an untracked directory; this section is the record.

**What a driven reading can and cannot show.** Everything AppKit does with an event once it has one is read as it is: routing, keys, the key-view loop, a control's tracking, a delegate's order, responsive scrolling, the live-scroll notifications, a window's and an app's state. What a device decides before AppKit sees anything is made by the driver, so it is not read: a click's count, a held key's repeats (posted at the user's own delay and rate, flagged as repeats) and a glide's momentum events. That last turned out to matter less than feared: R2 shows a scroll view runs a glide by a curve of its own from the release, and does not move by the momentum events' deltas, so what a press, a touch or a wheel notch does to a glide is AppKit's answer and is read (R3 to R5). Three things were not taken, each said in its row: Control-Tab, a display of another scale, and Reduce motion.

**The lines.** Each is `<ms since the trace opened> <kind> <who> <what> <fields>`. The kinds are `event` (an `NSEvent` as it was dispatched or seen by a monitor), `call` (a method AppKit called on a view or a window), `delegate` (a question or a notice to a delegate), `note` (a notification), `action` (a target-action send) and `state` (a value read after something changed). The reference names its parts `table`, `button`, `segments`, `switch`, `hover`, `scroll`, `clip`, `window` and `app`; a slak view is `slak`, a second in the same process `slak2`, and its lines carry the stable id of the part under the pointer.

**Three things to know when reading two logs side by side.**

- The reference logs an event as its application dispatches it (`event app`); slak has no application of its own to log from and sees the same event through a monitor (`event monitor`).
- Under responsive scrolling a view sees only the first scroll event of a gesture, so for R1 to R6 slak's log is compared on its notifications and clip positions, and the phases are read from the `--legacy-scroll` log.
- With the trace on, a slak view is a subclass that overrides methods the plain view leaves alone (`layout`, `setFrameSize:`, `prepareContentInRect:` and others), so a traced reading is a reading of that class.

**The readings.** Taken 2026-12-20 on macOS 27.0.1, one display at scale 2, Keyboard navigation off unless the row says on. *What it showed* is the native side unless it says slak. The lines quoted beneath the tables are from the logs, times in milliseconds.

Scrolling:

| | Gesture | Slak page | Decisions it touches | What it showed |
|---|---|---|---|---|
| R0 | Any two-finger scroll, default mode | scroll | reference [B04] | Under responsive scrolling the monitor and the application each saw one scroll event of the gesture, the first. The default mode is read through the clip's moves and the notifications: one WillStart, 48 Did, one DidEnd |
| R1 | Two fingers, scroll slowly, lift with no flick | scroll | [B03] | Legacy: `phase` began, 59 changed, ended, no momentum. Both modes: WillStartLiveScroll before the first clip move, one DidLiveScroll a move, DidEndLiveScroll after the last. As predicted |
| R2 | Flick and let it stop | scroll | [B03], [B10] | The glide is the scroll view's own: after the release the clip slowed by a curve of AppKit's (+24, +22.5, +21, +19.5 a step) while the momentum events posted carried −40, −38, −36, −35, and it came to rest and posted DidEndLiveScroll about 0.8 s after the release, a second before the momentum run posted had ended. So DidEnd follows AppKit's glide, not the momentum events |
| R3 | Flick, then rest two fingers on the trackpad without moving | scroll | [B02] | The list stopped at the touch, in both modes, where R2's ran on for another 0.25 s. Responsive: DidEndLiveScroll came only when the fingers lifted (`phase=cancelled`), 0.4 s after the list had stopped. Legacy: at the momentum run's end, before `phase=maybegin`. The touch is the driver's own (a momentum end, a may-begin, a cancelled) |
| R4 | Flick on the trackpad, then press a button of a separate mouse | scroll | [B02] | **Responsive: the press does not stop the glide.** The clip's steps ran on through the press unbroken (+8, +7, press, +6, +6, +5 … +1) to the same rest as R2's, and the table took the press meanwhile. **Legacy: the press ends it.** DidEndLiveScroll was posted before the `leftMouseDown` was dispatched and the clip never moved again, though 60 more momentum events arrived. Slak today is the legacy case |
| R5 | Turn a mouse wheel several notches alone; then flick on the trackpad and turn it one notch | scroll | [B02], [B10] | A notch alone: `phase` and `momentumPhase` none, `precise=0`, one clip move a notch with no animation, 24 points in the table (a row) and 10 in slak. Responsive: no live-scroll notification for the wheel alone. Legacy: a WillStart and DidEnd pair round the notches. A notch during a glide stopped the list at once in both modes; in the responsive mode no DidEndLiveScroll had been posted when the window closed 0.8 s later |
| R6 | Flick into the end of the list | scroll | [B03] | Flicked up at the top: the clip went to y=−31.5 and came back to 0 over 0.7 s, DidEndLiveScroll after the last move. Slak the same, to −29. The stretch is AppKit's from posted events too |
| R7 | Flick with the pointer resting on a row (slak only) | scroll | [B10] | Slak as it stands: hover follows the rows. The row left is redrawn on the first scroll step and each row passing under the still pointer is redrawn as it arrives, a draw every one or two steps. There is no hover line in the trace to read the end from |
| R26 | Scroll slowly, stop, wait two seconds, scroll again (slak only) | scroll | [B03] | `prepareContentInRect:` is called on `SlakView`, once a scroll step, 145 times. Its rect begins as the visible rect and grows by what has been scrolled over (`0,1,420x560` to `420x753` after 193 points), so it is what has been seen, with nothing ahead. No call in the two idle seconds. Read with slak out of responsive scrolling, as it is today |

Keys:

| | Gesture | Slak page | Decisions it touches | What it showed |
|---|---|---|---|---|
| R8 | In the list: Up, Down, Page Down, End, Home, ⌥Down, a letter, Space, Return, Escape | scroll | [B05] | The self-driven pass's table, confirmed in an active app, key for key. Down with nothing selected selected row 0; Page Down left the table as `pageDown:` from the window to a nil target and the scroll view animated it inside a live-scroll pair; End and Home scrolled and selected nothing; ⌥Down selected row 599; `d` selected the first row beginning with it; Space inside the type-select was taken into the search, and Space alone, two seconds later, searched every row and then went on as `performClick:`; Return and Escape changed nothing. The arrows sent is-changing as well as did-change. Slak today answers every key inside `keyDown:`, and Page Down jumps with no live-scroll pair |
| R9 | Tab, Shift-Tab and ⌘A; then again with Keyboard navigation on | live | [B05], [B06], [B07] | Off: Tab left the table as `selectNextKeyView:` and came back to it, the only key view. On: Tab reached the button, the segmented control and the switch, each reading `keyViewSelectionDirection` 1. Space sent each one's action from `performClick:`. The arrows on the segmented control went out as `moveRight:` and `moveLeft:` and neither selected a segment nor sent an action: they move a keyboard mark among the segments, and Space then selected the marked one (`value=1`) and sent the action. ⌘A reached the table as `validateUserInterfaceItem: action=selectAll:`, which a single-selection table refuses. **Control-Tab not taken**: on this machine another program takes it, and the app lost and regained its active state with no key-down |
| R18 | Hold Down in the list for two seconds; hold Space on the button; hold Return on the button | live | [B05] | Held Down: every repeat moved the selection, 46 key-downs to row 47. **Held Space on a native button sends its action on every key-down, repeats included**: 31 key-downs, 31 actions. Held Return on a button that is not the window's default sent nothing. The repeats are the driver's, at 0.5 s and then 30 a second |
| R19 | With Keyboard navigation on: Space on the button, slowly, down and then up; the same on the switch | live | [B05], [B09] | The action is sent at the key's press, from inside `keyDown:`. The button's `performClick:` held for 100 ms, its highlight, and returned while the key was still down; the key-up a second later did nothing. The switch flipped and sent at the press, and its `performClick:` returned at once |
| R28 | With nothing selected and Keyboard navigation on: Tab or Shift-Tab to the segmented control, then Right, Left, Right to the end, or nothing, then Space; and leaving and coming back after an arrow, with and without a segment selected (eight sections, `segments-none`) | live | [B24] | The mark (the cell's `_keySegment`) stands on the first segment. Right goes to the second, Left wraps to the last, Right from the last wraps to the first, and arrows select nothing. Space alone selects the first segment. Leaving and coming back leaves the mark where the arrow put it, whether a segment is selected or not |
| R29 | In the list, type-select: `d`, Space, `x`, `y`, then Space after 1.5 s; Shift-B after 1.5 s, Down, `d`; `d` and Space 1 s apart, then 1.5 s apart | scroll | [B26] | `d` tried rows 0 to 3, asking `selectionShouldChangeInTableView:` and `tableView:shouldSelectRow:` of each, and selected row 3 with did-change alone. Space extended the search to `d ` and tried row 3 only. `x` tried from row 3 to the end and found nothing, so it went up to the window, and `y` searched nothing and was offered the search `d `, not `d x`. Space 1.5 s later began a search of its own, tried every row but the selected one, and reached the window's `performClick:`. Shift-B found `b row 27`. Down ended the search, and `d` began again after the selection. Space 1 s after `d` extended it; 1.5 s after, it began anew |

The pointer:

| | Gesture | Slak page | Decisions it touches | What it showed |
|---|---|---|---|---|
| R10 | Click a row; click it again; double-click it | live | [B11] | As predicted. First click: should-change, should-select, is-changing, did-change, then the action, all between `mouseDown:` entering and returning. Second click: the action alone. Double-click: the action on the first press, the double action on the second |
| R11 | Press the button, drag off, release; press, drag off, drag back, release | live | [B09] | No action the first time, one the second, sent at the release from inside `mouseDown:`, which does not return until the release |
| R12 | Press the first segment, drag to the third, release | live | [B09] | One action at the release, and the segment selected is the third, the one under the pointer then |
| R13 | Right-click a row; Control-click a row; right-click the button | live | [B13] | Right-click: `rightMouseDown:` and inside it `menuForEvent:`, on the row and on the button alike. Control-click arrives as a `leftMouseDown` with Control held: `menuForEvent:` is asked first with that event, and when it answers nil the press goes on as an ordinary one and selects the row |
| R14 | With another app in front, click the button once; then the same on a row | live | [B09] | The one click activated the app, made the window key, asked `acceptsFirstMouse:` (YES) and was then tracked: the action was sent, and the row selected. The app's and the window's reports arrive between the event's dispatch and `mouseDown:` |
| R17 | Move the pointer over the hover view with the window key; with another window of the app key; with another app in front | live | [B10] | Window key: all three areas report entered and exited. Another window of the app key: the always and the active-app areas. Another app in front: the always area only. Slak's one area, active in the active app, reported in the first two and not the third |
| R22 | Press the button and hold; press Escape; release. Then press and hold, switch apps with ⌘Tab, release | live | [B09] | **Escape does not let a native press go**: no key event reached the app while the button tracked, and the action was sent at the release. **Nor does a change of app**: with the button held, ⌘Tab did not take the app's active state away until the release, the action was sent at the release, and the app resigned active only after. No `mouseCancelled:` |
| R23 | Double-click the button; triple-click it; double-click a segment | live | [B09], [B11] | One action for every release, whatever the count: 1, 2 and 1, 2, 3 on the button, 1, 2 on the segment. The counts are the driver's |
| R27 | Hold a press while pressing Down and Escape: on the button, a row, a segment, the switch, the background | live | [B23] | The button, the segment and the switch each throw the queue away before the release (`discardEventsMatchingMask:` with every type but the crossings, AppKit's own and a gesture's ends), so neither key reaches the app. The row's press throws away only scrolls at its release; Down then moves the selection and Escape goes up the chain as `cancelOperation:`. On the background no loop runs, and both keys act at once with the press still down |
| R30 | Click the button, a segment, the switch and the background, each followed by Down; then a row and Down; then again with Keyboard navigation on | live | [B28] | Native, with the setting off and on alike: no click on a control or the background moves the first responder, and Down after each moves the table. A click on a row makes the table first responder and selects at the press, telling did-change at the release. Slak as it stood moved its keyboard to whatever part was clicked, so Down after the button did nothing |

State and lifecycle:

| | Gesture | Slak page | Decisions it touches | What it showed |
|---|---|---|---|---|
| R15 | Open the window and touch nothing; then again with Keyboard navigation on | live | [B07], [B08] | Native and slak alike, setting on or off: the window's first view becomes first responder as the window opens and reads `keyViewSelectionDirection` 1, with no key pressed. Slak drew its ring round the first stop 34 ms after launch. Whether the native table shows a ring then is a look, not a log, and was not read |
| R16 | Select a row, click another window of the app, click back; then click another app, click back | live | [B14] | Within the app: resign key, the other becomes key, resign main, the other becomes main; back the same way. To another app: will-resign-active, resign key, resign main, did-resign-active. Back by a click: will-become-active, did-become-active, become main, become key. At launch the same four came as will-become-active, become main, become key, did-become-active, so **the order of active against key is not fixed**. No `resignFirstResponder` at any point |
| R20 | Drag the window's corner for two seconds | live | [B16] | `viewWillStartLiveResize` on every view, then a `setFrameSize:` and a `layout` for each step, 119 steps in two seconds at the 60 a second the drag was posted at, then `viewDidEndLiveResize`. Slak the same: 119 `setFrameSize:`, 120 `layout` |
| R21 | Miniaturize and restore; hide the app and show it; cover the window wholly with another and uncover it | live | [B15] | Miniaturized and hidden each posted the occlusion notification, to occluded and back to visible, for the window and the app. No draw was asked for in between. **Covered wholly by another app's window for 2.5 s posted nothing**: the window stayed "visible". First responder kept throughout |
| R24 | Drag the window to a display of another scale, or change the display's scaling in System Settings | live | [B16] | *Not taken*: one display, and the other way is a setting of the whole machine. Its decision keeps its prediction |
| R25 | Turn on Reduce motion in System Settings with the window open | live | [B17] | *Not taken*: a setting of the whole machine. Its decision keeps its prediction |

The decisions are the events brief's, except R0's, which is the reference brief's own: how far the default scroll mode can be trusted. The reference's second window, for R16 and R17, is File → New Window, which the driver picks from the menu; the gallery opens one of its own when asked (`--other-window`).

**R2, the glide is AppKit's.** Legacy mode, each scroll event and the clip's place after it:

```text
1084.3 phase=none momentum=began   dy=-40.00 -> y=367.5
1100.9 phase=none momentum=changed dy=-38.00 -> y=390.0
1117.5 phase=none momentum=changed dy=-36.00 -> y=411.0
1134.2 phase=none momentum=changed dy=-35.00 -> y=430.5
```

**R4, a press during a glide.** Responsive mode, the clip's step at each time from the gesture's start, the press at 507 ms:

```text
481:+8 498:+7 514:+6 531:+6 548:+5 564:+5 581:+4 598:+3 ... 781:+1 814:+1
```

Legacy mode, the same press:

```text
1373.6 note clip NSViewBoundsDidChangeNotification x=0.0 y=713.0
1389.9 note scroll NSScrollViewDidEndLiveScrollNotification
1390.0 event app leftMouseDown at=230,278 clicks=1 button=0 pressure=1.00 mods=-
1678.2 event app scrollWheel phase=none momentum=changed dx=0.00 dy=-17.00 precise=1 inverted=0 mods=-
```

No clip move follows, to the momentum run's end at 3084 ms.

**R18, a held Space.** Each key-down, repeat or not, is followed by the action:

```text
1676.4 event app keyDown code=49 char=U+0020 repeat=1 mods=-
1676.8 action owner buttonAction: sender=button via=sendAction:to:from:
1713.1 event app keyDown code=49 char=U+0020 repeat=1 mods=-
1713.4 action owner buttonAction: sender=button via=sendAction:to:from:
```

**R19, the action at the press.**

```text
1181.5 event app keyDown code=49 char=U+0020 repeat=0 mods=-
1181.8 action app sendAction:to:from: selector=performClick: target=nil sender=window
1182.0 action owner buttonAction: sender=button via=sendAction:to:from:
1282.9 call button performClick: return
2189.0 event app keyUp code=49 char=U+0020 repeat=0 mods=-
```

**R13, a Control-click.**

```text
1921.7 event app leftMouseDown at=230,451 clicks=1 button=0 pressure=1.00 mods=^
1921.9 call table menuForEvent: event=leftMouseDown -> nil
1922.0 call table mouseDown: enter
1974.3 action owner tableAction: sender=table via=sendAction:to:from: clickedRow=3 selection=3
```

**R22, a press held through ⌘Tab.** The press at 4240, ⌘Tab at about 4500, the release at about 5590:

```text
4240.3 call button mouseDown: enter
5599.1 action owner buttonAction: sender=button via=sendAction:to:from:
5599.1 call button mouseDown: return
5599.8 state window key=NO
5601.2 state app active=NO
```

**R16, back from another app by a click.**

```text
6286.7 note app NSApplicationWillBecomeActiveNotification
6286.7 note app NSApplicationDidBecomeActiveNotification
6287.0 note window NSWindowDidBecomeMainNotification
6287.1 note window NSWindowDidBecomeKeyNotification
```

**What the driver itself found.** A window opened by the driver, a program that is not the active app, was made active only in part: its keys and its menu's key equivalents went astray. Opened by the shell script it is active as one opened by hand is, which is why `reading.sh` opens the windows. A menu's key equivalent is not taken in an app's first second or so, before its menu bar is up, so the driver picks File → New Window from the menu. An app shown again after being hidden comes back behind the active app's windows until it is brought forward. And the window server reports a window smaller than it is while it is still opening.

**What a self-driven pass already shows.** `tugslim-reference --script` sends its own window keys and presses made in the process, off screen in an app that is never active, and `just test-slim`, in each lab guest, checks its log: every kind of line appears, and a native list answers Up, Down, ⌥Down, ⌘Down, ⇧Down, Left, Right, Home, End, Page Up, Page Down, a letter, Space, Return and Escape as `briefs/slak-events-brief.md` records. That pass cannot show what a real device or an active app changes: a table ignores presses made in the process, a key never passes the application's key-equivalent step, no made event reaches AppKit's gesture tracking, and a window off screen in an inactive app never becomes key, never reports occlusion and is never asked to draw. Those are what the readings are for.

### The second set: slak rebuilt (2026-12-20)

Every driven reading taken again by the same command, native beside slak, with slak rebuilt by the events arc: the gallery's two pages are owners of `SlakSurface`, and a strip beneath each shows the surface's lit state, each action and each selection change. The native logs are unchanged in shape from the first set; what is new is slak's side. Two readings showed slak still differing, R21 and R22, and each was fixed and taken a third time; the table gives the last.

| | What slak did, beside native |
|---|---|
| R0 | One WillStart, about 50 Did, one DidEnd, as native |
| R1 | The same live-scroll pair round the moves; both came to rest at y=328 |
| R2 | The glide is AppKit's in both; DidEnd about 0.1 s after the last move in both. The glide's first steps after the release differ from run to run in either window (+28 to +39), with the driver's timing |
| R3 | The touch stopped the list in both, and DidEnd came about 0.4 s later, at the lift |
| R4 | **Slak back in responsive scrolling: the press does not stop its glide.** The clip ran on through the press (+1 +1 +1 +1 +1) to its rest, and the press selected its row and sent the action, as the table did |
| R5 | A notch moves one row: 56 points, the row's height to the whole point, as the table's 24. A notch stopped the glide in both |
| R6 | Both stretched past the top (−30 and −27) and came back to 0, DidEnd after the last move |
| R7 | Hover is held through the scroll. The hovered row was drawn once at WillStart, only rows arriving near were drawn during the glide (each once), and the row under the still pointer once at DidEnd |
| R8 | Up, Down, ⌥Down and the page keys as the table: Page Down is the scroll view's `pageDown:` inside a live-scroll pair, and End and Home glide the clip on the table's curve, about 0.2 s, with no pair. Two differences stand, each named in the events brief: a letter does not type-select (a later piece), and Space alone is taken by the list, where the table's window passes it on as `performClick:` to nothing |
| R9 | Off: Tab and Shift-Tab leave the list and come back to it, the only stop. On: Tab reaches the button, Pin, the segmented control and the switch; Space sends each one's action; the arrows on the segmented control move its mark and select nothing, and Space then sends `value=1` |
| R10 | **The row is selected at the press**, inside `mouseDown:`, and the action sent at the release; the second click sends the action alone; a double-click sends the action and then the double action |
| R11 | No action for a press dragged off and released; one at the release for a press dragged back |
| R12 | One action at the release, the third segment selected |
| R13 | A right-click asks `menuForEvent:` in `rightMouseDown:`; a Control-click asks it with the left press and, answered nil, selects the row as an ordinary press |
| R14 | The click that activates the app is accepted (`acceptsFirstMouse:` YES) and tracked: the action sent, the row selected |
| R15 | First responder as the window opens with `direction=1`, no key pressed; the keyboard's mark shows once the window is key, 132 ms after launch |
| R16 | The keyboard light follows key within the app; both lights go dark with another app in front; no `resignFirstResponder` |
| R17 | The tracking area reports with the window key and with another window of the app key, and not with another app in front |
| R18 | Held Down moved the selection at every repeat to the list's end (row 7 of 8; the table's to row 47 of 600). Held Space on the button: 31 key-downs, 31 actions, as native's 31 |
| R19 | Space sends the action at the press; the button shows its pressed look and lets it go 104 ms later with the key still down; the key-up does nothing. The switch flips and sends at the press with no pressed look |
| R20 | One `setFrameSize:` and one `layout` for each step of the drag in each of the three slak views, and no draw during the live resize |
| R21 | Miniaturized and hidden, every slak view went to not shown and **drew nothing until it was shown again**. (Taken a second time the strip drew once as the window miniaturized, asked by the page's lit change before its own occlusion report; the view now reads shown afresh at the draw.) Closing drops every bitmap |
| R22 | **No key acts during a press**: Escape reaches `keyDown:` and is dropped there, and the action is sent at the release. ⌘Tab during the press resigns slak's app at once, where the native button's tracking loop holds the switch to the release; the press still goes to its release and action, as native. That is the one difference kept, the price of tracking a press with no modal loop |
| R23 | One action for every release, whatever the count: 5 on the button and 2 on the segment, as native |
| R26 | In responsive scrolling `prepareContentInRect:` is called once a scroll step, 136 times, with a rect that names what has been seen (`0,1,420x947` with the clip at 388) and nothing ahead, and not at all in the two idle seconds |

### The third set: slak beside AppKit, difference by difference (2026-12-20)

Readings taken again as each difference of `briefs/slak-appkit-parity-brief.md` is closed. Each press now writes the press watch's lines on both sides: every `nextEventMatchingMask:` the tracking loop makes during the press (`call app nextEventMatchingMask: mask=… mode=… until=… dequeue=… -> <event>`), and at `mouseDown:`'s return one `state <who> press` line saying whether a timer and a display link in the default mode and in the common modes ran, and which run loop modes were seen. Every `discardEventsMatchingMask:beforeEvent:` is a line too, press or not (`call app discardEventsMatchingMask: mask=… before=<event>`), and so is every move of the segmented control's keyboard mark (`state segments mark=<n>`, from the cell's `_keySegment`, and `state slak mark=<n>`). `briefs/slak-events-brief.md` [F33] and [F34] are what the native lines say, and [B22] and [B23] what slak does with them.

| | Native beside slak |
|---|---|
| R11 | Agree. Both ask in the event-tracking mode with the button's mask over the part, drain queued drags after each, switch to the off mask dragged off and back again, send the action from inside `mouseDown:` at the release over the part and none off it. Default-mode timer and display link stalled, common-mode ran, on both. Taken again with the discard line: both throw the queue away before the drag that takes the pointer off, not at the release off the part, and again before the release over it, with the same mask |
| R12 | Agree. The segmented control's loop and slak's ask the same mask and drain, 19 asks and 18 drains each; one action at the release, the third segment selected. Both throw the queue away once, before the release |
| R14 | Agree on the click that activates the app: `acceptsFirstMouse:` YES, tracked in a loop, the button's action and the row's selection and action from inside `mouseDown:`. **Open**: the table's loop asks with a short deadline it renews (`until=-0.000`, then `0.035`); slak's list loop waits with none |
| R22 | **⌘Tab during a press now agrees**: the app's deactivation waits in the queue on both sides and the app resigns active only after `mouseDown:` returns, the action sent first. The ⌘ is taken by both loops as a flags change. **Escape during the press now agrees**: both loops throw the queue away before the release, every type but the crossings, AppKit's own and a gesture's ends, so the key reaches neither app and the app's deactivation survives |
| R27 | Agree on what each press does with the keys pressed during it. The button, the segment and the switch throw the queue away before the release, with the same mask, and Down and Escape reach neither app. A row's press throws away only scrolls at its release, and Down and Escape reach the list after it, in order: the selection moves and `cancelOperation:` is passed up. On the background no loop runs and the keys act at once, the press still down. **Open**, not this reading's question: by the press on the background slak's keyboard was on the switch, which a click had moved it to, where native's stayed on the table, so Down moved the native table and was passed by slak; and the native table posts its selection's did-change at the release, slak's list at the press |
| R28 | Agree in all eight sections: the mark starts on the first segment, wraps at both ends, stays where it was left as the keyboard goes and comes back, and Space selects the segment it stands on, the first when no arrow has moved it |
| R9 | Taken again with the reference starting on the middle segment, as the slak page does: the segmented control's Right, Right, Left wrap through 2, 0 and 2 on both sides, and Space sends `value=2` on both |
| R8 | Agree on Space alone: the key leaves the list's `keyDown:` for the window, which asks `performKeyEquivalent:` down the views again and sends `performClick:` to the list, and the list's `performClick:` sends no action and moves nothing, as the table's does. **Open**, the type-select's: a letter selects nothing on slak, and so the first Space, taken into the native search, goes to the window on slak too, where it also does nothing |
| R9 | Taken again with Space going to the window: with Keyboard navigation on, the button's, the segmented control's and the switch's actions go out from inside the window's `performClick:` on both sides, and the segmented control sends `value=2` on both |
| R12 | Taken again: the segment under the pointer at the release, the third, is selected and sent on both sides |
| R29 | Agree key for key: the search string each key is offered, every row tried and in what order, the selection with did-change alone, and where each key the search did not take went (the window, and for a space its `performClick:`). The timeout falls between the 1 s and the 1.5 s gaps on both sides |
| R8 | Taken again with type-select: agree key for key. `d` selects row 3, Space inside the search is taken into it, and Space alone two seconds later searches every row and reaches `performClick:` |
| R23 | Agree: one action for every release, whatever the count, each from inside its own `mouseDown:` loop |
| R30 | Agree with the setting off: no click on a control or the background moves slak's keyboard, and Down after each moves the list. With it on, slak's keyboard starts on the button, the page's first stop, where the reference's starts on the table, its first key view; from there each side's clicks leave it where it was. That is the pages' order, not a rule |
| R27 | Taken again: the row's press tells is-changing, with the new row selected, at the press and did-change at the release, before the action, on both sides; the press on the background finds the keyboard on the list in both, so Down moves the list in both |
| R8 | Taken again with the list reading its keys as the table does: agree key for key |
| All | **The arc's last taking: every driven reading, R0 to R23 and R26 to R30, each section of each, native beside slak.** With the timestamps taken off and each side's names for one call made one, the owner's actions and the list delegate's is-changing and did-change agree line for line in R8, R9 off and on, R10 to R14, R16, R18 on, R19, R22, R23, R27, R28's eight sections, R29 and R30 off. The value each segmented control and switch sent agrees in every reading that sends one, read from the reference's `state` lines. The table's `selectionShouldChangeInTableView:` is written on the native side alone; slak's list asks its delegate the same without a line |
| R0–R6 | Agree in shape: one live-scroll pair to a gesture on each side in responsive scrolling, the press in R4 selecting and acting with the glide running on, R6 back to 0 on both. A glide's distance moves from run to run with the driver's timing on either side, as in the second set |
| R20, R21, R26 | As the second set: no draw inside the live resize, nothing drawn while miniaturized or hidden (the page's status strip draws once as the window closes, before its bitmaps are dropped), `prepareContentInRect:` once a scroll step |
| R18 | Agree to the list's end: held Down moves the selection at every repeat, is-changing and did-change each time, to row 7 of slak's 8 rows and row 47 of the reference's 600 in the same two seconds. **Kept**: the pages' lengths, not a rule |
| R30 | Taken again: agree with the setting off. With it on, the keyboard starts on slak's button and on the reference's table, each page's first stop, and each click leaves it there on both sides. **Kept**: the pages' order, not a rule. Slak's trace wrote an empty selection as `-1`, the reference's `none`; the gallery now writes `none`, and R8 and R30 taken again agree line for line |

`just test-slim` at the third set's end: 124 of 124 passed, from 114 at its start, under `-Wall -Wextra -Werror`.

Still open, and named rather than kept: what the table's row loop does when its renewed deadline passes (R14), where slak's list loop waits with no deadline; and the ground `briefs/slak-events-brief.md` [F39] lists as not searched.
