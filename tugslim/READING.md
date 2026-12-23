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
| R12 | Press the first segment, drag to the third, release; again, dragging back to the first | live | [B09] | One action at the release, and the segment selected is the third, the one under the pointer then. On macOS 15 the press stays with the first segment: see *On three systems* |
| R13 | Right-click a row; Control-click a row; right-click the button | live | [B13] | Right-click: `rightMouseDown:` and inside it `menuForEvent:`, on the row and on the button alike. Control-click arrives as a `leftMouseDown` with Control held: `menuForEvent:` is asked first with that event, and when it answers nil the press goes on as an ordinary one and selects the row |
| R14 | With another app in front, click the button once; then the same on a row | live | [B09] | The one click activated the app, made the window key, asked `acceptsFirstMouse:` (YES) and was then tracked: the action was sent, and the row selected. The app's and the window's reports arrive between the event's dispatch and `mouseDown:` |
| R17 | Move the pointer over the hover view with the window key; with another window of the app key; with another app in front | live | [B10] | Window key: all three areas report entered and exited. Another window of the app key: the always and the active-app areas. Another app in front: the always area only. Slak's one area, active in the active app, reported in the first two and not the third |
| R22 | Press the button and hold; press Escape; release. Then press and hold, switch apps with ⌘Tab, release | live | [B09] | **Escape does not let a native press go**: no key event reached the app while the button tracked, and the action was sent at the release. **Nor does a change of app**: with the button held, ⌘Tab did not take the app's active state away until the release, the action was sent at the release, and the app resigned active only after. No `mouseCancelled:` |
| R23 | Double-click the button; triple-click it; double-click a segment | live | [B09], [B11] | One action for every release, whatever the count: 1, 2 and 1, 2, 3 on the button, 1, 2 on the segment. The counts are the driver's |
| R27 | Hold a press while pressing Down and Escape: on the button, a row, a segment, the switch, the background | live | [B23] | The button, the segment and the switch each throw the queue away before the release (`discardEventsMatchingMask:` with every type but the crossings, AppKit's own and a gesture's ends), so neither key reaches the app. The row's press throws away only scrolls at its release; Down then moves the selection and Escape goes up the chain as `cancelOperation:`. On the background no loop runs, and both keys act at once with the press still down |
| R30 | Click the button, a segment, the switch and the background, each followed by Down; then a row and Down; then again with Keyboard navigation on | live | [B28] | Native, with the setting off and on alike: no click on a control or the background moves the first responder, and Down after each moves the table. A click on a row makes the table first responder and selects at the press, telling did-change at the release. Slak as it stood moved its keyboard to whatever part was clicked, so Down after the button did nothing |
| R31 | Press a row, drag to another row and release; press a row, drag past the list's bottom edge and hold there, then release | scroll | [B04] | Native, alike on 15, 26 and 27: the press selects its row, and each row a drag reaches is asked `selectionShouldChangeInTableView:` and `tableView:shouldSelectRow:` and told is-changing; the release tells did-change once and sends the action with the row under the pointer as `clickedRow`. The loop asks with a deadline about 50 ms out, renewed each turn. Held past the bottom edge with the pointer still, each turn (a drag, or the deadline passing) calls `autoscroll:` with the last drag, which moves the clip by the pointer's overshoot with a `DidLiveScroll` and no start or end, and then selects the row brought under the pointer, at about 55 ms a step, from row 21 to 62. `autoscroll:` is never called while the pointer is over what is seen. Slak as it stood kept the press's row, sent nothing for a release over another and never scrolled |
| R32 | Hover, press, drag off and release off the button, an unselected segment and the switch; hover a row, press it and release. Then Space held on each control with Keyboard navigation on, and the pointer gesture again with every control disabled | native only | [B05] | The census of looks, below under *The census of looks*: the reference alone, under `--looks` |
| R33 | The search's first pass, in six sections: the switch released off it on each side; the list's keys under modifiers; the segmented control's and the switch's keys under modifiers; what ends a type-select search; a press and a Tab during a glide; ⌘Tab away during a held key | live | [B03] of the parity-search brief | *The search's first pass*, below |
| R34 | The search's second pass, in five sections: an empty list; a list of one row; a refused `shouldTypeSelectForEvent:`; diacritics and a dead key in type-select; Keyboard navigation switched off and on with the window up | live, scroll | [B03] of the parity-search brief | *The search's second pass*, below |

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

The first of those is closed by R31, under *On three systems*.

### On three systems (2026-12-21)

Every driven reading, R0 to R23 and R26 to R30, each section of each, native beside slak, taken by `just slim-reading` in the lab on macOS 15.7.7, 26.6.2 and 27.0 at once. The guests' displays are at scale 2 on 26 and 27 and at scale 1 on 15; every reading reads positions in points, so none moved with it. `tugslim/scripts/reading-diff.sh --core <a> <b>` compares two systems' logs on the lines a reading's verdict rests on (the actions, the delegate's questions and notices, the live-scroll pair, the selection and value states, a press's loop summary, the key calls, every press), with times, positions and the driver-timed moves taken out; `--side` lays a system's native log beside its slak log. Its last taking: 27 and 26 agree in every log but R4's; 27 and 15 in every log but those of R4, R8, R9, R12, R19 and R28, each in the table.

