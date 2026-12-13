# Component library baseline: the roadmap from here

**Purpose:** The component library has been refined, audited and repaired, and the user now treats it as a baseline. What is wanted from here is a library whose names and usage are consistent across every component, a law for how new code uses it and how a component is added, and a staged way to get there. This brief holds the findings, the rulings every stage shares, and the roadmap.

---

## Purpose {#purpose}

The user, after the refinement run and its three fixup arcs landed: "we have created a new baseline." Three goals followed.

1. A consistency and quality pass: "are our names consistent throughout", and "do similar tasks ask the code to exercise the component APIs in similar ways, because they should."
2. A rules pass: "a new tuglaw that specifies how we write new code and how we must use the existing components", and "rules for how we add new components when the opportunity arises."
3. Anything else worth doing while the baseline is being set.

On the size of it: "I have a substantial and basically limitless appetite for this. That said, we do not need to tackle all of this at one time... Let's do a group of changes. Digest them, restart the app, use it a little bit, go onto the next one, but we need a roadmap." On the feature CSS that names library classes: "Let's get those exceptions down. Let's scope the work."

---

## Evidence {#evidence}

How it was established: read-only scripts over `tugdeck/src` at `a6f3b67ff`, and a reading of every selector in [F05]. Counts are by script unless marked. No call site was changed and no app was run. Paths are under `tugdeck/src/` unless they begin elsewhere.

**[F01] The checker holds the library's structure.** There are 95 top-level primitive files and 109 gallery pages. `tugdeck/scripts/component-conformance-allowlist.json` records 128 counted violations in six rules: T05 48 (29 files reaching into `tug-text-editor/`), T02 39 (store imports), T01 27, V02 8, L11 5, C06 1. **(verified, from the allowlist)**

**[F02] The vocabulary table rules about 35 axes, and the library has roughly 400 distinct prop names.** Most are used by one component. A census of every exported `Tug…Props` interface found these families with no ruling in `tuglaws/component-authoring.md`:

| Family | Spellings in use |
|---|---|
| Show or hide a part | `hideHeader`, `hideRule`, `hideHeaderRule`, `hideExternalIcon`; `showValue`, `showTicks`, `showLevel`, `showBrowse`; `borderless` |
| Leading slot | `leading`, `lead`, `leadingIcon`, `leadingActions`, `leadingAccessory` (`trailing` has a winner; `leading` has none) |
| Look | `layout` (9 components), `variant` (7), `kind` (4), `shape` (3), and one each of `presentation`, `look`, `face`, `chrome`, `surface` |
| Condition | `state` (10), `status` (3), `phase`, `activity` |
| Button text | `confirmLabel`, `cancelLabel`, `removeLabel`, `openLabel`, `dismissLabel`, `copyLabel`, `grabberLabel` |
| Accessible names | `ariaLabelExpand`, `ariaLabelCollapse`, `optionsAriaLabel`, where the table removed `ariaLabel` as a prop |
| Test hooks | `data-testid` (3) beside `inputTestId`, `openTestId`, `dismissTestId`, `replacementTestId` |
| Part styling | twelve `<part>ClassName` props |
| Collections | `items` (7 components), `options`, `steps`, `segments`, `rows`, `parts`; an item's identity is `value` in four item types, `id` in two, `key` in one |
| Callbacks | `onToggle` on `TugBlockFoldCue` where `TugFoldHeader` took `onOpenChange`; `onOpen` and `onDismiss` on `TugEdgePill`; `onClose` on `TugEditorContextMenu`; `onActivate` on `TugCommitShaText` |

**(by script; the census read depth-one members of each interface and was not checked by hand)**

**[F03] Usage models are written nowhere.** The guide says how a prop is spelled and not how a task is done. Asking a question, raising a notice, and passing a collection as data or as children each have more than one shape in the library: `useTugConfirm`, `showAlert` options and `TugAlertSheet`; `BulletinOptions` beside `TugPaneBulletinApi`; 26 `…Handle` types beside one `…Api`. **(by listing; the shapes were not compared in detail)**

**[F04] The consumer side has no rule.** Feature code holds 10 raw `<button>` elements in 4 files, 17 raw `<input>`, `<textarea>` or `<select>` elements, 4 hand-made `role="button"` elements and 21 `ResizeObserver`s of its own. No law says new code must compose a primitive that fits, and no document says how a new component enters the library beyond one sentence in `tugdeck/src/spikes/README.md`. **(counts by script, gallery and tests excluded)**

