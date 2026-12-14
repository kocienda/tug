<!-- tug-brief: ae6967bf -->
# The folio renderer: `tugtool folio render`

**Purpose:** Draw a folio sheet, as `tuglaws/folio.md` and `folio.json` define it, into a self-contained SVG and a PNG, without changing a byte of how any chart or diagram draws today.

---

## Purpose {#purpose}

The user asked for "a folio renderer in tuggraphics kept apart from the diagram pen, with `tugtool folio render <sheet> --out <file>` writing SVG and PNG". The renderer draws the paper, the title, the windows in putty (each holding a picture, a `tugdiagram` spec or a `tugchart` spec drawn "in the folio's inks, not the user's theme"), the three voices, the callouts ("laid on both sides so no two leaders cross") and the colophon.

The constraint is the cycle's: "the existing tugchart and tugdiagram looks, tuggraphics' diagram pen, the color roles and the themes must not change at all."

`folio-spec-brief.md` settles what a sheet is, including its grid, voices, inks and sheet format. This brief settles how one is drawn.

---

## Evidence {#evidence}

**[F01] `tuggraphics` is layered, and the pen belongs to the diagrams.** Layer 0 (`src/draw/`) is a JSON drawing language and its SVG writer. Its colours are `ColourRole` classes, resolved for a standalone file by a `Palette` (`draw/svg.rs`). `chart/` and `diagram/` compile into layer 0. `diagram/pen.rs` "owns the diagrams' look". **(verified, read)**

**[F02] A chart or diagram can be compiled and written with any palette.** `tugtool chart render` (`tugrust/crates/tugtool/src/chart.rs`) validates a spec, compiles it with `compile_with` against a `FaceMeasurer` built from embedded woff2 faces, and writes a standalone SVG whose `<style>` resolves the role classes through a `Palette`. `RenderOpts.id_prefix` keeps two figures' ids from colliding on one page. **(verified, read)**

**[F03] Text is measured by four fixed type roles.** `TypeRole` is `Title`, `Label`, `Value` and `Mono` (`measure.rs`), and `FaceMeasurer::from_woff2` maps each role to one face. The folio's voices use faces those roles do not carry: Plex Sans Medium, Plex Serif Italic and Plex Serif SemiBold Italic. The face parser in `face.rs` (`Face`, built on `allsorts`) is private to the crate. **(verified, read)**

**[F04] The current look is pinned by golden files.** `tugdeck/crates/tuggraphics/tests/` has `chart-golden/`, `diagram-golden/` and `golden/`, driven by `golden.rs`, `chart.rs` and `diagram.rs`. **(verified, listed; that they cover every form is not checked)**

**[F05] There is no rasteriser in the tree.** No crate depends on `resvg`, `tiny-skia` or a PNG writer. **(verified, grep of the `Cargo.toml` files)**

**[F06] `tuggraphics` must stay outside the `tugrust` workspace and must build for WASM.** Its `Cargo.toml` says so, and `allsorts` sits behind the `font` feature so the WASM build does not carry it. **(verified, read)**

---

## Decisions {#decisions}

**[B01] The renderer is a new module, `tuggraphics::folio`, beside `chart` and `diagram`, and it does not use `diagram/pen.rs`.** It owns the folio's look the way the pen owns the diagrams'. It sits behind the `font` feature, because it measures real faces, so the WASM build is unchanged.

**[B02] The folio writes its own SVG for everything that is not a figure.** That covers the paper, the windows, every voice, the callouts and the colophon. It writes literal hex inks from `folio.json`, not role classes. Layer 0, its role list, and its SVG writer are not extended, because extending them would be a change to the chart and diagram machinery that this cycle rules out. Every number goes through the crate's own formatter (`num.rs`), as the rest of the crate does, so the bytes are stable.

