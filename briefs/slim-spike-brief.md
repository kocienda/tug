<!-- tug-brief: 039f5473 -->
# Project slim: the spike

**Purpose:** Tug costs more to run than it should, in memory, latency and glitches, because nearly everything it shows is drawn by web pages. Project slim moves what need not be web onto a small native renderer that goes straight to Metal while keeping the look of the current component library, and this brief settles its rules and its first piece: a spike that proves the look can be matched and measures what it costs.

---

## Purpose {#purpose}

The user asked what it would mean to make more of Tug native, so that "only the current card contents for content cards and sidebars are web tech", which of those "really really must remain web tech", and how to write code that "retains the look and feel of the current component library, but just implements everything in a far more straight-to-Metal rendering approach", in Objective-C, Objective-C++ or C rather than Swift.

The goal, in the user's words: "speed and memory reduction. Basically, I just want to reduce the overhead of running Tug... Just be a better citizen."

The work is to be chipped away a little at a time, starting with the deck canvas and then a few read-only components, by an approach "that cuts us off from nothing in the long term".

---

## Evidence {#evidence}

**[F01] A UI renderer of this kind is small.** Zed's GPUI draws each layer as shadows, then quads, then glyph sprites, directly on Metal; Warp reports its primitives are shaders totalling about 300 lines, with rounded rectangles, borders and gradients in one signed-distance fragment shader; drop shadows use Evan Wallace's closed-form blur. Established by web search on 2026-12-19, from the projects' own write-ups. Not measured here.

**[F02] The published examples are in Rust and Zig, not C or Objective-C.** GPUI, Warp and the reported OpenCode Rune client are Rust; Ghostty is a Zig core behind a C ABI with a thin Swift shell (its author reports 93% core, 4% platform GUI). The search found no full app UI of this kind in C or Objective-C. The languages suit the job, since Metal's shading language shares struct headers with C and AppKit's input and accessibility protocols are Objective-C, but slim would be ahead of the published examples.

**[F03] Rich text is where native efforts stall.** A widely discussed 2026 post, "Native all the way, until you need text", reports that long-form markdown with streaming and selection was the wall on Apple's native stack. GPUI's text input trait is a 1:1 copy of `NSTextInputClient`, which shows the size of the input problem. From web search; not measured here.

**[F04] WebKit on macOS shapes text with Core Text and rasterizes with Core Graphics.** A renderer that calls the same two libraries and caches glyph bitmaps in a texture gets the same glyph shapes from the same fonts; what is left to match is smoothing and sub-pixel positioning. This is general knowledge of the platform, and the pixel oracle of [B08] is what confirms or refutes it.

**[F05] The host already owns arrangement, stacking, motion, hit-testing and the canvas.** `tuglaws/shell-and-bodies.md` states it: the host keeps one stage per workspace and draws its ground; each card is one `WKWebView` the host places from a paintless stand-in in the shell's page, stacks, and moves with Core Animation; an overlay page stands above every card. Each page is its own process. **(verified, read from the law)**

**[F06] The deck canvas is already native, drawn with Core Graphics.** `StageGroundView` in `tugapp/Sources/BodyStages.swift` fills the canvas colour and draws the grid, in the workspace's palette and at the current zoom. **(verified, read from the code)**

**[F07] The web side is large and mostly not views.** `tugdeck/src` and `tugdeck/styles` hold about 331k lines of `.ts`, 211k of `.tsx` and 85k of `.css`, excluding tests; `tugapp` holds about 43k lines of Swift. The component library is 100 `tug-*.tsx` primitives in `tugdeck/src/components/tugways/`. **(verified, counted 2026-12-19)**

**[F08] A cross-engine component gallery already exists.** `just test-gallery-engines` builds the standalone gallery (`tugdeck/vite.gallery.config.ts`) and renders every page in WebKit, Chromium and Firefox through `tugdeck/scripts/gallery-engines.ts`. **(verified, read from the `Justfile`)**

