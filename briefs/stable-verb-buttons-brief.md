<!-- tug-brief: 36bab4e9 -->
# Verb buttons that keep their size

**Purpose:** The arc verb buttons on the Cycles & Arcs card and the Session card's Cycle:Arc shade change width under the pointer and while a press is out. A control must not move while it is being used.

---

## Purpose {#purpose}

The user, looking at the arc verbs at the trailing edge of a cycle row (the Bind/Unbind, Replay and Discard glyphs, then STOP):

> The STOP and RESUME buttons are not width-stable, and I want them to be. To achieve this, the *interstitial & indeterminate action* must be displayed outside the button. I suggest a popup. During this time, the button itself becomes disabled.
>
> The icon-only buttons should similarly be width-stable individually and as a set. Again, I think we should show the preview above, in a small popover, but for these, this should be immediately on hover. If the actions themselves take time, then like the stop and resume buttons, a popup should be employed.
>
> I want to build these features into the components, rather than being one-off for these applications.

Hovering Unbind today opens it into "UNBIND" in place, which pushes its neighbours sideways. Pressing Stop turns it into "STOPPING", which is wider, and the answer then turns it into "RESUME", which is wider still.

---

## Evidence {#evidence}

**[F01] Both surfaces draw one component.** `ArcVerbRow` (`tugdeck/src/components/arcs/arc-verb-row.tsx`) draws every arc verb. The Session card's shade calls it through `ArcPopoverVerbs` with `labels="lead-only" size="xs" leadAt="end"` (`tugdeck/src/components/tugways/cards/session-arc-shade-content.tsx:146`). The Cycles & Arcs card's cycle row calls it with `labels="lead-only" leadAt="end"` (`tugdeck/src/components/arcs/arc-row-verbs.tsx:543`). Its other caller (`arc-row-verbs.tsx:476`) uses the default `labels="shown"`. **(verified)**

**[F02] The icon verbs grow their word in place.** Under `lead-only`, every verb but the next step passes `showLabel="engaged"` to `TugPushButton`. `TugButton` then hides the label at rest and shows it on hover or keyboard focus (`internal/tug-button.tsx`, `showLabel`). The button widens, and its neighbours move. No other caller uses `"engaged"`. The Arcs card and the ARC popup pass `labels="on-hover"` through a variable, which a first search missed. **(verified)**

**[F03] A pending transport press rewrites the button.** `TransportVerb` swaps in the word from `transportPendingWord` ("Stopping", "Resuming", "Starting"), and `VerbButton` passes `activity="busy"` with a wave `activityIcon` in place of the rest glyph. This was decided in `briefs/push-button-busy-brief.md` [B01]–[B04]. **(verified)**

**[F04] The next-step slot changes its verb when an answer lands.** `arcVerbs` (`tugdeck/src/lib/arc-verbs.ts`) picks the next step from the arc's state, so a landed Stop turns the slot into Resume, and the slot may also hold Start or Join. Each word has its own width. **(verified)**

**[F05] The stop receipt's Resume wears the same busy pose.** `session-arc-receipt-block.tsx` (around line 486) passes `activity="busy"` and the pending word, as [B03] of `briefs/push-button-busy-brief.md` requires. **(verified)**

**[F06] A refused verb explains itself through its tooltip today.** The verb's `label` is the tooltip and the `aria-label`. When the verb is refused, that label carries the reason, for example "Unbind arc … — a turn is running" (`withRefusal` in `arc-verbs.ts`). A refused press also posts the reason to the pane bulletin, but only when there is a card to speak on (`voice`). **(verified)**

**[F07] `TugButton`'s busy activity is shared beyond the arc row.** `activity="busy"` is used by `prompt-entry.tsx`, `tug-dictation-button.tsx`, `card-masthead.tsx`, `commit-masthead.tsx`, `session-changes-arc-join.tsx` and others. Changing what `busy` draws by default would change all of them. **(verified)**

---

## Decisions {#decisions}

**[B01] The rule is stability under interaction.** A control never changes its size or moves its neighbours because of hover, focus, a press, or a press in flight. Stability across layouts is not required. Two arcs, or one arc after its state changes, may show different sets of verbs at different widths, and the row may lay itself out again. A missing verb, such as Replay on an arc with no branch, stays missing and holds no slot. This rule goes into `TugButton`'s documentation as the contract the three abilities below serve.

**[B02] The abilities are built into `TugButton`, not into the arc row.** Each one is a prop any button can ask for, shown in the gallery, so the next surface with the same need does not write its own. `ArcVerbRow` and the stop receipt become callers.

**[B03] A button takes the width of its widest word.** A caller passes every word the slot can wear as `widthStabilize.alternateLabels` (for the next step: Start, Stop, Resume, Re-audit, Join…). The label cell stacks a hidden copy of each, in the button's own case and face, so the button always takes the width of the widest one. An answer that changes the word does not change the width. *(Amended in the building: this extends the existing `widthStabilize` overlay, which already reserved one alternate word, rather than adding a `labelReserve` prop beside it.)*

