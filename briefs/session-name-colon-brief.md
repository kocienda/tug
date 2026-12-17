<!-- tug-brief: 03071a4e -->
# Session names use a colon: `Code:ritzy-rowan`

**Purpose:** A session's name, `Code/ritzy-rowan`, reads as a folder path. It should read as two labels, a project and a session.

---

## Purpose {#purpose}

GitHub issue #183, from s4l4x:

> As a new user I read **Code/ritzy-rowan** as a folder, `~/Code/ritzy-rowan`. It is the session *ritzy-rowan* in the project `~/Code`, and nothing named `ritzy-rowan` exists on disk. … With a slash in it, shown next to real paths such as `~/Code/rechner-30/index.html`, it looks like one more path.

The reporter went looking for a `ritzy-rowan` directory that does not exist. They suggested three things:
- a separator that does not suggest a path;
- the project shown as a muted prefix;
- a tooltip that spells the name out.

The reply on the issue accepted all three, and chose `Code:ritzy-rowan` as the separator because it has no spaces.

---

## Evidence {#evidence}

**[F01] One function writes the pair.** `sessionIdentityLine` (`tugdeck/src/lib/session-identity.ts:470`) returns `` `${project}/${label}` ``. Its comment says the string is constant for the life of a session binding, and the pane-title channel carries it: the tab strip, the Window menu and the slot-stack picker. **(verified)**

**[F02] The visible title is one span.**
- `sessionTitleParts` returns `{ name: customName ?? sessionIdentityLine(identity), callsign: null }`.
- `SessionIdentityView` (`tugdeck/src/components/tugways/cards/session-identity.tsx`, around line 514) renders that name as a single `session-identity-name` span. Its comment says "there is never a second run".

The card header, Choose Session, Workspaces and the Observer chips all reach the name through this view. **(verified for the view; the four surfaces located by search)**

**[F03] The atom value is the display string.** `sessionAtomSegment` (`tugdeck/src/lib/session-atom.ts:65`) sets both `label` and `value` to `sessionIdentityLine(identity)`. So the `@session:<project>/<callsign>` marker and the wire value are spelled by the same function as the title. **(verified)**

**[F04] The slash is written in other places too.**
- `tugdeck/src/components/cards/cards-session-cell.tsx:254` builds `` `${project}/${UNCONNECTED_SESSION_LABEL}` `` by hand. **(verified)**
- tugcast formats `{leaf}/{tag}` in `changeset.rs:1480` and `:1550` (row and owner titles), and `{leaf}/{callsign}` in `operator.rs:274`. **(verified)**
- `session_search.rs:57` builds a search haystack the same way. **(verified)**
- `sessionCitation` writes `project/tag (shortId)`. `tugdeck/src/lib/tug-atom-img.ts` bakes the chip, and `build-wire-payload.ts`, `session-ref-block.ts` and `synthesize-user-message.ts` write the reference form. **(located by search, not read line by line)**

**[F05] Readers parse the slash.**
- `Reference::parse` (`tugrust/crates/tugcore/src/session_finder.rs:149`) splits with `rsplit_once('/')`. **(verified)**
- `PAIR_RE` in `tugdeck/src/lib/annotator/detect-session-ref.ts:79` takes a literal `\/`. **(verified)**
- `sessionAtomProject` / `sessionAtomCallsign` in `tugdeck/src/lib/session-atom-shape.ts:35`/`:48` split at `lastIndexOf("/")`. **(verified)**
- `atom-mention-marker.ts`, `completion-providers/session-mentions.ts`, `resolveCitedSession` and the ledger's citation resolution also read the form. **(located by search)**

**[F06] The model is told to write the slash.** `tugplug/transcript-prose.md` and the session-reference and chart-ref sections in `tugplug/` name a session as `project/callsign`, for example `` `tug/mighty-cabin` ``. **(verified by search)**

**[F07] Tooltips today.** `SessionIdentityView` shows an entity tooltip (`identityTooltip` → `sessionTip`) whose title line is `sessionIdentityLine`.
- The card header and the Workspaces row pass an identity menu, so they show **no** tooltip. `at0387-session-identity-menu.test.ts` asserts zero tooltips on the header.
- Choose Session and the Observer chips show the tooltip.

**(verified for the view; per-surface wiring located by search)**

**[F08] Recorded history is spelled with the slash.** Existing transcripts, `@session:` markers, reference blocks and commit citations all use the slash form. **(inferred from [F03]–[F06])**

---

## Decisions {#decisions}

