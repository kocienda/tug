<!-- tug-brief: d78c5cbe -->
# Library floor, stage H: a real-app test for each untested primitive

**Purpose:** Fourteen primitives are mounted by no test: a regression in any of them is caught only when someone sees it. This stage gives each one an app-test that mounts it in the running app from its gallery page and checks the one thing it exists to do. It also gives pure-logic tests to the helpers those primitives export, and makes the census count the primitives no app-test covers, so the count is seen to fall.

---

## Purpose {#purpose}

This is floor stage H of the roadmap in `briefs/component-library-baseline-brief.md`, the unbriefed piece "Floor stage H: tests for the fourteen untested primitives". The findings and shared rulings are in that brief, and labels below prefixed *baseline* are its own. The user was not asked about this stage's rulings: each was made in writing it, and each is the user's to overturn before the arc opens.

---

## Evidence {#evidence}

These findings come from greps over every `*.test.ts(x)` under `tugdeck/src` and every file under `tests/app-test/` at `838cfb5ac`. Paths are under `tugdeck/src/components/tugways/`.

**[F01] Thirteen of the fourteen are named by no test at all, and the fourteenth by a pure-logic test alone.** Baseline [F08] searched only `__tests__/` and `tests/app-test/`, and missed the colocated `tug-dialog-button.test.ts`. That file pins the dialog button's exported helpers and renders nothing. Nothing mounts any of the fourteen, and every one has a gallery page. **(verified)**

| Primitive | Lines | Gallery page |
|---|---|---|
| `tug-block-drop-caret` | 45 | `cards/gallery-tug-rail-card-shell.tsx` |
| `tug-chip` | 73 | `cards/gallery-tug-chip.tsx` |
| `tug-context-menu` | 393 | `cards/gallery-context-menu.tsx` |
| `tug-dialog-button` | 393 | `cards/gallery-tug-dialog-button.tsx` |
| `tug-disclosure` | 76 | `cards/gallery-tug-disclosure.tsx` |
| `tug-icons` | 83 | `cards/gallery-tug-icons.tsx` |
| `tug-inline-markdown` | 72 | `cards/gallery-tug-inline-markdown.tsx` |
| `tug-key-value-row` | 141 | `cards/gallery-tug-key-value-row.tsx` |
| `tug-modal-panel` | 668 | `cards/gallery-tug-modal-panel.tsx` |
| `tug-named-icon` | 54 | `cards/gallery-tug-named-icon.tsx` |
| `tug-pressable` | 86 | `cards/gallery-tug-pressable.tsx` |
| `tug-sprite-icon` | 108 | `cards/gallery-tug-sprite-icon.tsx` |
| `tug-switch` | 331 | `cards/gallery-switch.tsx` |
| `tug-value-input` | 505 | `cards/gallery-value-input.tsx` |

**[F02] This checkout bans render tests.** `tuglaws/arc-supplement.md` forbids `happy-dom`, `jsdom` render tests and `@testing-library/react`: "A test that needs `document`/`window` to express itself is either a pure function over data or an app-test." Two shapes stand inside the ban:
- `renderToStaticMarkup`, which fakes no DOM. `__tests__/tug-button-invariants.test.tsx` uses it to pin attributes.
- Pure-logic tests over exported helpers, such as `tug-dialog-button.test.ts`.

A jsdom substrate, `src/__tests__/jsdom-deck.ts`, exists for the deck's chrome tests. This stage does not use it. **(verified)**

**[F03] A gallery page is how an app-test mounts a primitive.** `tests/app-test/at0805-gallery-find-bar-closes.test.ts` opens a gallery card, reaches a demo by `data-testid`, and drives it with native events. Each app-test runs under a 20-second budget per file. **(verified)**

**[F04] The N01 rule does not reach these fourteen.** It requires an `@covers` line for every primitive outside `tugdeck/scripts/component-baseline.json`, the 107 primitives present when the law was laid in. All fourteen are on that list, so the rule exempts them. Across the whole library, 28 primitives have no `@covers` line: these fourteen, and fourteen more that have unit tests but no app-test. **(verified, by script)**

---

## Decisions {#decisions}

**[B01] "A test that mounts it" means an app-test with an `@covers` line on the primitive.** The checkout has no other place to mount one ([F02]), and N01 already reads coverage this way.

**[B02] The fourteen are covered by three app-test files, grouped by what is checked.** Each file stays inside the 20-second budget by opening one gallery card per primitive and asserting little.
- **Drawn.** `tug-icons`, `tug-named-icon`, `tug-sprite-icon`, `tug-chip`, `tug-key-value-row`, `tug-inline-markdown` and `tug-block-drop-caret`. The test checks the root's `data-slot`, and the one attribute or structure the primitive exists for: an icon resolves to drawn content, a row has its key and value parts, inline markdown renders its marks.
- **Pressed.** `tug-pressable`, `tug-switch`, `tug-disclosure`, `tug-dialog-button` and `tug-value-input`. A native click or key changes the state the primitive owns: the switch toggles, the disclosure opens, the value input commits a typed value, the dialog button's choice mode checks.
- **Layered.** `tug-context-menu` and `tug-modal-panel`. The surface opens from its gallery trigger and closes by Escape.

If a group runs past the budget, the arc splits it and does not raise the budget.

**[B03] Exported pure helpers get `bun:test` files beside their primitive, in the dialog button's pattern.** Where a primitive exports its prop-to-attribute mapping as a function, the mapping is pinned there. Where a primitive's root attributes are its whole contract (the icons, the chip), a `renderToStaticMarkup` test may pin them instead. Neither shape is written for a primitive with nothing exportable to pin.

**[B04] The census counts the primitives no app-test covers.** `bun run audit:components` prints the count and names them: 28 today, 14 after this stage. The count is not a rule, and N01 is unchanged. The fourteen primitives that remain have unit tests, so they wait for a stage the user chooses. Printing the number keeps that choice in view.

**[B05] A defect a new test finds is fixed in this arc.** A primitive that does not do what its gallery page shows is a library defect, and the arc that surfaces it fixes it. The test is never weakened to pass.

---

## Non-goals {#non-goals}

- **App-tests for the fourteen other primitives with no `@covers` line.** [B04] counts them.
- **Changing N01, or the baseline list.** Removing an entry from `component-baseline.json` also subjects that primitive to "refuses an allowlist entry under any rule", which is a wider question than tests.
- **Using `jsdom-deck.ts` for primitives.** [F02].

---

## Exit {#exit}

**An arc**, `library-floor-h`, filling entry 16 of *Component library baseline*. A likely shape:

1. Read each gallery page to confirm a demo reachable by `data-testid`, and add one where a page has none.
2. Write the three app-test files with their `@covers` lines.
3. Write the pure-logic tests.
4. Add the census count.
5. Run the three new files, each alone first and then together, as the verdict.
