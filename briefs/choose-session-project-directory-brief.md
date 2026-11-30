<!-- tug-brief: 4a2f1ab1 -->
# Choose Session: a pinned project directory and paged sessions

**Purpose:** In the Choose Session sheet, the way to start a session in a project the list does not know is the last row of a long scrolling list, and the list itself shows every session of every project. Make the project directory controls a permanent part of the sheet, and show each project's sessions 20 at a time.

---

## Purpose {#purpose}

Issue 175 (`kocienda/tug`), from a first-time user on Tug 0.9.6:

> I just installed Tug and couldn't immediately work out how to open another project. In the **Choose Session** dialog, existing sessions dominate the view. **New session in another folder…** is the final row of the scrolling session list, and the **Folder** path field / browse control sits beneath that list. With a long history, the entry point for a new project is easy to miss.

The report asks for the two tasks, resuming a session and opening a different project, to both be immediately discoverable. The user agreed, and added a second complaint of their own: the list of sessions "has gotten far too unwieldy. We can't list every session for every project."

---

## Evidence {#evidence}

**[F01] The door to an unknown project is the list's last row, and its field exists only while that row is selected.** `pickerRowsFrom` in `tugdeck/src/components/tugways/cards/session-picker-rows.ts` pushes a single `other` row after every group, and omits it while a filter is active. `tugdeck/src/components/tugways/cards/session-picker-form.tsx` renders the `TugFileChooser` (Browse, path field, chevron) under the list only when `selection?.kind === "other"`. So the controls are absent until the user scrolls to the end and selects that row. **(verified, read from the code)**

**[F02] Every listed session of every unfolded group is a row.** `pickerRowsFrom` pushes one `session-resume` row for each entry of `group.rows`, with no cap. `group.rows` is the group's whole listing filtered by `hasResumableContent` (`session-picker-groups.ts`). **(verified, read from the code)**

**[F03] The whole listing is already in the client.** Each group's rows come from its own `list_sessions` listing, cached per path by `tugdeck/src/lib/session-ledger-store.ts`. The request carries no limit; the only `limit` in `tugrust/crates/tugcast/src/feeds/agent_supervisor/control/session.rs` belongs to session search. **(verified, read from the code)**

**[F04] The focus stops for the field already exist.** `session-picker-form.tsx` declares `PICKER_ORDER_BROWSE` (2.25), `PICKER_ORDER_PATH` (2.5) and `PICKER_ORDER_CHEVRON` (2.75) between the Sessions list (2) and the Trash button (3), and they are already a row of `PICKER_SPATIAL_ORDER`. Today they are stops only while the field shows. **(verified, read from the code)**

**[F05] A typed directory is already a group.** `pickerGroupSpecsFrom` adds the typed directory as a last group (`typed: true`) unless it is already a workspace or recent group, and the form unfolds whichever group matches it (`dir === typedKey`). Open then goes to `typedGroup?.projectDir ?? typedDir`, and Create and the "Directory doesn't exist" label work off the same directory. **(verified, read from the code)**

**[F06] Files that pin the other-folder row.** Besides the picker's own four modules and `session-card.css`: `tests/app-test/at0099-resume-command.test.ts`, `tests/app-test/at0809-add-dir-file-completion.test.ts`, `tests/app-test/picker-sessions-fixture.ts`, and `tugdeck/src/lib/directory-grant.ts` with its test match the row's names or the field's class. Which of them drive the row rather than merely mention it was not read. **(found by grep; not each read)**

**[F07] The recording supplied with the request does not show the sheet.** `Screen Recording 2026-11-30 at 11.20.56.mov` shows an Overview card scrolling for its whole 14.7 seconds. The current behaviour above is established from the code and the issue alone. **(verified, sampled one frame per second)**

---

## Decisions {#decisions}