**[B01] The colon replaces the slash everywhere a session is named, not only in the display.** The new spelling, `project:callsign`, covers:
- the visible name;
- the `@session:` marker and the wire value;
- the reference blocks;
- `tugtool session find` / `show` output;
- the commit citation, `project:tag (shortId)`;
- the chart `session:` ref;
- the prose rule the model follows.

The reason: if only the display changed, one session would have two spellings ([L29]). The user would see `Code:ritzy-rowan` while the model writes `Code/ritzy-rowan`. A slash pair in the model's prose, next to real paths, would also be the same misreading #183 reports. `sessionIdentityLine` stays the one writer of the pair ([F01], [F03]), so the title and the atom still cannot disagree.

**[B02] Every reader accepts both spellings, and nothing is migrated.** Each parser in [F05] splits at the **last** `:` or `/`. A callsign never contains either character, so the split is unambiguous, including for a folder name with a colon in it. A prefix such as `@session:` or `session:` ends at the first colon, before the pair is read.

This keeps the history in [F08] resolvable without rewriting it: old transcripts, markers, citations and anything typed by hand in the old form. Each language gets one shared split helper:
- TypeScript: in `session-atom-shape.ts`.
- Rust: in `tugcore`, used by tugcast and tugtool both.

No parser keeps its own copy of the rule. The search haystack ([F04]) holds both spellings, so a search typed either way finds the session.

**[B03] The display name is two runs: a muted project prefix and the callsign at full weight.**
- `sessionTitleParts` returns the project (with its `:`) and the callsign as separate parts.
- `SessionIdentityView` renders them as a muted `session-identity-project` span and the `session-identity-name` span, and the filter highlight paints within each.
- Flat surfaces join the parts through `sessionDisplayTitle`: the tab title, the Window menu, aria labels, and the Workspaces label and filter.
- A custom name ([D141]) still replaces both runs.
- The baked chip (`tug-atom-img.ts`) draws the same muted prefix.

This was the reporter's second suggestion, accepted as written.

**[B04] The tooltip's title line becomes "Session ritzy-rowan in ~/Code".** It uses the identity's full `projectDir`, with home shortened to `~`. When no `projectDir` is known it falls back to the project leaf. This was the reporter's third suggestion, accepted as written.

**[B05] Which surfaces show a tooltip stays exactly as it is.** The new text appears only where a tooltip already shows: Choose Session and the Observer chips. The card header and the Workspaces row keep none, because right-click opens the identity menu there. `at0387`'s zero-tooltip assertion on the header stands.

**[B06] The hand-built and server-side spellings change with the rest.** These all write the colon:
- `cards-session-cell.tsx:254`, which goes through the shared join;
- `session_row_title` and `session_display_name` in `changeset.rs`;
- `session_name` in `operator.rs`;
- the reference-block lines tugcast writes.

`tugplug/transcript-prose.md`, the other `tugplug/` sections that show the pair, and `tuglaws/entity-presentation.md` are rewritten to the colon.

**[B07] Tests move to the colon, and every reader gains a slash-form assertion.**
- **Assertions that move to the colon:**
  - `session-identity.test.ts`;
  - the grammar suites (`session-atom`, `atom-mention-marker`, `build-wire-payload`, `session-ref-block`, `synthesize-user-message`, `detect-session-ref`, `session-resolution`, `mention-providers`, `cards-data-source`, `session-citation-store`);
  - `at0368`, `at0520`, `at0376`;
  - the Rust tests in `changeset.rs`, `operator.rs`, `session_finder.rs` and `session_ledger.rs`.
- **New assertions:** a slash-form marker, a bare pair, a citation and a `tugtool session find` argument each resolve to the same session as the colon form. That is the compatibility guarantee [B02] makes, and the tests are what keep it.

---

## Non-goals {#non-goals}

- **A separator with spaces, such as `Code | ritzy-rowan`.** The issue suggested it. It was declined on the issue because the user wants no spaces in the name.
- **A display-only change that leaves the slash as the address.** Considered and rejected; see [B01].
- **Rewriting recorded history to the colon.** Readers accept the slash instead ([B02]), so stored transcripts, ledgers and commit trailers are never touched.
- **Adding tooltips to the card header or the Workspaces row.** See [B05].

---

## Exit {#exit}

One arc. A natural order:
1. The shared split helpers and the dual-form readers ([B02]), with their slash-form tests. This way, nothing written in the new form is ever unreadable.
2. The writer flip in `sessionIdentityLine`, `sessionCitation`, the wire and reference-block writers, and tugcast ([B01], [B06]).
3. The two-run display and the tooltip text ([B03], [B04]).
4. The `tugplug/` prose rule and `tuglaws/entity-presentation.md`, then the app-tests that spell the visible name.
