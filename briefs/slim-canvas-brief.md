<!-- tug-brief: 143333bb -->
# Slim canvas: the deck's ground, drawn by slim in the shipping app

**Purpose:** Slim has drawn only in its own gallery window. This brief settles its first piece inside `Tug.app`: the deck canvas, drawn by slim in place of the host's Core Graphics drawing, made as cheap as a simple pattern should be.

---

## Purpose {#purpose}

`briefs/slim-spike-brief.md` promised two pieces after the user's look-and-feel gate, and this is the first: "The deck canvas in the shipping app, drawn by slim in place of `StageGroundView`'s Core Graphics drawing."

The canvas saves nothing by itself. It is already native, a fill and some lines. The user agreed that its value is as the first integration: the library linked into the app, a slim view in the real window, and resize and workspace switches under the host's own motion.

The spike's reading put one full-window slim view at about 466 MB. The user's answer to that: "Can we make the canvas cheap than this? All it does is display a simple pattern, right?"

---

## Evidence {#evidence}

**[F01] The canvas today is one view per workspace, drawn with Core Graphics.** `StageGroundView` in `tugapp/Sources/BodyStages.swift` fills its bounds with the canvas colour and then fills one rectangle per grid line: a line every 24 layout px from the view's top-left corner, one layout px wide, both scaled by View › Zoom. It is flipped, answers no point, redraws during a view resize, and marks itself and its layer opaque when the canvas colour has no transparency. **(verified, read from the code)**

**[F02] There is one ground per workspace's stage, and a boot ground before any.** `StageGroundHostView` holds them; only the active stage's ground is shown, and `StageSet` hides the departing one and shows the arriving one on a switch. A boot ground in the on-screen palette stands until the first stage stands its own. The switch happens inside one transaction with the stages (`BodyViewController.swift`, the comment at line 1349). **(verified, read from the code)**

**[F03] The colours come from the shell, per workspace, as hex strings.** A stage's ground wears a `SkeletonPalette`, whose `canvas` and `grid` the shell's page says for the theme the workspace wears (`HostMessages.swift`). They are not read from a token table in the host. **(verified, read from the code)**

**[F04] The host's diagnostics read the ground.** `BodyViewController.swift` reports `grounded` and `groundOpaque` per stage, and `MainWindow.swift` lists the `grounds` layer among the window's layers. **(verified, read from the code)**

**[F05] The spike's 466 MB was a different view from the one the canvas needs.** From `tugslim/READING.md`: the gallery window at 3200×2000 pixels read 83 MB before the window, 389 MB at the first frame and 466 MB at idle. Of that, three drawables are 76.8 MB and the atlas is 16 MB; about 300 MB of graphics-owned memory is not attributed. That view drew a page of list rows with text, on a display link, every frame. **(measured in the spike; not re-measured here)**

**[F06] Slim makes resources the canvas never uses.** `SlimRenderer.m` makes its 2048×2048 atlas when the renderer is made (line 402), whether or not a glyph is ever drawn; the gallery registers the deck's fonts; `SlimView` always makes a `CAMetalDisplayLink` when it has a window and does not draw in resize. The layer's drawable count is left at Core Animation's default of three. **(verified, read from the code)**

**[F07] A display link and a resize do not mix.** On the link, a resize showed almost none of the frames slim drew for it; drawn in the size change and presented with the transaction, with the link detached, the frames reached the glass. `SlimView` already has that path as `drawsInResize`. The resize was driven by the tool, never by a mouse drag. **(measured in the spike, `tugslim/READING.md`)**

**[F08] The canvas's cost floor is not known.** Today's ground is one layer backing store per ground that has drawn, about 25.6 MB at 3200×2000. A Metal layer needs at least two drawables, about 51 MB at that size, plus whatever Metal holds for a device, a queue and a pipeline. Both figures are pixel arithmetic, not measurements, and the second term is the unattributed part of [F05].

**[F09] The app does not link slim yet.** `tugapp/Tug.xcodeproj/project.pbxproj` has no bridging header setting and no reference to `libtugslim.a`; `tugslim/scripts/build.sh` writes the library to `tugslim/build/`. **(verified, by grep)**

**[F10] The oracle's classifier is on `main`.** `tugdeck/scripts/slim-oracle-pixels.ts` judges a state by geometry, flat areas and edges, as `briefs/slim-fidelity-brief.md` decided, landed as `b0f80feba`. It compares slim against WebKit; nothing compares slim against Core Graphics. **(verified, the files are present; the comparison's scope read from the fidelity brief)**

---

## Decisions {#decisions}

**[B01] This piece is the first integration, and that is its purpose.** It is judged by whether slim stands in the shipping app cleanly: linked, placed, resized, switched and themed. It is not judged by a saving, because the canvas has none to give. This is the one piece where [B01] of the spike brief, ranking by what is saved, does not choose the target.

**[B02] The canvas is made cheap first, before it replaces anything.** The arc's first work is a reading of a slim view that draws only the canvas, with every megabyte it adds named, and the cuts that reading points to. The cuts known now, from [F06]:

- no atlas until something asks for a glyph or a Core Graphics box;
- no font registration until text is drawn;
- two drawables, not three;
- no display link [B03];
- an opaque layer whenever the canvas colour is opaque, as today [F01].

The figure that results is reported to the user at the gate [B09], set beside today's ground measured the same way. There is no fixed ceiling, because the floor is unknown [F08]; what is fixed is that nothing stays unattributed. The spike's reading said the 300 MB "has to be [attributed] before slim goes into the app", and this is where that is done.