**[B01] The project directory controls are a permanent strip directly under the Sessions list.** Browse, the path field and its chevron are always shown, at every height and while a filter is active. The strip never scrolls and never gives up height; the list stays the one part of the sheet that shrinks. The issue proposed the top of the dialog; the user chose the bottom of the list, where the field already sits when it shows, so the sheet's reading order and its focus orders ([F04]) do not move.

**[B02] The wording is "project directory", never "folder".** The strip is labelled "New session in another project directory". Every user-visible string in the sheet that says "folder" for this concept changes with it. The user asked for this by name after the sketch.

**[B03] The other-folder row and its `other` row kind are removed from the list.** With the strip always present the row is a second door to the same place, and it is the thing the issue could not find.

**[B04] The field shows where Open goes, and follows the list.** With nothing typed, the field shows the project directory of the list's effective selection: the directory of the selected band, New session row or session. Selecting any row rewrites it. It is derived at render from the selection, not copied into state by an effect ([L02], [L06] discipline: one owner for the value). The user asked that the controls "keep up with the path as it changes when the user selects paths and projects above".

**[B05] Editing the field takes the selection.** Typing or browsing makes the field the selection, and Open starts a new session in that directory. The existing behaviour of [F05] is kept: a directory the list does not know becomes a last group, unfolded, so what it holds is in view, and a directory the list already has unfolds its group. That group's band is drawn selected, so the list and the field always name the same directory. Selecting a list row afterwards returns the field to following ([B04]), which also retires the typed group unless the new selection is in it. Return in the field opens, as now.

**[B06] Each project shows its newest 20 sessions, and a Show more row pages in the next 20.** A group whose listing holds more than it shows ends in a Show more row that says how far along it is ("Show 20 more · 20 of 143"). Click or Return on it adds 20 and leaves the cursor on the first newly shown session. The band keeps the true total. The count shown is per project and lasts for one opening of the sheet. 20 is the user's number.

**[B07] The filter operates only on sessions already paged in.** The user stated this and accepted the limit. While a filter holds a query the Show more rows step aside, as the New session rows do, and the empty state reads "No match in the sessions shown" so the limit is stated where it bites.

**[B08] Paging is a view concern; nothing on the wire changes.** The client already holds each project's whole listing ([F03]), so the cap lives where the rows are built ([F02]). "Move all sessions to Trash" still takes every session in the project, paged in or not, as its label says.

**[B09] The strip's three controls become permanent Tab stops at their existing orders.** No focus key is renumbered ([F04]). Tests that count the sheet's stops, or that reach the field through the removed row ([F06]), move with the change.

---

## Non-goals {#non-goals}

- **Controls at the top of the dialog.** The issue's suggestion; the user chose a pinned strip at the bottom of the list ([B01]).
- **Paging on the wire.** `list_sessions` keeps returning the whole listing ([B08]). A server-side limit is a different change with a different reason (scan cost), and nothing here needs it.
- **A filter that searches unpaged sessions.** Possible, since the rows are in the client, and declined by the user ([B07]).
- **The `/resume` sheet.** It lists one project's sessions with the same cells and no paging. It was named as out of scope in the sketch and the user did not pull it in.
- **Remembering a project's page count across openings.** The count resets each time the sheet opens ([B06]).

---

## Exit {#exit}

**An arc.** The work is in the picker's own modules, and the parts land in this order:

1. Rows: drop the `other` kind, add a Show more row kind and a per-project shown count to `pickerRowsFrom`, cap the filter's input to the shown rows, and update the selection helpers and their unit tests (`session-picker-rows.ts`).
2. Cells: remove the other-folder cell and add the Show more cell (`session-picker-cells.tsx`).
3. Form: render the strip unconditionally, derive the field's value from the selection, make an edit take the selection, hold the per-project counts, and page on the Show more row's click and Return (`session-picker-form.tsx`); strip and row styling in `session-card.css`.
4. Wording: "project directory" in every string of the sheet ([B02]).
5. Tests: move the app-tests and fixture of [F06] onto the strip, and add coverage for the field following the selection and for paging.
