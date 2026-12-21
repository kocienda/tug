<!-- tug-brief: 9d05c598 -->
# Slak: slim's components on AppKit's technologies

**Purpose:** The first surface slim was to take, the Workspaces card, turned out to need keys, focus, text fields, menus, scrolling and drags, none of which slim has. This brief settles a second way to stand slim's components in a window, on AppKit's technologies with none of AppKit's look, and its first piece: the foundation every later piece builds on.

---

## Purpose {#purpose}

`briefs/slim-spike-brief.md` promised "the first read-only surface, the one the census ranks highest", and the census named the Workspaces card. Reading the card showed it is not read-only [F02].

The user's answer was to back up: "we need to back up and do *far more* preparatory work before we tackle a more complex card like Workspaces. Let's go in a stepwise fashion. Let's be methodical and meticulous with this *slim* work. No need to rush... Let's build a full set of interlocking features and functions."

And to ask for a second base: "What if we made a parallel facility that *just did AppKit* at a fundamental level rather than going straight to Metal, and then built our Tug components on top of that. Of course, we can and should keep Metal as an option".

The user then drew the line that defines it: "I'm not suggesting we adopt AppKit widgets... not at all. However, there are non-UI portions of AppKit, like keyboard, the text system/NSTextInput, scrolling, and more. Not *widgets* that display look and feel.... but *technologies*!... the hard rule is that *no AppKit widgets with platform-specific look and feel* can be used."

The name is the user's: `slak`, from slim and AppKit.

---

## Evidence {#evidence}

**[F01] The census ranks the Workspaces card first among the cards it called read-only.** `tugslim/READING.md`: 260 MB of footprint and 4.55% of a core while idle, against Overview's 279 MB and 1.12% and Arcs' 186 MB and 0.87%. **(measured in the spike, 2026-12-19; not re-measured here)**

**[F02] The Workspaces card is not read-only.** Read from `tugdeck/src/components/cards/`:

- rows, groups and workspaces drag to reorder on a shared FLIP, and a row dropped on another workspace's header moves the card there (`cards-card.tsx`, its header comment and `useBlockReorder`);
- the list is one Tab stop with a roving cursor, a layout selection (Space, ⇧-arrow, ⌘-arrow), and Enter or a click to front a card;
- the workspace header carries a context menu and an inline rename that is a `TugInput` (`cards-space-header.tsx`), and the card imports `tug-popup-menu`, `tug-popup-button`, `tug-filter-field` and `tug-tooltip`.

The card is about 5,700 lines and composes some eighteen `tug-*` primitives, of which slim has two, list row and badge. **(verified, read from the code)**

**[F03] Slim's display list has five element kinds.** `tugslim/core/slim.h`: a quad (a rounded box with a solid or vertical-gradient fill and an inside border), an outer shadow, one line of text, and a group's begin and end, which composite their contents once at an opacity. Every element carries a stable id. **(verified, read from the code)**

