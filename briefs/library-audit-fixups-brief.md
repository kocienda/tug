<!-- tug-brief: f25a5622 -->
# Component library audit fixups: the checks see the whole tree, knobs are ruled, and the loose ends are closed

**Purpose:** The seventeen arcs of *Component library baseline* landed clean code, and an audit of them found that the law's counts are narrower than its words: the checkers miss whole stylesheets and whole shapes of reach, about a third of the new knobs are the old reach under a sanctioned name, and a handful of defects rode in. This brief carries every fixup the audit named, as one arc.

---

## Purpose {#purpose}

The user asked for an audit of the landed work: "Determine if the changes are actually good, not just the plan in the abstract." The audit's answer was that the runtime code is sound and the enforcement is not yet what the law says it is. Offered three arcs, the user ruled: "I don't want three arcs here. Can you do it in one? Include all your fix ups for the holes and weaknesses and defects."

The user was not asked about the rulings below. Each was made in writing this brief, and each is the user's to overturn before the arc opens.

---

## Evidence {#evidence}

Established at `f8764ea72` by running `bun run audit:components`, `census:reach` and `census:tokens`, by reading the sites marked **(verified)**, and by three independent reads whose findings are marked **(reported)**. A reported finding was not confirmed at its site; the arc confirms each before acting on it, and a finding that proves false is struck from this brief in the same change. Paths are under `tugdeck/src/` unless they begin elsewhere; `T/` is `tugdeck/src/components/tugways/`.

**[F01] U02 and U03 never read the deck's global stylesheets.** `tugdeck/scripts/audit-components.ts:110-112` hands `reachSites` and `tokenSites` the stylesheets under `src` only; `tugdeck/styles/*.css` reaches the U04 sort alone. **(verified)** Run over those files the reach sort returns 27 true-reach selectors, about 15 of them in `tugdeck/styles/tug-annotation.css` and 12 on `.tug-pane` in `chrome.css`. **(reported)**

**[F02] U02 sees only a selector that names a `.tug-` class.** A selector that reaches by `[data-slot="tug-…"]`, by a bare element inside a library root, or by a class the library's dependency writes is not sorted at all. Live: `components/cards/cards-card.css:550` sets a knob through `[data-slot="tug-filter-field"]`; `T/cards/prompt-entry.css:131,135` styles a segmented control's inner `button[data-segment-value="changes"]`. **(verified)** `T/cards/prompt-entry.css:228-271` styles `.cm-line` inside the editor. **(reported)**

**[F03] U01 is two regular expressions over feature `.tsx`.** It cannot see `React.createElement("button")`, `document.createElement("button")`, any `.ts` file, a `role` that is not the literal `"button"`, or a `<div onClick tabIndex>`. Thirteen buttons are built in the DOM by `lib/markdown/enhance-*.ts` and `lib/chart/*.ts`, and one by `dev-error-overlay.ts`; they are recorded only in `briefs/library-floor-i-brief.md`. **(reported; the fourteen were counted by grep in that brief)**

**[F04] The allowlist can grow.** `ratchet` in `tugdeck/scripts/component-conformance.ts` accepts any new `{count, reason}` entry under U01, U02 or U03, so "a count may only fall" is held by review alone. **(verified)**

**[F05] The floor checks have never fired, and one is only printed.** All 107 primitives are on the baseline, so born-clean and N01 have refused nothing. N01 and G01 are satisfied by a docblock line with no check that the file touches the primitive. The line "21 primitive(s) no app-test covers" is printed after PASS and holds nothing. **(verified for the printed line; the rest reported)**

**[F06] Library status is decided by directory alone.** A file at the top of `T/`, in a `tug-*/` directory or in `editor-kit/` is exempt from U01 to U04. T04's `FEATURE_DIRS` omits `components/overview`, `jots`, `devtools`, `cards` and all of `lib/`. **(reported)**

**[F07] The checker tests pin the holes.** The parser and sort tests are real; the U02, U03 and U04 conformance tests feed hand-built site objects, and nothing tests the audit's wiring, where [F01] lives. **(reported)**

**[F08] Knob declarations rose from 57 to 121, and about 35 are colours.** The count is verified by grep of `@knob`. `T/tug-slot.css:15-23` offers nine rest, hover and active colours, all set from `components/chrome/card-slot-badge.css:57`. **(verified)** `T/tug-button.css:10-13` offers ink, engaged ink, engaged fill and focus ring, set only from `layout-places.css:282`; `T/tug-slot-badge.css:10-14` offers the five palette tokens the vocabulary table's own Badge palette row removed. 93 knobs have one host file outside the gallery. Never set: `--tugx-list-view-modal-dim`, `--tugx-transcript-controls-icon-size`; set by the gallery alone: `--tugx-arc-gauge-inline-size`. **(reported)**

