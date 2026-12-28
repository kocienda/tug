<!-- tug-brief: b53bf15f -->
# How an Arc Came About, Under the Opened Arc

**Purpose:** Cycles let the user have more work going at once, and nothing helps them remember what each piece was. When they open an arc or a sketch on the full-size Cycles & Arcs card, they should be able to get back up to speed there on how and why it came into being, from a short recap and the conversation itself.

---

## Purpose {#purpose}

The request came from a user of cycles, in two letters about Show in Card (2026-12-26 and 2026-12-28):

> The resulting card in the workspace is beautiful, but it's basically a copy of what we see in Cycles & Arcs. I definitely would love to see the cycle info shown in the card, but below, it would be great to see the chat. This way I have a card containing two important pieces of information: the stages, how far we're along, what has been completed, etc. *and* the details of the chat, which oftentimes contains screenshots I want to verify and such.

> Basically what I meant is that […] there is no context about arc #3, (^live-list). I have to fish the chat/session from somewhere in the workspace.

He also said that with the map drawn as Discs, the card gives no sign of what it is about, and that it might borrow the header the session cards wear.

Three versions were mocked: a recap assembled from records (A), the recap with the conversation (B), and the full transcript (C). C was chosen first and then reversed. The user's reason for B: the person "will want to get back up to speed with how and why an arc or cycle came into being and the context for the work. The Bash calls are not necessary for this. The *conversation* is."

---

## Evidence {#evidence}

**[F01] The mockup draws the chosen design, with one gap** — `tugdeck/src/mockups/mockup-arc-recap.tsx`, version B. The arc opens across the card under its own row: its facts, the recap, its steps folded to a count, then the conversation with each run of tool calls folded to a count. Its conversation is only that of the session that did the work. [F02] is why that is not enough. The words, turns and pictures in it are invented. **(verified)**

**[F02] The why is in the conversation that launched the arc, not in the one that worked it** — an arc's own sessions open on commands: the three sessions of the arc `slak-menus` begin with stage prompts Tug wrote, not with anything the user said about what they wanted. The talk that settled the work happened earlier, usually in another session. **(verified on that arc)**

**[F03] The records already lead back to that conversation** — a sketch's sources name the session, the turns, and the user's words there. A cycle entry's `stated_by` names the session and turn that laid the arc out. `stated_by` is present on 15 of the 23 entries of the largest cycle read, so it cannot be counted on alone. **(verified)**

**[F04] A landed arc names the sessions that worked it** — `6e62e5803`, the commit that keeps who worked a landed arc, sends `worked_by`: one per public line of work, with the instant that line first worked the arc. A running arc has `bound_session`. The opened arc already has its Session and Started from rows. **(verified)**

**[F05] The conversation is tiny beside the files that hold it** — the three sessions of `slak-menus` are 7.2, 16 and 31 MB and hold 832 tool calls. The model's prose in all three is 83 passages, about 24,000 characters. **(verified)**

**[F06] A reader for this exists, needs no session running, and is fast** — `tugrust/crates/tugcore/src/session_transcript.rs`, behind `tugtool session show`, reads a history from disk as numbered turns: the user's words, the model's prose, one line per tool call, and the time each turn opened. It reads Codex's histories too. The 31 MB history takes 0.02 s and the project's largest, 62 MB, takes 0.06 s. **(verified)**

**[F07] The reader has no pictures, and most pictures are inside tool results** — of the 46 images in those three sessions, 44 came back from tool calls and 2 were pasted by the user. Folding the tool calls away without lifting the pictures out would lose the screenshots the request asks for. **(verified)**

**[F08] The other route to a history starts an engine** — a replay is asked of the session's running `tugcode`, so showing a closed session that way means resuming it. `tuglaws/cycles.md` rules that out for looking: "Looking at an arc should not start a process." **(verified by reading)**

**[F09] A turn can be found from an instant** — `turnIndexAtMoment` in `tugdeck/src/lib/session-moment.ts` finds the turn whose span holds a given time, and answers nothing rather than guess. **(verified)**

**[F10] Nearly every brief says what it is for in one line** — 595 of 630 briefs have a `**Purpose:**` line that can be quoted whole. **(verified)**

**[F11] The three-line header exists for cards that are not sessions** — the Text card publishes a `card-masthead` through `cardTitleStore`. The Cycles & Arcs card publishes a plain title. **(verified)**

---

## Decisions {#decisions}

**[B01] An arc opens across the full-size card, under its own row.** The 300 to 340 px an opened mark gets today is too narrow to read a conversation in. It holds, in order: the arc's facts, the recap, its steps folded to a count, and the conversation. The verbs it has today stay. Several opened arcs each carry their own. The sidebar card and the cycle shade do not change.

**[B02] The recap is assembled from what was said and recorded, never written by a model.** The user's reason: a changed transcript "would add another level of indirection and could merely act to increase confusion rather than reduce it." Every block quotes its source word for word and links to it. A block with nothing to quote is absent. *Narrowed, 2026-12-28, by [B05] of `briefs/conversation-excerpt-brief.md`: the recap is unchanged, but a model now chooses which turns of the conversation under it are shown. It writes none of their words, so what the user objected to, a changed transcript, is still ruled out.*

**[B03] The recap answers five questions, in this order:**

