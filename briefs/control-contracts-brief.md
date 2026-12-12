<!-- tug-brief: 56364194 -->
<!-- brief-skeleton v1 -->

# Settle the contracts of the group, tab, text-entry and menu controls

**Purpose:** Four families of control each do one job several ways. Two segmented controls are near-copies with different props; there is no plain tabs component, so a form fakes card records to get one; four text fields report a change four ways; and the menu that three features need is an internal file reached by allowlist.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

Part of the user's request to "develop new APIs and conventions that can serve the code and its usages better".

---

## Evidence {#evidence}

Reported by read-only passes; paths under `tugdeck/src/components/tugways/`.

**[F01] The choice and option groups are near-copies.** They share `internal/tug-group-utils` and disagree on value shape (`string` against `string[]`), action name (`SELECT_VALUE` against `SET_VALUE`), item tooltip prop and commit props. The radio group differs again on `emphasis` and `columns`. App importers: choice 13, option 3, radio 3.

**[F02] `TugTabBar` is a pane feature filed as a primitive.** It takes `stackId`, `cards: readonly CardState[]` and `activeCardId` (`tug-tab-bar.tsx:59-66`) and imports the card title store, the card registry and the drag coordinator (`:32-45`), while its docstring says it has no deck coupling. `cards/permission-rules-editor.tsx:728-733` passes fabricated card records to get plain tabs.

**[F03] A vertical tab control exists outside the library.** `cards/settings-tab-view.tsx`, 332 lines, with keyboard handling, sender ids and scroll keys, already classed `tug-tab-view`. `library-boundary` decides its move.

**[F04] Text entry reports four ways.** `tug-input.tsx:59-60` and `tug-textarea` keep native `onChange` and dispatch nothing; `tug-value-input` dispatches `SET_VALUE`; `tug-combo-box.tsx:115-130` dispatches `SET_VALUE` with change and commit phases and `SUBMIT`, the shape the consolidation chose; `tug-filter-field.tsx:99-153` requires a delegate and calls its value `query`.

**[F05] `TugInput` is overridden to look bare.** `components/chrome/modal-input-dialog.css:153-210` holds nine selectors whose stated purpose is to out-specify `.tug-input:focus`.

**[F06] The popup menu is internal and four features import it by allowlist.** `internal/tug-popup-menu.tsx` reports by `onSelect(id)`. Three files render `.tug-menu-item`: it, `tug-editor-context-menu.tsx:964` and `cards/pdf-context-menu.tsx:327-358`.

**[F07] A tooltip wrapper is typed six times in the title bar.** `components/chrome/card-title-bar.tsx:133,210,820,1826,1885,2085` wrap a control in `<TugTooltip><span className="tug-pane-title-bar-tooltip-anchor">`. `TugActionTooltip` exists only to fill the tooltip's `shortcut` from an action.

**[F08] Smaller drift.** `TugDisclosure` takes a pixel `size` and `expanded` where its siblings take `TugSize` and `open`. `TugComboBox` and `TugFilterField` have no state preservation and the field's uncontrolled text is lost with its card; that is recorded, and under the direction brief it is not fixed here.

---

## Decisions {#decisions}

**[B01] The choice and option groups become one segmented control with single or multiple selection.** The radio group stays as the list-or-tile control. One commit prop, one item tooltip prop, one columns prop, by the law arc's winners. The component names at the call sites change; what each site draws and dispatches does not, so a host's handler still receives the action and value it receives today, or its handler is updated in the same step ([F01]).

**[B02] A plain `TugTabs` primitive is split from the pane tab bar.** The primitive takes ids and labels and dispatches a selection; the pane's bar, with its cards, titles and drag, moves out of the top level as the feature it is and is built on the primitive where that changes nothing it draws. `permission-rules-editor.tsx` stops fabricating cards ([F02]). The vertical tab view of [F03] and the primitive share their keyboard and selection code.

**[B03] Text entry has one reporting contract, the combo box's.** `set-value` with a change phase for every value and a commit phase for the resting one, and `submit` for Return. `TugInput` gains it beside its native `onChange`, which stays for the sites that use it as a private change; the law arc's chain rule decides which sites are which. `TugFilterField` keeps its delegate, since it reports several related moments, and its `query` is renamed to the law's word for a value ([F04]).

**[B04] `TugInput` gains a bare look, and the nine overriding selectors are deleted.** [F05]. The dialog's field must look as it does now.

**[B05] The popup menu becomes a public primitive whose items can dispatch through the chain, and the popup button is its preset.** One item renderer serves the menu, the editor's context menu and the PDF context menu, which is renamed for what it is ([F06]). The `onSelect` callback stays for a private choice, under the amended law.

**[B06] `TugIconButton` and the public menu take a tooltip themselves, and `TugTooltip` takes an action.** The six wrappers and `TugActionTooltip` go ([F07]).

**[B07] `TugDisclosure` takes the law's size and open props.** [F08].

**[B08] Nothing a user does to a control changes.** Selection, keyboard movement inside a group, the tab order, the focus stops, menus and their chords are as today. The app-tests that count focus stops and tab presses are in the verdict run.

---

## Open Questions {#open-questions}

- **Can the pane tab bar be rebuilt on `TugTabs` without changing its overflow and drag behaviour?** If reading shows it cannot, the two stay separate implementations and only the primitive is new ([B02]).

---

## Non-goals {#non-goals}

- **State preservation for the combo box and filter field.** A new feature; recorded in [F08].
- **A new look for any control.**
- **The button family.** `button-action-contract`.

---

## Exit {#exit}

An arc. Roughly: the segmented control and its call sites; `TugTabs`, the pane bar's move and the tab view; the text-entry contract and the bare input; the public menu and the shared item; the tooltip props; the disclosure. Each family is its own step with its call sites.