**[F09] A knob inherits, and the law says it does not.** Knob defaults sit on `body` (`T/tug-list-view.css:94`), so a knob a host sets on its own class reaches every nested instance. The transcript's nested lists are right only because each passes `inset="none"`. The comment at `T/cards/session-card.css:605-612` says the knobs stop at the list they were set on. **(verified)** Knobs are also set on plain ancestors at `session-card.css:669`, `layout-places.css:282`, `cards-card.css:555`, `session-card-telemetry-popovers.css:699` and `masthead-frame.css:77`. **(reported)**

**[F10] L20 and the knob mechanism contradict each other on paper.** `tuglaws/tuglaws.md` L20 says a composer "never overrides, aliases, or references" a composed component's tokens. `tuglaws/library-use.md` defines knobs and does not amend it, and library comments cite [L20] as licence for setting them. L43's summary in `tuglaws.md` names U01 to U03 and not U04. **(verified)**

**[F11] Reach moved into library stylesheets, where nothing counts it.** `T/tug-session-row.css:839-843` zeroes list-row hover and pressed fills; `:925-937` selects `.tug-pane-title-bar` and styles `.tug-pane-grab-handle` and `.tug-list-row-title`. **(verified)** `:781` repositions the activity line's trailing part. **(reported)**

**[F12] Some knobs are set through a feature alias, two hops or more.** `T/tug-button.css:964,980,1946-1971`, `layout-places.css:298`, `modal-input-dialog.css:170`, `block-chrome.css:99`. **(reported)**

**[F13] Stages A to E gave primitives props with one caller.** `TugListView`: `modalCell`, `concealed`, `reserveScrollbar`, and `TugJumpToBottomButton.suppressed`, all for the transcript. `TugListRow`: `variant="heading"`, `selectedGlyph="blank"`, `titleVolume`, `trailingOpen` for the session picker, `minHeight="field"` for one header. `TugButton.fillFollowsFocus` with an exported attribute name. `TugSessionRow`: `presentation="masthead"`, `activityMaxLines`. Spelling defects among them: `indent?: string` is a raw CSS length; `popoverOpen` writes `data-open`; heading bands ride `TugListViewStripeParity`, which is not a parity. **(reported; `modalCell` verified)**

**[F14] The vocabulary check is a list of dead names.** `VOCABULARY_WINNERS` in `component-conformance.ts:637-707` refuses `hideHeader` and would pass `hideFooter`. It reads `interface …Props` in primitives only, so hook option types and `type …Props =` aliases are unread. **(reported)**

**[F15] "Ask" has three live shapes.** `useTugConfirm().ask(options, where)` is the documented one. `useTugAlert()` is still exported with its own `ask` (`T/tug-alert.tsx:1019`), and `T/cards/settings-keymap-body.tsx:838,970,1049` drives `<TugAlert ref>` through `TugAlertHandle.alert()`. **(verified)**

**[F16] Vocabulary survivors the table does not record.** **(reported, except the first, verified)**

| Site | Survivor |
|---|---|
| `T/tug-fold-header.tsx:48` | `Omit<…, "look" …>` names a prop that is now `variant`, so `variant` passes through to `TugPressable`; `T/tug-block-fold-cue.tsx:94` omits a stale `"onToggle"` |
| `T/tug-wizard.tsx:37` | `TugWizardStep.action?: ReactNode`, where the table rules `trailing` |
| `T/tug-bulletin.tsx:218`, `T/tug-pane-bulletin.tsx:53` | `action: { label, onClick }`, where the table rules `button: { label, onPress }`; `BulletinOptions`, `PaneBulletinOptions`, `AlertSheetOptions`, `AlertSheetChoiceOptions` lack the `Tug` prefix |
| `T/tug-sheet/sheet-types.ts:80` | `presentation` means the entrance motion on a sheet and the seating everywhere else |
| `T/tug-alert.tsx:189,290,773` | `choices`, a collection not named `items`, with entries not named `Tug<Name>Item` |
| `T/tug-fold-header.tsx:42` | `chevron?: "leading" \| "trailing" \| "none"`, the shape of the removed `lead="none"` |
| `T/tug-settings-group.tsx:50` | `layout="stack"` beside `"stacked"` everywhere else |
| `T/tug-sheet-header.tsx:75` | `showRule` writes a class, `.tug-sheet-header-no-rule`, where `TugMetaRun` writes `data-show-rule` |
| `T/tug-alert.tsx:992` | a prop named `showAlert` that carries `ask` |
| `T/tug-alert-sheet.tsx:104`, `T/tug-alert.tsx:783` | `onChoose` and `onActivate` for "picked", beside `onSelect` |
| four primitives | `"data-testid"` redeclared as an explicit prop |
| `T/tug-list-row.tsx:114` | `TugListRowState`, a bare alias of `TugRowState` |