**[F05] 246 selectors in feature CSS name a library class, and they are about 25 wants.** 67 of 223 feature stylesheets hold them; `components/tugways/cards/session-card.css` holds 54. All 246 were read with their declarations, and they sort three ways. **(read in full; the sorting is by reading and each site needs confirming)**

- **Not reach, about 35.** A feature styling its own element whose class wears the `tug-` prefix: 18 in `components/tugways/cards/session-identity.css` on `.tug-session-identity`, and about 15 of chrome styling the pane it owns (`space-layer.css`, `pane-tab-bar.css`, `body-page.css`, `control-bar.css`).
- **Placement, about 30.** The consumer seats the library root as a child of its own layout and touches nothing inside: `.tug-badge.session-cycle-shelved-mark { flex: none }`, `.settings-general-field > .tug-file-chooser { flex: 1 1 auto; min-width: 0 }`.
- **True reach, about 180**, by want:

| Want | Selectors | Where |
|---|---|---|
| A session row seated in a title bar: the same four rules in three masthead files, plus the frame's colours | about 25 | `card-masthead.css`, `commit-masthead.css`, `session-masthead.css`, `masthead-frame.css` |
| The session picker's rows: group band, pending-trash reveal, new and more titles | about 14 | `session-card.css` |
| Dim every transcript row except the one holding a pending dialog | 6 | `session-card.css` |
| Transcript entry: ghost and held rows at half opacity, figure sizes, the Overview's stacked controls | 15 | `session-card.css`, `overview-card.css` |
| Token knobs set from outside: row padding, list padding and gap, popup row height | about 15 | eight files |
| Text editor hosts: borderless well, focus ring, drop ring, max height | 11 | `jots-card.css`, `prompt-entry.css`, `session-question-dialog.css` |
| Popup list: lead column width, struck-through done items, item padding | 10 | arcs and telemetry popovers |
| Buttons: width floor, plain-case label, small type, the submit button's cycling look | about 20 | ten files |
| Progress indicator inside the telemetry cell and the control bar | 7 | two files |
| Accordion header padding and gap | 6 | `arcs-card.css`, `cycle-rail.css` |
| Markdown block's top margin after a neighbour | 6 | five files |
| Arc gauge laid out inline | 4 | `session-card-telemetry-renderers.css` |
| Icon button's tooltip wrapper positioned absolutely, three identical rules | 3 | three files |
| Hide a neighbour while a button is hovered, three identical rules | 3 | `session-card-z1b.css`, `overview-card.css` |
| One or two selectors each on about fifteen other primitives | about 35 | scattered |

**[F06] Some wants already have an answer in the library.** `min-width: 5rem` on buttons (3 selectors) where the table has `minWidth="action"`; strike-through and dimmed rows (about 8) where rows take `state="struck" | "dimmed"`; `--tugx-list-view-scroll-padding-end: 0` (2) where `inset="none"` zeroes it; small button type (2) where `size="xs"` likely serves. About 15 selectors. **(inferred from the declarations; not confirmed at the sites)**

**[F07] Token assignment from outside is smaller than it looks.** Feature CSS assigns a `--tugx-*` token 635 times in 95 files. 532 of those are the features' own tokens. 103 assign a token a library stylesheet defines, across 59 distinct tokens, and some of those are sanctioned knobs (`--tugx-line-box`, the `--tugx-block-*` utilities of the guide). **(by script; which of the 59 are sanctioned is not yet ruled)**