**[F09] The measured cost on the user's deck is web processes and forced layout.** The 2026-10-12 readings on the aged release deck: WebContent resident memory 2.9 GB, and on one ⌘N, 433 ms of forced style and layout from script against 180 ms of the engine's own rendering. From the session's memory of that program; not re-measured for this brief.

**[F10] A Metal layer has a memory cost of its own.** A full-window Retina `CAMetalLayer` holds about three drawables of tens of megabytes each. This is an estimate from the pixel arithmetic, not a measurement; step 5 of the spike measures it.

**[F11] A native helper is already built outside Xcode.** `tugembed` is compiled by `tugrust/scripts/compile-tugembed.sh` from `tugapp/tugembed/main.swift`, and the Xcode project's copy phase only places the binary in the bundle. **(verified, read from the `Justfile` and the project file)**

**[F12] Theme colours are written in the deck's own function, not plain CSS.** The theme files spell a colour as `--tug-color(<hue>, l: <n>, c: <n>)`, which `tugdeck/postcss-tug-color.ts` expands at build time; motion durations are `calc()` over `var(--tug-timing)`. A token compiler that parsed the files as plain CSS would resolve no colour. **(verified, read from `tugdeck/styles/themes/ironclad.css`)**

**[F13] The app's deployment target is macOS 15.0.** `MACOSX_DEPLOYMENT_TARGET` in `tugapp/Tug.xcodeproj/project.pbxproj`. **(verified)**

---

## Decisions {#decisions}

**[B01] The goal is lower overhead: memory, latency, throughput and fewer glitches.** Targets are ranked by what they save, not by what is easiest to port. Eliminating TypeScript and React is not a goal; they wither as surfaces move. VoiceOver support is not a goal now; Tug has little today, and [B06] keeps a general answer possible later.

**[B02] Slim is always the parent, and a web view is always a leaf.** Conversion proceeds from the window's edge inward, and a card's web leaf shrinks as its edges go slim. This is what lets the work be chipped away: a card's title bar, tabs and bars can go slim while its transcript and composer stay one web view. Slim embedding web is what the host already does [F05].

**[B03] Web never embeds slim.** Once a surface tips into web technology there is no way back inside it. The only mechanism would be a transparent hole in the page with a native layer kept aligned to it, and that trails the page's scrolling by a frame or more, cannot be partly covered by web content, and cannot be clipped or selected through. The user set this as policy and may revisit it later.

**[B04] A card has at most one web leaf.** Each web view is a process [F05], so two leaves with a slim strip between them would cost more than the page they replaced, against [B01].

**[B05] The display list is the boundary.** Components emit draw commands and the Metal code only consumes them. A second backend, another platform, or a test that reads the list without a window are then additions and never rewrites. This is the first of four choices that cut slim off from nothing.

**[B06] Every element has a stable id from the first primitive.** Hit-testing, animation, tests and an eventual accessibility tree all need one, and it is the thing immediate-style UI kits regret leaving out.

**[B07] Text input is a reserved seam, unimplemented.** Slim declares an interface shaped like `NSTextInputClient` and nothing fills it. Editing stays in CodeMirror, inside a web leaf, exactly where it is [F03].

  *Revised 2026-12-19:* `briefs/slak-foundation-brief.md` [B03] fills the seam with AppKit's own text fields and views, in a later piece of slak. CodeMirror surfaces stay web.

**[B08] The theme CSS files are the one source of tokens.** `tugdeck/styles/themes/*.css` stay authoritative and a build step compiles them to a C table, so one look has two consumers and no drift.

