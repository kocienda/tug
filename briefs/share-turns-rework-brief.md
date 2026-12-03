<!-- tug-brief: b22a5bbf -->
# Share Turns Rework: Share the Response, in Two Steps, from a Button on the Turn

**Purpose:** A shared turn carries all the work that came before its answer, the Share Turns shade asks for too much at once, and there is no quick way to share one turn. The shade also covers the transcript rows the user is trying to pick.

---

## Purpose {#purpose}

The feedback came from Tito, by email, with a screenshot of a turn in which five tool calls and a line of interim narration stand above the final answer and its chart, the answer framed in red:

> By *noise* I mean the amount of session output that's not part of the actual response I'm interested in. A turn will consist of *thinking* output (below, everything not framed in red) and the actual response (framed in red). If Share could allow the user to just consider the actual response (i.e. red frame), that would be grand. The button could go next to COPY.

The user added three wants of their own:

> Simplify down the Share turns sheet. … It's too complex now, and involves multiple steps. I think we might need to separate this out into a two-step *wizard-like* experience, with picking the turns first, and then choosing the formats second. In the case where the user clicks the new SHARE button we're about to add, they can skip right through to the second step.

> We need to make this shade be a *push-up* shade just like CYCLE:ARC is now. In other words, content from the transcript should no longer be able to go under this shade.

And of the new button: it "might offer the most recent settings" Share Turns used.

---

## Evidence {#evidence}

**[F01] No setting shares the final response alone** — `buildShareSlice` in `tugdeck/src/lib/share-turns.ts` filters a selected entry's messages by dropping every `assistant_thinking` message and, under the `none` tool mode, every `tool_use` message. Every `assistant_text` message is kept under all three modes, so the narration between tool calls is shared even with Tools set to None. **(verified, by reading the function)**

**[F02] An answer is one entry, so the checks cannot separate the response from the work** — `briefs/share-turns-brief.md` [B03] makes the entry the unit of selection, and an answer is "Claude's whole reply up to the next prompt". `share-turn-mark.tsx` keys an assistant row by its turn key and `messageStart`. **(verified)**

**[F03] What Tito calls thinking is tool calls and interim prose** — thinking blocks proper are already removed from every share ([F01]; [B08] of the earlier brief). In his screenshot the unframed part is a Write call, four Bash calls and one sentence of narration. **(read from the screenshot)**

**[F04] The slice is the one place all three outputs read** — `makeArtifact` in `tugdeck/src/lib/share-actions.ts` calls `buildShareSlice` once and makes the Markdown, the PDF and the image from its result. **(verified)**

**[F05] The shade is one panel of nine controls** — `session-share-view.tsx` draws a three-sentence instruction, the count, Select All, Clear All, Tools, Format, an Action popup (Preview…, Copy, Save…, Share…), a button that wears the popup's choice and performs it, and Done. **(verified)**

**[F06] The shade covers the transcript and pads the list to compensate** — the shade is a `TugSheetContent` with `presentation="shade"` and `shadeModeless` in its own `session-view-pane[data-view="share"]`. `session-card.tsx` observes its height and writes `--tugx-session-share-inset` on the view slot; `session-card.css` adds that to the list's end padding and scroll padding and to the jump-to-latest button's offset. Rows scroll under the shade. **(verified)**

**[F07] The arc shade pushes, and its mechanism is small** — `session-arc-shade.tsx` writes its height on the transcript pane as `--tugx-arc-shade-push` and sets `data-arc-shade-pushed`; `session-arc-shade.css` gives the pane `margin-block-end` of that height times a registered `--tugx-arc-shade-rise` number that transitions 0 to 1 over 240 ms. `at0859` asserts the pane's bottom edge meets the shade's top edge when raised. **(verified, from the source and the landing commit `f9be9e368`)**

**[F08] Share mode and the arc shade are already exclusive** — `session-card.tsx` lowers the arc shade when share mode is entered and leaves share mode when the arc shade rises, so at most one of the two stands at a time. **(verified)**

**[F09] The share settings live only in the card's store** — `ShareTurnsStore` holds `toolMode`, `format` and `action` for as long as the card's `codeSessionStore` lives, starting from `summaries`, `pdf` and `preview`. Nothing writes them anywhere that another card or the next launch reads. **(verified)**

