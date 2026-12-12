<!-- tug-brief: 6909ed3b -->
<!-- brief-skeleton v1 -->

# One modal shell, one sheet footer, one way to ask for confirmation

**Purpose:** Six app-modal surfaces each assemble the same dialog shell by hand, sixteen sheets type the same footer, and a yes-or-no question can be asked through five components with three different ways of returning the answer.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

Part of the user's request to replace ad hoc one-offs with proper components and to give the library APIs that serve their call sites.

---

## Evidence {#evidence}

Reported by read-only passes; paths as surveyed, under `tugdeck/src/components/` .

**[F01] Six surfaces hand-assemble the app-modal shell.** Each builds the Radix dialog root, the portal into the canvas overlay, `.tug-alert-overlay`, `.tug-alert-content`, the key-sink element, the Escape handling, the overlay exit and the alert header: `chrome/version-gate.tsx:37-96`, `chrome/restore-gate.tsx:109-174`, `chrome/workspace-name-dialog.tsx:286-385`, `tugways/configure-tug.tsx:1234-1309`, `tugways/update-tug.tsx:638-760`, `chrome/modal-input-dialog.tsx:492-548`. `TugAlert` contains this shell (`tugways/tug-alert.tsx:733-896`) and exposes only a title, a message and buttons. The zoom-in rules are duplicated between `update-tug.css:43-48` and `workspace-name-dialog.css:57-82`.

**[F02] The two step flows are twins.** `tugways/configure-tug.tsx:276-360,1273-1305` and `tugways/update-tug.tsx:685-757`, with identical step-list CSS.

**[F03] Sheet footers are typed by hand.** `<div className="tug-sheet-actions">` in 16 places, among them `agents-sheet.tsx:306`, `help-sheet.tsx:210`, `hooks-sheet.tsx:256`, `memory-sheet.tsx:224`, `skills-sheet.tsx:294`, `rewind-sheet.tsx:576`, `resume-sheet.tsx:299`, all under `tugways/cards/`; three sheets restate it under a private class. Eight sheets repeat a Done button with its seeded key view, about 14 lines each.

**[F04] `TugSheetScaffold` is padded from outside.** The scrollbar-lane rule is copied in `usage-sheet.css:28`, `explain-code-sheet.css:40`, `data-visualization-sheet.css:22`; the footer gap in the same three and `figure-share-sheet.css:19`; the header in `help-sheet.css:9`. Nine sheets use the scaffold; seven lay out their own column.

**[F05] Library markup is retyped by class name.** `cards/text-card-save-sheets.tsx:131-147` rebuilds the alert sheet's body to get a leading Cancel; `cards/session-share-view.tsx:315-354,399-423` retypes the sheet header.

**[F06] Confirmation has five surfaces and three result channels.** `TugAlert`, `TugAlertSheet`, `TugConfirmPopover`, `TugInlineDialog` and `TugInlineAlert`, with three option types. `TugConfirmPopover` offers imperative, controlled and chain modes at once (`tugways/tug-confirm-popover.tsx:135,231,256-263`) and calls `makeFirstResponder` (`:558`), which the guide reserves for the deck canvas. `TugAlertSheet` imports from `cards/`.

**[F07] `TugAlert` dispatches and then resolves directly, on purpose.** `tugways/tug-alert.tsx:706-730`. Its comment explains that an app-level alert is not the first responder, so the chain dispatch may never reach its handler; the direct call is what makes the click reliable, and the resolver is idempotent. **(verified, by reading the lines)**

**[F08] The pending-and-anchor state for a confirm popover is written six times.** `components/cards/cards-card.tsx:1320,1842`, `components/jots/jots-card.tsx:1506`, `components/arcs/arc-row-verbs.tsx:681`, `cards/permission-rules-editor.tsx:553`, `chrome/card-title-bar.tsx:229,2104`.

**[F09] Two catalogue sheets are near-verbatim twins.** `cards/explain-code-sheet.tsx:161-271` and `cards/data-visualization-sheet.tsx:156-246`; after renaming the class prefix, 45 CSS lines differ.

---

## Decisions {#decisions}

**[B01] The shell is extracted from `TugAlert` as `TugModalPanel`, and `TugAlert` composes it.** It takes an icon, a title, a body, actions, a cancel policy, a width and an optional zoom origin. The six surfaces of [F01] adopt it. The consolidation's `confirm={{ role }}` shape and its alert options stand.

**[B02] `TugWizard` is built on the panel for the two step flows.** A list of steps, each with a status, a label, a body and its calls to action, and a footer ([F02]).

**[B03] `TugSheetActions` is the sheet's footer, and the scaffold renders it.** A leading slot, a status slot and the buttons; the scaffold gains a Done shorthand that seeds the key view, and props for the scrollbar lane and the footer gap. The sites of [F03] and [F04] adopt them and the outside padding rules are deleted. The promoted sheet header becomes the scaffold's header.

**[B04] The alert sheet gains a leading action, and the two retyped surfaces of [F05] use the components.**

**[B05] One options type and one presenter ask a confirmation; the container is a parameter.** Alert, alert sheet and confirm popover take the same options and return the same promise. `TugConfirmPopover` keeps one mode, and its call to `makeFirstResponder` is removed only if focus lands where it lands today; `TugAlertSheet` stops importing from `cards/` ([F06]). `TugInlineAlert` stays the passive one. The six sites of [F08] move to one hook over the presenter.

**[B06] The alert's click stays reliable.** The direct resolve of [F07] is a decision already made for a real failure. The presenter keeps it, or replaces it with something shown by test to resolve an app-level alert's buttons correctly.

**[B07] The catalogue sheets share one row component.** [F09]; the 45 differing lines are read under direction N1 and listed.

**[B08] Appearance and behaviour are unchanged.** A dialog's look, its focus on open, its Escape and Return keys, its stacking and its motion are the same before and after. Direction N1 covers the duplicated zoom rules of [F01] if they differ at all.

---

## Open Questions {#open-questions}

- **Can `TugConfirmPopover` drop two of its three modes without touching a call site's behaviour?** Read from its eleven importers. A mode with a consumer whose behaviour depends on it stays, and the brief's record says which.

---

## Non-goals {#non-goals}

- **Splitting `tug-sheet.tsx`.** `sheet-split`. This arc works on the scaffold, the footer and the surfaces around the sheet.
- **State lines inside sheets.** `lines-and-rows` owns `TugStateLine`.
- **Changing what any dialog asks or how it is answered.**

---

## Exit {#exit}

An arc. Roughly: extract the panel and move the six surfaces one at a time; the wizard; the footer, the scaffold props and the sixteen footers; the alert sheet's leading action; the presenter, then the popover's modes and the six pending-state sites; the catalogue row. The app-tests for the gates, Configure, Update, the workspace-name dialog and the alert paths are the verdict.
