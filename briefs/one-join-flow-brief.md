<!-- tug-brief: 3afd5ddd -->
# One join flow

**Purpose:** Joining an arc behaves differently depending on where Join is pressed. From the bound card the join is staged and watched; from Cycles & Arcs it is fired blind and leaves the card in a stale state. There should be one join experience.

---

## Purpose {#purpose}

Tito Ciuro's report, 2026-12-18 ("Two Different Join button behaviors"):

> 1) if I click the join button in the arc itself (i.e. session panel), it works the way I expect: the commit gets removed from the panel and the chat is shown instead, revealing the process going on until the join succeeds, or it goes back to the Changes tab after the arc has been re-audited.
>
> 2) if I click the join button in "Cycles & Arcs", the behavior is completely different. […] Arc 3 is clearly finished, but check out the panel. It's been left in a weird state, unlike the one shown in #1.
>
> IMHO, #1 is the way to go.

His screenshot shows the arc joined on the Cycles & Arcs card while its bound card still has the Changes shade up, showing the brief of an arc that has already landed. The user agrees: one flow only, and it is #1.

---

## Evidence {#evidence}

**[F01] The card's own door enters join mode, and the land is staged.** The Z4A Join segment, ⌃⌘C, the Session menu and `/arc-join` all reach `enterChanges` (`tugdeck/src/components/tugways/cards/session-card.tsx`), which calls `joinModeController.enter` for a bound arc. The shade shows the diff and the composer holds the join message. Z5's Join (⇧↑) runs `performJoin` (`tugdeck/src/lib/join-mode-controller.ts`) after `staged-landing.ts` has dismissed the shade, so the landing progress row is drawn in the transcript and a failure re-enters the mode. **(verified, read from the code)**

**[F02] The Cycles & Arcs row's Join sends the join itself.** `useArcRowVerbs` (`tugdeck/src/components/arcs/arc-row-verbs.tsx`) calls `pressArcJoin` (`tugdeck/src/lib/arc-join-press.ts`), which sends `changeset_join` for the bound session with the arc's draft. The bound card's join mode is never entered and its shade is never dismissed, which is the stale state in Tito's screenshot. **(verified, read from the code; the screenshot is the reproduction)**

**[F03] Two more surfaces take the same shortcut.** The Join on an arc row in the Changes shade's lane (`session-changes/session-changes-arc-lane.tsx`) and the Join in the telemetry popover (`session-card-telemetry-popovers.tsx`) also call `pressArcJoin`. Each acts for the arc's bound session, which need not be the card the button is drawn in. **(verified, read from the code)**

**[F04] Revealing an open card's Changes already opens join mode.** `openArcRoom(bound)` dispatches `reveal-session-changes`, which raises the card and sends `REVEAL_CHANGES` to its content, in whatever page it lives in. There `revealChanges` calls `enterChanges` whenever the bound arc has a join offer (`joinOffer`), and otherwise just shows the shade. So for an open card, a Join that is a door is mostly a call that already exists. **(verified, read from the code; not yet exercised as a Join press)**

**[F05] A closed card can be seated.** `resume-session` (`action-dispatch.ts`, used by `lib/session-open.ts` for a cited session) adds a session card bound to a session that no card holds. Nothing today reveals the Changes shade on a card once a resume has seated it. **(verified, read from the code)**

**[F06] The Join gate refuses a closed card.** `joinRefusal` in `tugdeck/src/lib/arc-verbs.ts` returns "its card is closed" when `boundCardOpen` is false. The verb's word is `"Join"` (`nextVerb`). The Z5 button that lands is a separate word (`prompt-entry.tsx`, `land: "Join"`). **(verified, read from the code)**

**[F07] An app-test pins the behaviour being reversed.** `tests/app-test/at0683-arc-row-join.test.ts` asserts that Join pressed on an arc row lands the arc, reading the base's git log for the squash commit. It `@covers` `lib/arc-join-press.ts`. The join-mode path is covered by `at0436`, `at0445`, `at0472`, `at0496` and `at0753`. **(verified, read from the headers)**

