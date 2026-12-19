<!-- tug-brief: c27a04f1 -->
# Slim fidelity: what the oracle's green means

**Purpose:** The slim oracle's bar was zero differing pixels against WebKit, and every page is red against it for reasons no eye can see. This brief says what success means instead, and what the oracle must do to enforce it.

---

## Purpose {#purpose}

The arc `slim-spike` ported six deck primitives to slim (push-button, switch, chip, badge, list-row, segmented-control) and built `just slim-oracle`, which draws every state of each in WebKit and in slim at 2× and diffs the two. The bar set for it was "no pixel different".

Chasing that bar turned into reproducing undocumented WebKit and Core Graphics arithmetic rather than CSS semantics. After a day of it every box has the deck's size and every page is still red, by between 3,935 and about 81,000 pixels. The user asked for a definition of success to be agreed before any more work, and for that definition to be what the oracle enforces.

---

## Evidence {#evidence}

All pixel figures below are from the oracle run of 2026-12-19 15:13 on the `slim-spike` worktree (`tugslim/build/oracle/`), over 188 states: 94 in each of ironclad and sloop. "Levels" are steps of a channel, 0 to 255, and a pixel's difference is its largest channel difference.

**[F01] WebKit's drawing follows rules that are not CSS, and slim now implements the ones found.** Measured during `slim-spike` Step 4 and reported by the user; not re-measured for this brief.

- Layout: positions truncate to 1/64 px, text widths round up to 1/64 px, and `line-height: normal` rounds ascent, descent and line gap separately.
- Text: glyph x is truncated to a quarter point, and optional ligatures are off under `letter-spacing`.
- Colour: `color-mix()` mixes in extended sRGB, unclamped.
- Opacity: an `opacity` group composites as round(s·a8/255) + round(d·(255−a8)/255).
- Boxes: the background shrinks 1 device px under an opaque border at least 2 device px wide, and every background layer paints under the border.

**[F02] Core Graphics dithers some flat gradients and not others, by a rule nobody has found.** A one-colour gradient is dithered on flush rows and drawn flat on a bordered, rounded pill. Reported by the user from the same work.

**[F03] Nine tenths of what differs is one level.** In ironclad 103,310 pixels are off across the six pages: 93,992 by exactly 1 level (91%), 8,531 by 2 to 23, and 787 by 24 or more. Sloop has the same shape. **(verified, by histogram over the web and slim pictures)**

| Page (ironclad) | Off | Exactly 1 | 2–23 | 24 or more |
|---|---:|---:|---:|---:|
| push-button | 9,031 | 7,682 | 1,303 | 46 |
| switch | 3,935 | 3,598 | 308 | 29 |
| chip | 4,299 | 4,070 | 213 | 16 |
| badge | 8,605 | 6,777 | 1,733 | 95 |
| list-row | 71,178 | 66,664 | 4,380 | 134 |
| segmented-control | 6,262 | 5,201 | 594 | 467 |

**[F04] Flat areas never differ by more than 2 levels.** Calling a pixel flat when the web picture's 3×3 neighbourhood spans at most 3 levels in every channel, the largest flat difference is 1 in ironclad and 2 in sloop, on any page. Nearly all of it is the dither of [F02] on list-row: 41,523 flat pixels in ironclad and about 50,400 in sloop, most in `list-row/pill/selected` and `list-row/pill/selected-hover`. **(verified)**