| Block | What it shows | Where it is from |
|---|---|---|
| Waiting on you | The question an arc is stopped on; absent otherwise | The arc's session |
| You wanted | The user's own words, then the brief's Purpose line | The sketch's sources, the brief |
| How it ended, or Last said | The opening of the model's last message on the arc, marked as an excerpt | The arc's session |
| To look at | The pictures from the work, with their number | The arc's session |
| Next | What waits on this arc, or what is ready after it | The cycle's record |

How it ended is an excerpt because the whole message stands at the foot of the conversation, and its link goes there.

**[B04] The conversation has two parts, and how it came about is first.** *How it came about* is the talk the arc's sketch names as its source, through the turn that laid the arc out ([F03]). *The work* is the talk on the arc itself, from the instant its line began it ([F09]) through every stage to the landing. Each part is headed by the session it was in. This goes past the mockup, because of [F02]: without the first part, the surface would not say why. When one session holds both, no turn appears twice.

**[B05] The conversation is the user's words and the model's prose, whole and in order.** *Reversed, 2026-12-28, by [B01] to [B04] of `briefs/conversation-excerpt-brief.md`: what is shown is an excerpt of whole turns, word for word, with a mark wherever something was left out that a press opens. Having used the whole of it, the user found it far too much to find anything in. That nothing is reworded still holds.* As first decided: Nothing is shortened or reworded. A run of tool calls becomes one quiet line with its count, such as "41 tool calls", which does not open. The link on the turn goes to that turn in the real session, where the calls are. Prose is drawn as the Session card draws it, charts and diagrams included.

**[B06] Pictures are kept.** An image pasted by the user or returned by a tool call shows small at its place in the conversation and opens at full size. The reading names the pictures, and their bytes are fetched only when shown.

**[B07] What Tug wrote is not shown as the user's words.** A stage's opening prompt becomes a heading naming the stage and step. A compaction and its output are left out, as are the blocks Tug appends to a message, and a landing between turns is one line, as the reader does today.

**[B08] Opening a sketch shows the conversation it came from.** This is how a cycle says why it exists: its first sketch is the want it began with. It is the same reading as *How it came about*, with the sketch's own text above it. A stub shows the promising brief's Purpose, since nobody has talked about it yet.

**[B09] Reading never starts, resumes or writes to a session.** The server reads the history from disk with the reader in [F06], extended for pictures, so there is no second reading of a history to keep true. An open, closed or running session is read the same way.

**[B10] The server decides what may be read.** The deck asks for an arc's or a sketch's conversation, never for a file or an arbitrary session, and the server answers from the sessions that record names. A private session is refused there, not hidden by the deck. A part that cannot be read, because its session is private, missing or unrecorded, says so in one line, and the other part still shows. Where a sketch kept the user's words from its source, those are still quoted unless the session is private.

**[B11] The card stays the one scroller.** The conversation scrolls with the map and brings no second bar. At the sizes in [F05] it can be laid out whole, so it needs neither paging nor a windowed list. *Reversed in part, 2026-12-28, by [B01] and [B12] of `briefs/conversation-excerpt-brief.md`: it is no longer laid out whole, because laying it out whole was possible and still too much to read. An excerpt is shown, and a very long message is folded. The card is still the one scroller, with no pages and no windowed list.*

**[B12] An arc that is running follows its work.** A finished turn appears when the history changes, by watching the file and never by a timer. It does not stream word by word: the Session card is the place to watch work.

**[B13] It is read-only.** There is no composer and no answering of a question here, and an offer to run a command has no Play. Waiting on you links to the session where the answer is given. Selecting, copying, following links and opening pictures all work.

**[B14] Where more than one line worked an arc, each is its own part**, in the order they began, headed by its session. They are never interleaved by time, which would read as a conversation nobody had.

**[B15] The card wears a three-line header.** With one cycle on the card: its emblem, project and name; what its first sketch wants; and how it stands, naming an arc that is waiting on the user. With several cycles it names the card's choice, and each cycle keeps its own head below. This answers the complaint about Discs.

**[B16] The documents change with the behaviour.** `tuglaws/cycles.md` gains the opened arc's recap and conversation in "The full-size card", and a design decision records reading a conversation with no session running.

---

## Non-goals {#non-goals}

- **The full transcript, version C of the mockup.** Tool calls, their output and diffs do not help a person remember why the work exists, which is the user's reason for reversing it. The real session is one press away.
- **Any model-written summary.** See [B02].
- **A live Session card inside this one, or resuming a session to show it.** An arc has one card ([D177]), and looking starts nothing.
- **Renaming a session after its arc.** The callsign is permanent, and a landed arc's name already stays on the session's title.
- **One "catch me up" view of a whole cycle.** It was suggested and not taken up. [B08] and the header carry the cycle's why.
- **Finding text inside this conversation.** The session's own Find does it.

---

## Exit {#exit}

**One arc**, `arc-conversation`. A sketch of its steps, in the order they rest on each other:

1. The reader gains pictures, stage headings and a conversation-only form, tested over recorded histories from both engines.
2. The server answers for an arc's or a sketch's conversation: which sessions, which turns, both parts, and what it refuses.
3. The recap's blocks composed from the records, as pure functions tested over data.
4. The arc opens across the full-size card, with its facts, recap and folded steps.
5. The conversation beneath: its parts, folded tool calls, pictures, links to turns, and its unreadable states.
6. The sketch and the stub open the same way.
7. A running arc follows its history.
8. The three-line header.
9. The documents, and an app-test that opens a landed arc whose sessions are closed, reads why it began and a screenshot from the work, and shows that no session was started.

The mockup stays until the user has seen the real card and confirmed it.