---

## Decisions {#decisions}

**[B01] There is one join flow: the bound card's join mode, landed from that card's Z5 Join.** Every other Join button opens that flow and lands nothing itself. The card is the one place that stages the land (shade out, progress row in the transcript, return to Changes after a re-audit), so a second landing path will always be the second behaviour Tito found. This reverses the row Join that `[B05]` of the earlier arc-row work established as "the composer's own `changeset_join`, sent from the row". That reversal is deliberate, and `at0683` changes with it ([B06]).

**[B02] A Join that opens the flow reads "Join…".** The ellipsis follows the macOS convention: more input follows before the action happens. The word changes in `arcVerbs` (`nextVerb`'s `word`, and its label where the label names the act). The Z5 button that actually lands keeps the bare "Join".

**[B03] Every Join… does the same thing: it opens the arc's bound card in join mode, whichever surface it is on.** That covers the Cycles & Arcs row, the Changes lane row and the telemetry popover. All three call one function that raises the bound card and reveals its Changes shade, which enters join mode by [F04]. That function is `openArcRoom`, or a successor that also handles the closed case. The lane and popover act for the bound session, which may be another card ([F03]), so they cannot simply enter join mode on the card they sit in. The one function handles that case too.

**[B04] A closed bound card is opened, not refused.** Join… seats the bound session through `resume-session` ([F05]) and asks for its Changes shade to be revealed once the card has mounted and bound to the arc. The reveal then enters join mode by the same path as an open card. "Its card is closed" leaves the Join gate. A bound session that cannot be resumed still refuses, and the button says why ([L31]). Where the parked reveal lives and what bounds its wait is for the arc to settle (see Open Questions).

**[B05] `pressArcJoin` is removed.** With no caller left there is no second path to guard against, so `lib/arc-join-press.ts` and its unit test are deleted. The docblocks that cite it, the B05 references in `arc-row-verbs.tsx`, the lane and the popover, are rewritten to describe the door.

**[B06] `at0683` is rewritten to the new guarantee, not re-pointed silently.** Its subject becomes: Join… on an arc row leaves the bound card in join mode with the shade up and nothing sent, and ⇧↑ there lands the arc with its draft (the base's git log still carries the squash). A second case opens a closed bound card into join mode from the row. Its `@covers` moves to whatever file holds the door.

---

## Open Questions {#open-questions}

- **Where the reveal-after-resume is parked.** It could be a payload on `resume-session` ("reveal Changes once seated"), a pending request keyed by session id that the card consumes on bind, or a step in the door function that waits for `cardIdForSession` to answer. Pick the one whose wait is bounded and whose failure is spoken. Reading how `resume-session` seats a card and when the arc binding arrives on it will settle this.

---

## Non-goals {#non-goals}

- **Keeping a quick "land from the row" path.** Rejected: it is exactly the second behaviour this brief removes.
- **Changing what join mode does.** The flow is #1 as it stands. Only the ways into it change.
- **Renaming the Z5 Join.** It lands, so it takes no ellipsis.

---

## Exit {#exit}

One arc. A sketch of its steps:

1. Relabel the door to "Join…" in `arcVerbs`, and fix the unit fixtures that read the word.
2. Write the one door function, and route the Cycles & Arcs row, the lane row and the popover through it. For an open card, confirm the reveal enters join mode when the card is folded, in another page, or already showing the shade.
3. For a closed card: resume the bound session and reveal its Changes shade once it is seated and bound. Drop "its card is closed" from the Join gate.
4. Delete `lib/arc-join-press.ts` and its test, and rewrite the docblocks that cite it.
5. Rewrite `at0683` per [B06], and run it with the existing join-mode files it shares a fixture with (`at0496`, `at0753`).