**[F05] Three things on the pages are defects, not rounding.** **(verified, the first two also by looking at ironclad's diff pictures)**

- Segmented-control: slim draws no divider. The deck draws a pipe between adjacent unselected segments (the `::before` rule for `data-selection="single"` in `tugdeck/src/components/tugways/tug-segmented-control.css`), and `tugslim/core/components/slim_segmented_control.c` has nothing for it; where the web picture has the divider's colour, slim's has the ground. It shows only in the five `segmented-control/sizes/*` states, because those select the first segment and leave two unselected neighbours; the other states select the middle one, which hides both seams.
- Badge: in `badge/sizes/2xs`, the one state with 8 px text, the stem of the "d" in "Ready" sits a fraction of a device pixel apart in the two pictures, 17 to 62 levels off over 41 to 50 px. The cause was not found.
- List-row: every list-row state's web box is shorter than slim's, by 0.01875 px in the ten two-line states and 0.00625 px in the two one-line states. The report prints it as `-0.0`.

**[F06] Connected groups of pixels over 16 levels separate the defects from everything else, with a wide gap.** Grouping 8-connected pixels that differ by more than 16: in every state outside [F05] the largest group is 4 px or fewer, and in each of the twelve segmented-control and badge states of [F05] the largest is 41 to 108 px. **(verified)**

- At more than 24 the gap closes on one side: sloop's dividers differ by only 8 to 23 levels, so four of sloop's five divider states show no group over 4 px.
- At more than 12 it closes on the other: `push-button/tinted/active` and `push-button/toggle/on` in sloop each show four 11 px groups at their corners, 13 to 16 levels off.

**[F11] The same holds on the other eighteen themes, with one wider rounding group.** The oracle was run over every other theme in slim's token table, 1,692 more states, and scored by the rules below. No flat pixel differs by more than 2, no pixel outside the divider and 2xs states differs by more than 48, and those states' largest groups are 37 px or more in every theme. Outside them the largest group over 16 levels is 4 px or fewer in every state but two: `badge/outlined/action` and `badge/ghost/action` in frigate, where one row along the top of a glyph is 19 to 23 levels off over 8 px. That is coverage rounding like the rest, larger because frigate's action colour stands further from its ground. **(verified; the cause of the 8 px group is inference from its pixel values)**

**[F07] No pixel outside the defects differs by more than 64.** The only pixels over 64 are in `segmented-control/sizes/lg`: 8 in ironclad and 20 in sloop. The largest difference elsewhere is 49, on list-row. **(verified)**

**[F08] The oracle today passes a page only at zero.** `tugdeck/scripts/slim-oracle.ts` prints one TAP unit per theme and page, twelve in all, `ok` only when the page's `off` count is 0. `tugdeck/scripts/slim-oracle-pixels.ts` counts `off` (any difference), `differing` (over `SAME_WITHIN`, 24), `max` and `meanDelta` per region, and has no notion of flat, edge or connected group. The report's first paragraph says "The bar is no pixel different". Both files exist only on the `slim-spike` branch. **(verified, read from the code)**

**[F09] Zero would pin slim to one build of WebKit and Core Graphics.** The rules of [F01] and [F02] are implementation arithmetic, and this host runs macOS 27 while the app's deployment target is 15.0. A zero reached here could go red on another OS with no change in slim. This is inference; nothing was run on a second OS.

**[F10] The readings in [F03] to [F07] came from scratch scripts, not from the oracle.** They read the oracle's PNGs and `report.json` through `readPng` and were not kept. The classifier this brief decides on does not exist in the repository yet.

---

## Decisions {#decisions}

**[B01] Success is judged per state and per class of pixel, and a state passes only when all three rules hold.** Geometry [B02], flat areas [B03] and edges [B04]. The argument: a green must fail on everything a person could see or a port could get wrong (a wrong colour, a missing layer, a misplaced glyph, a box of the wrong size) and pass what only Core Graphics itself could reproduce [F03]. One threshold over every pixel cannot do both, because a fill 10 levels wrong is a defect and a glyph edge 10 levels off is rounding.

**[B02] Geometry is exact.** A state's web box and slim box agree in x, y, width and height to within half a layout unit, 1/128 px. Slim already reproduces WebKit's 1/64 px layout [F01], so any larger difference is a rule still unmatched. The two-line list-row states fail this today [F05] and are to be fixed, not allowed for; the one-line states' 0.00625 px is inside it.

**[B03] Flat areas are within 2 levels.** A pixel is flat when the web picture's 3×3 neighbourhood spans at most 3 levels in every channel, and a flat pixel may differ by at most 2. This is the measured worst today [F04], so it lets dither and blend rounding through and nothing else.

**[B04] Edges carry no group and no outlier.** Among all pixels of the state, no 8-connected group of pixels differing by more than 16 levels is larger than 12 px, and no pixel differs by more than 64. The user agreed this rule at 24 levels and 4 px. It is written at 16 levels because at 24 it passes four states of a known defect [F06], and at 12 px because rounding reaches 8 px on a high-contrast theme [F11]; over twenty themes the largest rounding group is 8 px and the smallest defect group is 37 px, and 12 leaves room on both sides. It is revisited if a new primitive's rounding groups exceed 8 px.

**[B05] The exact count stays in the report as a reading.** `off` and `max` are still printed per state and per page, so the distance to zero stays visible. They no longer decide anything.

**[B06] The oracle's verdict is one TAP unit per theme and state.** 188 units in place of twelve, each `ok` or `not ok` by [B01], and a `not ok` names the rule that failed and its figure (`geometry Δh -0.019`, `flat 212 px over 2, max 9`, `edge group 108 px`, `edge 20 px over 64`). A red is then named by `tugtool test last --failures` without opening the report. A page that could not be read at all fails every one of its states.

**[B07] The report states the definition and shows the verdict.** Its opening paragraph gives the three rules and their thresholds in place of "no pixel different". The summary table gains passed and failed states per primitive and theme; the per-state table gains a verdict column and the largest flat difference and largest edge group beside `Off` and `Max`. `report.json` carries the thresholds and each state's verdict and failed rules. `SAME_WITHIN` and the `Visible` columns go, since [B04] replaces what they approximated.

**[B08] The three defects of [F05] are fixed in slim.** The divider, the 2xs badge label and the list-row height are ordinary port bugs, and the definition exists to make exactly these red: 16 states a theme today, 32 of the 188. The arc ends with the oracle green over all 188 states.

**[B09] This is an arc of its own, opened after `slim-spike` joins.** `slim-spike` Step 4 closes as its plan wrote it: the oracle exists and reports the diff per primitive. The user's look-and-feel gate at the end of that arc sits between the two, and this work is wanted only if slim passes it. The files this arc changes also exist only on that branch [F08].

---

## Open Questions {#open-questions}

- **Why does the "d" of the 8 px badge label sit apart?** The place is known [F05] and the cause is not. It is the only text at 8 px on the six pages, so the likely candidates are a WebKit rule for glyph positions at small sizes or a kerning pair slim does not apply; measuring the glyph origins of "Ready" at 8 px in both would settle it. It does not change the definition.

---

## Non-goals {#non-goals}

- **Zero differing pixels.** Rejected as the bar: the remaining 91% is one level [F03], reaching it means Core Graphics drawing text and gradients in place of slim's atlas and shaders, and the result would hold for one OS build [F09].
- **One perceptual threshold over every pixel, or a ΔE bound.** Rejected: a uniformly wrong fill passes it.
- **Reproducing Core Graphics' dither.** [F02] stays unexplained. [B03] allows for it.
- **A checked-in baseline that edge pixels may not grow past.** Offered and not taken; the three rules are the whole definition.
- **Putting the oracle in `just ci`.** It needs a browser, as before.
- **New primitives, themes or states.** The six primitives and two themes of `slim-spike` are the scope. The other eighteen themes were read once for [F11] and do not join the oracle's default run.

---

## Exit {#exit}

**An arc**, `slim-fidelity`, opened after `slim-spike` has joined. A sketch of its steps, in order:

1. The classifier in `tugdeck/scripts/slim-oracle-pixels.ts`: flat by the web picture's 3×3 neighbourhood, 8-connected groups over a threshold, and a per-state verdict by [B02] to [B04] with the failed rules named. Unit tests over small made pictures: a dithered fill passes, a fill 3 levels off fails, a 1 px line 10 levels off that only slim draws fails as flat, a 20 px line 20 levels off that only the deck draws fails as a group, a 13 px group at 17 levels fails, an 8 px one passes, scattered single pixels at 40 pass.
2. The verdict in `tugdeck/scripts/slim-oracle.ts`: TAP per theme and state [B06], and the report and `report.json` of [B07].
3. The three defects of [F05], each fixed in slim against the oracle's own red for it: the divider drawn, the two-line list-row height matched, and the 8 px label's glyph positions measured and matched.
4. One run of `just slim-oracle`, green over 188 states, as the arc's verdict.