**[B09] The existing gallery is the oracle.** A slim primitive is judged by a pixel diff against the same component on the web gallery page [F08], per theme and per state. Without a machine-checkable verdict "retains the look and feel" is opinion, and a port cannot be handed to a loop.

  *Revised while building it, 2026-12-19:* the gallery's own pages show their components in demos rather than in slim's states, so the oracle's web side is a page of its own in the same build (`tugdeck/slim-oracle.html`), and it draws exactly the states slim recorded: `tugslim-gallery --states` writes each state's name, box and the deck component's props, and the page renders those props with the deck's components at those boxes. Hover and press are read with WebKit's real pointer, because the deck draws them from `:hover` and `:active`. Its readings closed gaps in slim, each measured against WebKit's own pixels: smoothed glyphs drawn by Core Graphics in their colour and placed at a quarter point, layout in 1/64 px with text widths rounded up and a rounded normal line height, colours held in extended sRGB because `color-mix()` mixes them so, group opacity in the display list composited as Core Graphics ends a transparency layer, the ghost badge's zeroed padding and border, the badge label's clip, the list row's selection rule and its layers painted in CSS order.

  *Revised again, 2026-12-19:* the oracle's bar was zero differing pixels, and chasing it became reproducing Core Graphics' rounding rather than the deck's design: after the gaps above every box has the deck's size and nine tenths of what still differs is one level. The user has replaced that bar. The definition of success, and the oracle's verdict under it, are `briefs/slim-fidelity-brief.md`, enforced by a later arc of its own, `slim-fidelity`, with the three defects it names (the segmented-control divider, the `badge/sizes/2xs` label, the list-row height). Step 4 closes as written: the oracle exists and reports the diff per primitive, its pass rule still zero until that arc changes it.

**[B10] New code is C and Objective-C over Metal, and the existing Swift is left alone.** The renderer and components are C; the AppKit edge is Objective-C. No Swift file is ported for its own sake; one is touched only when it is in the way.

**[B11] The spike is a standalone target, outside the shipping app.** One window and one Metal layer, so the look and the cost are read before anything in `Tug.app` changes. The user holds a look-and-feel gate at its end; the deck canvas and the first read-only surface are briefed after it.

**[B12] One Metal layer per window or stage, never one per small component.** From [F10]; the spike's reading may refine it.

**[B13] Slim lives in a new top-level `tugslim/`.** It is a library that outlives the spike and is in a different language from `tugapp/`, so it is a peer of `tugdeck/` and `tugrust/`. Inside: `core/` (C11: the display list, layout, components and the token table), `metal/` (Objective-C: the renderer and its `.metal` shaders), `appkit/` (Objective-C: the view, the display link and the empty text-input seam), `gallery/` (the spike's executable), `tools/` (the token compiler, TypeScript run by bun), `tests/` (C unit tests over the display list) and `scripts/`.

**[B14] It is built by a script and `just` recipes, never by `Tug.xcodeproj`.** `tugslim/scripts/build.sh` drives `clang` and `xcrun metal` with `-Wall -Wextra -Werror`, the house rule that warnings are errors. The precedent is `tugembed` [F11]: a script builds, the Xcode project only consumes. This is what keeps the spike out of the shipping app [B11].

*Revised while building it, 2026-12-19:* `xcrun metal` is not part of Xcode by default (the Metal Toolchain is a separate download, absent on this machine and on a stock CI runner), so the shaders are not compiled offline. Their source, with the shared instance header prepended, is embedded in `libtugslim.a` and compiled by the system's Metal framework when a renderer is made; `tugslim-tests` compiles the same source and fails on any diagnostic, which holds the shaders to the warnings-are-errors rule the offline compiler was there to enforce. The C and Objective-C are compiled by Apple's `clang` (`xcrun -sdk macosx clang`), never whichever `clang` is first on `PATH`.

**[B15] The product is a static library with a C header, plus a gallery executable.** `libtugslim.a` is what the Tug target links, through a bridging header, when the canvas goes into the app after the gate, so nothing about the spike's build is redone.

**[B16] The gallery renders offscreen, by name.** `tugslim-gallery --page <primitive> --theme <name> --out <png>` draws to a texture and writes a file; with no flags it opens the window for the look-and-feel check. The oracle of [B09] then needs no window and takes nothing over on screen.

**[B17] The token table is generated and checked in.** `tugslim/core/gen/tokens.c` is committed, and a lint fails when it is stale against the theme files. Building slim never needs bun, and a theme edit shows as a reviewable diff on the C side. The compiler resolves colours with the deck's own expander [F12], never a second implementation of it.

  *Revised in implementation:* a component's geometry is published by its own stylesheet, not by the theme (a button's height per size is `--tug-button-md-height` in a `body` block of `internal/tug-button.css`), so the compiler reads the ported components' `body` blocks as a second layer between the theme and `tug.css`'s root, and reads `rem` as 16 points. The stylesheets stay the one source; the lint covers them too. The faces come the same way: slim registers `tugdeck/public/fonts` and resolves a `font-family` list as the browser does, the first family found drawing and the rest as its per-character fallback, so `Tug Keys` draws only the key symbols and IBM Plex draws the rest.

