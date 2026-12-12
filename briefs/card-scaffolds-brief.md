<!-- tug-brief: 026d41b5 -->
<!-- brief-skeleton v1 -->

# Give cards and blocks the scaffolding they each rebuild

**Purpose:** Above the level of a single control, whole cards and blocks repeat the same wiring. Five document cards each write the same seed, registry, title and masthead effects; two rail cards duplicate a whole body; eight body kinds build the same header strip; and eleven files write the same static list data source.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

The user asked "how to rebase the code in Tug as needed on a proper and well-built component library". For cards, that means the library owning the parts every card of a kind shares.

---

## Evidence {#evidence}

Reported by read-only passes; paths as surveyed, under `tugdeck/src/`.

**[F01] Five document cards repeat one lifecycle scaffold.** Seed state, `useCardStatePreservation` with a coercing restore, a register-and-unregister layout effect against an open-card registry, a title or masthead effect with a separate clear on unmount, title-bar items set and cleared, and a ladder of loading, error and empty notices: `components/tugways/cards/commit-card.tsx:168-290`, `diff-card.tsx:187-345`, `file-view-card.tsx:190-445`, `help-card.tsx:225-370`, `text-card.tsx:859-1610`. Each has its own registry module: `lib/commit-card-open-registry.ts`, `lib/diff-card-open-registry.ts`, `lib/file-view-open-registry.ts`, `lib/text-card-open-registry.ts`, `lib/open-help-in-card.ts:58-79`. The title-bar-items effect also appears in `components/arcs/arcs-card.tsx:555-569` and `components/overview/overview-card.tsx:1100-1107`.

**[F02] The Cards and Jots cards duplicate the body around the rail shell.** The scroller root and content element, the toolbar with its filter field, the empty lines, the list wrap with the reorder caret, one confirm popover, and the wiring of seeded key view, attached filter and block reorder: `components/cards/cards-card.tsx:1024-1865` and `components/jots/jots-card.tsx:270-1530`. The Arcs card repeats the root-and-content pair twice; the Layout card restates the shell by hand (`components/layout/layout-card.tsx:1596-1608`). The consolidation made the shell a set of class constants and not a component, to keep each card's DOM as it was.

**[F03] Eight body kinds hand-build one header strip and its actions portal.** A label, a summary or count, an optional truncation note, a spacer and the actions cluster when standalone; a portal of the actions into the host chrome when embedded: `path-list-block.tsx:610-661`, `todo-list-block.tsx:452-492`, `search-result-block.tsx:871-918`, `json-tree-block.tsx:611-645`, `file-block.tsx:848-932`, `diff-block.tsx:1144-1210`, `terminal-block.tsx:873-938`, `agent-transcript-block.tsx:505-579`, all under `components/tugways/body-kinds/`. The consolidation moved their twelve shared declarations into one class, `.tugx-block-strip`, and chose a class over a component because mounting the strips in the tool-call header's shell would have changed their DOM. What still repeats is the TSX and each block's label, spacer and embedded-reset rules.

**[F04] Eleven files write the same static list data source.** About 32 lines each of `numberOfItems`, `idForIndex`, `kindForIndex`, an item getter, a no-op `subscribe` and a `getVersion`: `agents-sheet.tsx:150`, `skills-sheet.tsx:120`, `memory-sheet.tsx:103`, `help-sheet.tsx:320`, `ai-config-editor.tsx:177`, `arc-picker-sheet.tsx:75` under `components/tugways/cards/`; `todo-list-block.tsx:260`, `path-list-block.tsx:323`, `search-result-block.tsx:529` under `body-kinds/`; `chrome/session-question-dialog.tsx:820`; `lib/permission-rules-store.ts:152`.

**[F05] Fourteen tool blocks type the same header detail.** `<TugTooltip truncated><code data-tugx-findable className="tool-call-header-clamp">`, borrowing a class internal to `block-header.css`, in the grep, worktree, cron, task-management, skill, share-onboarding-guide, glob, bash, web-search, remote-trigger, report-findings, design-sync, monitor and workflow tool blocks under `components/tugways/cards/blocks/`.

**[F06] Two commit receipts are near-verbatim.** `cards/session-commit-receipt-block.tsx:140-230` and `cards/session-join-receipt-block.tsx:175-255` share an identical header identity and chrome wiring; `session-push-receipt-block.tsx:134-170` is a third variant.

**[F07] The close-refused banner is written twice and has drifted.** `components/chrome/card-host.tsx:771-783` and `body/body-chrome-frame.tsx:340-352`. Their fallback message keys differ (`"silent"` and `"unsent"`). **(verified, by reading both; the fallback is reached only while the banner is closed, so nothing visible differs)**

---

## Decisions {#decisions}

**[B01] One hook owns a document card's scaffold.** It takes the card id and a description of the kind (how to coerce a restored target, the registry key, how to derive the title, masthead and title-bar items) and returns the target and its setter. The five cards of [F01] adopt it and their registry modules become one. The order in which a card registers, publishes its title and clears on unmount is what it is today; the hook reproduces it, and a card whose order differs from the others keeps its own until the difference is shown to be harmless.

**[B02] The loading, error and empty notices of a card are left to `lines-and-rows`.** That arc owns `TugStateLine`; this one does not wait on it and does not touch those lines.

**[B03] The rail list body becomes a component only if each card's rendered DOM is unchanged.** The consolidation kept the shell as classes for that reason ([F02]). The arc first diffs the Cards and Jots bodies element by element. Where they match, one component renders both and the Layout card uses the shell; where they do not, the shared part is what the component covers and the rest stays in the card.

**[B04] The body-kind strip becomes a component in the block family, on the same condition.** It renders the standalone strip or the portal, and owns the label, spacer and embedded-reset rules ([F03]). It is a new component beside the existing `.tugx-block-strip` class, not a move into the tool-call header's shell, which the consolidation rejected.

**[B05] One helper builds a static list data source from an array.** [F04]. It returns the same object shape, so the list views that take it see no difference.

**[B06] A block-family component draws a tool header's detail text.** [F05]. The borrowed class becomes its own.

**[B07] The commit and join receipts share their chrome.** [F06]. The push receipt joins them if reading shows it is the same shape.

**[B08] The close-refused banner is one component with one fallback key.** [F07].

**[B09] Nothing a user sees or does changes.** No row of the direction brief's allowed fixes belongs to this arc. Direction N1 applies to the per-block label rules of [F03], whose only reported difference is a `max-width`; each block keeps its own width as a prop.

---

## Open Questions {#open-questions}

- **How alike are the Cards and Jots bodies, element by element?** [B03] turns on it. Settled by the diff the arc makes first.

---

## Non-goals {#non-goals}

- **A common base class for all cards.** The Session card and the rail cards are different things.
- **Refresh on foreground for the document cards.** A new feature; left by the direction brief.
- **`report-panel` and the tool blocks' own bodies.** Single-purpose and already on `BlockChrome`.

---

## Exit {#exit}

An arc. Roughly: the array data source and its eleven adoptions; the document-card hook, one card at a time, with the registries merged last; the body-kind strip, one block at a time; the header detail text; the receipt chrome; the close-refused banner; then the rail body, after its diff. The app-tests for each card kind and for the transcript blocks are the verdict.