**[F08] Fourteen primitives are named by no test.** `tug-block-drop-caret`, `tug-chip`, `tug-context-menu`, `tug-dialog-button`, `tug-disclosure`, `tug-icons`, `tug-inline-markdown`, `tug-key-value-row`, `tug-modal-panel`, `tug-named-icon`, `tug-pressable`, `tug-sprite-icon`, `tug-switch`, `tug-value-input`. **(by a grep of the primitive's file stem over `components/tugways/__tests__` and `tests/app-test`)**

---

## Decisions {#decisions}

**[B01] The work is staged, and one stage is digested before the next begins.** A stage is one arc with one brief. After it lands the user restarts the app and uses it before the next stage opens. The reason is the user's: the appetite is large and the changes are wide, and a rename that reads wrong is cheapest to catch while it is the only thing that moved.

**[B02] Three arcs come first, in order: the census, the law, the first adoption.** The census makes the baseline a file, so every later stage is a readable diff. The law comes before any wide change so that its ratchets hold each stage as it lands. The first adoption makes no new ruling and adds no API, so the first thing the user lives with is the least arguable.

**[B03] The new law is L43 in `tuglaws/tuglaws.md`, with its long form in a document of its own, `tuglaws/library-use.md`.** `tuglaws/component-authoring.md` stays the guide for the author of a component. The law is for everyone writing feature code, which is a different reader. The user agreed: "sounds good."

**[B04] A consumer may seat a library root and may never restyle its inside.** Placement, through the consumer's own class on the root (flex, grid placement, margin, outer size), is allowed and is not counted. Anything that changes what the component draws inside itself is reach. This is what turns [F05]'s 246 into about 180, and it is the line the law writes down.

**[B05] Reach is counted and only falls.** The audit declined a rule against feature CSS naming a library class because it would begin with hundreds of exceptions. The counting ratchet built since makes a per-file count workable. The count starts at the true-reach number of [B04], not at 246.

**[B06] A reach stage is drawn by want, not by target primitive.** A want is the unit of design work: what prop or variant do these callers need. Twenty-five selectors copying one want across three files are one decision.

**[B07] Every family of [F02] is ruled, in stages.** A family of three or more spellings takes a row in the vocabulary table and a winner by the table's existing rule: the spelling most call sites use, unless it is ambiguous. A true singleton is left alone. Each rename is complete in one change with no alias, as the cleanup arc ruled; the install base is zero.

**[B08] A later stage's brief is written when its turn comes.** The stages are recorded as owed pieces of this brief so that what remains stays visible. Their rulings, the look and condition axes above all, are better made with the earlier stages already lived with.

**[B09] Emblems are held out.** The session emblems spike is not part of this work and no document written here cites it. It is the project that follows: the first new component to go through the law's intake once the roadmap is done, and so the first exercise of everything built here. The user: "it will be the 1st project that will exercise these changes once we make them."

**[B10] The refinement run's behaviour rule still governs.** A stage changes behaviour only where its own brief names the change. A rename moves no attribute a caller or test reads unless the brief says so.

---

## The roadmap {#roadmap}

Three arcs are written now. Fourteen stages are owed.

**Rename stages.** Stage 1 is inside `library-adopt-1`.

| Stage | Families | Why here |
|---|---|---|
| 2 | Show or hide booleans; the leading slot | Mechanical once one polarity and one word are picked |
| 3 | Collections: the prop's name and the item's identity field | Many call sites, one idea |
| 4 | Look and condition | The most judgement; made after stages 1 to 3 are lived with |
| 5 | Button text, test hooks, part class names | Low visibility, wide |
| 6 | Usage models: ask, notify, pick one of many, list, disclose, hold a handle | Changes how code calls, written into the guide as it lands |

**CSS stages**, each one want or a group of near wants from [F05].

| Stage | Want | Selectors |
|---|---|---|
| A | The session row in a title bar | about 25 |
| B | Picker rows and the list token knobs | about 30 |
| C | Transcript entry and pending-dialog dimming | about 20 |
| D | Text editor hosts, buttons, popup list | about 40 |
| E | Progress indicator, accordion, gauge, markdown adjacency, the singles | about 60 |
| F | The `tug-` prefix on feature classes: session identity and the pane's chrome | the 35 of [F05] that are not reach |

Stage A is a question about a row's presentation, so it may land with rename stage 4.

**Floor stages.**

| Stage | Work |
|---|---|
| G | Lift the CodeMirror kit out of `tug-text-editor/` into a directory of its own, which clears most of T05's 48 |
| H | A test that mounts each of the fourteen primitives of [F08] |
| I | Convert the raw controls of [F04] that a primitive answers |

The order among the owed stages is not fixed here beyond what the tables say. The census tool's numbers after each stage are what the next choice is made from.

---

## Non-goals {#non-goals}

- **Graduating the emblems.** [B09].
- **Writing all seventeen briefs now.** [B08].
- **A deeper split of the list view, or moving the feature directories out of `components/tugways/`.** Both were left open by the audit and the enforcement arc, and nothing in this conversation reopened them.
- **Re-litigating the vocabulary table's existing rows.** They stand; this work adds rows.

---

## Exit {#exit}

The briefs written from it, in the order their arcs run:

1. `briefs/library-census-brief.md`
2. `briefs/library-use-law-brief.md`
3. `briefs/library-adopt-1-brief.md`

The fourteen stages of [the roadmap](#roadmap) are owed pieces of this brief, each written as a brief of its own when its turn comes.