**[F10] The footer's COPY is drawn in one place** — the row `[badge • time • tokens] • [COPY]` is `tugdeck/src/components/tugways/cards/session-card-z1b.tsx`, shown for committed turns, on both the user's and the assistant's half. **(verified from the file's header and its `showCopy` branch; the whole file was not read)**

**[F11] The rendering shows the card's footer row** — the share page mounts the card's own cells and `tugdeck/src/share/share-page.css` carries no rule hiding the footer. **(inferred from a grep of the stylesheet; no rendered PDF was read)**

**[F12] The shade's controls may shrink, and at some widths a label lands under a choice group** — `.share-parts__control` and `.session-share-view__form` both set `min-width: 0`. In the spike, with the first choice's values Response only, Summaries, Full, a card a little too narrow for the form's one line squeezed the grid's columns instead of overflowing, so `useShareFormFit` saw no overflow, never stacked the form, and "Format" sat under the first choice group. Giving each control `min-width: max-content` ended it. The shipping shade has the same rules; it was not seen to overlap there, which is likely because "Summaries, Full, None" is narrower. **(the overlap and the fix verified in the spike, by a screenshot from the user and a harness sweep; the shipping shade's exposure inferred from its CSS)**

**[F13] The two-step shade, measured** — the spike `tugdeck/src/spikes/spike-share-wizard.tsx` was swept across card widths in a harness copy of the app, reading every label, control and button in the shade for overlap. Both steps held one height at every width. **(verified)**

| Card width | Form | Bottom row | Shade height |
|---|---|---|---|
| 760 px and up | one line | one row | 203 px |
| 540–740 px | stacked | one row | 259 px |
| 420–500 px | stacked | two rows | 295 px |
| 380 px and under | stacked | two rows | a control runs past the shade's right edge |

The one-line form needs about 760 px, where the earlier brief recorded about 645 px for Tools and Format. These figures were taken with a Back button in the bottom row, which has since moved to the title row ([B03]), so the bottom row now fits narrower cards than the table shows. How narrow a Session card can get was not checked.

**[F14] With both steps mounted, a hidden default button takes the default look** — in the spike, step 2's action button kept `persistentDefaultRing` while step 1 showed, and step 1's Next drew at a fifth of its fill. Giving the ring only to the showing step's button gave Next its full fill. **(verified by a computed-style reading in the harness)**

---

## Decisions {#decisions}

**[B01] A share can carry the response only: the assistant text after an answer's last tool call, with the figures it holds.** This is what Tito framed in red. It is applied per selected answer, in the slice ([F04]), so every output gets it. A prompt, a shell exchange and a refs run are shared whole, as now. An answer that ends on a tool call has no trailing text, so its last run of text is shared instead of nothing. This revises [B03] and [B08] of `briefs/share-turns-brief.md` without changing the unit of selection: the entry is still what a check selects, and the first choice says how much of an answer is shown.

**[B02] The control that is Tools today keeps its seat and takes three values: Response only, Summaries, Full.** Response only is the first value and the default. None is dropped: it removes the tool calls and keeps all the narration ([F01]), which is neither the answer alone nor the work. The user agreed to dropping it. What the control is labelled is open (see Open Questions).

**[B03] The shade is two steps, made of the shipping shade's own rows, with nothing added.** The user rejected a layout that spread the sends across direct buttons, and settled this one in the spike:

- **Step 1, pick turns.** The shipping header: the Share icon, the title Share Turns, and at the right of the title row the count, Select All and Clear All; the instruction beneath it as the description. Then the bottom row: Done at the left, and Next in the action button's seat, at the same stable width, as the default button. Next is disabled with nothing selected.
- **Step 2, format and send.** The header: the icon, the title, and **Change Turns** at the right of the title row, where step 1 has Select All and Clear All; the description names the selection, as "4 turns · #u17, #a17, #u18, #a18". Then the shipping form line, the first choice and Format, laid out by `useShareFormFit` as now. Then the shipping bottom row, unchanged: Done at the left, and at the right Action, its menu, and the button that wears the menu's choice.

Change Turns returns to step 1 with the selection kept. There is no Back button. This revises [B04] of the earlier brief, which put everything on one panel ([F05]).

**[B04] Sending stays as it is: the Action menu and the one button that performs its choice.** Preview…, Copy, Save… and Share… stay in the menu, and the button wears the chosen one. A send that completes lowers the shade: Copy done, a file saved and the share picker shown each leave share mode. Preview… leaves the shade standing, and so does a save the user cancels. This revises [B09] of the earlier brief only in what happens after a send; every action still acts at once, and the scrub and the private-session confirmation are untouched.

**[B05] Each entry's footer carries a SHARE button beside COPY.** It is shown where COPY is shown ([F10]). Pressing it enters share mode with that one entry selected, at step 2. Change Turns from there reaches step 1 with that entry checked, so a one-turn share can grow. The other doors (`/share`, the File menu item, the masthead button and Share from Here…) open step 1.

**[B06] Step 2 opens on the settings used last, kept app-wide.** The first choice, the format and the chosen action persist beyond the card ([F09]), so SHARE on a turn in any card, after any launch, offers what was used last. A machine that has never shared starts from Response only, PDF and Copy.

**[B07] The share shade pushes the transcript up.** While it stands, the transcript pane gives up the shade's height and its last rows rest on the shade's top edge, by the arc shade's mechanism ([F07]). The end padding, the scroll padding and the jump-button offset that `--tugx-session-share-inset` drives are removed ([F06]). Share mode and the arc shade stay exclusive ([F08]), so one shade pushes at a time. This reverses the earlier brief's [B04] sentence that "the transcript takes the shade's height as its bottom inset".

**[B08] The two steps rest at one height, so stepping never moves the transcript.** Both steps are mounted in one grid cell and the shade is as tall as the taller; the step not showing is hidden and inert. Only the showing step's default button wears the default ring ([F14]). The spike holds this at every width measured ([F13]), at the cost of an empty band in step 1, which has less to hold.

**[B09] No label, control or button in the shade overlaps another or leaves the shade.** A control keeps its full width rather than shrinking into its neighbour, so a form line that does not fit overflows and `useShareFormFit` stacks it ([F12]). The bottom row wraps by group: Action, its menu and its button travel together, right-aligned, and drop under Done as a unit when the row does not fit. The fix for [F12] belongs in the shipping parts (`share-parts.css`, `session-share-view.css`), which a figure's share sheet also wears, so it lands there and not only in the new shade.

---

## Open Questions {#open-questions}

Each is a control on the spike, set to the value given here; the user has not chosen.

- **Do the checks stay visible in step 2?** The spike shows them. Keeping them lets a selection be corrected without Change Turns; hiding them makes step 2 plainly about format and sending.
- **What is the first choice labelled?** The spike says Tools, which no longer reads well over "Response only". Include, Detail and Show are on the spike; Include reads correctly against all three values.
- **Does step 2 preview the share in the transcript?** The spike dims the turns left out and, under Response only, strikes through a selected answer's tool calls and narration. Nobody asked for it; it was drawn to show what Response only removes.

---

## Non-goals {#non-goals}

- **Direct send buttons.** Drawn in the spike's first version as four buttons in place of the Action menu, and rejected by the user on sight ("You splattered buttons all over the place. Keep this UI."). The menu and its one button stay ([B04]).
- **New rows or controls in the shade.** Each step is made of rows the shipping shade already has ([B03]). The only new control is Change Turns, in the seat step 1's buttons use.
- **Stripping the card's footer row and copy chips from the rendering.** It was the first reading of "noise" and it was wrong. The row does appear in a rendering ([F11]), but nobody asked for it to go; it is a separate cleanup.
- **A None value.** Dropped in [B02].
- **Selecting part of an answer by hand.** The entry stays the unit ([B01]); Response only is a rule applied to a selected answer, never a second selection inside it.
- **A share that skips the shade altogether.** SHARE on a turn lands on step 2, so the format and the send are still seen before anything leaves.
- **Changes to the scrub, the private-session confirmation, the render page or the three formats.** All stand as the earlier brief left them.

---

## Exit {#exit}

**An arc**, in this order:

1. The push ([B07]), checked as `at0859` checks the arc shade's. It depends on nothing else here.
2. Response only in the slice and the three-value first choice ([B01], [B02]), with unit tests beside `tugdeck/src/lib/__tests__/share-turns.test.ts`, and the no-overlap fix in the shipping share parts ([B09]). Both can stand on the current shade before the two steps exist.
3. The two-step shade, the persisted settings and the SHARE button ([B03]–[B06], [B08]), built to `tugdeck/src/spikes/spike-share-wizard.tsx`, with the three open questions settled by the user first.

The spike is the reference for step 3. It is not yet committed, so it has to land on the base before the arc opens, or the arc's worktree will not have it. It stays in the tree until the user confirms the shipped shade.
