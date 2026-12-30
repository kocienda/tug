<!-- tug-brief: c9426adc -->
# Summaries that say the whole of the work

**Purpose:** A grouped row's title shows the words of its last call, so a finished row of nine calls reads as if it did one thing. And the card and the session digest describe the same moment in two vocabularies. Every summary of a session's work must say the whole truth, in one set of words.

---

## Purpose {#purpose}

The user, opening a "Read" row of nine calls whose title was "Trace every term of the session row's left inset", the ninth call's own words: "The title is just the last message that's inadequate. The title should summarize what all the operations did in aggregate, not just showing me the last one, which could give me a false, or at least inadequate, impression about what work got done. Simply put, the summaries must be better."

Then, on the two accounts of what a session is doing: "the summary in the masthead and the summary at the now line may differ. Let's consolidate them using the better, more modern, more correct, quicker, more efficient means." And on which wording wins: "The more natural version must win here."

The rule this brief holds every summary to: **a title says the present while the work runs, and the whole once it rests.**

---

## Evidence {#evidence}

**[F01] A row's title is its latest call's words in every state.** `rowLine` in `tugdeck/src/lib/transcript-rows/head-text.ts` returns `callWords` of `lineCall`, the latest call that has words. Nothing distinguishes a running row from a finished one. **(verified, read)**

**[F02] The facts beside the title count and do not describe.** `rowSummary` in the same file gives a read row and a check row only a count ("9 calls", "3 runs"), and an edit row a file count and a diff size. No file is named and no kind of lookup is told from another. **(verified, read)**

**[F03] A row has a stable key: its first call's id.** `rowKey(toolUseId)` in `tugdeck/src/lib/transcript-rows/rows.ts` keys a row by the call that opened it. A row only gains calls, so the key holds while the row grows. **(verified, read; that a row can gain a call after other content follows it was not read)**

**[F04] A side model already writes one line for a call, asked once and kept.** `tugrust/crates/tugcast/src/describe_commands.rs` runs the `describe_command` job on the shared agent for a Bash call with no description, when the live `tool_use` arrives and never on a timer. It is never asked in a private session, on a replayed frame, or twice for one call. The answer is stored in the session ledger's `command_descriptions` table by call id (`record_command_description` in `session_ledger.rs`, first answer kept), sent to the deck in a `command_descriptions` frame, and given back from the ledger on replay (`agent_bridge.rs`). An app-test scripts the answer through `TUG_DESCRIBE_COMMAND_SCRIPT`. **(verified, read)**

**[F05] tugcast does not know the rows.** The row model is the deck's, in TypeScript. tugcast sees frames, so it cannot tell when a row rests or which calls it holds. **(verified, by where the code is)**

**[F06] The masthead does not show the digest's line during a turn.** Its account line during a turn is the Observer's post, prose about what the session is for (`session-masthead.tsx`, `session-identity-row.tsx`). The digest's newest line was removed from it as "too low-level" and keeps four readers: the history list the masthead's line opens, the copy menu's newest-beat item, the Activity card, and the `DIGEST` feed. **(verified, read; the Activity card and the rail rows' use was not read beyond the comment that names them)**

**[F07] The two accounts of the present use different words.** The now line (`tugdeck/src/lib/now-line.ts`) says "Running a Read call · `parser.ts`" and "Writing a Bash call". The digest (`narrate_tool` in `tugrust/crates/tugcast/src/feeds/session_digest.rs`) says "Reading `parser.ts`", "Running make test", "Searching fn narrate", "Finding files", and "Waiting for permission: …". **(verified, read)**

**[F08] The two are made differently, and only one reaches every session.** The now line is a pure function of the card's session state: instant, answering in every state, tested at every beat of two recorded turns. The digest is a log of frames, throttled to one line a second (`VOICE_THROTTLE_MS` in `digest_bridge.rs`), and it is the only account of a session with no card open. **(verified, read)**

**[F09] A finished turn's folded work is already counted.** `workedLine` in `head-text.ts` says "Read 9 times, changed 3 files, and left the checks green". It names nothing and says nothing of what the work was for. **(verified, read)**

**[F10] The row's title must stay one line.** The head's line is clamped to one line so a new call changes its words and never its height, and `at1053` holds that no row's height falls while a turn plays. Find projects from `head-text.ts`, so it reads whatever the title says. **(verified, read)**

---

## Decisions {#decisions}

**[B01] A running row names its current call; a resting row says the whole.** A row rests when none of its calls is pending. The title then stops being the last call's words. This is one rule for every kind of row, and it is what makes the title honest: one call's words can never stand for nine.

**[B02] A resting row is titled at once by what its calls came to, with no model.** A pure function in `head-text.ts` builds it from the calls' own inputs and results:

- **Read:** the lookups by kind, then the files by name: "Read 4 files, searched 3 times, listed 2 · `session-cell.tsx`, `workspaces-card.css` and 2 more".
- **Changed:** the files by name, beside the file count and diff size it has today.
- **Checks:** what ran and how each ended, in words: "Tests green, type check red then green".

This layer is the floor. It is always true, never late, the same on replay, and it is what a private session and a failed ask show. The count that stands beside the title today stays where it is.

**[B03] A written line then says what the row was for.** One line from the side model for the whole row, in the past tense: "Traced where the session row's left inset comes from, across the cell, the row and both stylesheets". The user's answer to whether this is worth a side-model turn: "It is!" It replaces the counted title when it arrives; the counted facts are still one fold away, in the open row.