**[B03] The canvas has no display link. It draws on demand.** It changes only when its size, its palette, its zoom or its workspace changes, so it draws once for each and is otherwise still. During a resize it draws in the size change and presents with the transaction, which is the path the spike found to reach the glass [F07]. This revises [B20] of the spike brief, which named `CAMetalDisplayLink` "with no fallback": a slim view takes a link only when something in it animates, and the first surface that does settles how a link and a resize share a view.

**[B04] One slim view draws every workspace's ground, redrawn on a switch.** It stands where `StageGroundHostView` stands, beneath the shell's page and above the splash. A workspace's ground becomes a value, its canvas and grid colours, held by its stage; the view draws the active stage's. Drawables then do not multiply by workspaces. The redraw on a switch is presented inside the switch's own transaction [F02], so the ground never shows the departing workspace's colours under the arriving one's cards. Before any stage stands, it draws the boot palette. The user's words were "Let's try redrawing on the workspace switch", so the gate [B09] is where this is confirmed or reversed.

**[B05] The canvas is a slim component that takes its colours as arguments.** A function in `tugslim/core/components/` from a size, a zoom, a canvas colour and a grid colour to a display list: one quad for the canvas and one per grid line, each with a stable id, at the pitch and width of [F01]. The colours stay the shell's to say [F03]; the canvas does not read the token table, because a workspace's palette is per workspace and already arrives by another road.

**[B06] The acceptance level is the fidelity brief's, with Core Graphics as the reference.** The three rules of `briefs/slim-fidelity-brief.md` apply unchanged: geometry within 1/128 px, flat areas within 2 levels, and no connected group over 16 levels larger than 12 px and no pixel over 64. The reference picture is the same rectangles filled by Core Graphics as `StageGroundView` fills them, and slim's picture is its offscreen render of the component. The comparison covers at least two palettes, a dark and a light one, and zooms that put lines on whole device pixels and zooms that do not. It is a check that stays in the repository after the old drawing is gone, so the reference is drawn by the check, not by the app.

**[B07] The Core Graphics drawing is removed in the same arc.** `StageGroundView`'s `draw` and the per-stage ground views go, and nothing switches between the two. The install base is zero, and a second path would be a second thing to keep correct. The host's diagnostics [F04] keep answering `grounded` and `groundOpaque`, from the stage's value and the slim view's layer.

**[B08] The app links `libtugslim.a` through a bridging header, and a script still builds it.** As [B14] and [B15] of the spike brief decided: `tugslim/scripts/build.sh` builds the library and the Xcode project only consumes it, the way it consumes `tugembed`. The app's build recipes build slim before `xcodebuild`, for both configurations, and a missing library is an error with the recipe to run named. The Swift side stays as thin as a view placed in the window and three setters; no Swift file is rewritten for it.

**[B09] The arc ends at the user's test of the feel.** On the release deck: a mouse-drag resize of the window, workspace switches, a theme change and View › Zoom, with the memory figure of [B02] beside it. Entry 3 of the cycle, the first read-only surface, is briefed after it.

---

## Open Questions {#open-questions}

- **What does a mouse drag show?** The spike's resize was driven by the tool [F07]. AppKit paces a real drag through live resize, and whether drawing in the size change holds there, under the host's card moves, is read in the app and judged at the gate.
- **What is the canvas's real cost, and can it match today's?** [F08] is arithmetic. The reading of [B02] answers it. If the fixed cost of a Metal device in the app's process is large and cannot be cut, that is said at the gate with its number.

---

## Non-goals {#non-goals}

- **A saving from the canvas.** It has none to give [B01].
- **A display link on the canvas.** Rejected by [B03].
- **One Metal layer per workspace.** Rejected by [B04]: it multiplies drawables by workspaces for grounds that are hidden.
- **Keeping the Core Graphics path behind a switch.** Offered and not taken [B07].
- **Zero differing pixels against Core Graphics.** The fidelity brief rejected zero as a bar, and [B06] takes its rules whole.
- **Reading the canvas colours from slim's token table.** Rejected by [B05].
- **Anything else in the window going slim.** Card chrome, the rail and the first read-only surface are later pieces. This one changes the ground and nothing above it.
- **Settling how an animated slim view resizes.** Left to the first surface that needs a link [B03].

---

## Exit {#exit}

**An arc**, `slim-canvas`. A sketch of its steps, in order:

1. The canvas component in `tugslim/core/components/` [B05], with unit tests over its display list: line count, pitch and width at several zooms and sizes, stable ids.
2. The cheap view: the renderer's atlas and fonts made on first use, two drawables, and a `SlimView` mode with no link that draws on demand and in the size change [B02], [B03]. Then the reading of a canvas-only view, every megabyte named, written into `tugslim/READING.md`.
3. The fidelity check of [B06]: slim's offscreen canvas against the Core Graphics reference, by the three rules.
4. The link: `libtugslim.a` and the bridging header in the Tug target, and the build recipes that make the library first [B08].
5. The slim ground in the window [B04]: one view in place of the grounds' host, the stage's ground as a value, the boot palette, palette and zoom changes, the switch presented in its transaction, and the diagnostics of [F04].
6. The removal of `StageGroundView`'s drawing and the per-stage views [B07], and the app-tests that read the ground brought along.
7. The memory figure for the app with the slim ground, beside the base's, taken by reading the running processes only.

The arc ends at the user's test of the feel [B09].
