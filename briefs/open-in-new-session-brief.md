<!-- tug-brief: a3976f36 -->
# A new session opens with its prompt waiting, never sent

**Purpose:** Every gesture that starts an arc, a brief, or an offered prompt in a new session should create the card, flash it, and leave the text unsent in its composer. Running it, and choosing the model it runs on, is the user's act.

---

## Purpose {#purpose}

The user's words: "Starting an arc or brief in a new session should always create the card with a populated prompt, flash it with the border accent, *and not* submit the prompt. We should leave that for the user."

They asked for a complete canvas of the app so that no door is missed: the right-click menu on a command in the transcript, the Cycles & Arcs sidebar card, the `tugprompt` offers in the transcript, and anything else that makes the same offer. The consequence they named: the command menu's "Run in This Session / Run in New Session with Opus 5.5 / Run in New Session with Fable 5.2" collapses to a single new-session item, because the user picks the model in the new card.

---

## Evidence {#evidence}

**[F01] One action carries every new-session door.** `run-command-in-new-session` (`tugdeck/src/action-dispatch.ts`, registered under `TUG_ACTIONS.RUN_COMMAND_IN_NEW_SESSION`) adds the Session card, calls `flashCardPane` on it for every caller, writes a named model to the card, stashes an `OpeningCommand` against the card id, and fires the spawn. No caller adds a Session card with a command any other way: the only other `addCard("session"…)` sites are Resume Session (same file) and `lib/shell-gate-deck.ts`, neither of which carries a command. **(verified, by reading and grep)**

**[F02] The runner already knows how to leave a command unsent.** `lib/opening-command-runner.ts` waits for the session to be able to submit, then either sends, or, with `seed: true`, parks the text on the store's draft slot (`insertCommandDraft`, or `insertPromptDraft` when `prompt: true`), which the composer takes when it mounts. The send path also waits up to `CATALOG_WAIT_MS` (5 s) for the command catalog to qualify the command name, and applies a named model before the first turn. **(verified, by reading)**

**[F03] Five callers dispatch the action, and two of them send.** **(verified, by grep of every `RUN_COMMAND_IN_NEW_SESSION` use)**

| Door | Where | Today |
|---|---|---|
| Command right-click menu, one "Run in New Session with <model>" row per arc-ready model | `lib/annotator/registry.ts` (`slashCommandMenuEntries`), `components/tugways/use-annotation-menu.tsx` (`handleRunCommandInNewSession`) | sends |
| Prompt offer, "Run in a new session" | `lib/markdown/enhance-prompt-offer.ts`, `components/tugways/cards/use-prompt-offers.ts` | sends |
| Prompt offer, "Edit first in a new session" | same | seeds |
| Cycles & Arcs card, a cycle's Start | `components/arcs/arcs-card.tsx` | seeds |
| Cycles & Arcs card, "Brief in a new session" | `components/tugways/cycle-surface/cycle-start-button.tsx` | seeds |

**[F04] The doors that seed an existing card are already right.** The Session card's cycle shade Start (`components/tugways/cards/session-cycle-shade.tsx`) and the sidebar's Brief go through `seedCommandInCard`, which leaves the command in a card that already exists and flashes it. No new session is opened. **(verified, by reading)**

**[F05] Nothing else offers a new session.** The `tugarcs` statement rows (`lib/markdown/enhance-arc-statement.ts`), the `tugrun` offers (`enhance-run-offer.ts`) and the arc statement surfaces dispatch no new-session action. The wheel's stage rotations, which put a fresh session on a card with an opening prompt on `session_command`, are the arc's own machinery rather than an offer to the user. **(verified, by grep)**

**[F06] The per-model menu rows are the Arc Models setting's only reader.** `lib/new-session-models.ts` turns the live model catalog and the Arc Models setting (`ARC_FAMILIES_KEY` in `lib/model-domains.ts`, edited in `components/tugways/cards/settings-session-card-body.tsx`) into the rows. The setting has no other reader in tugdeck, tugrust or tugapp. **(verified, by grep)**

