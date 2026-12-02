<!-- tug-brief: cdb3042c -->
# A states diagram that lays out down the page

**Purpose:** A `states` diagram runs out of width long before it runs out of things to say, so a figure of a real lifecycle has to drop or merge states to fit. The figure should be able to run top to bottom instead.

---

## Purpose {#purpose}

The user, looking at a `states` figure of the sketch, brief and arc process:

> The problem is fitting a state diagram to the maximum width allowed. Can we make such a state diagram lay out *vertically* instead? Would that be a different chart type? Or is it something that could just be a parameter to the state's chart? What about other kinds of charts? Can we flip them or relay them out? Either horizontally or vertically based on the data that we need to display?

The figure in question only fit because the session that drew it cut it down. The want is a figure that keeps every state and still reads at the card's width.

---

## Evidence {#evidence}

**[F01] The figure fits by 20 px, and only after it was cut down** — the third figure of session `tug/lovely-halo`, compiled with `tugtool chart render`, is 1020×291 px against the 1,040 px limit (`MAX_W` in `tugdeck/crates/tuggraphics/src/diagram/mod.rs`). That session's own text says it merged `devise` and `review` into one `plan` state and moved the cycle's `waiting` state into prose to get inside the limit. **(verified)**

**[F02] Width is the scarce axis of a `states` figure** — in `tugdeck/crates/tuggraphics/src/diagram/states.rs` each main-line state costs its measured name width plus padding, and each gap is at least `GAP_MIN` (56 px), grown to hold a step label's chip. The main-line budget is six states (`STATES_MAIN` in `tugdeck/crates/tuggraphics/src/diagram/budget.rs`). Height is nearly unused: the figure in [F01] is 291 px tall. **(verified)**

**[F03] Down the page, a state costs its height, whatever its name's length** — every state shares one height, about 55 px with a sub-label, so a main line of six is roughly 6 × 55 px plus five gaps. The figure in [F01] would be about 480 px wide and 680 px tall. This is an estimate from the layout's constants, not a render; the first vertical layout of that spec confirms or corrects it.

**[F04] The layout is one routine in one file, written in x and y** — `layout` in `states.rs` is 785 lines. Its placement rules are stated by where a transition's two ends stand (`Move` in `tugdeck/crates/tuggraphics/src/diagram/spec.rs`: `Step`, `Over`, `Drop`, `Rise`, `Back`), and those rules do not name a direction. The coordinates that carry them out do: lanes are above the main line, side states are beneath it, ports spread along top and bottom edges. **(verified)**

**[F05] A flip of the finished drawing is not available** — names are set horizontally and a state is wider than it is tall, so swapping x and y in the output would turn every box on its side. The direction has to enter before sizes are placed. **(verified)**

**[F06] A vertical state has little room for transition ends on its sides** — ports stand `PORT_STEP` (24 px) apart, and a state about 55 px tall holds about two on a left or right edge. Today a state with several ends on its top edge is widened to hold them (`states.rs`, the `top_ends` and `bottom_ends` pass). **(verified for the constants; the count of two is arithmetic from them)**

**[F07] Charts already name this choice `orient`** — the `bar` chart form takes `"orient": "vertical" | "horizontal"`, documented in `tugplug/charts.md` and parsed in `tugdeck/crates/tuggraphics/src/chart/spec.rs`. **(verified in the shipped chart rules; the parser was not read)**

**[F08] The other diagram forms differ in whether a second direction helps** — read from each form's layout notes:

- `tree` (`tree.rs`, 292 lines) puts each level of depth in a column, so depth costs a full column of width.
- `flow` (`flow.rs`, 1,102 lines) puts columns left to right, and its edge routing is written for that direction throughout.
- `sequence` already runs time down the page; its width is its actors.
- `layers` and `stack` run top to bottom because that is what the form means.

**(verified)**

**[F09] One golden fixture holds today's `states` output** — `tugdeck/crates/tuggraphics/tests/diagram-golden/states-diff-store.json`, checked by `tugdeck/crates/tuggraphics/tests/diagram.rs`. **(verified to exist; its contents were not read)**

---

## Decisions {#decisions}

**[B01] The direction is a parameter of the `states` form, not a new form.** A form says what a figure means: one thing moving between conditions. The direction is only how that is drawn, and a second form would double the words a user has to know and the rules that choose between forms. It would be revisited only if the vertical figure needed fields the horizontal one cannot take, and nothing found suggests that.

