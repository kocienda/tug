<!-- tug-brief: 5374c22c -->
<!-- brief-skeleton v1 -->

# Rebuild the Component Gallery as the library's conformance surface

**Purpose:** The Component Gallery was the library's home while the library was the main work. It is now 115 files that show some components the app outgrew, miss the ones the app added, and exercise APIs the rest of this run changes. Once the library has settled it should show every surviving component once, as it is.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

The user asked to "revisit our component library, and all the code and examples we built for the Component Gallery card". The gallery is rebuilt last, so its pages are written once against the final APIs.

---

## Evidence {#evidence}

Paths under `tugdeck/src/components/tugways/cards/`.

**[F01] The gallery is 115 `gallery-*.tsx` files and 25,783 lines.** **(verified, by count)**

**[F02] It loads as maker tooling.** `tugdeck/src/card-kinds.ts:73-79` imports `gallery-registrations` beside the spikes and fixtures. **(verified)**

**[F03] Gallery use far exceeds app use for several components.** `TugSeparator` has 79 gallery importers and 4 in the app; `TugLabel` 92 and 33; `TugBox` 10 and 1; `TugCheckbox` 9 and 1. Of 200 `TugPushButton` call sites in gallery files, 117 pass `onClick` and none passes `action`. **(the importer counts are verified; the call-site count is reported)**

**[F04] Some pages are engineering demos and not component pages.** `gallery-motion-bench`, `gallery-mutation`, `gallery-mutation-tx`, `gallery-observable-props`, `gallery-scale-timing`, `gallery-state-preservation`, `gallery-chain-actions`, `gallery-dev-chrome`, `gallery-animator`. `tugways/mutation-transaction.ts` has one app consumer and one gallery consumer. **(verified, by listing; what each page shows was not read)**

**[F05] Three hooks exist only for the gallery.** `useCSSVar`, `useDOMClass`, `useDOMStyle`; `library-boundary` deletes them, which removes or rewrites the pages that use them. **(verified)**

**[F06] The consolidation required a gallery card for every surviving primitive.** Its [B11], in `briefs/component-library-consolidation-brief.md`. Whether the checker enforces that was not read.

---

## Decisions {#decisions}

**[B01] Every primitive at the library's top level has exactly one gallery page, and every page is of one primitive or one family.** The consolidation's rule, kept ([F06]). The components this run adds (the state line, the setting rows, the pressable, the fold header, the modal panel, the wizard, the sheet footer, the tabs, the segmented control, the public menu, the seal, the edge pill) each get a page here, since their arcs do not write one.

**Resolved while implementing — a page says what it shows.** Each page names the primitives it is the page of with one `@shows tug-<name>` line per primitive in its header docblock, the way an app-test names its sources with `@covers`. A page of one primitive has one line; a family page has one per member. Importing a primitive is not showing it: a page uses labels, separators and buttons as scaffolding, and only its `@shows` lines say what it is a page of. The checker of [B05] reads those lines. The named components are the files that hold them: the setting rows are `tug-settings-group`, the sheet footer is `tug-sheet-actions`, the public menu is `tug-popup-menu`.

**Resolved while implementing — a primitive the app builds in several shapes gets one page with a view per shape.** `TugListView` had three pages (rows, focus, sections), each showing a shape the app builds. They are one page now, `gallery-list-view`, which switches between them with a segmented control and opens on the rows view the app-tests drive. A page that composes a second primitive to show its own (the slot layout over slots, the sheet scaffold over its actions, the glyph set over sprite icons) is not that primitive's page: it declares only its own.

**[B02] A page shows the component as the app uses it.** Its states, sizes and tones; a control reporting through the chain where the amended law says a command does, and through `onClick` where the press is private. The pages stop being the place a component's API is exercised in ways no call site uses ([F03]).

**[B03] A page for a component that no longer exists is deleted.** Whatever the earlier arcs of this run removed or merged.

**Resolved while implementing — a feature page is deleted only when nothing else stands on it.** The inventory found no page of a component that is gone (every page's imports resolve), so the deletions are the feature pages of the non-goal. Two kinds of feature page are not deleted with the rest, because the rule was written to keep features out of the component list and not to break what stands on them. A page that app-tests drive as their surface (`gallery-prompt-entry`, `gallery-chart-recipes`, `gallery-json-tree-block`, `gallery-atom`) is sorted with the demos under [B04]. A page that is the only one showing a top-level primitive (`gallery-arc-lifecycle`, `gallery-modal-input-dialog`, `gallery-tug-cue`) goes when that primitive gets its own page under [B01], so the checker never loses a primitive in between.

**[B04] The engineering demos are kept only where they are the sole place something is exercised by hand.** Each page of [F04] is read; one that demonstrates a mechanism with tests and real consumers goes, and one that is still the only way to see a thing stays, moved under a heading that says it is a demo and not a component.

**[B05] The checker holds [B01].** A top-level primitive with no gallery page, or two, fails the lint lane, on a ratchet if anything remains at the end.

**Resolved while implementing — a page is a file that declares it.** The checker counts a page of a primitive by the `@shows` lines in a gallery page file's header docblock, and only there, so a sample string or a later comment holding the same words declares nothing; an `@shows` naming no top-level primitive fails too, so a page cannot outlive its component. `TugBadge`'s page was a function inside `gallery-registrations.tsx`, which no docblock could declare, so it became `gallery-badge.tsx`, cut to the app's badges as every other page was. No primitive remained without its one page, so G01 holds with an empty allowlist.

**[B06] The gallery is maker tooling.** Direction [B06]. Nothing here changes the shipped app, so the behaviour rule's lists do not apply; a gallery page that reveals a bug in a component reports it under direction [B02].

---

## Open Questions {#open-questions}

- **Should the gallery's pages be grouped by family or listed alphabetically?** The Maker menu lists them today; grouping is a matter of the user's taste and costs the same either way.

---

## Non-goals {#non-goals}

- **Gallery pages for feature components.** A feature is seen in the app.
- **Visual regression testing from the gallery.** Worth its own look.
- **Changing any component to suit its page.**

---

## Exit {#exit}

An arc, and the last of the run: it waits on every arc that adds or changes a component. Roughly: list the top-level primitives against the pages; delete the dead pages; read and sort the demos of [F04]; write the missing pages; bring the surviving pages to [B02]; add the checker rule.