**[F17] `editor-kit/` is 36 flat modules with no entry.** It is reached module by module from 51 files, and T05 reached zero because the directory was reclassified. `atom-decoration.ts:62-68` imports four citation-store singletons by value; 12 `lib/` modules import the kit back; `caret-layer.ts:91,93` imports `@/action-dispatch` and `@/deck-trace`. **(reported; the file count and the missing index verified)**

**[F18] Stage F left generic names in the global namespace and one stale mark.** Classes `.tab`, `.tab-title`, `.cue`, `.clamp`, `.pole`, `.placard` and the slot `notice`. **(reported)** `tests/app-test/body-grounding/_kinds.ts:72` still lists `.tug-devpanel-` and `.tug-devlog-`, which no file writes. **(verified)** Six older app-tests query names nothing writes: `at0280:86,91`, `at0898:231`, `at0707:248`, `at0550:74`, `at0620:333`, `at0405:175`. **(reported)**

**[F19] Stage I left three loose ends.** **(reported)**

- The attachment tile's press carries `aria-label={caption}` while the caption text beside it stays exposed, so it is announced twice (`T/cards/attachment-preview.tsx`).
- The cue given an `action` now disables itself and swallows the press when no responder validates, and `cue.css` has no `[aria-disabled]` rule, so nothing is drawn. No caller uses that path.
- `T/tug-pressable.tsx`'s docblock says the press differs in nothing from a raw `<button>`; it swallows a control-click, wraps children in a span, and its props expose `TugButton`'s painted surface (`icon`, `subtype`, `confirmation`, `loading`, `twoLine`).

**[F20] Smaller leftovers from stages A to E.** **(reported)** `data-replaying` is written with no CSS reader. `opacity: 0.45` is hard-coded at `session-card.css:1271,1287` beside the unused dim knob. `share-page.css`'s blanket static-pin rule became a per-call `pinHeader` that the queued and held entries (`session-card-transcript.tsx:886,967`) do not pass. `T/tug-list-view.css:776-783` uses `!important` and a doubled class against the primitive's own rule. `.tug-list-row[data-density="compact"]` ties `.cards-list .cards-oneline` on specificity.

**[F21] One true reach remains outside the spike.** `T/cards/diff-document.css:135` hides the header's segmented labels below a container width. Its reason, that a prop cannot carry a container query, is true of a prop and not of a knob. **(verified that it is the one entry; the alternative is unverified on the WebKit floor)**

---

## Decisions {#decisions}

**[B01] One arc, and the checks widen before anything is paid down.** The user ruled one arc. Within it the checker changes land first, so the tree's true counts are on the allowlist before any site moves and every later step is a count that falls. The honest numbers will be higher than today's 0, 6 and 0; that rise is this arc's finding, recorded in the change that widens each check.

**[B02] U02 and U03 read every stylesheet the deck ships.** `tugdeck/styles/*.css`, themes excepted, joins the reach and token sorts [F01]. What they find is fixed where a prop, a knob or a rename answers it, and what is left enters the allowlist per file with its reason.

**[B03] Reach is recognised by what the selector lands on, not only by a `.tug-` class.** Three shapes join the sort [F02]: an attribute selector naming a library `data-slot`; a class the editor kit's CodeMirror writes (`.cm-…`), which is reach into the text editor; and, in a feature stylesheet, a bare `button`, `input`, `textarea` or `select` as a selector's subject. The last holds because U01 stands at zero: every such element in the tree is one the library drew.

**[B04] U01 reads how a control is made, in `.ts` and `.tsx`.** It counts `createElement("button" | "input" | "textarea" | "select")` on `React` and on `document`, a `role` attribute whose value is not a literal, and an `onClick` with a `tabIndex` on a non-interactive element [F03]. The thirteen DOM-built buttons of `lib/markdown` and `lib/chart` are converted, not recorded: the library gains one small DOM helper beside `TugPressable` that builds a button wearing the press's class and attributes, so chrome built outside React gets the same reset, and U01 treats that helper as the library. As landed, the helper (`lib/pressable-dom.ts`) gives no focus ring: the ring paints on the element the focus engine marks as the key view, and a DOM-built press registers with nothing. `dev-error-overlay.ts` keeps its raw button on the allowlist, because it must draw when the app's own modules have failed.