**[B04] A press in flight shows in the button's bubble, pinned over it, not in the button.** With `activity="busy"` and a new `activityLabel` (for example "Stopping…"), the button keeps its own glyph and word and reads as disabled: `aria-disabled`, the disabled look, and a no-op press. It is not DOM-`disabled`, so focus and the ring stay where they are. The button's own tooltip is **pinned** open over it with the wave and `activityLabel` until the activity ends. Pinning is a state of `TugTooltip`: a pinned bubble reports status rather than answering a hover, so it ignores what closes tooltips (a click, a scroll, a menu opening, a chain action, Escape, the one-tooltip-at-a-time rule), takes no pointer, and a hover cannot replace it. `busy` without an `activityLabel` keeps today's in-place pose, so the callers in [F07] are untouched. *(Amended in the building: a separate `TugActivityCallout` was started and dropped. It would have been a third anchored surface beside the tooltip and the popover, and two Radix tooltips cannot both wrap one button, so one bubble per button does both jobs.)*

**[B05] An icon-only button can name itself in a tip that opens at once.** A button can ask for `tip="<text>"`. On hover or keyboard focus, a bubble above it shows the text with no delay. The tip ignores the user's Tooltip Delay setting but honours tooltips being turned off. `tip={null}` gives the button its bubble with nothing to say on hover, for a button whose tip comes and goes: whether a button wears a bubble is fixed by its props, never by state, so the button never remounts under focus. A button with a tip keeps its pointer while refused, so the hover can say why. The button stays square at every moment.

**[B06] The arc verbs' tip is the bare word, and they have no other tooltip.** An offered verb's tip reads "Unbind". The delayed `TugTooltip` carrying the full sentence is removed from these buttons. The sentence stays as the `aria-label`, so assistive technology still hears "Unbind arc second-session-engine".

**[B07] A refused verb's tip reads the word and the reason.** The tip is the same bubble at the same moment, with the text "Unbind: a turn is running", built from the refusal `arcVerbs` already computes. The bubble floats above the row, so a longer text moves nothing. A refused press still posts the reason to the pane bulletin as it does now. On the Arcs card with no bound card, where there is no bulletin ([F06]), the hover is the only place the reason shows.

**[B08] `ArcVerbRow` moves onto these abilities.** The next step reserves its words ([B03]) and gives its pending word as `activityLabel`, no longer as the button's word. Under `lead-only`, every other verb is `subtype="icon"` with a word tip; under `on-hover` (the Arcs card at the sidebar's width, which [F02] missed) the housekeeping verbs are, and the view keeps its word. Discard's confirm remains a `TugConfirmPopover`. `labels="shown"`, used where there is room for words, keeps its words, which are already stable under interaction; a worded verb's bubble speaks only while it is refused. `showLabel="engaged"` is removed, since nothing else uses it. *(Amended in the building: Unbind, Replay and Discard have no round trip the row can see. Bind and Unbind report nothing locally by design, and Replay's in-flight state is a refusal, so they carry the ability with nothing yet to drive it.)*

**[B09] The stop receipt's Resume takes the same pose.** It passes `activityLabel` like the verb row, so one press never reads two ways on two surfaces. This keeps the intent of `briefs/push-button-busy-brief.md` [B03].

**[B10] The doctrine these decisions reverse is rewritten in the same change.**
- `briefs/push-button-busy-brief.md` [B02] (the button's word becomes the verb in progress) and [B04] (the busy press stays pressable) are reversed by [B04] here. The word in progress moves to the pinned bubble, and the button reads as disabled.
- `briefs/arc-verb-row-brief.md` [B03] (every verb is icon plus word) is narrowed by [B06]. Under `lead-only`, an icon verb's word lives in its tip.
- The documentation of `TugButton`'s activity and the header of `arc-verb-row.tsx` (and its CSS) are rewritten to match.
- A design-decisions entry records the reversal and the stability rule.

---

## Non-goals {#non-goals}

- **Stability across arcs and states.** Considered and rejected: drawing a missing verb as refused, or as an empty square, so that every row is the same width. The user's rule is stability under interaction ([B01]). Width that changes because the arc's state changed is fine.
- **A tip with the full sentence.** Considered and rejected for these buttons ([B06]). One short bubble beats a word tip and a sentence tip that compete for the same hover.
- **Changing what `busy` draws for every caller.** The callout is opt-in through `activityLabel` ([B04], [F07]). Moving other in-flight buttons onto it is a separate decision.

---

## Exit {#exit}

One arc. Steps, in order:

1. `TugButton`: `labelReserve`, with gallery cases showing Stop and Resume at one width.
2. `TugActivityCallout` and `TugButton`'s `activityLabel` path: the disabled look, the exemptions from tooltip dismissal, and suppressing the button's own tip while the callout is up. Add a gallery case.
3. `TugButton`'s `tip="word"`: no delay, honouring tooltips being off, with caller-supplied text. Add a gallery case.
4. Move `ArcVerbRow` and the stop receipt's Resume onto all three abilities. Remove `on-hover` and `engaged`. Rewrite the doctrine named in [B10].
