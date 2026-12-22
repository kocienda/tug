<!-- tug-brief: 11db340e -->
# Icons in slim and slak

**Purpose:** Slim has never drawn an icon, and almost every Tug surface wears them. This brief settles how slim draws vector shapes, where the icons come from, and which components gain them.

---

## Purpose {#purpose}

`briefs/slak-foundation-brief.md` promised this piece as "Icons, which slim has never drawn". It is one of the capabilities that must be in the gallery, and checked there, before the Workspaces card is attempted (that brief's [B08]).

The user settled its shape by answering six questions. In the user's words: a "general vector element. sure. *must* support SF Symbols too"; and of the icon set, "all of lucide, I think. that would be 😍. Do we have the licensing rights to do that?"

---

## Evidence {#evidence}

**[F01] The display list has no element that can carry an icon.** `tugslim/core/slim.h` has five kinds: quad, shadow, text, group begin and group end. **(verified, read from the code)**

**[F02] The ported components have no icon fields.** In `tugslim/core/slim_components.h` the push button, badge, segmented control and list row take labels only, and the chip has no ✕. The deck's versions have them: `icon` on the badge and the segmented control (which also takes `iconPosition` and icon-only items), a leading accessory on the list row, a `TugIconButton` as the chip's ✕, and an icon subtype of `TugButton`. **(verified, read from the code)**

**[F03] The deck draws lucide's icons with one set of conventions.** A 24×24 grid, a 2-unit stroke with round caps and joins, no fill, and `currentColor`. Callers change the stroke width: 1.5, 2, 2.5 and 3 all occur. A few shapes carry a fill of their own, and Tug's one glyph, `operator` in `tugdeck/src/components/tugways/tug-icons.tsx`, sets a 1.7 stroke on one of its shapes. **(verified, read from the code)**

**[F04] Two lucide versions are installed, and they differ.** `lucide-react` is 1.21.0 and `lucide` is 0.564.0. Of `lucide-react`'s 1,737 icons, 1,580 have the same shapes in `lucide`, 69 differ and 88 have no icon of that name there. The deck draws nearly everything from `lucide-react`; four files import `lucide`, for its raw shape data. **(verified, by comparing the two packages' data)**

**[F05] `lucide-react` carries the raw shapes too.** Each of its 1,737 icon modules exports `__iconNode`, the list of tags and attributes the icon is made of. A further 248 modules are old names that re-export a current icon. The export's name marks it as internal, so a later release could move it. **(verified in 1.21.0)**