**[B05] An allowlist entry needs its file on the baseline.** `tugdeck/scripts/component-baseline.json` records, per rule U01 to U03, the files permitted an entry, written once in the change that widens the checks. The audit refuses an entry for a file outside it, the list only shrinks, and U01 joins the rules that take no new entry [F04]. This is born-clean's own mechanism, turned on feature files.

**[B06] The floor checks hold what they print.** The count of primitives no app-test covers becomes a number on the baseline that may only fall [F05]. N01 and G01 each ask one thing more of the file they accept: it names the primitive's `data-slot` or imports its module. Raising coverage of the 21 is not this arc's work.

**[B07] A file's tier is checked from both sides.** T04's feature directories are completed to cover `components/overview`, `jots`, `devtools`, `cards` and `lib/`, and a top-level file in `T/` that is neither a primitive nor on a short named list of library machinery is refused [F06].

**[B08] The audit's wiring is tested against a fixture tree.** One test runs the audit's own gathering over a small tree on disk with a `styles/` directory, a `.ts` control and a slot-selector reach, and asserts each is found [F07]. A test that asserts a hole is intended (`component-conformance.test.ts:1130`) is rewritten to assert the new sight.

**[B09] L20 names knobs, and L43 names U04.** L20 gains one sentence: a token its owner declares with `@knob` is the owner's offer to a host, and setting it is not an override. L43's summary gains U04 and the baseline's new role [F10]. Comments citing [L20] for a knob are corrected to cite the knob.

**[B10] A state colour is never a knob.** A resting colour re-paired for a different surface may be a knob, as the law already says. A hover, active, pressed, engaged, selected or focus colour is the component's own answer to a state, and a host that needs a different one gets a prop spelled from the vocabulary table [F08]. So the slot's six hover and active knobs, the button's engaged and focus-ring knobs, and the badge's palette knobs become props or go, and the audit refuses an `@knob` whose name carries a state word. Knobs nobody sets are deleted. No pixel moves: each prop draws what its knob's one host set.

**[B11] A knob on a primitive that nests is scoped to its instance.** `TugListView`, `TugListRow` and `TugTranscriptEntry` register each public knob as non-inheriting and copy it to a private token on their own root, which their parts read. A knob a host sets then stops at that instance, the `inset="none"` that nested lists pass to cancel inheritance stops being load-bearing, and the comment at `session-card.css:605` becomes true [F09]. A knob that is meant for every instance under a host, as the transcript's entry sizes are, is declared so in its `@knob` line and stays inheriting. The law's text is corrected to say which kind is which, and the five ancestor-set sites move to the host's own class or are declared the inheriting kind. As landed, only `TugListView` is scoped this way. The knobs of `TugListRow` and `TugTranscriptEntry` are all declared the inheriting kind, so a row knob a host sets on a list still reaches the rows of a list nested inside one of its rows.

**[B12] A primitive's stylesheet that restyles another primitive is counted.** The reach sort reads library stylesheets too, under a rule of its own, with composition by a parent of its own parts excepted. The session row's three sites [F11] are answered in the list row and the pane, by a prop or a knob, and anything left is counted per file on the baseline.

**[B13] A knob is set to a value, never to a feature alias.** The token census refuses a knob assigned from another `--tugx-*` token [F12], which is L17 applied to the host's side.

**[B14] The one-caller props stay, their spellings are fixed, and the census shows the count.** A prop one caller needs is clause 2 working as written, so none is removed for having one caller. `indent` takes a size from the scale, `popoverOpen` writes the attribute of its name, heading bands leave the stripe-parity type for an answer of their own, and a prop no caller passes is deleted [F13]. `component-surface.md` gains each prop's caller count outside the gallery, so the next audit reads this from the snapshot.

**[B15] The vocabulary is held by pattern.** The check refuses a boolean prop beginning `hide`, `no` or `without`; a node prop beginning `leading` or `trailing` followed by a part word other than the table's winners; and a look word outside the table on any component, not only the file it was removed from. It reads `type …Props` aliases and the exported option types of library hooks beside the interfaces [F14].

**[B16] Every survivor of [F16] is fixed or given a row.** Fixed: the two stale `Omit` keys; the wizard step's `action` becomes `trailing`; the bulletin's `action` becomes `button` with `onPress`, and the four option types take the `Tug` prefix; the sheet's `presentation` becomes `entrance`; `"stack"` becomes `"stacked"`; the sheet header writes `data-show-rule`; `showAlert` becomes `ask`; `onChoose` and the internal `onActivate` become `onSelect`; the explicit `"data-testid"` props go; `TugListRowState` goes. Given a row in the table as a named exception: `choices` on an ask, and `chevron` as a placed part. Each rename is whole in one change with no alias, as baseline [B07] ruled.