**[B02] The field is `orient`, with the values `horizontal` and `vertical`.** It is the word `bar` already uses [F07], so a writer of specs learns it once. `horizontal` is today's figure: the main line runs left to right. `vertical` runs it top to bottom.

**[B03] With no `orient`, the layout chooses: horizontal when that fits in the width limit, vertical when it does not.** The figure is laid out horizontally; if it is wider than `MAX_W`, it is laid out again vertically and that is the figure drawn. The choice follows from the measured text alone, so one spec still always draws one figure. A pinned `orient` is never overruled. This is what makes the fix reach figures written by someone who never heard of the field, which is every figure a model writes from the shipped rules today.

**[B04] A figure that fits today draws exactly as it does today.** The horizontal layout's output does not move, and the golden fixture [F09] passes unchanged. The work is a rewrite of placement, and a rewrite that shifts existing figures by a pixel would hide real faults behind fixture churn.

**[B05] The vertical figure keeps every placement rule, turned a quarter.** The main line runs top to bottom with the start dot above the first state. A side state stands to the right of the state it belongs to. A transition that skips states runs in a lane down the left, the shorter spans nearer the line. A return from a side state to another main-line state runs down the right and into the target's right edge. Nothing about which transitions are placed or dropped changes, so `Move` and the validator stay as they are [F04].

**[B06] One routine places both directions.** The layout is written over an axis, in terms of "along the main line" and "across it", with each state's extent along the line being its width or its height [F05]. Two copies of a 785-line routine would drift; the rules are the same and should be written once. The parts that are not a pure quarter turn are stated in the routine where they differ: a label's chip sizes its gap by its height when the line runs down, and two labelled arrows between a state and its side state stack instead of standing side by side.

**[B07] A vertical state grows taller to hold its transition ends.** Where more ends meet a state's left or right edge than fit at the port spacing, that state is made taller, as a horizontal state is made wider today [F06]. Squeezing the ports closer was rejected: heads that touch are the fault the spacing exists to prevent.

**[B08] The budget is read per direction.** A vertical main line holds nine states, against six horizontally [F02]. The side-state, transition and lane budgets are unchanged. Nine is a starting number set by how tall a figure can be before it leaves the card, and it moves if the reference figures say so.

**[B09] The width warning speaks only for the figure that is drawn.** When the layout chose vertical, the horizontal figure's width raises no warning. When the vertical figure is itself past `MAX_W`, it is drawn and warned of as any over-wide figure is.

**[B10] The shipped rules teach the field and retire the workaround.** `tugplug/diagrams.md` gains `orient` in the `states` form's description and the limits section, with the rule that a wide `states` figure goes vertical and states are never merged or dropped to fit. The forms list (`tugtool chart forms --kind diagram`) says the form runs either way.

---

## Non-goals {#non-goals}

- **A vertical `tree`.** Worth doing, as an indented outline where a level costs an indent instead of a column [F08]. It is its own arc, reusing `orient` and the rule in [B03].
- **A vertical `flow`.** Also worth doing for a long chain of boxes, and the largest of the three: the routing is tied to left-to-right throughout [F08]. Its own arc, after `tree`.
- **Turning `sequence`, `layers` or `stack`.** `sequence` already runs time down the page, and turning it would put horizontal message labels on vertical arrows. `layers` and `stack` run top to bottom by meaning [F08].
- **Any change to charts.** `bar` already has `orient`; the other chart forms put time or the measure on the horizontal axis by meaning.
- **A new diagram form for vertical states.** Rejected in [B01].
- **Transposing the finished drawing.** Rejected in [F05].
- **Narrowing a horizontal figure to fit**, by shrinking gaps, wrapping names or scaling. The limits on names and gaps are what keep a figure readable, and the vertical layout removes the need.

---

## Exit {#exit}

**An arc.** The shape of the work, in the order it has to land:

- Parse `orient` on the `states` form and carry it on the spec, with a wrong value left out and warned of as other optional fields are.
- Rewrite the `states` layout over an axis with the horizontal direction only, and hold the golden fixture unchanged [B04].
- Add the vertical direction to that routine [B05], [B06], [B07], with a golden fixture of its own. The full sketch-to-join lifecycle, with `devise`, `review` and `waiting` restored, is the reference subject [F01].
- Add the choice when `orient` is absent, the per-direction budget and the warning rule [B03], [B08], [B09].
- Update the shipped diagram rules and the forms list [B10].
