<!-- tug-brief: 77d64fdc -->
# Prompt offers: a prompt the model writes is a thing to run, not text to copy

**Purpose:** When the model writes a prompt for the user to give to a session, it shows it as a plain code fence. Copying that fence brings hard line breaks into the composer, and there is no way to run the prompt from where it stands.

---

## Purpose {#purpose}

The user asked the model to write a prompt, and it did, inside a `text` fence. When they copied it into a composer, the text came through "with bad line breaks": every source line became a separate line, so paragraphs broke partway through sentences. In the user's words, the fix is "a *custom rendering* in the transcript for whenever the AI produces a prompt. It should have controls for me to run it, and not merely be presented as a text block."

---

## Evidence {#evidence}

**[F01] The breaks are in the source, not the copy.** The model hard-wrapped the prompt at about 100 columns inside a `text` fence. A code fence keeps every newline exactly as written, so the copy carries them, and the composer treats each one as a real break. You can see it in the transcript: the fence clips its lines on the right rather than wrapping them, while the pasted text wraps at the composer's width and then breaks again at every source newline. Established from the user's screenshot. **(verified)**

**[F02] `tugrun` already sets the pattern.** A `tugrun` fence stays a `<pre><code class="language-tugrun">` in the DOM, so the selection serializer and copy keep working. The markdown enhance pass gives it its own frame, which can only be copied (`tugdeck/src/lib/markdown/enhance-run-offer.ts`), and a card adopts that frame through a hook (`tugdeck/src/components/tugways/cards/use-run-offers.ts`) that adds the live controls. `rewriteRunFences` writes the fence out under a plain language when the transcript is copied or shared, and `tugplug/run-offers.md` tells the model when to use it. A prompt offer can follow the same shape at every layer. Read out of the code. **(verified)**

**[F03] There is a spawn path to start from.** A new session is started with a `spawn_session` frame that carries a project directory (`tugdeck/src/lib/session-lifecycle.ts`). This brief has not checked whether a first prompt can ride the spawn, or has to be sent once the spawn is acknowledged. **(read, not traced end to end)**

---

## Decisions {#decisions}

**[B01] A new fence language, `tugprompt`, declares a prompt offer.** The model uses it for any prompt the user is meant to give to a session. Illustrations, and prompts quoted only as examples, stay in plain fences. A distinct language is what lets the card draw the prompt as a thing to act on, the same split `tugrun` makes between an offer and an illustration.

**[B02] The frame draws the prompt as prose, not monospace.** It gets an accent rail like `tugrun`'s. The body is reflowed and rendered as markdown: lists, backticked paths and code spans look as they would in a message. Nothing is clipped. Underneath, the fence stays a `<pre><code class="language-tugprompt">`, as [F02] describes, so selection and serialization keep working.

**[B03] Every way out reflows the text.** Run, Edit first and Copy all join hard-wrapped lines inside a paragraph into one line. They keep blank lines, list items, and the inside of any nested code fence exactly as written. This defends against [F01] even when the model wraps a prompt by mistake, and it fixes prompts already in old transcripts. The reflow is one pure function with unit tests.

**[B04] The fence can name where the prompt runs.** The opening line may carry `project=<absolute path>`, shown in the frame as a project chip. Without it, the prompt runs in the card's own project. A prompt written for another checkout, like the one in the user's report, has to say which checkout, and the opening line is the only place a fence carries metadata.

**[B05] Three controls, with Run as the main one.**
- **Run** opens a new Session card in the fence's project and sends the prompt at once.
- **Edit first** opens the same card with the prompt in its composer, unsent.
- **Copy** copies the reflowed text.

Like Play on a `tugrun` offer, Run and Edit first stay off until the turn has finished, because until then the prompt may still change. The user did not answer the question of Run versus staging, so this follows the recommendation made in the conversation: offer both, and make Run the main button.

**[B06] Copy as Markdown and share write the fence out under a plain language.** `rewriteRunFences`, or its successor, maps `tugprompt` to `text`, so a shared transcript reads normally to somebody who has never heard of Tug.

**[B07] The model is taught by a plugin document that rides the system prompt.** A new `tugplug/prompt-offers.md`, a sibling of `run-offers.md`, says when to use `tugprompt`, that each paragraph is written as one line, and how to name the project. It has to meet the standalone contract (`tugplug/CLAUDE.md`), because prompts get written on projects that have nothing to do with this checkout.

---

## Open Questions {#open-questions}

- **How Run delivers the first prompt.** *Settled in implementation:* neither the `spawn_session` frame nor the composer. Run and Edit first go through the deck's existing `run-command-in-new-session` action, which already opens a card for a first turn: it stashes an opening command against the new card id, and the card's own services send it once the session can submit (`opening-command-runner.ts`), or, with `seed`, park it on the composer's command-draft slot. A prompt rides that path as an opening marked `prompt`: Run sends its text as written, with no command atom and no catalog wait, and Edit first seeds it as plain text. The spawn frame stays free of prompts, which the wheel's rotations own.
- **Where the new card goes.** *Settled in implementation:* wherever that action opens a card today, placed by the deck's opening rule from the card the offer is in, and flashed.

---

## Non-goals {#non-goals}

- **Sending to an existing session.** A "Send to…" button that picks a live session was raised and left out of this arc. It needs a picker and has to decide what happens when the target session is in the middle of a turn. It can be its own piece later. *Amended after the join:* the card's own session is the exception. The first real request for a prompt was for the same session to take after a compaction, and the model correctly declined to make it an offer whose only actions open a new card. **Use here** now puts the prompt in the composer of the card the offer is in, unsent, which needs no picker and sends nothing mid-turn, and `tugplug/prompt-offers.md` names that case as an offer.
- **Fixing the composer's paste.** The composer handles plain-text paste correctly. The bad line breaks come from the source ([F01]), so changing paste would hide the cause and make every other paste worse.
- **A prompt editor inside the frame.** Editing happens in a real composer, through Edit first. The frame is read-only.

---

## Exit {#exit}

One arc: `prompt-offer`. Its first moves, in order:

1. The reflow function and its tests.
2. The fence language and the copy-only frame in the enhance pass, plus the write-out mapping.
3. The card-side hook that adds Run and Edit first, and the spawn path behind them.
4. The `tugplug/prompt-offers.md` document and its place in the system prompt.
