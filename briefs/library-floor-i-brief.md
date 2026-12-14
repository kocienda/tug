<!-- tug-brief: c50830b7 -->
# Library floor, stage I: the last raw controls in feature code compose `TugPressable`

**Purpose:** Three raw controls are all that is left of the feature code's hand-made controls, and the allowlist still lets each one stand. Each draws its own `<button>`, or a `role="button"` on a plain element, where `TugPressable`, the library's bare press, already does that job. This stage converts all three, removes their allowlist entries, and leaves U01 at zero.

---

## Purpose {#purpose}

This is floor stage I of the roadmap in `briefs/component-library-baseline-brief.md`, the unbriefed piece "Floor stage I: convert raw controls in feature code". The findings and shared rulings are in that brief, and labels below prefixed *baseline* are its own. The user was not asked about this stage's rulings: each was made in writing it, and each is the user's to overturn before the arc opens.

---

## Evidence {#evidence}

These findings come from the allowlist, a grep over feature `.tsx` and `.ts` at `838cfb5ac`, and a reading of each site. Paths are under `tugdeck/src/`.

**[F01] U01 holds three sites, one per file.** **(verified, from the allowlist and the grep)**

| Site | What it draws | Its allowlist reason |
|---|---|---|
| `components/chrome/pane-tab-bar.tsx`, about line 281 | the tab's close `×`, a `<button>` inside the tab | "no icon button draws without its own ring and hit area" |
| `components/tugways/body-kinds/cue.tsx`, about line 283 | the cue, a `<button>` whose whole strip is the press, dispatching an `action` to a target or the chain | "the cue draws its own `<button>` so its whole strip is the press target" |
| `components/tugways/cards/attachment-preview.tsx`, about line 771 | the attachment tile, a `<div role="button">` with its own Enter and Space handler, focused by the cycle walk through a ref, `tabIndex` -1 when registered and 0 otherwise, `data-no-activate` | "the attachment tile is a focusable `role=\"button\"` the cycle walk lands on" |

Baseline [F04] counted 10 raw buttons, 17 raw fields and 4 button roles. Earlier stages converted the rest.

**[F02] `TugPressable` is a button with no paint of its own.** It resets a button's look at zero specificity, so the site's own class wins. It draws the library's focus ring and refuses focus on click. `onClick`, `type`, `tabIndex`, `aria-*` and a site's own `data-slot` pass through unchanged. It forwards its ref to the `<button>`, and it is built on the internal `TugButton`, so it dispatches through the chain when given an `action`. Ten feature files already compose it, among them `session-telemetry-cell.tsx`, whose cell is also a press that the cycle walk lands on. **(verified, by reading `components/tugways/tug-pressable.tsx`)**

**[F03] Fourteen buttons built in the DOM lie outside U01.** `lib/markdown/enhance-*.ts` and `lib/chart/*.ts` build `<button>`s with `document.createElement` for chrome on rendered markdown and charts, outside React. U01 reads `.tsx` only, and no React primitive can be composed there. `dev-error-overlay.ts` builds one more. **(verified, by grep)**

---

## Decisions {#decisions}

**[B01] All three sites compose `TugPressable`, with `variant="bare"`.** Each keeps its own class, its own `data-slot` and its own face, so each keeps exactly the layout it had ([F02]). The site keeps its own `×` glyph, the cue its icon and label, and the tile its thumbnail and caption.

**[B02] The cue's dispatch goes through the press.** If `TugPressable`'s `action` takes a target, the cue passes its `action` and target to the press, and the cue's own `sendToTarget` and `controlDispatch` branch goes away. If it reaches only the chain, the cue keeps its `onClick` handler as it stands. That is not a reason to widen the press in this stage.

**[B03] The tile becomes a real button, and its key handler goes.** A native `<button>` presses on Enter and Space, so the hand-written `onKeyDown` is deleted. The cycle walk's ref, the `tabIndex` choice and `data-no-activate` pass through unchanged. A `<button>` may hold the tile's thumbnail and caption, since both are phrasing content.

*Revised in implementing:* the tile also holds the compose-phase delete, itself a `TugPressable` in the thumbnail's corner, and a `<button>` may not hold another button, which is why the tile was a `role="button"` `<div>` in the first place. So the tile stays a plain `<div>` that lays out the thumbnail and caption, and the press is a `TugPressable` (`data-slot="attachment-preview__open"`) laid over the whole tile, carrying the ref, the `tabIndex`, `data-no-activate`, the accessible name and the click. The delete's `z-index` keeps it above the press. The tile's box, its hover and its ring's geometry are unchanged; the delete is now reachable by assistive technology, which it was not inside a button role.

**[B04] The tab's close press refuses focus as it does now, and gains the library's focus ring.** Today it has none. The ring shows only on keyboard focus, and the tab bar's tabs are `tabIndex={-1}`, so the user will not normally see it. If the walk can land on the close press, the ring is the visible change, named here.

**[B05] U01's three entries are removed, and U01 takes no new ones.** With all three converted, U01 stands at zero. `tuglaws/library-use.md` says U01's counts "may only fall", and this stage takes them to the floor.

**[B06] Behaviour is unchanged, except for [B04]'s ring.** Each site's app-tests are the verdict. Those are the ones `@covers` derives from the three files, which take in the tab bar, the session card's attachment strip and the cue's body kinds.

---

## Non-goals {#non-goals}

- **The DOM-built buttons of [F03].** They decorate rendered HTML outside React, where no primitive can be composed. Giving them a shared builder in `lib/` is a separate want.
- **Hand-made observers.** Baseline [F04] counted 21 feature `ResizeObserver`s, and the law names `useMeasure` as their answer. No checker can tell such a copy from honest feature code (`tuglaws/library-use.md`), and this stage is about controls.
- **Renaming the three sites' `tug-` classes.** CSS stage F does that first, and this stage composes whatever names F left.

---

## Exit {#exit}

**An arc**, `library-floor-i`, filling entry 17 of *Component library baseline*. A likely shape:

1. Read `TugPressable`'s `action` handling to settle [B02].
2. Convert the tile, then the cue, then the tab's close press, each with its U01 entry removed in the same step.
3. Run the derived app-test selection as the verdict.
4. Report U01 at zero.
