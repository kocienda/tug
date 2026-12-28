<!-- tug-brief: b53bf15f -->
# The Transcript Under an Opened Arc

**Purpose:** Cycles let the user have more work going at once, and nothing helps them remember what each piece was. When they open an arc on the full-size Cycles & Arcs card, they should be able to read its conversation there, screenshots included, without hunting for its session.

---

## Purpose {#purpose}

The request came from a user of cycles, in two letters about Show in Card (2026-12-26 and 2026-12-28):

> The resulting card in the workspace is beautiful, but it's basically a copy of what we see in Cycles & Arcs. I definitely would love to see the cycle info shown in the card, but below, it would be great to see the chat. This way I have a card containing two important pieces of information: the stages, how far we're along, what has been completed, etc. *and* the details of the chat, which oftentimes contains screenshots I want to verify and such.

> Basically what I meant is that […] there is no context about arc #3, (^live-list). I have to fish the chat/session from somewhere in the workspace.

He also said that with the map drawn as Discs, the card gives no sign of what it is about, and that it might borrow the header the session cards wear.

Three versions were mocked: a recap assembled from records, the recap with a condensed conversation, and the transcript. The user chose the third: "Let's do C: Transcript."

---

## Evidence {#evidence}

**[F01] The mockup draws the chosen design** — `tugdeck/src/mockups/mockup-arc-recap.tsx`, version C. The arc opens in the map as it does today, and the transcript stands under the map at the card's full width, headed by the session and the arc. Its transcript rows are stand-ins, not the product's. Its card wears a three-line header in every version. **(verified)**

**[F02] A landed arc now names its sessions** — `6e62e5803`, the commit that keeps who worked a landed arc, sends `worked_by` on a joined entry: one per public line of work, with the instant that line first worked the arc. A running arc has `bound_session`. The opened arc already has its Session and Started from rows. **(verified)**

**[F03] One arc's conversation is several files, and they are large** — each stage of an arc can run on a fresh session of the same line. The arc `slak-menus` ran on three, of 7.2, 16 and 31 MB. The largest session file for this project is 62 MB. **(verified)**

**[F04] Today only a live session can replay its history** — `request_replay` is forwarded to the session's running `tugcode` process, whose `ReplayRunner` (`tugcode/src/replay-runner.ts`) reads the file. So showing a closed session today means resuming it, which starts an engine. `tuglaws/cycles.md` already rules that out for looking: "Looking at an arc should not start a process." **(verified by reading)**

**[F05] The translation itself needs no live session** — `translateJsonlSession` in `tugcode/src/replay.ts` takes a file's text and yields the frames a card is built from. It takes a window, so it can answer the last N turns or a range of turns, and it handles subagent work. No door exists that runs it without a session. **(verified by reading; not run on its own)**

**[F06] Both engines' histories have one shape** — the Codex engine writes its history to the same record contract (`tuglaws/transcript-contract.md`), so one reader serves both. **(verified by reading)**

**[F07] The product already draws a transcript with no session behind it** — the share page builds a `CodeSessionStore` with `offWire: true`, seeds it with `seedStaticTranscript`, and draws every row with `SessionShareTranscript`, which mounts the live card's own user, assistant, shell and refs cells. It mounts every row at once, because a share is small. **(verified by reading)**

**[F08] The live transcript owns a scroller** — `SessionTranscriptHost` mounts a `TugListView`, which windows its rows against its own scrollport. The full-size card's law is one vertical scroller, the card itself ("One scrollbar per surface" in `tuglaws/cycles.md`). The two cannot both hold as they stand. **(verified by reading)**

**[F09] A turn can be found from an instant** — `turnIndexAtMoment` in `tugdeck/src/lib/session-moment.ts` finds the turn whose span holds a given time, and answers nothing rather than guess. **(verified)**

**[F10] The three-line header exists for cards that are not sessions** — the Text card publishes a `card-masthead` through `cardTitleStore`, on the same tier and row a session's masthead uses. The Cycles & Arcs card publishes a plain title. **(verified)**

---

## Decisions {#decisions}

**[B01] The full-size card shows the opened arc's transcript under the map.** The arc opens in the map exactly as it does now, with its rows, verbs and steps. The transcript stands below at the card's full width, because the 300 to 340 px an opened mark gets is too narrow to read a conversation in. The sidebar card and the cycle shade do not change: one is for glancing, and the other is already in its session.

**[B02] It is the transcript, not a digest of it.** The rows are the Session card's own cells, so prose, tool calls, screenshots, charts and diffs look and open as they do there. Nothing is summarised, condensed, reordered or written for this surface. The user's reason: a changed transcript "would add another level of indirection and could merely act to increase confusion rather than reduce it." Tool calls start folded or open by the same rules as in the Session card.