**[B04] The deck asks, because only the deck knows the row ([F05]).** When a row rests and something else follows it in the turn, or the turn ends, the deck sends tugcast one request naming the row's key, its calls' ids, each call's words, and the prose that came before the row, clipped. tugcast runs a new job beside `describe_command`, under the same gates ([F04]): never private, never on replay, once per key. The answer comes back in a frame and is kept in the ledger. Asking on an event the deck already has keeps this inside "the product does not poll".

**[B05] A row's line is stored by the row's first call and its last.** The first call's id is the row's key ([F03]); the last call's id says which state of the row the line describes. A row that gains a call has a new last call, so its old line no longer matches: the title goes back to naming the running call, and the row is asked about again when it next rests. A summary is never shown over calls it did not see. The table is new, so it lands with a registered ledger migration, and replay gives the lines back by key as it does call descriptions.

**[B06] The written line is on by default, under its own setting.** It sits beside "Describe shell commands" in the session card's settings. It is on by default because the counted title alone is the weaker summary and the user has said the written one is worth its cost. It does not ride the describe-commands setting, which is off by default and answers a different question.

**[B07] Tense marks the difference, and nothing else does.** A running row is in the present ("Find the session row component"). A resting row is in the past ("Read 4 files…", "Traced…"). The job's instructions ask for the past tense, and the counted function writes it. The change of words at rest plays no mark: the mark of [B08] of the now-line brief is for a new call, and a row coming to rest is not one.

**[B08] The title stays one line in every state ([F10]).** Counted or written, it is cut when long, with the whole of it in the tooltip. `at1053` keeps holding.

**[B09] A finished turn's folded work gets the same two layers.** The counted line of [F09] stays as the floor. The same job writes one line for the whole turn's work from its rows' titles, asked when the turn ends, stored by the turn's first and last folded call.

**[B10] On the card, the present has one source: the now line's function.** It wins on every count the user named ([F08]): it is quicker, it answers in every state, and it is tested at every beat. Anything on an open card that says what the turn is doing now reads `nowLine`. Today that is the now line itself and the copy menu's newest-beat item, which moves to it. The masthead's account line is not changed: it is the Observer's post ([F06]), which says what the turn is for and is a different question. This corrects what the sketch's first telling assumed, that the masthead showed the present.

**[B11] The digest stays, for sessions seen from afar, and speaks the same words.** It is the only account of a session with no card open ([F08]), so it keeps the history list, the Activity card and the feed. Its wording and the now line's become one vocabulary.

**[B12] The natural wording wins: verb first.** The user's answer. The now line stops saying "Running a Read call · `parser.ts`" and says "Reading `parser.ts`", as the digest does ([F07]). The rules of the one vocabulary:

- A tool with a verb is said by its verb and its subject: Reading, Editing, Searching, Finding, Running.
- A call that has words of its own, a description given or written, is said by those words.
- A tool with no verb is "Running" and its name.
- A call still being written keeps its growing size, in the same verb-first form.
- The waits keep one phrasing on both sides, permission included.

The row heads' call words are not changed by this: `callWords` names a subject, and the verb is the state's.

**[B13] One table of cases holds the two sides together.** The vocabulary has two implementations, one in TypeScript and one in Rust, and they have drifted once. A shared file of cases, a call or a state and the line it must produce, is read by a deck unit test and a tugcast test. A wording change is then one edit to the table and a red on whichever side did not follow. The Rust surface's declared inputs gain the file's path in the same round.

---

## Open Questions {#open-questions}

- **How the deck's request reaches tugcast.** [B04] needs an inbound message from the card to tugcast. Which existing channel carries it was not read. The arc reads the card's inbound frames and picks the one that already carries per-session requests; nothing else here depends on the answer.
- **Whether a row can gain a call after other content follows it ([F03]).** If it cannot, a row asked about under [B04] never goes stale within a turn, and [B05]'s second key is only a guard. The design holds either way.

---

## Non-goals {#non-goals}

- **Teaching tugcast the row model.** Rejected by [F05]: it would be a second implementation of the rows, which is the kind of drift [B13] exists to stop.
- **Replacing the Observer's post.** It answers what the turn is for, in prose, and stays the masthead's account ([B10]).
- **Removing the digest, or driving rail rows from card state.** A session with no card open has no card state ([B11]).
- **Asking about replayed rows.** A row replayed with no stored line shows its counted title. The work ran in the past and the gates of [F04] hold.
- **A written line while the row runs.** The present is the now line's and the running title's; a summary of unfinished work would be wrong by the next call.
- **Changing what a row groups, or the nine switches.** Rows stay as they landed.
- **A title of more than one line.** [B08].

---

## Exit {#exit}

**An arc**, one. Steps, in the order they are meant to land:

1. The one vocabulary of [B12]: the now line reworded verb first, the digest brought to the same words, and the shared table of cases tested on both sides ([B13]). `at1056`'s expected states move with it.
2. The counted title as a pure function, with unit tests for each kind of row, and the head drawing it when no call is pending ([B01], [B02], [B07], [B08]).
3. The ledger table and its migration, the tugcast job with its instructions and gates, the request and the answering frame, and replay giving lines back ([B04], [B05]). An app-test stand-in for the answer, as the describe job has.
4. The deck asking when a row rests, keeping lines by key, showing the written line, and dropping it when the row gains a call ([B03], [B05]).
5. The setting, on by default ([B06]).
6. The folded turn's written line ([B09]).
7. The copy menu's newest-beat item reading the now line on an open card ([B10]).
8. One app-test over a scripted turn, with `at1053` beside it: a row's title names its call while it runs, is counted the moment it rests, is the written line once that arrives, goes back to the call when the row gains one, and never changes the row's height.
