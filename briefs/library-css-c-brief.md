<!-- tug-brief: 87ddcade -->
# Library CSS, stage C: the transcript entry and the pending-dialog scrim

**Purpose:** The session transcript restyles `TugTranscriptEntry` and its list from outside: it dims unsent rows, resizes the entry's type and gutter, scopes the scroller's spacing by naming the list's root, and builds a modal scrim over every cell but the one holding a pending dialog. The overview and the share page unpin and restack the entry the same way. This stage gives the entry and the list those wants as props, and states how a host sets a knob without naming a library class.

---

## Purpose {#purpose}

CSS stage C of the roadmap in `briefs/component-library-baseline-brief.md`, the unbriefed piece "transcript entry and pending-dialog dimming". The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own. The user was not asked about this stage's rulings: every decision below was made in writing the brief, by the vocabulary the rename stages settled, and is the user's to overturn before the arc opens.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/`. From `bun run census:reach` and `bun run census:tokens` after `library-css-b` joined (149 true-reach selectors, 22 library-token overrides), and a reading of each rule.

**[F01] Unsent rows are dimmed from outside.** `tugways/cards/session-card.css` sets `opacity: 0.5` on the entry's `__icon`, `__header` and `__body` for `.session-card-transcript-ghost-row` (a queued send) and `.session-card-transcript-held-row` (the prompt held behind a compaction): six selectors. The controls stay at full ink so the ghost row's ✕ stays live. `TugTranscriptEntry` has no condition prop. `library-adopt-1` sent the held row here. **(verified)**

**[F02] The session transcript resizes the entry's parts.** Same file: the identifier at 0.95em, the timestamp and sequence at 0.85em with tabular figures and the sequence pushed to the trailing end, the gutter icon's SVG at 1.2em with a 1px nudge, the controls' icon at 1em. Three library tokens are overridden on the transcript root: `--tugx-transcript-icon-column-width` (2.5em against the entry's 36px), `--tugx-transcript-body-inset` (recomputed beside it, because a `var()` resolves where it is declared), and `--tugx-transcript-controls-margin-top`. The entry already carries font-size tokens for the identifier, timestamp and sequence; the transcript sets the parts' `font-size` rather than those tokens. **(verified)**

**[F03] Two other hosts unpin and restack the entry.** `overview/overview-card.css` sets the entry's `__pin` to `position: static` and lays its `__controls` out as a column; `share/share-page.css` sets the pin static too. **(verified)**

**[F04] The transcript scroller is reached by its scroll key.** `.tug-list-view[data-tug-scroll-key="session-card-transcript"]` sets `overflow-y: scroll` (a reserved track, so the column never reflows when the bar appears) and the list's knobs; a `[data-replaying]` variant hides the list with `visibility: hidden` while the replay settles; a `[data-no-z0]` variant sets the top padding knob. The scroll-key scoping exists because setting the knobs on an ancestor leaked into every list a transcript row renders inside itself. Three selectors, all counted as reach even where they set only knobs, because they name the library root. **(verified)**

**[F05] The pending-dialog scrim is built over the list's cells.** While `.session-card[data-inline-dialog-pending="true"]`, about six rules in `session-card.css` (from line 1420) dim every `.tug-list-view-cell` that holds no permission or question dialog to 0.45 and make it inert, re-light the nested list cells inside the dialog that the first rule caught, dim the live turn's prose and its other tool blocks, and hide `.tug-jump-to-bottom-button`. The re-light rule exists only because the dim rule matches nested lists. **(verified)**

**[F06] The law counts a knob set by naming a library class.** The reach sort in `tugdeck/scripts/component-reach.ts` counts a selector that names a library root and sets only custom properties as true reach; `census:tokens` separately reports it as setting a knob. **(verified)**

---

## Decisions {#decisions}

**[B01] `TugTranscriptEntry` takes `state="queued"`.** A queued entry draws its icon, header and body at the dimmed ink and leaves its controls at full strength. The ghost row and the held row pass it, and the six selectors of [F01] go. `state` is the condition axis stage 4 ruled; `queued` names what both rows are, a prompt not yet sent.

**[B02] The transcript's sizes become knobs the entry declares.** The identifier, timestamp and sequence sizes are the entry's existing font-size tokens, declared as `@knob` lines; the gutter icon's size, the controls' icon size, the icon column width and the controls' top margin are declared knobs too. The session card sets them on its own class and stops restyling parts. The body inset is derived inside the entry from the column width and gap wherever it is read, so no host recomputes it.

**[B03] Tabular figures and a trailing sequence are the entry's own rule.** Every transcript counts upward, so the timestamp and sequence take tabular figures and the sequence sits at the trailing end in the entry itself. Where the overview or the share page do not already draw them so, this is a visible change there, and the brief names it here as baseline [B10] requires.

**[B04] The pin and the controls' arrangement are props.** The entry takes `pinHeader` (default `true`); the overview and the share page pass `false`. It takes `controlsLayout`, `row` (the default) or `column`; the overview passes `column`. The name is part-first, as stage 5 ruled.

**[B05] A host sets a knob on its own class, never by naming the library root.** A host that tunes one instance passes its own class through the root's `className` and sets the knob there; that selector names no library class and is not reach. Setting the knob on an ancestor stays wrong wherever nested instances would inherit it, which is the leak [F04] fixed. The session card gives its transcript list a class of its own and moves the knob rules of [F04] onto it. This applies to every later stage. The law's text gains the sentence, and the reach sort is left as it is: a knob set by naming the root is still counted.

**[B06] The list view takes `reserveScrollbar` and `concealed`.** `reserveScrollbar` keeps the track reserved so the content width never changes. `concealed` hides the list's paint and keeps its layout, so its measurement and scroll restore proceed while a host waits on a replay. Both are wants any long list has, so they belong to the list.

**[B07] The list view owns a modal cell.** `TugListView` takes `modalCell`, the key of the one cell that holds a pending interaction. While it is set, the list dims every other cell of its own (not of a nested list), makes them inert, and hides its jump-to-bottom button. Inside the modal cell the session card still dims the turn's prose and its other tool blocks through its own classes, which is not reach. The re-light rule and the jump-button rule go, and the status bar and entry-pane dim stay the card's, since they are its own parts.

---

## Open Questions {#open-questions}

- **Does the jump-to-bottom button belong to the list?** [B07] assumes the list knows the button it is paired with. If the button is mounted by the card beside the list rather than by the list, the arc rules whether the list exposes its modal state as an attribute for the button to read, or the button takes the list's state by prop.

---

## Non-goals {#non-goals}

- **The quiet lines and markdown adjacency inside a turn** (the wake trigger, the notice row, a block's top margin after a neighbour). CSS stage E.
- **The prompt entry's editor and buttons.** CSS stage D.
- **The `tug-` prefix on the transcript's own classes.** CSS stage F.

---

## Exit {#exit}

**An arc**, `library-css-c`, filling entry 11 of *Component library baseline*. A likely shape: the entry's `state`, knobs, tabular rule, `pinHeader` and `controlsLayout`, with the session card, the overview and the share page moved onto them; the knob-on-own-class rule written into `tuglaws/library-use.md`; the list's `reserveScrollbar`, `concealed` and `modalCell`, with the transcript and its scrim moved; then the census before and after as the report. The session card's transcript, the overview, the share page and the permission and question dialogs' app-tests are the verdict.