**[B03] It starts where the arc starts.** The first turn shown is the one going on when the line began the arc, found as [F09] does, and it runs through every stage of the arc to the landing, or to the newest turn while the arc is running. The stages' sessions read as one conversation, since they are one line ([F03]). A row at either end reads on into what the line said before or after, so the whole transcript can be reached and the arc's part comes first. When the start cannot be found, it shows the line's newest turns and says so.

**[B04] Reading never starts, resumes or writes to a session.** The turns come from the history on disk through a door that needs no live session, built on the existing translator ([F05]) so there is one reading of a history and not two. A session open in a card, closed, or running an arc is read the same way and is not disturbed. This is what makes it safe to open an arc merely to remember it.

**[B05] The server decides what may be read.** The request names a session, and the server answers only for one it would name on that arc: a public line the arc's record holds. A private session's transcript is refused at the server, not hidden by the deck. Where every session of an arc is private or unrecorded, the space under the map says the arc has no transcript to show.

**[B06] The card stays the one scroller.** The transcript scrolls with the map above it, in the card's own scroller, and brings no second bar. Rows off screen must not cost what mounted rows cost, because of the sizes in [F03], so the share page's way of mounting every row ([F07]) is not enough on its own.

**[B07] It is loaded a page at a time.** The first page is the arc's opening turns. More are read as the user nears the end of what is loaded, and turns read in above never move what the user is looking at. While a page is on its way the space says so, and a history that is missing or cannot be read says that in place.

**[B08] A running arc's transcript follows the work.** New turns appear as they are finished, by watching the history for change and never by a timer, as "The product does not poll" requires. It does not stream a turn word by word: the Session card is the place to watch work, and this is the place to recall it.

**[B09] It is read-only.** There is no composer, no answer to a question, no rewind, and nothing that would act on the session. Its head names the session as the ordinary session atom, which opens the real card, and each turn's address goes to that turn there. Selecting, copying, following links and opening images all work.

**[B10] With several arcs open, the transcript is the one opened last.** A Shift-press opens arcs beside each other. One transcript stands under the map, for the arc opened most recently, and its head says which arc it is. Closing that arc shows the next most recent. A sketch, a stub, or an arc not yet started has no transcript and leaves the space as it was. Several transcripts stacked would put the second one far out of reach.

**[B11] Where one arc was worked by more than one line, the transcript is one line's at a time.** It opens on the line that landed the arc, and the head offers the others by name. Two conversations interleaved by time would read as one that nobody had.

**[B12] The card wears a three-line header.** With one cycle on the card, it gives the cycle's emblem, project and name; what its first sketch wants; and how it stands, naming an arc that is waiting on the user. With several cycles the header names the card's choice, and each cycle keeps its own head below. This answers the complaint about Discs with the masthead other cards already use ([F10]).

**[B13] The documents change with the behaviour.** `tuglaws/cycles.md` gains the transcript in "The full-size card", and "One scrollbar per surface" is kept, not excepted. A design decision records reading a session without one running.

---

## Open Questions {#open-questions}

- **Which process runs the reader.** A `tugcode` started only to translate a history and exit, or one kept for reading. What settles it is how long the first page takes on a 31 MB file, measured before the door is built. Neither answer changes what the user sees.
- **How rows are windowed inside the card's scroller.** `TugListView` could learn to window against a scroller it does not own, or its rows could be skipped by layout containment. What settles it is reading the list's anchor and scroll code against a long arc, with the 62 MB session as the hard case.

---

## Non-goals {#non-goals}

- **The assembled recap, versions A and B of the mockup.** The user chose the transcript over both. A recap is not a later stage of this work.
- **Any model-written summary of an arc.** Ruled out by the user when the recap was discussed, for the reason in [B02].
- **Embedding a live Session card.** It would bring a composer and a second holder of the session, and the rule that an arc has one card exists to prevent that ([D177]).
- **Resuming the session to show it.** See [B04].
- **Renaming a session after its arc.** The callsign is permanent, and a landed arc's name already stays on the session's title ([F02]).
- **A "catch me up" view of a whole cycle.** It was suggested and not taken up.
- **Transcripts on the sidebar card or the shade.** See [B01].
- **Finding text inside this transcript.** The session's own Find does it. It can be asked for once this has been used.

---

## Exit {#exit}

**One arc**, `arc-transcript`. A sketch of its steps, in the order they rest on each other:

1. Measure the translator on real histories, and settle the first open question.
2. A door that reads a line's turns by range with no session running, across the segments of an arc, refusing what [B05] refuses. Tested over recorded histories for both engines.
3. The deck's store for one arc's transcript: which line, which turns, paging, and the start of the arc. Pure tests over data.
4. The transcript's rows from the Session card's own cells, read-only, in the card's one scroller, with rows off screen kept cheap.
5. The transcript under the map: its head, its first page at the arc's start, the rows that read on, its empty and refused states, and several arcs open.
6. Following a running arc by watching its history.
7. The three-line header.
8. The documents, and an app-test that opens a landed arc whose session is closed, reads its conversation and a screenshot, and shows that no session was started.

The mockup stays until the user has seen the real card and confirmed it.