**[B03] A figure in a window goes through the existing chart and diagram compilers, unchanged.** Each figure is validated and compiled with `compile_with`, then written by `render_svg` with the paper's own role map from `folio.json` as its `Palette`. Each figure gets its own `id_prefix`, and the result is nested as an `<svg>` inside its window, scaled to fit. The figure keeps its shape and takes the folio's inks. Nothing in `chart/`, `diagram/` or `draw/` is edited.

**[B04] The folio measures its own faces.** It needs a measurer keyed by voice, not by `TypeRole`. The arc either exposes `face.rs`'s `Face` within the crate or adds a sibling measurer over it. Either way, the four existing roles and `FaceMeasurer`'s behaviour stay the same.

**[B05] Callouts are laid by the renderer, not by the sheet.** A sheet gives each callout its name, an optional one-line note, and its dot as a point within the window's drawing. The renderer then:

1. puts each callout on the side of the drawing its dot is nearer;
2. orders each side's callouts by the dots' heights, so no two leaders on a side cross;
3. spaces them in the margin;
4. draws each leader straight from the words to the dot, in the callout cyan, 5 px wide, with no casing, in front of the drawing.

When a side cannot hold its callouts, the renderer moves the furthest-in callout to the other side. If that still cannot be laid, it prints a warning rather than drawing a crossing.

**[B06] The SVG is self-contained.** It draws the same when opened as an `<img>` on a page that has none of Tug's fonts. Pictures are embedded as data URIs. The faces are embedded too, subset to the glyphs the sheet uses, unless the arc finds outlined text renders more faithfully. The site arc depends on this.

**[B07] PNG is rasterised by `resvg` (with `tiny-skia`), in `tugtool` only.** Both are MIT/Apache-2.0 licensed, so they meet the permissive-only rule. Keeping them in `tugtool` keeps the crate light, and keeps the rasteriser out of the WASM build and out of tugcast. The PNG is drawn from the same SVG bytes, so the two cannot disagree.

**[B08] The command is `tugtool folio render <sheet> --out <file>`.** It writes both files: `<stem>.svg` and `<stem>.png` beside each other, whichever extension `--out` was given. `--scale` sets the PNG's scale (default 1, which is 3600 × 2100). Its report follows `chart render`'s: one `wrote …` line per file, then `warning:` lines for anything the renderer had to repair or could not lay. `--json` carries the same.

**[B09] The cycle's constraint is proved by the golden files.** Every file under `tests/chart-golden/`, `tests/diagram-golden/` and `tests/golden/` is byte-identical at the arc's end, and `palette.json` and the theme CSS show no diff. The folio gets golden files of its own: the two specimen sheets from `folio-spec`, as SVG.

---

## Open Questions {#open-questions}

- **Embedded faces or outlined text in the SVG** ([B06]). Embedded subset faces keep the file smaller and the text selectable, while outlined text is certain to render the same everywhere. Settle it by drawing the specimen both ways and opening each as an `<img>` in Safari and Chrome.
- **Whether `resvg` reads the faces as embedded.** If `resvg` cannot use a data-URI woff2 face, the PNG path loads the faces into its font database directly, or rasterises the outlined form. The first draw of the specimen settles it.
- **The tracking unit** that `folio-spec` states is first confirmed here, against `liven/notebooks/skull/out/01-schematic.png`.

---

## Non-goals {#non-goals}

- **Editing the pen, layer 0, the colour roles, the palette, or the chart and diagram compilers.** See [B02] and [B03]. A folio that needs a capability from them gets it in the folio module, or not at all, within this cycle.
- **A folio in the Session card or the WASM build.** This cycle only renders folios to files.
- **Animation.** A folio is a still, and nothing on it uses `motion`.

---

## Exit {#exit}

**An arc, `folio-render`, which waits on `folio-spec`.** A first shape:

1. Draw the paper, grid, windows and voices from the cream specimen.
2. Nest a chart and a diagram in the folio's inks.
3. Lay the callouts.
4. Add the brown paper.
5. Add the `tugtool folio render` verb and the PNG.
6. Add the folio golden files, and check the existing golden files are unchanged.

The site arc waits on this one, because it places what this arc draws.