| | Difference from macOS 27 | System | Closed or named |
|---|---|---|---|
| R12 | **A segmented control's press stays with the segment it began on.** Pressed on the first segment, dragged to the third and released, the native control sent nothing and selected nothing; dragged on back to the first and released, it selected the first and sent. On 26 and 27 the press follows the pointer, and the segment under it at the release is selected (both sections, both times taken) | 15 | **Closed.** Slak follows the system it runs on: on 15 the pointer over another segment is off the press, as off the control, so nothing is drawn pressed there and a release there does nothing (`slak_segment_press_follows_pointer`, `slak_segment_press_over`, and a case in `tugslim/tests/test_slak_input.c`). Taken again on all three: native and slak agree section for section |
| R9, R19, R28 | Tab and Shift-Tab on the segmented control go from the control's `keyDown:` to the window's, which calls `selectNextKeyView:` or `selectPreviousKeyView:`, where on 26 and 27 the window moves the key view through no public method. Where the keyboard goes is the same on all three | 15 | **Named, kept.** Slak's keyboard arrives at the same stop on all three, by the same route on each; the window's own path is not a thing slak calls |
| R8 | Escape in the list went up to the window and `cancelOperation:` on 15 and was taken by the table on 26 and 27. Not a difference between systems: the Escape is the reading's last key, about 1.2 s after a Space that began a type-select, and **a table holding a type-select search takes Escape into it**, passing it up only once the search has lapsed. Which side of the edge a run lands on is the driver's timing; the first taking had 27 passing it up and 26 taking it | all | **Named, open**: a difference of slak's from native, not between systems. Slak passes Escape up as `cancelOperation:` whether a search is held or not. It belongs to the search's ending, with whether a click or a scroll key ends a search, and is read and closed there |
| R4 | The row a press during a glide lands on (rows 26 to 41, slak's 14) | all | **Not a difference**: where the glide stood at the press, which is the driver's timing, as in the second set |
| R31, R14 | **A row's press follows the pointer and scrolls the list.** Read for the first time, and alike on all three: each row a drag reaches is selected, the release acts on the row under the pointer, and a press held past the edge autoscrolls on the table's renewed 50 ms deadline | all | **Closed.** Slak's list loop waits until the next tick of the same deadline (`slak_list_next_tick`), renewed each turn, and each turn with the pointer outside what is seen calls `autoscroll:` with the last drag and sends that drag again when the clip moved; each drag selects the row at the pointer's height, clamped (`slak_list_row_at`), asking and telling as the press does, and the release acts on that row (`slak_press_retarget`). Cases in `tugslim/tests/test_slak_input.c` and `tugslim/tests/test_slak_surface.m`. Taken again on all three, with R10 and R27: the asks, is-changing, did-change and action agree in order; the row the held press reaches differs (62 to 64 native, 16 slak) because slak's rows are 28 pt and its pointer stood 10 pt past the clip where the table's stood 33 pt past rows of about 20, and each side moves by its overshoot a tick |
| [F04] | **Space's road through the window, with the real view as first responder**, read on 15 and 26 for the first time: Space alone in the list leaves its `keyDown:` for the window and comes back as `performClick:` with no action (R8), and with Keyboard navigation on the button's, the segmented control's and the switch's actions go out from inside the window's `performClick:` (R9). Slak agrees with native on all three, by the same calls | 15, 26 | Agrees |

Two things in the lab, not in AppKit or slak, made early takings unreadable, and each was found from the logs:

- **A posted key took the source's held Function flag.** The driver's key events are made from a source whose held flags sometimes carry the Function (Globe) flag, and a letter that carries it is a Globe shortcut: on 26 a `d` so posted started dictation (`startDictation:` from the menu) and never reached the list, and every later key of R29 read against a search that had not begun. The driver now posts a letter, Space, Tab, Return or Escape (any key below code 96) without an inherited Function flag, and the trace writes the flag as `#` among the modifiers, so a key's flags are read rather than guessed. Every reading with keys was taken again after the fix.
- **A window lost key in mid-reading on 26**, in one run, so a reading's later clicks went to no window (R10, R12, R13, R14 and R8 in that run). It did not come again in three more runs. The trace now writes, when a window resigns key, the windows on screen above it and the app's own key window (`state window above=… appKey=…`), so a loss names what took it.

A press's common-mode timer reads `ran` in one taking and `stalled` in the next on either side when the press is shorter than its period; the comparison leaves it out.

### The census of looks (2026-12-21)

Which states each native control draws differently from rest, read by R32 on macOS 15, 26 and 27. The reference takes, under `--looks`, a signature of what each control draws (its bitmap from `cacheDisplayInRect:toBitmapImageRep:`) once its window is key in the active app, and writes a `look` line whenever one changes, saying whether it is that rest look again. It reads after every event dispatched, after every event a tracking loop pulls, as an action is sent, and every 20 ms in every mode, so a look held inside a control's own loop or animated into is read. Rest is taken only once the window is key in the active app: taken at launch, before the driver brings the window forward, a selected segment's accent colour read as a change on 26 and 27.

| | Hover | Pressed | Pressed, dragged off | Pressed by key | Disabled |
|---|---|---|---|---|---|
| Button | rest | **differs**; dragged back on, differs again | rest; a release there sends nothing | **differs**, the same look as the pointer's press, for as long as the action is being sent, then rest | rest, hovered and pressed |
| Segment, unselected | rest | **differs** | rest, on 15 and on 26 and 27 alike | a look of its own before the selection settles, then the selected look | rest, hovered and pressed |
| Switch | rest | **differs**: on 15 one look, on 26 and 27 a run of frames as the knob stretches | on 15 rest; on 26 and 27 the knob goes on moving with the pointer | none: the action comes first and the look that follows is the new value's (on 26 and 27 animated), as R19 read | rest, hovered and pressed |
| Row | rest | the selected look, taken at the press; the release changes nothing, so a row has no pressed look apart from its selection | (R31) | — | rest, hovered and pressed |

Agreed on all three systems: **no native control draws a hover look**, every enabled control but the row draws a pressed look while the press is over it, the button and the segment pressed and dragged off draw rest, and a disabled control draws rest whatever is done to it. So the button, the segment and the switch each want a pressed look of slak's own, the switch's and the segment's from tokens slim does not yet carry [F07]; slak's hover looks on the segment and the switch are its own, and native has none to match.

One fact the census found that is a behaviour, not a look: **a switch pressed and dragged off to its right, and released there, turns on and sends its action** on all three systems, as its knob was dragged past its middle. Whether slak's switch does the same is a difference for the search to read and close.

Slak now draws each: a switch under a press draws its track in the pressed tokens (`-active`, on and off), and a segment under a press draws the pressed ink on the pressed wash, following the pointer on 26 and 27 and letting go of it off its own segment on 15, as R12 reads the press; dragged off the control, it draws rest. A disabled control draws no press. The button already drew one. A segment pressed by key is left to the search: native shows a look of its own before the selection settles, and slak goes straight to the selected look.

### The search's first pass (2026-12-21)

R33 read on macOS 15, 26 and 27, native beside slak. What native does, and where slak now stands:

- **A switch released off it** takes the side of the track's middle the pointer is on, the middle counting as on, and sends its action only when that changes its value. Slak does the same (`slak_switch_released_off`); the two windows now send the same actions after the same six presses.
- **Page Down and Page Up** page whatever modifier is held (the table hands them to the window's `pageDown:`); slak paged only under Option and now pages under any. Shift-End and Shift-Home change nothing on either side; Command-Up and Command-Down move the selection on both.
- **Left and Right in a list** go up to the window as the key, which sends plain `moveLeft:` and `moveRight:` whatever is held; slak sent the modified selectors and now passes the key up.
- **A segmented control's arrows** move its mark under Shift, Option and Command, wrapping, as plain ones do; slak now takes them (`slak_control_key`). Shift-Space and Option-Space do nothing on either side, on the segmented control and on the switch.
- **A segment pressed by key** shows a look of its own while `performClick:` runs, about a tenth of a second, then the selected look; slak shows its pressed look on the key's segment for that tenth, and draws a selected segment under a press in the `toggle-primary-*-active` tokens.
- **What ends a search**: a click and a scroll do, Page Down does not, on both sides. Escape on a list holding a search is taken by the table and ends the search; slak passed it up as `cancelOperation:` and now takes it the same way (`slakViewEndsSearch:`).
- **A press during a glide** selects the row under the pointer, sends the action, and the glide ends just after the release, on both sides; a Tab during a glide moves the keyboard and the glide runs on. The rows differ only because the two pages' rows are of different heights. The driver now times a step into a glide by the clock and posts no moves for a pointer already in place: counted in ticks, with ten moves before the press, a step meant for 250 ms landed after the glide had ended in a guest.
- **⌘Tab away during a held key**: both sides take the key down, resign active, and then get the key up after deactivation. The driver posts no auto-repeat, so a repeat across deactivation is not read; the system's repeat stops with the key's owner and the read agrees as far as it goes.
- **A window opening on the view**: the reference's window makes the table its key view at opening, so the first Tab goes on from the table. Slak's view took the keyboard with no part, so its first Tab only reached the first stop; a view the window opens on (its initial first responder, with no key and no click) now gives the keyboard to its first stop, unmarked.

Not read in this pass: what the first pass could not reach is the second pass's list, below.

### The search's second pass (2026-12-21)

R34 reads what the first pass could not reach, with the options each needed: `SLIM_READING_ROWS` sets the row count in the reference and on the gallery's scroll page, `SLIM_READING_REFUSE` names a letter both delegates refuse, `SLIM_READING_ACCENTED` titles row 4 "é row 4" on both sides, and the driver's `env` directive launches both windows with them. Its `navigation on|off` step writes `AppleKeyboardUIMode` and posts the notification AppKit listens for, so the setting changes with the windows up. Taken on 15, 26 and 27; the logs are kept under `build/keep/<os>/readings/R34-*`.

- **An empty list.** The table passes every key up to the window and never asks its delegate about a letter; slak asked, and took the arrows, Home, End and the page keys itself. Closed: an empty list takes no key but its activation, and asks nothing. A click in the space below the table's rows makes it the first responder and sends its action with `clickedRow` -1; slak's list ended at its last row, so the click landed on no part. Closed: the scroll page's list fills its clip view and owns the space below its rows (`ownsSpaceBelow`), and a press there takes the keyboard and sends the action with row -1. The first take of the fix sent nothing in the real window, though the unit tests passed: the empty list's caret box divided its height by a row count of zero, Core Animation refused the NaN frame, and the exception ended `mouseDown:` before the release was seen. An empty list's row box is now its own box, and `SlakViewTrace` logs any exception `mouseDown:` throws, with its stack, so the next one is read in one take.
- **A list of one row.** Agreed: a letter matching no row goes up on both sides. The table hands Page Down to the window where slak pages itself; with one row both leave the selection where it was, so nothing a user sees differs.
- **A refused letter.** Agreed: a letter the delegate refuses goes up, and the search already held survives it, so the next letter extends it. On 15 the driver's gap from `b` to `c` reached slak at 1.27 s, where every other window had about 1.19 s, and slak's search had lapsed by then: the lapse edge R29 places between 1 s and 1.5 s on both sides, met by the driver's timing, not a difference.
- **Diacritics and a dead key.** The table's type-select ignores diacritics: `e` selects "é row 4". A dead key (⌥E) arrives with no characters, and the table searches by its unmodified letter. Closed: slak's matcher is diacritic-insensitive and a dead key searches by `charactersIgnoringModifiers`. A posted key never composes é, so typing é itself cannot be read here.
- **Keyboard navigation switched with the window up.** Agreed, given each window's stop order: switched off, Tab goes to the list and Space does nothing; switched back on, Tab leaves the list for the next stop.
- **The order of redraws against delegate calls.** Not readable: a table logs no draw of its rows, so there is no native order to compare.

The second pass found nothing outside its list, so the search ends here: every difference it read is closed or named above with its reason.

### The fourth set: the search (2026-12-21)

The readings of `briefs/slak-parity-search-brief.md`'s arc, each new, taken in the lab on macOS 15, 26 and 27 at once, native beside slak: R31 and R32 read for the first time, then R33 and R34, the search's two passes over the ground `briefs/slak-events-brief.md` [F39] and the parity brief's [B09] listed as not searched. `tugslim/scripts/reading-diff.sh --core` compares each system's logs with 27's.

| | What it read | Systems | Native beside slak |
|---|---|---|---|
| R31 | A row's press dragged across rows and held past the list's edge | 15, 26, 27 alike | **Closed**: the list's loop follows the pointer, renews the table's 50 ms deadline and autoscrolls by the overshoot (*On three systems*) |
| R32 | Which states each native control draws differently from rest | 15 differs on the switch and the segment's press, as read | **Closed**: slak draws a pressed look on the switch and the segment, follows the system's segment press, and draws no hover look native lacks (*The census of looks*) |
| R33 | The switch released off it; list, segmented-control and switch keys under modifiers; what ends a search; a press and a Tab during a glide; ⌘Tab during a held key; a window opening on the view | 15, 26, 27 alike | **Closed** where slak differed: the switch's off-track release, the page keys, Left and Right, the segmented control's arrows, Escape in a search, the key-press look of a segment, the first stop at opening. The rest agreed (*The search's first pass*) |
| R34 | An empty list; one row; a refused letter; diacritics and a dead key; Keyboard navigation switched with the window up | 15, 26, 27 alike, but for R34-refuse on 15, the driver's timing | **Closed** where slak differed: an empty list's keys, its delegate and the click below its rows, diacritic-insensitive type-select and the dead key. The rest agreed (*The search's second pass*) |

**Named, kept, each with its reason**: the order of redraws against delegate calls, which a table does not log; typing é itself, which posted keys never compose; a key repeat across deactivation, which the driver cannot post; the rows a glide or a held press reaches, which follow the pages' row heights and the driver's timing; and the 15-only route of Tab through `selectNextKeyView:`, which reaches the same stop.

`just test-slim` at the fourth set's end: 138 of 138 passed on each of 15, 26 and 27, from 124 at the third set's end, under `-Wall -Wextra -Werror`.

## Lists that change (2026-12-21)

**The question.** What does `NSTableView` do when its host tells it rows were inserted, removed, moved or reloaded, singly and inside `beginUpdates` and `endUpdates`? Which rows keep a view, when are the data source and the delegate asked, what happens to the selection, the keyboard's cursor, a held type-select search, a press in flight and the scroll position, and how does each change animate? `briefs/slak-list-changes-brief.md` takes each of slak's answers from these readings.

**How it was taken.** R35, R36 and R37, taken by `just slim-reading` in the lab on macOS 15, 26 and 27, native alone: slak's list gains the same steps when it gains the verbs. Under `SLIM_READING_CHANGES` the reference holds its rows as a model of titles and adds a Rows menu, whose items change the model and then tell the table with its own verbs, and an Effect menu, which chooses the animation options (`tugslim/reference/Changes.m`). The driver picks the items with `menu`; an item named "in 1.5 s" is made by a timer in the common modes, so it lands inside a press's tracking loop or between a type-select search's keys. Each change writes its begin and end, the selection after, the first rows' titles as the table shows them beside the model's, and the rows with views beside the rows in view. Every count and cell the data source is asked for is a line, every row view added and removed, and under `SLIM_READING_HEIGHTS` every height asked. Each row view has a serial number, so a line says whether a view was kept or made. For a second after each change every row view under the table, including one being animated out, is placed by its presentation layers up to the table's, and every Core Animation animation on it, inside it and between it and the table is written once with its key path, duration, timing curve and values.

**On three systems.** Every section agrees on 15, 26 and 27 on the changes, the selection, the delegate's questions and notices, the data source's asks, the actions and the titles shown; R37's animations agree in every key path, duration and curve. The windows R35-search and R35-press were first taken with the change landing on type-select's lapse edge and before a press; both were taken again with the change timed inside them, and the record below is the second take.

| | Gesture | What it showed |
|---|---|---|
| R35-verbs | With row 3 selected: insert at 2, remove 2, move 5 to 1 and back, remove 2 and 3, reload 3, reload the selected row, reload all, note the count | Insert asks the data source for the new row's cell alone and adds one row view, reusing the view it drops from below the visible rows about 0.25 s later. Remove drops the removed row's view (`didRemoveRowView` with row -1) and brings the next row into view. A move asks nothing and keeps the same view. Reloading a row asks its cell again and keeps its row view. Reload all drops every row view, asks the count once, and makes every visible row's view new, reusing none. Noting the count asks the count once and touches no view. **Insert, remove and move never ask the count.** The selection follows its row through each with no question and no notice: 3 to 4 on the insert, back on the remove, 3 to 4 and back on the moves. Removing rows 2 and 3 with row 3 selected leaves nothing selected and posts did-change at once, with no should-change and no is-changing |
| R35-pairs | With row 3 selected, inside one pair: remove 2 then insert 0; insert 0 then remove 2; remove 4 with insert 1 in a nested pair; remove 0 then move 5 to 2 | **The verbs inside a pair are taken one after another, each against the rows as the verbs before it left them.** Insert 0 then remove 2 removed the row the insert had pushed to 2, not row 2 of before the pair; remove 0 then move 5 to 2 moved the row standing at 5 after the remove. The header's sentence on `beginUpdates` says the opposite ("the prior state before -beginUpdates is the starting point assumed for all deletion and move calls"); its sentences on the insert and the remove say "changes are processed incrementally", and those are what the table does. Nested pairs nest with no difference. The selection follows as for single verbs |
| R35-selection | Click row 4, then: remove it; insert a row at it; move it to 0; move row 0 to it; remove it inside a pair; Down or Up after each | A removed selected row leaves nothing selected, with did-change and no other question or notice: at once outside a pair, after the outermost `endUpdates` inside one (the selection already reads none while the pair is open). **The table keeps no cursor apart from the selection**: Down after the removal selected row 0, as Down with nothing selected always does. After an insert and the moves the selection followed its row and Down or Up went on from where it now stood |
| R35-search | Type-select `d` and Space; a row inserted at 0 lands; `r`. Then the same with the selected row removed | **A held search survives a change.** After the insert `r` extended the search to `d r` and the selection stayed on `d row 3`, now at row 4. After its row was removed, `r` extended it to `d r` and the search went on from the removed row's place, selecting `d row 55` rather than `d row 3` above it |
| R35-press | Press row 5 and hold while row 2 is removed, while a row is inserted at 0, while the pressed row is removed; release | The change moves the selection with its row and says nothing; at the tracking loop's next tick, about 50 ms later, the table posts is-changing with the moved selection. It does not select the row now under the still pointer. At the release it posts did-change and sends the action with `clickedRow` the index under the pointer, 5, and the selection the moved row, 4 or 6. A pressed row removed under the press: did-change with nothing selected at once, is-changing with none at the next tick, did-change with none at the release, and the action with `clickedRow` 5 |
| R35-scroll | Scrolled 368 points down: a row inserted at 0, row 2 removed, everything reloaded | **The clip view does not move.** No bounds change follows any of the three: the scroll position holds in points, so a row inserted above what is seen pushes what is seen down a row, and a removal above pulls it up |
| R36-kept | The rows with views at rest, after two slow scrolls and after a flick, every view added and removed on the way | **The table keeps a view only for the rows in view.** At rest 22 views for rows 0 to 21, all of them in view; after each scroll 23, the rows in view and the one that has just left. As a row leaves, its view is removed and handed at once to the row arriving at the other edge (`didRemoveRowView` and `didAddRowView` with the same view, a few tenths of a millisecond apart), so nothing is made ahead of being seen |
| R36-heights | With a delegate that answers `tableView:heightOfRow:`: reload a row, reload all, note the count, note row 3's height changed, insert, remove, move, scroll | Every row's height is asked once as the table first loads, and again after reload all, after it has returned. Reloading a row asks none. **Noting the count asks only the new rows' heights**, 60 to 62, where the header says the cached heights are thrown away. Noting a height asks that row's alone, an insert the new row's, a move the moved row's at its new index, a remove none and a scroll none |
| R37-effects | With row 3 selected, insert at 2 and remove 2 under each option; the two moves, a pair and the selected row removed under fade | See *The animations* below |

**The animations.** Read from Core Animation's own animations on the row views and the views around them, so the numbers are exact and none rests on sampling a guest's display, though the samples agree. `NSAnimationContext`'s duration read 0.25 s inside every change, and no animation used it.

- **Every animated insert and remove runs 0.2 s on the ease-out curve, control points (0, 0) and (0.58, 1)**, the same on 15, 26 and 27. **A move runs 0.4 s on the same curve.**
- **The rows that make room or close up** move by their layer's position from where they stood to their new place, on the same 0.2 s, under every option but none.
- **None**: nothing animates. The rows jump to their places.
- **Fade**: an inserted row's opacity runs from 0 to 1, a removed row's from 1 to 0, in its place.
- **Gap**: an inserted row is hidden, opacity 0, while its neighbours open the space, and shown at once when they have; a removed row disappears at once and its neighbours close the space.
- **Slide up and slide down**: the row is put in a clip view (`NSTableRowsClipView`) at its place whose bounds' height runs from 0 to the row's height on an insert and from the row's to 0 on a remove, so the row is wiped in or out within its own place. **Slide up and slide down are the same wipe**, read again as slak's slides were built, alike on 15, 26 and 27: the clip's bounds animate from (0, 0, width, 0) on an insert and from (0, 0, width, 24) on a remove, their origin never moving, and the row's seen place stays at its row throughout, so the row is pinned to the clip's top and shows, or goes, from its top edge down under either option.
- **Slide left and slide right**: the row's layer position runs from one row's width off to the left (left) or right (right) to its place on an insert, and from its place to that width off on a remove.
- **A removed row's view** is reported removed (`didRemoveRowView`) when its animation ends, 0.2 s after the change, and at once under none.

**Highlighting through a change.** The selected row's view carries its highlight. Pushed by an insert or a remove, or moved, it moves with its view on the same animation, and draws its selection once, at its new row, as the change is made. **A selected row removed with an animation fades out still drawn selected**, its view never told it is deselected, while the selection already reads none; removed under none, its view is deselected as it is removed. The table draws no hover and no pressed look of its own (R32), so a pressed or hovered row through a change is the selection's case: the press's row is the selection, and it follows its row as above.

**Slak's motion.** Slak's list takes the same options under the same values (`SlakRowAnimation`), on the same timings and curve: the rows that make room or close up move by their layers' positions from where they are shown, fade runs a row's opacity, gap holds an arriving row at opacity 0 for the motion and hides a leaving one at once, letting it go as the motion ends, slide left and right run its position one row's width off that side, and slide up and down wipe it through a mask pinned to its top whose height runs between 0 and the row's. A leaving row keeps the bitmap it was last drawn with, a selected row still selected, and is dropped and told removed (-1) as its motion ends; a row an animated change pushes out of what is seen keeps its layer through the motion and is let go as it ends; a row it brings into what is seen comes with its nearest neighbour's displacement; and the keyboard's caret moves with its row on the row's motion. A move animates always, over 0.4 s.

`just test-slim` after the reference gained the changes: 138 of 138 passed on each of 15, 26 and 27, the reference's self-driven pass among them; with `SLIM_READING_CHANGES` unset the reference is the one every earlier reading read.

### Slak beside the table (2026-12-21)

**How it was taken.** The gallery's scroll page gained the reference's change steps: under `SLIM_READING_CHANGES` it holds its rows as the same model of titles and adds the same Rows and Effect menus, item for item, each changing the model and then telling slak's list with the verb of the same name, and it writes the lines the reference writes, in the same order (`tugslim/gallery/scroll_changes.m`). R35, R36 and R37 were then taken with both sides, `sides native slak`, on 15, 26 and 27. The two logs of a section are not read by eye: `tugslim/tools/transcript.ts` turns each into one list of facts in a vocabulary the two sides share (a change's begin and end, the selection, each count asked, each row made and let go, each question and notice of the delegate's, each action, the census, the model's echo, and for each change the set of what animates, for how long and on what curve), and `just slim-compare R35 R36 R37` sets each system's two lists side by side. The gallery's rows are taller than the table's, so that comparison leaves out what depends on how many rows fit: the census, the heights asked, and the rows made and let go below the first three. Three facts are written by a clock and are compared in their own order, after the rest, because AppKit's own side places them differently from system to system: the census and the model's echo, a second after a change, and the row an insert pushed out of sight, let go 0.25 s after it.

**The agreement.** Every section agrees on every system, fact for fact:

| Section | 15 | 26 | 27 |
|---|---|---|---|
| R35-verbs | agrees | agrees | agrees |
| R35-pairs | agrees | agrees | agrees |
| R35-selection | agrees | agrees | agrees |
| R35-search | agrees | agrees | agrees |
| R35-press | agrees | agrees | agrees |
| R35-scroll | agrees | agrees | agrees |
| R36-kept | agrees | agrees | agrees |
| R36-heights | agrees | agrees | agrees |
| R37-effects | agrees | agrees | agrees |

No difference is left standing. R35 and R37 were taken before the last of the fixes below, the motion under a noted height, which neither of them exercises; R36 was taken after it. `just test-slim` after all of them: every test passed on each of 15, 26 and 27.

**What the first takes showed, and what slak now does.** Each was a disagreement in one of these sections, alike on all three systems, and each was fixed in slak:

- **A view only for the rows in view.** Slak kept layers a screen past what is seen; the table keeps none (R36-kept). A list's margin is now nothing unless its host gives one.
- **A held search goes on from its last match.** The table extends a held type-select search from the row it last matched, by index, wherever a change has since carried that row; slak went on from the selection. Slak keeps the index of the last match, and a selection made any other way lets it go.
- **A pair places its rows once.** Inside `beginUpdates` and `endUpdates` the table follows each verb at once in its count and its selection and lays its rows out at the outermost close, so a remove and an insert in one pair let go one row and make one, and nothing at the view's edge comes and goes between them. Slak placed after each verb; it now places at the close, with every verb's motion.
- **A full reload lets every row go first.** The table tells each row view removed at the row it had, from the top, then asks the count, returns, and makes the new views at the next layout. Slak asked the count first, told the old rows at -1 in no order, and made the new ones before it returned. It now does each in the table's order.
- **Rows are told from the top.** Whenever several rows are let go at once slak tells them in row order, as the table does.
- **A plain insert holds the row it pushes out.** Under none nothing animates, and the table still keeps the view of the row pushed out of sight for about 0.25 s after the change. Slak let it go inside the verb; a change under none is now a motion of no duration, which animates nothing and lets its held rows go 0.25 s on, and a layout or a scroll in between leaves them be.
- **A row removed under gap is told as the gap closes.** It goes from sight at once on both sides; the table tells its view removed 0.2 s later, and slak told it at once. Slak now hides it and lets it go as the motion ends.
- **A noted height moves the rows below.** `noteHeightOfRowsWithIndexesChanged:` slides the rows below the changed one to their places over 0.2 s on the table's curve. Slak jumped them; it now moves them the same way.
- **The gallery, not slak.** The page's height delegate answered 0 for every row as the list first loaded, before the list had a height of its own, so under `SLIM_READING_HEIGHTS` slak made no rows until the first reload. It answers -1, the list's own height.

**The pre-check that made this quick.** A lab take of the three readings is over ten minutes, and the first of these fixes were each checked by one. What replaced that loop is `just slim-replay [sections]`, which runs on this Mac in seconds and is the one slim check that does: `tugslim-tests --replay` makes a section's steps against the gallery's scroll page in no window, posting no input and taking no pointer, with its rows tiled at the table's 24 points in the table's 520-point clip, on a clock of its own that gives each step the driver's cost, fires a change named "in 1.5 s" as the clock passes it and ticks a held press through its waits (`tugslim/tests/slak_replay.m`). What slak wrote is set beside AppKit's side of the section, frozen from a lab take's three systems at `tugslim/readings/<section>.expected` by `bun tugslim/tools/transcript.ts freeze`, which refuses a section whose systems disagree. Because the rows are the table's size the comparison is strict: every row made and let go, and the census. It is a pre-check and never a verdict: it says nothing of 15 or 26, it runs no Core Animation, and a section that scrolls (R35-scroll, R36-kept, R36-heights) is the lab's alone. With slak as it now stands it agrees on all six sections it replays. The order of work is: change slak, replay until it agrees, then take the readings once in the lab and compare.

## A text field (2026-12-21)

**The question.** What does a native text field do when it is clicked, tabbed into, typed in, left, disabled, removed or given more than it can show? `briefs/slak-text-field-brief.md` [B05] gives a field's behaviour to AppKit, so slak's field takes each of its answers from these readings.

**How it was taken.** R38 to R41, by `just slim-reading` in the lab on macOS 15, 26 and 27, first native alone, and again with slak beside it (below). Under `SLIM_READING_FIELDS` the reference's table is shorter and five fields stand above it, in the key-view loop between the table and the button (`tugslim/reference/Fields.m`): `first` ("alpha beta gamma") and `second`, `long` with more text than it can show, `empty` with a placeholder, and `locked`, read-only. Each is an `NSTextField` as `+textFieldWithString:` makes it, edited by the window's own field editor, neither changed. A field logs its calls, its delegate what it is told, and a sampler the field being edited with its text, selection, marked text, scroll and undo each time one changes. A Fields menu does to `first` what an owner might. What a field draws is written when the menu's Look item asks: the columns its ink spans and a signature, set against the first look.

**On three systems.** Every section agrees on 15, 26 and 27 in the calls, the delegate's questions and notices, the movements, the text and what ends an edit. Two things differ. The text starts 2 points in from the clip view's edge on 15 and 4 on 26 and 27, so a click aimed at a boundary between two letters can fall one letter apart; and hiding an edited field on 15 and 26 logs one more `makeFirstResponder: nil` than on 27, with the same end.

| | Gesture | What it showed |
|---|---|---|
| R38-click | From the list: click, click again, double-click, triple-click; click the next field; click past the text | **The first click puts the caret where it lands** and selects nothing; the field becomes first responder, `selectText:` hands the keyboard to the editor, and only then is `mouseDown:` entered. A second click moves the caret, a double click selects the word, a triple click everything, each also as an arrival. A click past the text puts the caret at its end. A click in another field ends the first edit before the second begins |
| R38-drag | From the list, press and drag along the text; press past the end and drag back | The arriving press selects by character as it is dragged, either way |
| R38-tab | Tab in, on, Shift-Tab back, type, Tab; `selectText:` from the list and while edited | **Tab, Shift-Tab and `selectText:` select everything on arrival.** `selectText:` on a field being edited ends that edit, action and all, and begins another |
| R38-locked | The read-only field: click, double-click; type; Right, Escape, Tab; drag along it; Command-A, Return; click a row | **It is edited in every way but one.** A click puts an insertion point in it, a double click selects a word, a drag selects, Command-A selects all, and a letter typed changes nothing. Its keys are offered to its delegate, Return ends the edit and begins it again, Tab goes on to the next stop, and each end is told and sends the action. Nothing asks or tells should-begin or did-begin, since the text never changes |
| R39-keys | Untouched: arrows, Home, End, Page Down, with modifiers; Return twice; Escape twice | Right from a whole selection goes to its end. **Up goes to the start and Down to the end; no arrow leaves the field or ends the edit.** Home, End and Page Down are offered to the delegate as `scrollToBeginningOfDocument:`, `scrollToEndOfDocument:` and `scrollPageDown:` and move nothing. **Return ends the edit with movement return, sends the action, and begins again with everything selected**, the keyboard still in the field. **Escape does nothing**: the delegate is offered `cancelOperation:` and then `cancel:`, and refusing both leaves the text, the selection and the edit as they were |
| R39-typed, R39-backtab | Type, then Return, Escape, Tab, Shift-Tab | Escape after typing does nothing either: the typed text stays. Tab and Shift-Tab end the edit with movements tab and backtab and go to the next and previous stop, whether the field holds a selection or a caret, typed in or not |
| R39-order, -kbd | Tab round the window with Keyboard navigation off, and on | **A field is a stop either way.** Off, the loop is the table and the four editable fields; on, the button, the segments and the switch join it. The read-only field is no stop in either |
| R40-click | Type, then click the background, the button, a segment, a row | **A click that takes no keyboard ends nothing**: after the background, the button (which sends its action) and the segment, typing goes on in the field. A click on a row ends the edit, movement other |
| R40-window | Type, then another app and back; another window of the app and back; minimize and restore | **The window losing key ends nothing.** The text, the caret and the edit are there on return and typing goes on |
| R40-disable | The owner disables the field | **The edit is dropped**: `abortEditing`, the text back to what it was, no should-end, no did-end, no action. The keyboard is the window's, and the next Tab goes to the window's first stop |
| R40-hide, R40-remove | The owner hides or removes the field | **The edit is kept**: should-end, did-end with movement other, the typed text in the field, the action sent. The keyboard is the window's, as above |
| R40-set | The owner sets the string while it is edited | The editor shows the new string with the caret at its end, and the edit goes on. No did-change |
| R40-refuse | Should-end answered NO; click a row, Tab, Return, click another field | Each asks once and does nothing: the editor keeps the keyboard, the selection and the text, no did-end and no action, and the row clicked is not selected |
| R41-undo | Type two letters, move, type one; undo and redo; end the edit, undo | Letters typed together undo together, and a move of the caret starts a new group. Undo puts the caret back where the group began. **Undo does not outlive the edit**: ending it, by a click or by Return, leaves nothing to undo, so a later Command-Z changes nothing in this field or the next |
| R41-long | A long line at rest, scrolled to its end, ended, dragged past its edge, tabbed into | At rest the line shows from its start, cut at the field's edge with no ellipsis. While edited it scrolls to keep the caret in view, and **after the edit it shows from its start again**. A press held past the right edge selects on and scrolls, about 42 points each 0.1 s, to the line's end. Tab into it selects everything and does not scroll |
| R41-paste | Paste "one", "two", "three⇥four" on lines of their own | **The breaks and the tab are kept** in the text and in the field's value, exactly as pasted. The field shows the first line alone |
| R41-compose | In the empty field: Option-E, E; undo; Option-E and click away | **The placeholder shows while the field is empty, edited or not, and goes as soon as there is composed text.** Composing sends did-begin and no did-change; the finished letter sends did-change. Leaving mid-composition keeps the composed text as typed |
| R41-hold | In the empty field: O held down 1.5 s with no repeats, then 1; E held 1.5 s with its repeats, then 1 | **A held letter's first repeat opens the accent popup**, and the 1 picks its first accent: "è" in place of "e". A key held with no repeats opens nothing, and the 1 is typed. A repeat typed past the input method (`insertText:` from `keyDown:`) opens no popup and the letter repeats, on all three systems, as it does with `ApplePressAndHoldEnabled` registered NO for the whole app; those two were read once with the reference changed for it, and are not in the section |
| R41-cursor | The pointer across the field's edges, at rest and edited | The I-beam shows from about 3 points inside the field's edges, the same at rest and edited, and over the read-only field. Outside that, and on the bezel, the arrow |
| R41-menu | Right-click at rest, right-click and Control-click while edited | A right-click at rest begins an edit with everything selected, and then the menu opens. While edited the menu opens and the edit stands |
| R41-menu-pick | The menu by a right-click, then Cut; again, then Paste; by Control-Return, then Escape; by a right-click in the read-only field | Cut and Paste act on the edit as their chords do, telling did-change once each, after the menu has gone. Control-Return opens the same menu, and Escape leaves the edit as it was. In the read-only field a right-click begins an edit with everything selected |
| R41-menu-refused | The same, `textView:menu:forEvent:atIndex:` answering nil | **No menu opens, on any of the three systems.** The right-click at rest still begins the edit; the refused Control-click goes on as an ordinary click and moves the caret |

**The editing moments, in order.** Arriving sends the delegate nothing. The first change to the text asks `control:textShouldBeginEditing:` and tells did-begin and then did-change; each change after tells did-change. An end asks should-end only when the text was changed, and tells did-end at every end but a disabled field's. The action follows did-end, since a field made this way has `sendsActionOnEndEditing` set. For Return, Tab and Shift-Tab the key is first offered to `control:textView:doCommandBySelector:`, and the editor gives the keyboard to the window before did-end; for an end by the keyboard going elsewhere, did-end comes while the editor is still first responder.

**Two things the driver got wrong first.** Its keys carried a stray numeric-pad flag, under which Shift-Tab matched no key binding and typed a tab into the field; no keyboard sends that, and the driver now takes it off. And a lab guest's own Keyboard navigation is on, so a section that wants it off switches it off itself (`navigation off`). The rows above are the takes after both.

`just test-slim` with the reference's fields built in: 160 of 160 on each of 15, 26 and 27. With `SLIM_READING_FIELDS` unset the reference is the window every earlier reading read.

### Slak beside the native field (2026-12-21)

**How it was taken.** The gallery gained a page of live fields (`--backend slak --page fields`, `tugslim/gallery/fields.m`): a form, a scrolling list whose rows a double click renames, and a field with each of the system's text features on a switch. Under `SLIM_READING_FIELDS` it leaves the features out, stands its form and its list where the reference has its own, under the same names and in the same key-view loop, adds the same Fields menu, and writes the same lines. R38 to R41 were then taken with both sides on 15, 26 and 27, and `just slim-compare R38 R39 R40 R41` set each system's two logs side by side: `tugslim/tools/transcript.ts` reads a field's log a step at a time, a press, a key or a menu item with what the delegate was asked and told and the owner sent in it, in order, and then the field being edited, its text, its selection, its marked text, whether its line is scrolled, what holds the keyboard, whether there is anything to undo, and every field's value.

The two sides are set in different type, and the native text starts 2 points further left on 15, so the first aims fell one letter apart between systems and between sides. Each is now at a place beside the same letter in all of them, and the comparison is of the very letter a click lands by. Two things are not compared as numbers: how far a line is scrolled, and the columns a field's ink spans, which are the type's; a look says whether there is nothing, a letter or a line of text, and whether a field at rest shows what it first did. The cursor is compared by the shapes that held 150 ms, since the pointer crosses other fields on its way.

**The agreement.** Fact for fact, on every system:

| Section | 15 | 26 | 27 |
|---|---|---|---|
| R38-click | agrees | agrees | agrees |
| R38-drag | agrees | agrees | agrees |
| R38-tab | agrees | agrees | agrees |
| R38-locked | agrees | agrees | agrees |
| R39-keys | agrees | agrees | agrees |
| R39-typed | agrees | agrees | agrees |
| R39-backtab | agrees | agrees | agrees |
| R39-order, -kbd | agrees | agrees | agrees |
| R40-click | agrees | agrees | agrees |
| R40-window | agrees | agrees | agrees |
| R40-disable | agrees | agrees | agrees |
| R40-set | agrees | agrees | agrees |
| R40-refuse | agrees | agrees | agrees |
| R41-undo | agrees | agrees | agrees |
| R41-long | agrees | agrees | agrees |
| R41-paste | agrees | agrees | agrees |
| R41-compose | one difference, kept | one difference, kept | one difference, kept |
| R41-hold | agrees | agrees | agrees |
| R41-cursor | agrees | one difference, kept | one difference, kept |
| R41-menu | agrees | agrees | agrees |
| R41-menu-pick | agrees | agrees | agrees |

**What the first take showed, and what slak now does.**

- **A Tab pressed went back to the first field.** Slak's own tests walked the fields with the command a Tab becomes, and passed. In a window the Tab's key-down is the current event and the window goes on saying which way the keyboard is moving while the editor lets go, so the slak view, handed the keyboard back by its own editor, took itself as tabbed into and began at its first stop, or for Shift-Tab its last. The view now takes the keyboard back from its editor as itself (`takeKeyboardBack`), and a test presses the key.
- **A read-only field could not be selected.** What a native one does had not been read. Slak's now does what R38-locked shows.
- **A selection could not be read in a window that is not key**, under a dark theme on a Mac in light mode. No reading showed it; the page drawn off screen did. AppKit paints its own grey there, by the view's appearance, and leaves the ink as given, so the editor now takes the appearance its theme's ink asks for.

**Differences kept, each with its reason.**

- **R41-compose: leaving in the middle of a composition.** The native field tells did-end first, and only then commits the composed text, so the delegate hears should-begin, did-begin, did-change and should-end of an edit it has already been told is over, with no second did-end. Slak commits the text, asks should-end, tells did-end and sends the action. The text kept is the same. An owner that saves or closes at did-end, as a rename's does, would be told of a change to a field it has put away.
- **R41-cursor: an arrow on arrival, on 26 and 27.** As a click begins a native edit there the I-beam turns to the arrow under a pointer that has not moved, and is the I-beam again at the next move; on 15 it stays the I-beam. Slak's stays the I-beam on all three. On both sides the I-beam covers the same rect, at rest and edited, so the arrow says nothing true about where the pointer is.
- **R41-menu-refused is AppKit's alone.** When it was first taken slak's field had no menu, and was compared with a native field that refuses its own. It has had one since `briefs/slak-menus-brief.md` [B10], so R41-menu and R41-menu-pick set the two menus side by side instead, in the take under *Menus* below.
- **R41-hold: the accent popup is the field's to ask for.** Every text feature is off until a field asks ([B10]), so the page turns the popup on for the field the reading holds a key in. With it off the letter repeats.
- **R40-hide and R40-remove are AppKit's alone.** A part of a slak surface is neither hidden nor taken out. What does go from under an edit is the row a rename stands in, and that keeps the text and tells did-end as R40-remove does, with the keyboard the list's and not the window's, since the list it was in is still there (`tugslim/tests/test_slak_field_delegate.m`).
- **A field under the pointer shows its hover**, as `TugInput` does and a native field does not, so R41-long takes the pointer off the fields before its last look.

The readings are of more than one take. R38, R40 and R41 are from the last, with `just slim-oracle` beside them: every state of every primitive passed on each system, on both backends and in both themes. R39 is from the take before it, and only the shade of a selection in a window that is not key, and the page's layout, changed in slak since. `just test-slim` after all of it: 203 of 203 on each of 15, 26 and 27.

## Menus (2026-12-22)

**The question.** What does a native menu do from the press that opens it to the action it sends? `briefs/slak-menus-brief.md` [B02] asks it before slak's menus are built, since their behaviour is to be AppKit's. AppKit was read first, alone, and the table below is what it did. Slak's menus were built from that table and then read beside it (*Slak beside AppKit*, at the end of this section).

**How they were taken.** R42 to R48, on macOS 15.7.7, 26.6.2 and 27.0 in the lab. Under `SLIM_READING_MENUS` the reference (`tugslim/reference/Menus.m`) has a context menu on its table with an item of every kind, a popup button with its third item checked, a pull-down button, and two menus of 80 items, a context menu on the hover view and a popup's. While a menu is open the log takes its delegate's calls, the events its loop takes from the queue, the highlighted item, and, from a thread of its own, each menu window's frame and opacity as the window server has them. Under `SLIM_READING_MENU_LOOKS` that thread also takes a signature of what each window shows, and under `SLIM_READING_MENU_MOVES` the pointer's moves are written too.

**Aiming inside an open menu.** `NSMenu` publishes no frame for an item, but accessibility does, and it answers while the menu is tracked. The driver finds the menu's window in the window server's list, asks the app what stands at points down it (`AXUIElementCopyElementAtPosition`), and reads the frame of the item with the title a step names: `move item:Delete`. An item with a subtitle is named by the two together. In the process, an open item's `accessibilityFrame` gives the same rect.

| | Gesture | What it showed, on all three systems unless it says |
|---|---|---|
| R42 | **The press.** Right-click, Control-click, a press on a popup and a pull-down; a press held, dragged and released | The menu opens at the press, in one step, with no fade. A press released **in place** leaves the menu open when it was held less than the double-click interval (0.5 s: 512 ms left it open, 543 ms did not) and closes it when held longer. On a popup, whose item is under the pointer, the longer hold picks that item. A press **dragged onto an item** and released picks it however short it was (175 ms). Released off the menu, it closes and nothing is sent. A click on a disabled item, a separator, a label or a submenu's parent does nothing and the menu stays. A Control-click asks `menuForEvent:` with the left press, and the release and the flags change after it do nothing |
| R43 | **The highlight.** On opening, over each kind of item, off the menu, by the keyboard | A context menu and a pull-down open with nothing highlighted, by the pointer or by a key; a popup opens with its checked item highlighted. The highlight follows the pointer at once. Over a disabled item, a separator, a label or nothing it is none. After the pointer has left, Down starts again from the first item. Space, Down and Up each open a focused popup, and Space and Down a pull-down; Return does not open a pull-down. Control-Return opens the table's context menu through `menuForEvent:`, handed a made `rightMouseDown`, under the selected row: its left edge 1 point in from the row's and its top edge 1 point above the row's bottom. With that row scrolled out of view the menu still opens, held on the screen |
| R44 | **Submenus.** Resting on a parent; the pointer's path toward an open submenu | A submenu opens 200 ms after its parent is highlighted (201 to 222), by the pointer or the keys. Moving to a sibling along the menu closes it at once. Moving **toward** it, the parent keeps the highlight across its siblings for about 400 ms after the pointer leaves it: a path that arrives by then enters the submenu (up to 363 ms), and one that has not, whether still moving or at rest, closes it (398 to 533 ms) and highlights the item under the pointer. Straight down, or away, closes it at once, and so does leaving the menu away from it |
| R45 | **Keys** | Up with nothing highlighted takes the last item, Down the first. **They do not wrap.** They pass over disabled items, separators and labels. Home, Page Up, ⌥Up and ⌘Up take the first item, End, Page Down and ⌥Down the last; ⌘Down goes to the first item of the next group, and from the last group to the last item. Right on a parent opens its submenu, with no delay when it is not open yet, and highlights the first item; Left in it closes it and goes back to the parent; either does nothing elsewhere. Return and Space pick; Return on a parent opens its submenu as Right does; Return with nothing highlighted closes the menu. Escape and ⌘. close the whole menu, from a submenu too. A ⌘ chord of one of the menu's items picks it; any other, the menu bar's among them, does nothing and the menu stays |
| R45 | **Type-select** | Keys less than 1 s apart make one search (991 ms joined, 1,037 did not). A search with no item beginning with it takes the first item **after** it in the alphabet, and the last in the alphabet when there is none: `z` and `r` took Share (Refused, disabled, is passed over), `e` took More. Of several that begin with it, the first in the menu is taken: `d` took Duplicate, above Delete. The same letter again stays where it is. Tab and Shift-Tab are taken as characters of the search, and so go to the alphabet's first item |
| R46 | **A pick** | The highlight goes off at the release, comes back about 80 ms later (55 to 150), and about 150 ms after the release every open menu fades out together over 200 ms. Only then is the menu closed, and **the action is sent after that**, about 370 ms after the release. The same by the pointer, by Return, by a chord and in a submenu. Closing with no pick starts the same fade at once |
| R47 | **What closes one** | A left press outside closes it with the fade and **is spent**: the button, the row and the title bar under it did nothing. The exception is the window's close button, where the menu went at once and the press closed the window. A right press outside closes it at once, with no fade, and goes on, opening the menu of what it landed on. The wheel outside it is spent and the menu stays. Another app made active, its window clicked, or ⌘Tab: the menu fades first, and the app gives up its active state after. Its window closed by its owner: the menu goes with it, with no fade. Its window is key throughout, and no first responder moves |
| R48 | **Where it goes** | *A context menu:* its left edge 1 point right of the pointer and its top 6 above, so the pointer is at the first item's top edge. With no room to the right, its right edge is at the pointer. With no room below it is moved up, not flipped, to 4 to 6 points above the bottom of the screen's visible frame. *A submenu:* overlapping its parent's right edge by 5 points, its first item level with the parent; with no room, on the left, overlapping by 5; moved up as a menu is. *A popup:* the checked item over the button. *A pull-down:* 3 points under its button on 26 and 27 and 1 on 15; with no room, directly above, touching it |
| R48 | **Too tall** | A context menu opens at the pointer and is cut at the bottom of the screen. The pointer resting on its lower arrow first **grows** it upward, an item at a time, until it stands 6 points from the top of the screen, over the menu bar, and only then scrolls it, an item about every 75 ms. The wheel moves it an item a notch; a two-finger scroll moves it by whole items too, 12 to 15 of them for 181 points. The item under the pointer is highlighted as it passes. End and Home scroll to the ends, Page Down and Page Up by a screenful, highlighting the last and the first item in view. A popup opens at the full height at once, the checked item over its button |

**The rules.** `tugslim/slak/slak_menu.h` holds what slak's menus take from this table, with no window, and each case of `tugslim/tests/test_slak_menu.c` names the reading it comes from. Where nothing was read, the header says the choice is slak's own: how far a press moves before it is a drag, and the least a menu cut at the very bottom of the screen shows.

**A menu too tall, in slak.** The arrows are lucide's chevrons in a strip 20 points tall, and the entries are cut clear of them. Its window is made as tall as the menu may grow, clear above it, so a menu growing under the pointer never resizes a window.

**Differences between the systems.** Only sizes: an item is 24 points tall on 26 and 27 and 22 on 15, and a pull-down stands 3 points off its button or 1. Behaviour and timing agree throughout.

**One thing with no rule found.** Of 27 paths aimed at an open submenu, six closed it on their first step off the parent, at 0.2 s to 0.6 s alike, when the same path at the same speed kept it open another time. Position, direction and speed do not tell them apart, so the grace in R44 is what is read as intended.

**R46, a pick by the pointer** (macOS 15; `sig` is what the window shows, the second one the highlighted look come back):

```text
8786 event menuloop leftMouseUp
8796 look menuwindow w1 sig=d2993701
8878 look menuwindow w1 sig=26d558b3
8954 the window's opacity begins to fall
9130 and reaches 0
9157 delegate menu menuDidClose: menu=context
9157 action owner picked: item=Duplicate openMenus=0
```

### Slak beside AppKit

**How slak's side was taken.** The same steps, on the gallery's live page (`just slim-gallery --backend slak`). Under `SLIM_READING_MENUS` its menus are the reference's item for item: the context menu on the list, a popup button, a pull-down, a popup and a context menu of 80. Slak's menus have no accessibility yet, so while one is open the log says where its panel and each item stand, and the driver aims by that. The windows' opacity is read from the window server on both sides, by the same code (`tugslim/slak/slak_window_watch.m`). `just slim-compare` sets the two beside each other a step at a time: what opened, what closed and whether it faded, what was picked, and the highlight left in each open menu. `bun tugslim/tools/transcript.ts times <Rn>...` prints the delays.

**What the comparison changed in slak:**

- **Type-select does not open a submenu.** A parent an arrow key lands on opens after the delay; one a typed letter lands on stays shut until Right or Return (R45-type). Slak opened both.
- **The fade is not linear.** AppKit's opacity falls fast and then slowly, 0.71 a seventh of the way in, 0.22 half way, 0.04 at three quarters, and it starts about 130 ms after the release. Slak's was linear from 150.
- **A context menu stands 6 points above the pointer, not 5**, its first item starting 1 point above the pointer.

**How they compare now.** *As decided* is one of the kept differences below.

| | macOS 15 | macOS 26 | macOS 27 |
|---|---|---|---|
| R42-click, R42-hold | agrees | agrees | agrees |
| R42-brief | agrees but for one hold at the half second | agrees | agrees but for one hold at the half second |
| R42-popup, R42-popuphold | as decided | as decided | as decided |
| R43-context, R43-contextkey | agrees | agrees | agrees |
| R43-popup, R43-kbd | as decided | as decided | as decided |
| R44-delay | agrees | agrees | agrees |
| R44-path | agrees, but for AppKit's two closings with no rule | the same, four | the same, three |
| R45-arrows, R45-submenu, R45-pick, R45-chord | agrees | agrees | agrees |
| R45-type | agrees | agrees | agrees but for one pair of keys at the second |
| R46-look | agrees; the popup as decided | the same | the same |
| R47-app, R47-wheel | agrees | agrees | agrees |
| R47-outside | agrees; the popup as decided | the same | the same |
| R47-close | one difference, kept | the same | the same |
| R48-edges, R48-low | agrees; the popup as decided | the same | the same |
| R48-tall | agrees but for the item's height | the same | the same |
| R48-tallpopup | as decided | as decided | as decided |

**Kept, each with its reason:**

- **A popup opens below its button with nothing highlighted** ([B06], the deck's look). AppKit puts the checked item over the button, so the pointer is on it. Everything else that differs about a popup follows from that: Down takes the first item and not the one after the checked one; a press held longer than half a second and released in place closes it and picks nothing; the Up key does not open it, as on a pull-down; and the popup of 80 items opens beneath its button, on the side with more room, rather than at the screen's full height. This is R42-popup, R42-popuphold, R43-popup, R43-kbd, R46-look, R47-outside, R48-edges, R48-low and R48-tallpopup.
- **An item is 25 points tall on every system**, by the deck's font and padding, where AppKit's is 22 or 24. So a menu of 80 holds a different number on screen, and a page or a notch lands on another item (R48-tall). It grows, scrolls and stops alike.
- **A path to an open submenu is never dropped on its first step.** The closing with no rule found, above, is the only thing R44-path shows: AppKit did it on some of its sweeps and slak on none.
- **A window closed by its owner** (R47-close): both menus go with it, with no fade. AppKit then tells the delegate nothing, and slak writes that its menu closed.

**What is only the reading's.** Of R42-brief's seven holds one is let go within some tens of milliseconds of the half second that divides the two outcomes, so it falls on either side from take to take, as one pair of R45-type's keys does about the second that parts two searches. A pointer carried down the menu rests on a parent for 200 ms when the guest is slow, and that submenu then opens on the way, on either side. The flick in R43-contextkey is AppKit's alone, since the live page's list does not scroll.

**The delays**, in milliseconds, over R42 to R47 on macOS 15 and 27, as the medians of the two and the range of all:

| | AppKit | Slak |
|---|---|---|
| A parent highlighted, to its submenu open | 198 (165 to 223) | 239 to 249 (199 to 278) |
| A pick, to the first of the fade seen | 141 to 165 (45 to 184) | 163 (141 to 192) |
| A pick, to its action sent | 371 to 374 (276 to 419) | 342 to 349 (336 to 378) |

A submenu's window is drawn when it is asked for, which is what slak's extra is; the timer is the same 200 ms.

## Tooltips (2026-12-22)

**The question.** When does a native tooltip open, where does it stand, and what takes it away? `briefs/slak-tooltips-brief.md` [B02] asks it before slak's tooltips are built, since their default behaviour is to be AppKit's. The table is AppKit read alone; *Slak's tooltips beside AppKit's*, below, sets the two side by side.

**How they were taken.** R49 to R55, on macOS 15.7.7, 26.6.2 and 27.0 in the lab. Under `SLIM_READING_TIPS` the reference (`tugslim/reference/Tips.m`) has a tooltip on its button, each segment, its switch, each table row, a disabled button, a text field and a button whose text is long; the hover view has none, and is where the pointer waits between two. AppKit tells a window nothing about its tooltips, so two threads write what happens: `slak_window_watch` the tooltip's window as the window server has it (`state tipwindow`), and another each place the pointer is (`state pointer`). `just slim-reading R50-gap` takes one section of a reading alone. Times are medians, with the range of all in brackets, over the three systems. The window is seen some tens of milliseconds after it is asked for, so the round number each stands for is given beside it.

| | Gesture | What it showed, on all three systems unless it says |
|---|---|---|
| R49 | **Arriving.** Rested on each control; nudged every 0.4 s and 0.8 s; carried along a row for 5 s and 8 s without a stop | One opens about 1,590 ms (1,540 to 1,710) after the pointer **enters** the control: 1.5 s. Moving inside does not start the wait again, so a pointer that never rests opens one at the same time. The same for a button, a segment, a switch, a row and a text field |
| R50 | **The next one.** Straight on to a neighbour; off the control for 0.1 to 4 s; after a press and after a key | With one up, a neighbour's takes over in the same window about 330 ms (250 to 360) after the pointer enters it: 0.3 s. Rows crossed on the way show nothing. The quick wait lasts for half a second after the pointer left the last one, or a press closed it: gone 163 to 486 ms, the next came in 0.3 s; gone 530 ms and more, in the full 1.5 s, though the old one was still fading. Back on the **same** control within the half second, the tooltip stays where it stood |
| R51 | **Staying.** The pointer left still for 25 s; moved inside the control | It stays as long as the pointer does. It does not follow the pointer |
| R52 | **A press or a key.** A click, a right-click, a right-click that opens a menu; Down, a letter, Escape, ⌘A | Gone at once, with no fade, at the press or the key's going down. ⌘ alone does not close it. It does not come back while the pointer stays in that control, moved or not |
| R52 | **Scrolling.** A wheel notch and a two-finger scroll over the list, a notch over the button | A scroll of the list closes it at once. After a notch the row now under the still pointer shows its own in 0.3 s; after a longer scroll, in 1.5 s from its end. Over the button, where nothing scrolls, the wheel does nothing |
| R52 | **Another app, the window closed** | Another app made active, or ⌘Tab, closes it at once. The window closed by its owner does **not**: the tooltip stood over nothing until the reference quit, 1.5 s later |
| R53 | **What lets one open** | Another window of the app being key makes no difference. With another app active none opens. Made active again under a still pointer, macOS 15 opened one 1.5 s later and 26 and 27 none. The keyboard's focus opens none. **A disabled control has one**, and takes over from its neighbour like any other. A press held opens none, during it or after; a click before one is due cancels it for that stay |
| R54 | **Where it stands** | Its left edge at the pointer and its top 19 points below it, wherever in the control the pointer is; the control's own place counts for nothing. Without room on the right it is moved left to a point from the screen's edge. Without room below it goes above, its bottom 17 points above the pointer. The edges are the screen's and not the visible frame's: one stands over the Dock |
| R54 | **A long text** | Wrapped to a window 250 to 260 points wide. A path of 145 characters with no space in it is wrapped at the same width |
| R55 | **Coming and going** | It arrives in one step, at full opacity. After the pointer leaves it stands half a second, then fades evenly: the first of the fade was seen at about 600 ms and the end at about 1,250 (1,130 to 1,410), so 0.5 s and then 0.7 s. A neighbour taking over during the fade is at full opacity at once |

**The defaults they give slak**, by the brief's decisions:

- **[B03] The delay:** 1,500 ms from entering the part, not begun again by movement. 300 ms when one stood within the last 500 ms, scrolling included.
- **[B04] The place:** by the pointer as it opens, left edges level, 19 points below, or 17 above without room; moved left to stay on the screen; no arrow, since it points at no part.
- **[B05] Coming and going:** none in. Out, 500 ms standing and a linear fade over 700 when the pointer leaves, and at once for everything else.
- **[B06] What opens and closes one:** the pointer alone opens one, in an active app, with no button down. A press, a key, a scroll of what the part is in, a menu and the app no longer active close it; time does not. After a press or a key the part shows none until the pointer has left it.
- **[B07] A disabled part** shows one.

**Differences between the systems.** A line of text makes a window 18 points tall on 15 and 26 and 20 on 27. Three things differ in behaviour, all on 15, and slak follows 26 and 27 in each: the app made active under a still pointer (R53); a push button's tooltip, which on 15 covers its bezel and not its whole frame, so that near the frame's lower edge none opens (R54); and the time one stands after the pointer leaves, which in some runs on 15 is about 0.25 s and in others the half second it always is on 26 and 27.

**Kept as slak's own.** Slak's tooltip goes with its window. A tooltip over nothing, as R52 found AppKit's, is of no use to anyone.

**The rules.** `tugslim/slak/slak_tooltip.h` holds these defaults, with no window, beside what an owner can choose instead, and each case of `tugslim/tests/test_slak_tooltip.c` that tests a default names the reading it comes from. Three choices there are slak's own, since nothing was read for them: one that focus opens comes with no delay, as the deck's does; one with no pointer to stand by stands 6 points under its part, left edges level; and a scroll that leaves the same part under the pointer begins its wait again.

### Slak's tooltips beside AppKit's

**How slak's side was taken.** The same steps, on the gallery's live page. Under `SLIM_READING_TIPS` that page (`tugslim/gallery/tips.m`) is laid out as the reference's window is, part for part and to the point, with the same tooltips, so a gesture lands alike on both and a tooltip's place can be compared. Its controls are on one surface and its list, which scrolls, on another. Both sides' windows and the pointer are watched by the same code (`tugslim/slak/slak_window_watch.m`). `just slim-compare R49 R50 R51 R52 R53 R54 R55` sets the two beside each other a step at a time: whether one opened, by the short wait or the full one, where it stood against the pointer or the screen's edge, and whether it went at once or faded. `bun tugslim/tools/transcript.ts times <Rn>...` prints the delays.

**What the comparison changed in slak:**

- **A takeover left an empty frame.** A neighbour's tooltip was put on the screen with no opacity and made whole a frame later, seen as 60 to 90 ms of nothing in the guests, where AppKit's is whole throughout. One that arrives in one step is now whole from its first moment.
- **The bubble's left edge is never to the right of the pointer.** Between two whole points AppKit takes the one to the left, and slak took the nearest. One above the pointer is rounded away from it.

**How they compare now**, step for step:

| | macOS 15 | macOS 26 | macOS 27 |
|---|---|---|---|
| R49-rest, R49-moving | agrees | agrees but for the nudge one opens in | agrees |
| R50-standing, R50-lapse | agrees | agrees | agrees |
| R50-after, R50-gap | agrees but for one wait at the half second | agrees | agrees but for one wait at the half second |
| R51-stay, R51-moving | agrees | agrees | agrees |
| R52-press, R52-wheel, R52-key, R52-app | agrees | agrees | agrees |
| R52-close | one difference, kept | the same | the same |
| R53-notkey, R53-focus, R53-disabled, R53-held | agrees | agrees | agrees |
| R53-inactive | one difference, kept | agrees | agrees |
| R54-place | agrees but for the button's edge | agrees | agrees |
| R54-edges | agrees but for the button's edge and the bubble's size | agrees but for the bubble's size | the same |
| R55-look | agrees | agrees | agrees |

**Kept, each with its reason:**

- **The window closed by its owner** (R52-close): slak's tooltip goes with it, and AppKit's stands over nothing until its app quits.
- **The app made active under a still pointer** (R53-inactive): none opens, as on 26 and 27.
- **The whole of a part has its tooltip.** On 15 a native button has none near its frame's lower edge, outside its bezel (R54-place, R54-edges).
- **The bubble is the deck's size.** It is wider and taller for the same text, so near an edge it is moved left, or put above the pointer, a little before AppKit's is (R54-edges). The distances kept are the same.
- **A window moved out from under the pointer** takes its tooltip as the pointer's leaving does, after the half second. AppKit's then begins to fade after about 0.3 s (R54-edges, `place left` and `place low`). To slak the two are one thing, the pointer no longer on the part.

**What is only the reading's.** The next tooltip comes by the short wait or the full one on either side of half a second, and a gesture meant to fall just inside that can take longer in a slow guest. The third gap of R50-gap took 540 and 556 ms over AppKit's window on 27, and the full wait followed, and 469 and 483 ms over slak's, and the short one did; on 15 and 26 both sides took the short one. In R50-after on 15 it was slak's gesture that ran long. Which nudge of R49-moving a tooltip opens during moves by one in the same way.

**The delays**, in milliseconds, as medians with the range of all in brackets, over the three systems. They are counted from the driver's step, whose pointer takes some 200 ms to arrive or to leave.

| | AppKit | slak |
|---|---|---|
| The step to a tooltip, by the full wait | 1,904 (1,534 to 2,203) | 1,863 (1,555 to 2,026) |
| The step to a neighbour's, by the short wait | 524 (392 to 745) | 594 (408 to 782) |
| The step that left to the first of the fade | 696 (312 to 778) | 673 (521 to 772) |
| The fade | 664 (481 to 972) | 667 (609 to 906) |

## Wrapped text (2026-12-22)

**What was read.** Where WebKit breaks a line, taken from Playwright's WebKit 27.2 by laying out every pair of printable ASCII characters at no width, and a set of longer strings, with `white-space: pre-line`.

- **Between two ASCII characters** the answer is WebKit's own table and not Unicode's. A line may break after a hyphen, except before a comma or a period, and before a digit only when a letter or digit stands ahead of the hyphen. It may break after a question mark, except before closing punctuation, a quote or a slash, and between most punctuation and an opening bracket. It never breaks after a slash. The system's rules, asked the same, break after every slash of a path.
- **Any other pair** is decided by the system's rules. `CFStringTokenizer` gave the breaks WebKit did for every such pair tried.
- **A line's width** is the sum of its pieces', each measured alone between two places a line may break. Kerning across such a place is not counted when deciding what fits, though it is drawn. Kerning between a word and the space after it is counted.
- **The box** is as wide as its longest paragraph unbroken, up to the limit, so text that wraps fills the limit. Line heights are added one at a time and the sum cut to a 1/64 point.

`slim_wrap` (`tugslim/core/components/slim_wrap.c`) does the same, and `just slim-oracle --pages wrapped-text` compares the two.

**What differs.** The deck draws Japanese and Korean in IBM Plex Sans JP and KR, web fonts in hundreds of pieces under `tugdeck/public/fonts/cjk/`, and slim loads only the fonts beside that folder. Slim draws those scripts in the system's font, whose widths differ, so a line can break a character sooner or later than the deck's. The page sets its Japanese in Arial Unicode MS, which both have. In Hiragino the lines break alike too, but WebKit puts a descent of its own in place of that font's, so its baselines stand about 0.8 points higher than slim's; no other font tried is treated so.

## The tooltip's look (2026-12-22)

**What is compared.** `slim_tooltip_draw` (`tugslim/core/components/slim_tooltip.c`) against the deck's bubble, on the gallery's `tooltip` page: text, shortcut badges, wrapped text, a path, blocks of facts with a commit's files, and the arrow on each side, at the middle of its edge and near either end. The deck's own tooltip opens into an overlay one at a time, so the oracle's page draws a still one in the classes of `tug-tooltip.css` and `entity-tips.css`, with the deck's own status marks and counts, and Radix's arrow in the style its popper gives it.

**The bubble is content-box.** Its 300 points are the text's, and the padding and border stand outside them, so a wrapped one is 322 wide.

**A small box's shadow is as long as the box.** Slim's mask cut every box's width and height to whole points, which is what WebKit does for a menu 77.5 wide. A two-line bubble is 47.5 points tall on the screen, and its shadow in WebKit was up to 3.6 levels darker below than slim's, in the light theme. WebKit has two ways to make a shadow. It stretches a template for a box at least as large as the template both ways, and cuts that box to whole points. It draws any other box at its size on the screen, and a last cell the box ends part way into is covered by that part. The template's side is 2 × (2 × blur + radius) + 1, which is 77 for this shadow: read from Playwright's WebKit by growing a box a point at a time, for seven pairs of blur and radius, along each axis, with no exception.

## Icons and symbols (2026-12-22)

Slim draws lucide's icons and the system's symbols through one element, a vector. The icons are judged by the pixel oracle against the deck's `<svg>`; the symbols have no counterpart in the deck, so they are judged by tests of what was asked for, and by eye.

### Thin strokes

**They pass, with the oracle's rules as they were.** The icon page's 94 states cover ten sizes from 10 to 32 pt, strokes from 1.5 to 3 grid units at 12 and 16 pt, every shape lucide uses, and `operator`. Each state passed on macOS 15, 26 and 27, on both backends and in both themes, and no pixel was more than 2 levels from WebKit's on Metal or 1 on slak. The components' icons passed too: with the icon page, 339 states of eight primitives in each theme.

Two things had to be matched rather than allowed for:

- **An icon starts on the nearest whole device pixel**, as WebKit starts an `<svg>`: at 2x one a quarter point off is drawn half a point off. Inside the box, nothing is snapped.
- **A glyph less than 0.001 device px short of a step is put on it.** Core Graphics places a glyph on a quarter point, a sixth for small text, taking it back to the step before. Metal repeated that with a bare floor, and an icon beside a label moved one glyph, the "t" of "Month", to 0.0001 pt under a step, where Core Graphics draws it on the step and Metal drew it half a device pixel to the left. The tolerance was measured by bisecting each step at 2x for sizes from 8 to 20: 0.0005 pt at every one.

### Symbols on three systems

`just test-slim` leaves `tugslim/build/lab/<os>/symbols.png`, the gallery's symbols page as that system draws it: twenty symbols beneath their lucide counterparts at six sizes, then in nine weights at 16 pt. No test compares them, since Apple redraws symbols. Read side by side on 15.7.7, 26.6.2 and 27.0:

- **Every one of the twenty names exists on all three**, and all are drawn in the ink asked for, inside the box.
- **26 and 27 are the same but for one symbol.** `info.circle` has a slightly different "i" on 27, up to 185 levels apart at its edges. No other pixel is more than 7 levels apart.
- **15 is drawn differently.** 266 of the 300 symbols on the page have a pixel more than 2 levels from 26's. Most of it is where the symbol sits: 26's best match is up to one device pixel away in 289 of the 300, and two in the other 11, so the same symbol can stand half a point higher or further left on 15. The rest is Apple's redrawing, up to 3 device pixels in a symbol's width or height. The plain one to see is `folder`, and `folder.badge.plus` with it, whose inner line runs the folder's full width on 15 and stops short of its edges on 26 and 27.
- **An owner that needs the same picture on every system draws a lucide icon.** That is a shape slim carries, and the oracle passed it on all three.

The point size, weight and box a symbol is given (`SLIM_SYMBOL_SIZE`, `SLIM_SYMBOL_WEIGHT` and `SLIM_SYMBOL_BOX` in `tugslim/core/slim_icons.h`) were measured on 27. `just slim-gallery --page symbols` shows the page, and `--backend slak` draws it with Core Graphics.