**[B17] `useTugConfirm` is the one door to a question.** `settings-keymap-body.tsx` moves to `ask(…, "alert")`. `useTugAlert`, `TugAlertHandle` and `TugConfirmPopoverHandle` become the library's own, and M01 refuses a feature file that imports any of them [F15].

**[B18] The editor kit gets a front door, and the kit stops binding stores.** `editor-kit/index.ts` exports what the editors and feature code use, and a rule counts an import that reaches past it, starting where the tree stands and falling. The two editors, which already bind stores by design, hand the citation and atom-bytes stores in; the kit's four T02 entries go to zero. Dependency runs one way: the kit may import `lib/`, and the pieces the twelve `lib/` modules take from the kit move down into `lib/` [F17]. The kit's imports of domain atom modules in `lib/` stand. As landed, the door exists and nothing imports through it yet: all 91 counted imports reach past it, and the count is the floor they fall from.

**[B19] A feature class has at least two segments.** A class or slot a feature writes carries its owner's stem, so `.tab` becomes the pane tab bar's own name and likewise `.tab-title`, `.cue`, `.clamp`, `.pole`, `.placard` and the slot `notice` [F18]. The feature-prefix rule gains this clause and holds it at zero. The stale marks in `_kinds.ts` are corrected, and each of the six vacuous queries is pointed at the name now written so it asserts what it was written to assert, or removed with the reason in the commit where the thing it asserted on is gone.

**[B20] Stage I's loose ends are closed.** The attachment tile is named once. The cue draws its unavailable state and a test presses it with no responder. `TugPressable`'s docblock says what the press does, and its props omit the painted surface it does not draw [F19].

**[B21] The leftovers of [F20] are cleaned as found.** The unread attribute and the hard-coded opacity go; the queued and held entries pass `pinHeader` if the confirmed behaviour needs it; the `!important` rule and the specificity tie are replaced by a compound selector on the owner's side. As landed, the `!important` rules are gone and the tie is broken by a compound selector on the feature's side (`cards-card.css`). The attribute `data-replaying` stays, because four app-tests wait on it; the modal fade stays a literal `0.45`, because reading it through `var()` cost `at0330` its reading line; and the queued and held entries still pass no `pinHeader`.

**[B22] The last reach is answered by a knob read in a style query, if the floor allows.** The host sets a custom property inside its own container query and the segmented control hides its labels under a style query on that property [F21]. This lands only if it is confirmed on the oldest macOS the app supports; otherwise the entry stays and its reason is rewritten to say that. As landed, it was not confirmed on macOS 15.0, so the entry stays with its reason rewritten.

**[B23] Baseline [B10] still governs.** Behaviour changes only where a decision above names it: the cue's drawn unavailable state, the tile's single announcement, and the class renames of [B19]. Everything else draws and acts as it does today.

---

## Open Questions {#open-questions}

- **Which reported findings are true.** [F03], [F05] to [F08] in part, [F11] to [F14] in part, and [F16] to [F20] were reported by independent reads and not confirmed here. None changes a decision's shape; each changes only how many sites a decision touches.

---

## Non-goals {#non-goals}

- **Graduating the emblems.** Baseline [B09] holds; the spike's five reach entries stay.
- **Raising app-test coverage of the 21 uncovered primitives.** [B06] makes the count a ratchet and no more.
- **Removing a prop because one caller uses it.** [B14].
- **Renaming old words in feature code** (`selectedOption`, feature `onActivate` props). The vocabulary governs the library's surface.
- **Separating the kit from the domain atom modules in `lib/`,** or converting the editors' callbacks to chain dispatch. The L11 entries stand.
- **Scoping every knob to its instance.** [B11] covers the primitives that nest; converting the other hundred knobs buys nothing a host can see.
- **A real CSS or TypeScript parser for the checkers.** The hand-rolled scanner handles the constructs the tree uses, and the holes found were of sight, not of parsing.

---

## Exit {#exit}

One arc, `library-audit-fixups`. Its order:

1. The checker changes of [B02] to [B08], [B13] and [B15], each landing with the tree's true count on the allowlist and the baseline, and the wiring test.
2. The law text of [B09], and the knob rulings of [B10] to [B12] with their sites.
3. The vocabulary survivors and the ask door, [B16] and [B17].
4. The editor kit, [B18].
5. The names, loose ends and leftovers, [B19] to [B22].

The verdict is the fast lane after each step and one derived app-test selection after the last edit; [B19]'s renames decide how wide that selection is.