**[F07] Whether the new card's composer takes focus, with the caret at the end of the draft, is not established.** The action activates the new card through `addCard`; whether the composer is the focused element once the seeded draft lands was not read or run. **(not verified)**

**[F08] Tests and shipped docs assert the sending behaviour.** App-tests `at0560-run-brief-menu`, `at0560-run-brief-new-session`, `at0668-menu-run-survives-remount`, `at0948-prompt-offer` and the shared `run-brief-fixture.ts`; unit suites `opening-command-stash`, `body-intent-opening-model`, `new-session-models`, the annotator `registry` test, `body-shell-actions` and `command-dispatch`. `tugplug/prompt-offers.md`, which rides every session's system prompt, and `tugplug/CLAUDE.md` describe Run as sending at once and Edit first as the unsent form. **(verified, by grep; the individual assertions were not each read)**

---

## Decisions {#decisions}

**[B01] Seeding is the only ending of a new-session door.** The runner's send path goes: no catalog wait, no `CATALOG_WAIT_MS`, no model applied ahead of a turn. `seed` stops being a flag, because there is nothing else; `prompt` stays, to say whether the draft is a command atom or plain text. The card is still added and flashed exactly as now. The rule is the user's: the human runs the command.

**[B02] The command menu offers one row, "Open in New Session".** The per-model rows, `newSessionRuns`, `newSessionModelOf`, and the `model` field on the action's payload and on the fresh body intent (`body/body-intent.ts`) go. The user picks the model in the new card's own chip before pressing Return.

**[B03] The Arc Models setting is removed outright.** With the per-model rows gone it has no reader ([F06]), and the install base is zero, so it is deleted rather than deprecated: the settings row, `ARC_FAMILIES_KEY` and its default, and whatever of `lib/new-session-models.ts` nothing else uses.

**[B04] The prompt offer has one new-session control, "Open in New Session", beside Use here and Copy.** Once Run stops sending, Run and Edit first do the same thing, and two buttons for one act is a choice that means nothing.

**[B05] Every new-session door says "Open", not "Run".** Nothing runs, so the label says what happens. The registry title "Run Command in New Session" becomes "Open in New Session", and the action is renamed `open-in-new-session` (`OPEN_IN_NEW_SESSION`) while every caller is being touched anyway. The Cycles & Arcs card's "Start" and "Brief in a new session" keep their labels: they already leave the command unsent.

**[B06] Run in This Session is unchanged.** It acts on the session the user is reading, by the user's own choice of row, and Insert into Prompt already exists as its unsent twin.

**[B07] The new card is ready to type in.** Once the draft lands, the new card's composer is focused with the caret at the end of the draft, so Return is the only key between the user and the run. If [F07] finds this already true, nothing changes; if not, the arc makes it so.

**[B08] The decisions the tests guarded move with the change rather than die with it.** at0668 guarded a command surviving the new card's remount; it now guards the *seeded draft* surviving it. The prompt-offer and run-brief app-tests assert that the card opens, flashes and holds the text unsent, and that no turn was sent. The shipped `tugplug/prompt-offers.md` and `tugplug/CLAUDE.md` are rewritten to the one control, so the model stops describing Run as sending.

---

## Non-goals {#non-goals}

- **Changing the arc's stage rotations.** The wheel's opening prompt on `session_command` starts the next stage of an arc the user already started; it is not a door the user presses ([F05]).
- **Changing Run in This Session or Insert into Prompt.** See [B06].
- **A model picker in the menu or on the offer.** Choosing the model is done in the new card, which already has a model chip; a picker at the door would bring back the rows [B02] removes.
- **Keeping the per-model rows behind a setting.** Rejected: the rows exist only to send on a chosen model, and nothing sends any more.

---

## Exit {#exit}

One arc, `open-in-new-session`. A likely order: make the runner seed-only and rename the action; collapse the command menu to one row and remove the Arc Models setting; collapse the prompt offer to one button; settle the new card's focus ([B07]); then move the unit suites, the four app-tests, and the shipped docs to the unsent behaviour.