**[F06] All of lucide is small.** Its 1,737 icons are 6,933 shapes, whose attribute text comes to about 213 KB. The checked-in token table, `tugslim/core/gen/tokens.c`, is already 1.3 MB. The shapes use seven tags: `path`, `circle`, `rect`, `line`, `polyline`, `polygon` and `ellipse`. The paths include elliptical arcs and both kinds of Bézier curve. **(verified; the path commands were tallied over 0.564.0's data)**

**[F07] The licences allow all of lucide to ship, on condition of a notice.** Lucide is ISC: use, copy, modify and distribute, provided the copyright and permission notice appear in all copies. The icons derived from Feather are MIT, copyright Cole Bemis, with the same condition. Neither is GPL. **(verified, read from `node_modules/lucide-react/LICENSE`)**

**[F08] Tug's notices do not yet carry those texts.** `THIRD_PARTY_NOTICES.md` lists both lucide packages as ISC in its generated half, and that half prints one ISC text with `<year> <copyright holders>` in place of the names. Feather and Cole Bemis appear nowhere. The hand-written half has an entry with its own text for each thing adopted into the checkout, which is what a checked-in icon table is. **(verified, read from the file and `scripts/third-party-notices.ts`)**

**[F09] Apple licenses SF Symbols for this use, with limits.** Section 2.10 of the Xcode and Apple SDKs Agreement licenses "System-Provided Images" solely "for the purpose of developing Applications for Apple-branded products that run on the system for which the image was provided". They, and anything confusingly similar, may not go into app icons or logos or be used as a trademark, and any restriction the Human Interface Guidelines put on a symbol applies. **(verified, read from Apple's PDF on 2026-12-22; this is a reading, not legal advice)**

**[F10] A symbol draws into a Core Graphics context in any one ink.** A scratch program drew `xmark`, `eye` and `folder.badge.plus` through `NSImage` into an offscreen bitmap at 1x and 2x, then filled them with a colour, and every covered pixel took the ink. An unknown name gives no image. A symbol's box is its own: at 16 points `xmark` is 17×16 and `eye` 25×17, each with an alignment rectangle inside. **(verified on macOS 27; 15 and 26 not tried)**

**[F11] The oracle cannot judge a symbol.** It compares slim with the deck in WebKit, and the deck draws no SF Symbols. Its three rules (geometry, flat areas, edges) were set on boxes and text, and no icon has been measured by them. **(verified, read from `briefs/slim-fidelity-brief.md` and the oracle)**

---

## Decisions {#decisions}

**[B01] The display list gains one general vector element.** It is a shape placed in a box, with an ink, a stroke width, and stroke or fill. A shape is path data on a grid of its own, and an icon is a shape that comes from a table. A component can also push a shape it made itself, so that later pieces such as the slot badge and the sparkline need no new element. Each part of a shape may set its own fill and stroke width [F03], and parts are painted one after another, as SVG paints them. Like text, a vector element never takes the pointer: the box behind it does.

**[B02] The same element draws SF Symbols.** The user requires it. A symbol is named in the element by its system name, with a size and a weight, and the backend asks the system for it when it draws. `slim.h` therefore still knows nothing of AppKit. Symbols are never copied into slim's tables: [F09] licenses them on the system that provides them, and drawing them from the running system stays inside that.

**[B03] A symbol is a glyph and not a widget, so the foundation's hard rule stands.** That rule (`briefs/slak-foundation-brief.md` [B02]) bars controls that draw themselves with the platform's look. A symbol drawn in Tug's ink, in a Tug component's box, brings no control with it. Lucide stays the icon set of the ported components, because they are ports of the deck. A symbol is there for a surface that chooses one.

**[B04] Symbols are drawn in one ink.** The colour is the component's token, as for a lucide icon. The hierarchical, palette and multicolour renderings are out until a surface needs one.

**[B05] All of lucide ships in slim.** That is the 1,737 icons, the 248 old names that stand for some of them, and Tug's `operator`. The licences allow it [F07] and it costs little [F06]. What it buys is that any icon name the deck holds will draw in slim, with no list to maintain.

**[B06] The table is generated from `lucide-react`'s own data.** There were three options:

- `lucide-react` at the installed version, through `__iconNode` [F05]. This is what the deck draws, so slim and the deck cannot disagree.
- `lucide`, whose data export is public. Its installed version is older, and 69 icons would differ from the deck's and 88 would be missing [F04]. Raising it to 1.21.0 would fix that and leave two versions to keep in step by hand.
- A download from the lucide project, which adds a third source.

The first is chosen. The risk is the internal export, and it is contained: the version is locked, the output is checked in, and the generator fails loudly when an icon module has neither shapes nor a name it re-exports.

**[B07] The table is checked in and linted for staleness, as the tokens are.** A tool beside `tugslim/tools/tokens.ts` writes C under `tugslim/core/gen/`, and its `--check` joins `scripts/lint-checks.sh`. So building slim never needs bun, and a lucide upgrade that is not regenerated fails lint.

**[B08] An unknown name draws nothing.** This is the deck's rule for lucide names (`tug-named-icon.tsx`), and it holds for symbols too, since the set differs between macOS versions. Slim says whether a name is known, so a caller can choose another.

**[B09] The notices are put right in the same arc.** The hand-written half of `THIRD_PARTY_NOTICES.md` gains a Lucide entry with the real copyright lines, the ISC text, and the Feather notice with its MIT text [F08]. SF Symbols are not redistributed and need no entry.

**[B10] Both backends draw both kinds.** Slak strokes and fills in place with Core Graphics. Metal draws the shape with Core Graphics into its atlas, as it already does boxes and glyphs. The foundation's [B07] keeps both green.

**[B11] These components gain icons, each by its deck stylesheet:**

- the push button: icon only, and icon with label;
- the badge's leading icon;
- the segmented control's icon, including icon-only segments and the icon's position;
- the chip's ✕;
- the list row's leading icon.

Sizes and inks come from the token table by the names the stylesheets use. The chip's ✕ takes hover and press as the button it is.

**[B12] The oracle's three rules judge lucide icons unchanged.** Each component's new states join its page, and a page of bare icons covers the sizes, the stroke widths in use, every shape tag, and `operator`. If thin strokes miss a rule, the miss is brought to the user with its numbers. The rules are not loosened in the arc.

**[B13] Symbols are judged by facts and by eye.** Tests check that a symbol draws in the ink asked for and nowhere outside its box, that its placement is what was asked, and that an unknown name draws nothing. They run in the lab on macOS 15, 26 and 27, and compare no pixels between systems, since Apple redraws symbols. A gallery page shows symbols beside lucide icons at each size for the user to look at.

---

## Open Questions {#open-questions}

- **What point size makes a symbol sit right in an icon box?** A lucide icon fills a square of known size, while a symbol has its own width and alignment rectangle [F10]. Start by centring the alignment rectangle in the box and choosing the size at which common symbols look as large as lucide's beside them. The gallery page of [B13] settles it, by the user's eye. **What the page starts from:** 0.8 of the icon box's side as the point size, at weight 500. Over twenty symbols with a lucide counterpart, measured on macOS 27, that is about 5% smaller than the icon, with lines 2.1 grid units wide against lucide's 2. A wide symbol such as `eye`, or one with a badge, is wider than the icon's box, so a symbol's box is a quarter larger on the same centre.
- **Do thin strokes pass the edge rule?** Nobody has measured one [F11]. The first oracle run over the bare-icon page answers it, so that page comes before the component work. **Answered: they pass, with the rules unchanged.** On macOS 15, 26 and 27, in both backends and both themes, every state of the page passed, strokes of 1.5 to 3 at 12 and 16 points included, and no pixel was more than 2 levels from WebKit's. What it took was starting a shape on the nearest whole device pixel, as WebKit starts an `<svg>`.

---

## Non-goals {#non-goals}

- **Animation.** Spinners, progress indicators, the badge's copy-to-check fade and SF Symbols' own effects are all out.
- **The slot badge, the sparkline and the theme swatches.** They can build on [B01], and belong with the components the Workspaces card needs, entry 10 of the cycle.
- **The filter field and buttons inside rows.** Also entry 10.
- **A chosen subset of lucide.** Offered, and the user took all of it.
- **SF Symbols in place of lucide in the ported components.** [B03].
- **SF Symbols in an app icon, a logo or a mark.** Apple's terms forbid it [F09].
- **Bringing the deck's two lucide packages to one version.** The drift [F04] is real and is the deck's, not slim's. Nothing here depends on it.
- **A general SVG reader.** The generator reads lucide's seven tags at build time. Slim never parses SVG as it runs.
- **Anything in `Tug.app`.** Gallery only, as for every piece before the Workspaces card. The one exception is the text of the notices [B09].

---

## Exit {#exit}

**An arc**, `slak-icons`. A sketch of its steps, in order:

1. The vector element in `slim.h` and the display list, with its tests over small lists.
2. The generator, the checked-in table of all of lucide with its old names and `operator`, lookup by name, the staleness check in lint, and the notices [B09].
3. Drawing it in both backends, a gallery page of bare icons, and the oracle's first run over that page, which answers the thin-stroke question before anything is built on it.
4. SF Symbols in both backends, with their tests and their gallery page [B13].
5. The push button's icons, and the chip's ✕, with their oracle states.
6. The badge, the segmented control and the list row, with theirs.
7. The verdict in the lab on macOS 15, 26 and 27: `just test-slim` and `just slim-oracle`.

The arc ends with the user looking at the symbols beside the lucide icons in the gallery, which settles the first open question.
