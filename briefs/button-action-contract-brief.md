<!-- tug-brief: d906085b -->
<!-- brief-skeleton v1 -->

# Give buttons one action contract, and a primitive for the bare press

**Purpose:** The base button can dispatch an action through the responder chain but cannot say who sent it or carry a value, so the two public buttons built on it behave differently; and about twenty-five presses across the app are raw elements with their own reset, hover and focus rules because no primitive fits them.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

The user asked for one-offs to become proper components and for the library's APIs to serve their call sites. The amended chain law (direction [B03]) makes a button's two ways of reporting both legitimate, so both have to be whole.

---

## Evidence {#evidence}

Reported by read-only passes unless marked; paths under `tugdeck/src/components/tugways/`.

**[F01] The base button's dispatch carries neither payload nor sender.** `internal/tug-button.tsx:1060-1062` dispatches `{ action, phase: "discrete" }`. `TugButtonProps` extends the native button attributes, so a `value` passed to `TugPushButton` becomes the HTML attribute. `tug-icon-button.tsx:272` and `tug-dialog-button.tsx:258` send both.

**[F02] A caller can override the button's invariants.** `internal/tug-button.tsx:1280-1291` writes `data-tug-focus`, `role`, `disabled` and `aria-disabled` before `{...rest}`. **(verified, by reading the lines)** The follow-on brief's root order puts invariant attributes after the spread, so this is a residue of that rule.

**[F03] `TugDialogButton` is a button written from scratch.** A raw `<button>` with no focus refusal and no focus-engine props (`tug-dialog-button.tsx:278-293`), overlapping `TugListRow` in what it draws.

**[F04] The base button has two busy props.** `loading` and `activity="busy"` (`internal/tug-button.tsx:300,313`), with 7 and 11 call sites.

**[F05] About sixteen raw buttons repeat one reset.** `appearance: none; padding: 0; border: 0; background: none; font: inherit; color: inherit; cursor: pointer`, each with its own hover and focus rule. Text-style: `cards/session-card-telemetry-popovers.tsx:319`, `cards/session-card-transcript.tsx:1165`, `session-masthead.tsx:505,971`, `cycle-surface/cycle-parts.tsx:129`, `cycle-surface/cycle-sketch.tsx:174`. Hit-target style: `cards/session-telemetry-cell.tsx:168`, `chrome/session-thinking-block.tsx:327`, `cycle-surface/cycle-arc-line.tsx:228`, `cycle-surface/cycle-sketch.tsx:118`, `cycle-map.tsx:500,527`, `cards/share-turn-mark.tsx:154`, `cards/session-wheel-turn.tsx:282`, `cards/file-preview-sheet.tsx:134`, `cards/attachment-preview.tsx:858`, `cards/preview-lightbox.tsx:715`, and in `tugdeck/src/components/chrome/` the connection pill (1) and update pill (2). Paths are as surveyed, before `library-boundary` moves them.

**[F06] Nine fold headers are built by hand.** `chrome/session-thinking-block.tsx:327-345`, `cycle-surface/cycle-arc-line.tsx:228-238`, `cycle-surface/cycle-parts.tsx:129`, `cards/session-wheel-turn.tsx:272-292`, four `role: "button"` elements with their own Enter and Space handling in `cards/session-changes/session-changes-arc-brief.tsx:167-180,339,409,476`, and `blocks/block-bits/block-disclosure.tsx`.

**[F07] Some buttons with `onClick` are commands.** Of 255 `TugPushButton` call sites, 223 pass `onClick` (direction [F07]). How many of those do what a menu item or chord also does was not counted.

---

## Decisions {#decisions}

**[B01] The base button dispatches with a sender and an optional value, spelled as the icon button spells them.** `TugPushButton`, `TugIconButton` and `TugPopupButton` then report identically ([F01]). The value prop must not collide with the native attribute; the name is the law arc's winner for a chain payload.

**[B02] Invariants move after the spread.** Direction A5. The arc first lists every call site that passes one of the affected attributes and decides each, as the follow-on brief did for handlers ([F02]).

**[B03] One busy prop survives.** The less-used of [F04] becomes the other at its call sites, with the rendered result unchanged.

**[B04] `TugDialogButton` is rebuilt on the base button.** It keeps its props and its look and gains the base's focus refusal ([F03]). The number of focus stops in the dialogs that use it must not change; if adopting refusal would change one, the arc keeps today's stop and says so.

**[B05] A new `TugPressable` owns the bare press.** An unstyled button that carries the reset, the library's focus ring and the focus-refusal attribute, with two looks: bare, for a hit target that draws its own face, and link, for a text press. Every site of [F05] adopts it and deletes its own reset. Direction N3 covers the ring; nothing else about those presses may change.

**[B06] A new `TugFoldHeader` owns the fold press.** A `TugPressable` row with a `TugDisclosure` chevron, `aria-expanded` and `aria-controls`. The sites of [F06] adopt it. The four `role: "button"` elements become real buttons under direction N2; their place in the tab order stays what it is.

**[B07] Buttons that are commands dispatch through the chain; the rest keep `onClick`.** The arc lists the [F07] sites whose press duplicates a menu item or a chord and converts those, since the amended law names them. It converts no others.

---

## Open Questions {#open-questions}

- **Does any call site rely on overriding an invariant?** [B02] decides per site once they are listed. A site that does is a bug or a missing prop, and which one is read from the site.

---

## Non-goals {#non-goals}

- **Converting private-press buttons to actions.** Direction [B03].
- **Shrinking the base button's prop surface.** Its roughly 35 props are a redesign; this arc changes only the three named above.
- **Restyling any press.** Beyond the focus ring of N3.

---

## Exit {#exit}

An arc. Roughly: the base button's dispatch and root order with the call-site audits of [B02]; the busy prop; the dialog button; `TugPressable` and its adoptions a family at a time; `TugFoldHeader` and its adoptions; the command conversions of [B07]. The focus-order app-tests that enumerate stops are in the selection for the verdict run.