**[F04] Slim's Metal renderer already draws boxes with Core Graphics.** `tugslim/metal/SlimRenderer.m` fills box shapes and gradients into a bitmap context and uploads them to its atlas, and glyphs are rasterized by Core Text the same way. The spike moved them there to match WebKit's pixels. **(verified, read from the code; the reason from the spike brief's [B09] revision)**

**[F05] The oracle's hardest gaps were Core Graphics and WebKit arithmetic.** `briefs/slim-fidelity-brief.md` [F01] and [F02] list them: 1/64 px layout, quarter-point glyph positions, extended-sRGB colour mixing, the opacity group's rounding, a dither on some flat gradients. A backend that draws with Core Graphics and Core Text directly should inherit some of these without code. That is inference; nothing has been drawn that way yet.

**[F06] The text-input seam is declared and empty.** `tugslim/appkit/SlimTextInput.h` restates `NSTextInputClient` over slim's ids, nothing adopts it, and `SlimView` forwards no input. **(verified, read from the code)**

**[F07] A display link and a resize do not mix, and a view that draws every frame holds the GPU driver's context.** `tugslim/READING.md`: on `CAMetalDisplayLink` a resize showed almost none of the frames drawn for it, and a continuously drawing Metal view held about 226 MB of driver context that an on-demand one gives back after two seconds. Settled, the Core Graphics ground read 65.8 MB against the slim ground's 79.5 MB. **(measured in the spike and the canvas arc)**

**[F08] `NSMenu` lets an item be drawn and not the menu.** `NSMenuItem.view` takes any view, but the menu's window, with its material, corner radius, border, shadow and padding, is the system's, and on macOS 26 and later that is the glass look. No public API replaces it. This is from knowledge of the API, not from a test on this machine.

**[F09] The deck's web menu already implements the behaviour a menu needs.** `tugdeck/src/components/tugways/tug-popup-menu` is a menu drawn and tracked entirely by the deck, so placement, dismissal, keyboard movement and submenus are specified by working code. **(verified that the component exists and the Workspaces card uses it; its behaviours were not enumerated for this brief)**

**[F10] The gallery and the oracle are in place.** `tugslim-gallery` takes `--page`, `--theme`, `--states`, `--out`, `--measure`, `--memory` and `--scale`; `just slim-oracle` compares slim's offscreen render with WebKit's per state by the fidelity brief's three rules; `just test-slim` is in `just ci`. **(verified, read from `tugslim/gallery/main.m` and the `Justfile`)**

---

## Decisions {#decisions}

**[B01] Slak is a second backend and a host layer under slim's one set of components.** The components stay C functions from state to a display list, and the token table, the gallery and the oracle are shared. Slak adds two things beneath them: a backend that plays the display list with Core Graphics into Core Animation layers, and a host view that brings AppKit's input and text technologies to the elements by their stable ids. It is not a second widget library beside slim's; two would drift. The spike's [B05] made the display list the boundary so that a second backend would be an addition and never a rewrite, and this is that addition.

**[B02] Slak takes AppKit's technologies and none of its look.** The hard rule, in the user's words: "no AppKit widgets with platform-specific look and feel can be used." Every pixel a slak surface shows is drawn by a Tug component through the display list. What slak takes from AppKit: `NSView` and `CALayer`, the responder chain and key events, the key-view loop, tracking areas and mouse events, scroll events and their physics, windows without chrome, and the text system. What it never uses: `NSButton`, `NSPopUpButton`, `NSMenu`, `NSScroller`, `NSTableView`, `NSSegmentedControl`, the system focus ring, system tooltips, or any other control that draws itself.

**[B03] The one exception is the text system's fields and views.** `NSTextField`, `NSTextView` and the field editor may be used, with their caret, selection and text colours set from Tug's tokens and their box and focus ring drawn by slak. Editing, input methods, undo and selection are where the spike's evidence says native efforts stall, and these views show almost nothing of their own. This revises the spike's [B07]: the seam of [F06] is filled by AppKit's text system, in a later piece, rather than left empty. CodeMirror surfaces stay web, as before.

**[B04] There is no `NSMenu` in a slak surface.** Context menus and popup menus are slak components in a borderless window of their own, written in Objective-C over Core Graphics and Core Animation. The user called the system's frame [F08] a dealbreaker. Rebuilding the tracking loop, placement, dismissal, submenus and type-to-select is a known quantity [F09]. The app's menu bar is outside this rule and stays `NSMenu`.

**[B05] Metal stays, and each surface names its backend.** The deck's ground stays on `SlimView` and Metal, untouched. Slak is the base for interactive surfaces made of rows and controls that change now and then; Metal is for anything that redraws every frame. A surface is built on one or the other, never both in one view.

**[B06] Slak has no display link. What moves gets a layer of its own, and Core Animation moves it.** A scroll, a FLIP and a menu's arrival are layer moves the compositor makes, with no redraw per frame, as the host already moves cards. Content redraws only when its state changes. This is what keeps slak clear of both readings in [F07].

**[B07] Slak is judged by the same oracle and the same three rules.** The gallery renders every existing page offscreen through the slak backend, and `just slim-oracle` judges it against WebKit by geometry, flat areas and edges, as `briefs/slim-fidelity-brief.md` decided, over the six primitives and the two themes. Both backends stay green. Where slak matches WebKit without a rule the Metal renderer needed [F05], the report says so, since that is the measure of what the backend buys.

**[B08] Every capability is shown in the gallery and checked there before any card is attempted.** This is the user's method for the whole of slak: stepwise, each piece a complete, working feature with its states in the gallery and its checks in the repository. The Workspaces card is taken up only after every promised piece below has landed. Nothing in `Tug.app` changes until then.

**[B09] The first piece is the foundation: the backend, the host view, and a scrolling list.** It is the smallest set on which the feel of AppKit-hosted Tug components can be judged:

- the Core Graphics backend for all five element kinds [F03];
- the host view: hit-testing by stable id, hover, press, a focus ring drawn by slak, Tab into and out of the view, and arrow keys moving a cursor through a list;
- scrolling a list of rows longer than its view, with AppKit's momentum and rubber-banding and no platform scroller.

It ends at the user's test of the feel in the gallery window, with slak's memory and redraw cost set beside the Metal gallery's.

**[B10] Scrolling takes AppKit's physics and draws its own scroller, or none.** The first thing to try is `NSScrollView` with its scrollers hidden, which should keep momentum, rubber-banding and responsive scrolling while showing nothing of the platform. `NSScrollView` and `NSClipView` draw nothing themselves, so they are technologies under [B02]. If hiding the scrollers loses the physics, slak handles the scroll events' phases itself.

**[B11] Slak lives in `tugslim/slak/`, with `slak_` for C and `Slak` for Objective-C classes.** It is a peer of `metal/` and `appkit/`, built into `libtugslim.a` by `tugslim/scripts/build.sh` under the same flags, tested by `just test-slim`. The gallery takes `--backend slak|metal`, with Metal the default so nothing existing changes. C and Objective-C only, as the spike's [B10] decided.

**[B12] The cycle's promise of a "first read-only surface" is replaced.** The census's ranking [F01] stands, and Workspaces is still the first card. What changes is what comes before it: this foundation, then the pieces listed under Exit.

---

## Open Questions {#open-questions}

- **Does an `NSScrollView` with hidden scrollers keep its physics on macOS 15 and 27?** [B10] expects so and names the fallback. The scrolling step answers it.
  **Answered in part (2026-12-19, macOS 27.0.1; macOS 15 not read):** the structure holds, and the feel is read at a trackpad. Hiding the scrollers takes nothing from how the scroll view is set up: it scrolls its document with `hasVerticalScroller` off, its stretch past either end allowed, and a document that declares itself fit for responsive scrolling, because a scroll moves the rows' layers and draws nothing. Momentum and rubber-banding are AppKit's tracking of the gesture events the window server delivers, and no event made inside the process reaches that tracking: handed straight to the scroll view, a gesture's first event moves it and the rest do nothing; put on the application's queue, the events never reach a view. That holds with the scrollers shown as well, so it says nothing against hiding them; it means no machine check can read the physics, and the gallery's `--backend slak --page scroll` is where it is read, by hand. **Revised twice (2026-12-19 and 2026-12-20):** a click during the glide after a fling did not stop it, and for a day `SlakView` left responsive scrolling and dropped the rest of a glide when a press landed. That was backed out. In native apps a click does not stop a glide either; two fingers resting on the trackpad or a wheel notch does, inside AppKit's own tracking, and a press ended slak's glide only because slak had left responsive scrolling, where AppKit ends a glide itself. The readings that show it are in `tugslim/READING.md` under *AppKit beside slak* (R2 to R5). So `SlakView` is back in responsive scrolling, the phases are not handled in `SlakView`, and the fallback stays unbuilt. The list needed one thing the brief did not name: a view of several hundred rows draws only the rows near what is seen and drops the bitmaps of rows that go far, so a list of 600 holds a few screens of row bitmaps rather than all of them.
- **How much of WebKit's arithmetic does the Core Graphics backend match unaided?** [F05] is inference. The oracle's first run through the backend answers it, state by state, and decides which of the Metal renderer's corrections the backend must carry too.
  **Answered (2026-12-19):** all of it that the oracle judges. On its first run the backend passed all 188 states in both themes, as the Metal renderer does, with fewer pixels off WebKit's than Metal's in 167 of them. It needed none of the Metal renderer's colour, glyph-placement, smoothing, dither or opacity corrections. It carries only what is geometry rather than arithmetic: box edges snapped to device pixels, the bleed-avoidance inset, and the baseline on a whole device pixel. The oracle's report lists each correction and where slak stands on it.
- **How fine should the layers be?** [B06] gives a moving thing a layer of its own. Whether a still list is one layer or one per row is a trade between backing-store memory and redraw area, and the memory reading at the gate is what settles it.

  **Answered (2026-12-19, macOS 27.0.1): one layer per row**, read in `tugslim/READING.md` under *Slak beside Metal*. A still list as one layer holds the same pixels its rows would and gives nothing back: a long list cannot be one bitmap at all (600 rows would be 840×66,938 pixels, past a texture's 16,384), and a short one would redraw every row for a change to one, where a row redraws in 0.065 ms. The layers themselves cost nothing `footprint` can see; slak's memory is its pixels, each bitmap held twice, once as slak's image and once as Core Animation's copy, and the GPU driver's context Metal holds around each change is absent. A list longer than a few screens keeps bitmaps only for the rows near what is seen. Halving the pixels by drawing into the layer's own backing store is left open.

---

## Non-goals {#non-goals}

- **A second set of components.** Rejected by [B01].
- **Any AppKit control that draws itself.** Rejected by [B02], with the text exception of [B03].
- **`NSMenu` with custom item views.** Considered and rejected: the items could be Tug's and the frame could not [F08], [B04].
- **System menus on slak surfaces.** Offered and rejected by the same rule.
- **Replacing Metal, or moving the canvas to slak.** [B05].
- **Text fields, menus, drags, icons, tooltips and the data road in this piece.** Each is a later piece [B08].
- **Anything in `Tug.app`.** This piece is gallery-only [B08].
- **The Workspaces card.** After every piece below.
- **VoiceOver.** Still deferred, as in the spike's [B01]; slak makes it cheaper later and no part of it is built now.

---

## Exit {#exit}

**An arc**, `slak-foundation`. A sketch of its steps, in order:

1. `tugslim/slak/` and the Core Graphics backend [B11]: the display list's five element kinds played into a bitmap context, offscreen first, with unit tests over small lists. The gallery's `--backend slak` writes the same PNGs the oracle reads.
2. The oracle through the backend [B07]: `just slim-oracle` run over both backends, the gaps closed until both are green, and the report saying which of WebKit's rules the backend met unaided.
3. The host view: a `SlakView` that holds layers, redraws an element's layer when its state changes, and hit-tests a point to a stable id, with tests that read the result without a window.
4. Pointer and keys: hover and press through tracking areas and mouse events, the focus ring as a slak-drawn element, Tab into and out of the view, and an arrow-key cursor over a list, shown on a gallery page of the six primitives made live.
5. Scrolling [B10]: a gallery page with a list of several hundred rows, AppKit's physics, a slak-drawn scroller or none, and the answer to the first open question.
6. The reading: slak's footprint settled and while scrolling, and its redraw cost, beside the Metal gallery's, written into `tugslim/READING.md`, with the layer question of [B06] answered from it.

The arc ends at the user's test of the feel in the gallery window [B09].

The pieces promised beyond it, each briefed after the gate and each shown in the gallery before the next:

- The text field, on AppKit's text system, against `TugInput` [B03].
- Menus, context and popup, as slak components in a borderless window [B04].
- Drag to reorder, with layer moves for the FLIP.
- Icons, which slim has never drawn.
- The data road: how a host-side view gets the deck's state without a page.
- The components the Workspaces card needs beyond the six.
- The Workspaces card, drawn by slak in the shipping app.

Promised much later, after the Workspaces card has shipped, and only on the user's decision to reverse the spike's non-goal that keeps CodeMirror surfaces on the web (`briefs/slim-spike-brief.md` [B07]):

- A CodeMirror surface moved to slak, the composer first, since it sits on a card's edge.
