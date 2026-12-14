<!-- tug-brief: 5968693f -->
# Library names, stage 6: usage models

**Purpose:** The same task is asked of the library in different shapes from one component to the next. A question to the user is a hook on one surface, a free function on another and a handle on a third; a passing notice is a free function app-wide and a hook with a method per tone in a pane. This stage gives each common task one shape, so that similar tasks ask the code to use the library in similar ways.

---

## Purpose {#purpose}

Rename stage 6 of the roadmap in `briefs/component-library-baseline-brief.md`, the owed piece "usage models". The user, at the start of the run: "do similar tasks ask the code to exercise the component APIs in similar ways, because they should." The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own. [B01], [B03], [B04] and [B05] were put to the user and confirmed as proposed; [B02] and [B06] apply them and were made in writing this brief.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/tugways/`. Feature-file counts are files outside the library, the gallery and tests that name the symbol. **(by grep after `library-names-5` joined; the call sites were not read)**

**[F01] Asking the user has five shapes.**

| Shape | Surface | Feature files |
|---|---|---|
| A hook returning `{ ask, confirmPopover }`, where `ask` resolves to the answer | `useTugConfirm` (`use-tug-confirm.tsx`) | 18 |
| A hook returning the asking function itself | `useTugAlert` (`tug-alert.tsx`) | 4 |
| Free functions taking the sheet's `showSheet` | `presentAlertSheet`, `presentAlertSheetWithCheckbox`, `presentAlertSheetChoice` (`tug-alert-sheet.tsx`) | 5 |
| A hook returning `{ showSheet, closeSheet, renderSheet }` | `useTugSheet` (`tug-sheet/sheet-presenter.tsx`) | 21 |
| A component driven through `TugConfirmPopoverHandle.confirm()` | `TugConfirmPopover` | 8, beside the hook that already wraps it |

`TugInlineDialog` (8 files) is a question drawn as part of the page, not asked in passing.

**[F02] Raising a passing notice has two shapes.** App-wide, a free function `bulletin(message, options)` (`tug-bulletin.tsx`). In a pane, `useTugPaneBulletin()` returning `TugPaneBulletinApi`, `{ success, danger, caution, dismiss }`, with the tone in the method's name (3 files). The library's only `…Api` type is this one.

**[F03] A flat set of choices is data on three components and children on one.** `TugSegmentedControl`, `TugTabs` and `TugPopupButton` take `items`; `TugRadioGroup` takes `TugRadioItem` children (6 feature files). `TugTabView` and `TugAccordion` take children too, but each of theirs holds content of its own.

**[F04] Press callbacks are spelled three ways.** The table spells an inline press `button={{ label, onPress }}`. `TugEdgePill` reports its presses as `onOpen` and `onDismiss`, which read like presence and which `library-adopt-1` left here because they are not; `TugCommitShaText` reports its press as `onActivate`. The base button and `TugPressable` take the native `onClick`.

---

## Decisions {#decisions}

**[B01] A question asked in passing is a hook that returns an `ask` function, and awaiting it gives the answer.** `const { ask } = useTugConfirm(); if (await ask({ … })) …` is the model, because it is already the most used shape. Where the surface must be placed in the tree, the hook also returns the element to render, as `useTugConfirm` returns `confirmPopover`. `useTugAlert` returns `{ ask }` like it. The three `presentAlertSheet…` functions fold into the same shape: a checkbox or a choice among several buttons is an option of the question, and its answer the value `ask` resolves to. Feature code stops driving `TugConfirmPopover` through its handle and asks through the hook; the handle stays inside the library. A question that is part of the page, `TugInlineDialog`, stays a component. Rejected: aligning only the option names, which leaves a caller learning a different call for each surface. *Resolved in the arc:* the alert sheet's checkbox and choices are options of `useTugConfirm`'s `ask` on a sheet host, one hook rather than two, since only two feature files asked them. And a popover that drops from its own button is asked `ask(options, "trigger")` and drawn through the hook's `confirmTrigger(button)`, because moving those callers to `{ anchor }` would change what the user sees ([B06]): a trigger-placed popover spans its trigger, and Radix wires the trigger's `aria-expanded` and returns focus to it.

**[B02] `useTugSheet` keeps its shape.** A sheet presents content of its own and is not only a question, so it keeps `showSheet` and the render slot. A sheet that is only a question (the alert sheet) is asked through [B01].

**[B03] A passing notice has one signature: `(message, { tone, … })`, returning an id to dismiss it by.** The app-wide notice stays a free function, so a store or a non-React caller can raise it; the pane's is a hook, since it needs its pane. Tone is an option, as it is a prop everywhere else in the library. `TugPaneBulletinApi`'s tone methods go, and with them the library's one `…Api` type. Rejected: the pane's tone methods for both, which spell the one axis that is a prop everywhere else as a method name. *Resolved in the arc:* the app-wide `bulletin` had tone methods of its own (`bulletin.success` and its siblings), which [F02] did not name; they go too, since one signature cannot stand beside a second spelling of the same notice. `bulletin.dismiss(id)` takes an app-wide notice down as the pane's `dismiss` does, the id crosses to the overlay page with a relayed notice, and the pane's function type is `TugPaneBulletinRaise`.

**[B04] A flat set of choices is an `items` array; children are for parts that hold content of their own.** `TugRadioGroup` moves to `items` of `TugRadioGroupItem`, identified by `value` as stage 3 ruled for an item whose choice becomes the control's value, and `TugRadioItem` leaves the public surface. `TugTabView` and `TugAccordion` keep children. Rejected: leaving the radio group on children, which states the rule per component rather than by what the collection holds.

**[B05] A press a component reports by callback is `onPress`, or `on<Part>Press` when it has more than one pressable part.** `TugEdgePill` takes `onPress` and `onDismissPress`; `TugCommitShaText` takes `onPress`. A wrapper over a native element keeps `onClick`, because that is the element's own event. This matches the table's `button={{ label, onPress }}`.

**[B06] Every change is complete in one change with no alias, and nothing a user sees or does moves.** Baseline [B07] and [B10]. A question's wording, its buttons, its default and its keyboard behaviour are the same before and after; only the call that raises it changes. The guide gains a "Usage models" section stating [B01] to [B05] with one example each, the vocabulary table gains a "Press" row, the census snapshot is regenerated, and the checker refuses the removed spellings and an exported `…Api` type.

---

## Open Questions {#open-questions}

- **Whether `ask` from `useTugConfirm` should also be the door to the alert-sheet variants, or whether a second hook carries them.** One hook is fewer things to learn; two keeps each hook's options small. The arc reads the five alert-sheet callers and proposes one, for the user's eye before it lands.

---

## Non-goals {#non-goals}

- **The features' own `…SheetController` types.** They belong to cards, not to the library; a later stage may take them up.
- **`TugInlineDialog`.** It stays a component by [B01].
- **Disclosure.** `TugAccordion`, `TugFoldHeader`, `TugDisclosure` and `TugBlockFoldCue` already share `open` and `onOpenChange` after stages 1 and 2.

---

## Exit {#exit}

**An arc**, `library-names-6`, filling entry 8 of *Component library baseline*. A likely shape: the ask hooks and the folded alert-sheet functions; the popover callers moved to the hook; the notice signature; the radio group's `items`; the press callbacks; then the guide's "Usage models" section, the table row, the checker's refusals and the regenerated snapshot.