**[B18] Names: `slim_` for C functions and types, `Slim` for Objective-C classes.** Plain C11 and Objective-C with ARC; no C++ unless something forces it.

**[B19] Recipes: `just slim-build`, `just slim-gallery`, `just slim-oracle` and `just test-slim`.** `test-slim` is declared as a runner in `.tugtool/config.toml` so its block reports, and joins `just ci`, since it is fast. The oracle does not join it, because it needs the browsers.

**[B20] The display link is `CAMetalDisplayLink`, with no fallback.** It needs macOS 14 and the app's deployment target is 15.0 [F13].

---

## Open Questions {#open-questions}

- **Does a Metal layer redraw cleanly through a live resize under the host's Core Animation card moves?** A move only composites the layer and is safe; a resize needs a new drawable each frame in step with AppKit's own redraw. The spike's window answers it for a plain resize; the answer under a card's settle is read when the canvas goes into the app.
- **Which web processes cost the most on the aged deck?** Step 5's census answers it, and the answer picks the first read-only surface. The expectation, unconfirmed, is the sidebar rail cards: lists built from primitives, each its own process.

---

## Non-goals {#non-goals}

- **A slim element inside a web page.** Rejected by [B03].
- **Native text editing.** The composer, the text card and every CodeMirror surface stay web [B07].
- **A native transcript.** Markdown, math, sanitized HTML, figures, video, find and selection across all of it stay one web leaf [F03].
- **Removing TypeScript, React or Swift.** Not goals [B01], [B10].
- **VoiceOver for slim surfaces.** Deferred [B01].
- **Adopting a framework.** GPUI, Clay and the rest are references for technique. Slim owns a small renderer so that nothing outside the project can pause or redirect it.
- **Any change to the shipping app in the spike.** [B11].

---

## Exit {#exit}

**An arc**, the slim spike, with these steps in order:

1. The standalone target in `tugslim/`, with its build script and recipes: one window, one `CAMetalLayer`, the display link, and the quad, shadow and glyph pipelines, with glyphs shaped and rasterized by Core Text into an atlas.
2. The token compiler, from `tugdeck/styles/themes/*.css` to the checked-in C table, with its staleness lint.
3. Five or six primitives ported as functions from state to a display list, each element with a stable id: push button, switch, chip, badge, list row and segmented control. The text-input seam is declared here and left empty.
4. The pixel oracle: the web gallery page and the slim gallery's offscreen render diffed per theme and state, with the diff reported per primitive.
5. The reading: frame time, the layer's memory, lines of code per primitive, the plain live-resize answer, and a census of the web processes on the user's aged deck by card kind, with resident memory and idle CPU for each. The census only reads the running app's processes and never drives it.

The arc ends at the user's look-and-feel gate. Two pieces are promised beyond it and are briefed after the gate, in this order:

- The deck canvas in the shipping app, drawn by slim in place of `StageGroundView`'s Core Graphics drawing.
- The first read-only surface, the one the census ranks highest. *Revised 2026-12-19:* the census named the Workspaces card, which is not read-only, so this piece became the slak foundation, `briefs/slak-foundation-brief.md`, with the card itself the last of the pieces that brief promises.
