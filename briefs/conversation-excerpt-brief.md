<!-- tug-brief: 2e4602ab -->
# An Excerpt of the Conversation, Under the Opened Arc

**Purpose:** The conversation shown under an opened arc, sketch or brief on the full-size Cycles & Arcs card is the whole of what was said, and it is far too much. The reader wants a grounding in what the work was about, and has to dig through the whole conversation to find it.

---

## Purpose {#purpose}

`briefs/arc-conversation-brief.md` put the conversation under an opened mark, whole and in order. Having used it, the user said:

> The amount of material we include in the conversation when I click on a cycle brief in the standalone card *is far too much*. If we bury the user in a huge stream of conversation content, we're not helping them. They still have to dig through a huge amount of material to find what they're probably looking for.

The reader this was built for asked for context about an arc without fishing for its session. The user's reading of that request: "he just wants a grounding in what the cycle and arc and brief were about". The user named the way to give it:

> We could take an editorial approach where we drop unneeded parts of conversations, but the parts we include are *verbatim* as they appeared in the transcript. If we drop conversation rounds, we need some kind of `...` rendering to show that we have skipped content and that what is being shown is an excerpt.

> In addition, this content *must use the same style it had in the transcript*. We can't reformat the content, since that will make it seem like (maybe) it's different than what appeared in the transcript.

And how the parts are chosen:

> I think we could run an *Observer-like* pass over the content when we create a sketch or brief or arc or cycle, to ensure we have the proper material to reference back to, and have it in a way that's cheap to access and show.

And work that already exists gets it too, on the user's machine and on everybody else's:

> Can we retroactively go back and add the necessary processing and annotations to all of the open cycles that I currently have on my system so that I can see how this reimagined work actually... looks and feels.

> Once this comes out in a new release, I want people like Tito to be able to get the new code and immediately see the benefits without having to wait to open new cycles and briefs and arcs, et cetera. So there needs to be some sort of mechanism whereby we backfill the information.

---

## Evidence {#evidence}

**[F01] One opened arc shows thousands of words** — the session that launched the arc `arc-conversation` is 8 turns and about 4,100 words of the user's and the model's prose, as `tugtool session show` prints it; the session that audited it is 9 turns and about 2,300. Both stand under the one opened arc, beside the sessions that worked its steps. The earlier brief measured the three working sessions of `slak-menus` at 83 passages and about 24,000 characters ([F05] there). **(verified by count)**

**[F02] The card redraws the conversation in a form of its own** — every row in `tugdeck/src/components/arcs/work-conversation-view.tsx` is a `TugTranscriptEntry` with `density="compact"`, where the Session card's rows are `regular`, and the half's type is set in `work-conversation-view.css` rather than taken from the transcript. So what is shown does not look like what was said. **(verified by reading)**

**[F03] The keeper already wakes on these records and already reads these conversations** — it wakes on work-log lines of kind `arcs.stated`, `brief.committed`, `arc.joined`, `arc.discarded` and `cycle.keep` (`tugrust/crates/tugcast/src/feeds/work_log.rs`), with two jobs, `keeper-retrieve` and `keeper-decide` (`tugrust/crates/tugcast/src/feeds/keeper_agent.rs`). Its `ground-sketch` change reads the turns where the user settled the work, and every change it returns names its evidence as a session and a turn, which Rust checks before applying (`tugrust/crates/tugarc-core/src/keeper/`). **(verified by reading `tuglaws/cycles.md` and the code)**

**[F04] The cycles law already rejected putting this kind of work in the Observer** — "*Rejected: living in the Observer, whose one model setting and one lane it would have shared.*" (`tuglaws/cycles.md`, The keeper). The Observer narrates running sessions and leaves an ended one alone ([D187]). **(verified by reading)**

**[F05] The histories the card reads from are swept at 30 days** — `briefs/overview-historical-reach-brief.md` [F05]: Claude Code removes transcripts after 30 days by default, and no setting here changes that. On 2026-12-28, 2 of the 7,325 histories on this machine were last written more than 30 days ago. So an arc opened a month after it landed has no conversation left to read, and [B07] of that brief chose, "for now", to copy nothing. **(verified by count; that the sweep is what removed the rest is inferred)**

**[F06] A turn is already addressable, and the reader is fast** — the conversation reader gives numbered turns, the user's words, the model's prose in passages around its tool calls, and pictures by name (`tugrust/crates/tugcore/src/session_transcript/conversation.rs`). It takes a 62 MB history in 0.06 s ([D244]). **(verified in the earlier arc)**

**[F07] The recap links into the conversation rows** — the recap's in-place links scroll to rows marked `data-turn` and `data-who`, or `data-passage` (`tugdeck/src/components/arcs/arc-recap-view.tsx`). A turn the recap quotes and the excerpt leaves out would be a dead link. **(verified by reading)**

**[F08] Tests pin the whole-text behaviour** — `tests/app-test/at1035-cycles-deck-card-conversation.test.ts` expects every paragraph of a long message, exact turn links and tool counts; `at1036-cycles-deck-card-closed-sessions.test.ts` and `tugdeck/src/lib/__tests__/work-conversation.test.ts` rest on the same shape. **(verified by reading)**

**[F09] A recorded sketch does not wake the keeper today** — `sketch.recorded` is a work-log line, but `wakes_keeper` in `tugrust/crates/tugcast/src/feeds/keeper.rs` takes only the five kinds of [F03]. Tests hold it to those five. **(verified by reading)**

**[F10] The open work on this machine can all be backfilled now** — six cycles are neither closed nor shelved, in three projects: `cef2fe88` (liven), `16cb427f` and `c09db412` (slim), and `412bf498`, `d26e2d9d` and `cea42aed` (tug). They hold 72 entries, 35 of them landed, and 23 sketches. Their records name 39 sessions, counted per cycle, and every one is still on disk. **(verified by count, 2026-12-28; the sessions that worked a landed arc are found through the arc log and were not counted)**

**[F11] A project's opening already reaches the code that wakes the keeper** — the work-log follower sweeps every open project once at launch, and again when a project is opened later (`run_work_log_follower` in `tugrust/crates/tugcast/src/feeds/work_log.rs`), with no timer. The keeper's queue holds each subject once and one worker drains it. **(verified by reading)**

**[F12] A newer record version locks an older Tug out** — a cycle's record carries a version, and a build that meets a newer one refuses it (`refuse_newer` in `tugrust/crates/tugarc-core/src/cycle.rs`). Records are shared by every Tug on the machine, so a release and a development build read the same ones. **(verified by reading)**

---

## Decisions {#decisions}

**[B01] An opened mark shows an excerpt of the conversation, never the whole of it.** This holds for an arc, a sketch, a brief's entry and a stub alike. The reason is the user's: a stream of everything said makes the reader do the digging the card was meant to save. The two halves stay, *How it came about* and *The work*, and each is an excerpt.

**[B02] What is shown is verbatim, and the unit is the turn.** A turn in the excerpt is the user's words whole and the model's answer whole, the answer being its prose after its last tool call. Nothing is reworded, summarised or shortened. The model's passages between tool calls and its tool counts are left out of a shown turn, and marked as left out ([B03]). Where nothing was said after the last tool call, the answer is the last passage before it: the recap quotes that passage ([F07]), and a turn cut off at a call would otherwise show no answer at all.

**[B03] Everything left out is marked where it was.** Between two shown turns that are not neighbours stands a gap mark: `…` with how many turns it stands for. Inside a shown turn, the same mark stands where passages between tool calls were left out. The mark is what tells the reader this is an excerpt. Pressing one shows what it stands for, in place, read from the history; when the history is no longer on disk the mark says so and cannot be pressed.

**[B04] A shown turn is drawn exactly as the Session card's transcript draws it.** The same row component at its regular density, the same type size and spacing, the same markdown rendering, the same "You" and engine attributions. The user's reason: restyled words may seem to be different words. The compact form and the half's own type size are removed. The transcript's row is reused, never copied, so a change to the transcript's look reaches the excerpt. The attributions include the model's name and the time a reply ended, so a turn carries both. A stage's prompt is drawn as the transcript draws one, with its act alone, since the rest of the prompt is not read.

**[B05] A model chooses which turns are shown, and writes none of them.** The pass answers with a session and turn numbers only, each with a short reason kept in the keeper's log, never shown as part of the excerpt. Rust checks each pick and takes the words from the history itself. So a model's output cannot alter a word the reader sees. This narrows [B02] of `briefs/arc-conversation-brief.md` and [D244], which said no model stands between the reader and what was said: a model now chooses, and still never writes.

**[B06] The pass is a third job of the keeper, not part of the Observer.** The user asked for "an Observer-like pass"; the keeper is the agent of that kind that already wakes on these records, reads these conversations and has a checked writer ([F03]), and the law already ruled the Observer out for record work ([F04]). It runs on the lines the keeper wakes on today and on `sketch.recorded`, which is added for this job alone ([F09]), and when a project opens ([B15]). Nothing polls. A pick is a kept change like the keeper's others: logged on the cycle, refused where it names a private session or a turn the run did not read, and correctable by `tugtool cycle keep <id> --note`. Its log is kept with the picks, in the cycle's own excerpt file ([B08]): each kept turn's reason, and each refused turn with why. It is not one of the acts on the cycle's record, because an act puts an unread dot on what it changed and the card holds only the newest fifty: a backfill would light every arc and push out what the keeper did to the records. A pick changes no record, so there is nothing for a dot to announce.

**[B07] The excerpt has a budget, kept by the writer.** At most six turns for how the work came about and four for the work itself. Rust drops picks past the budget, in the order the model gave them. The last answer on the arc is always in *The work*, and every turn the recap quotes is always in its half ([F07]), whether or not the model picked them; these count against the budget first.

**[B08] The picked words are copied onto the record, byte for byte, with where they came from.** Each kept turn carries its session, its turn number and the text of the user's words and the answer. This is what makes the excerpt cheap to show and keeps it readable after the history is swept ([F05]). The excerpts of a cycle are kept in a file of their own beside the cycle's record, so the record's version does not move and an older Tug still reads it ([F12]). It is a bounded step past [B07] of `briefs/overview-historical-reach-brief.md`: ten turns a record at most, never a transcript. Pictures are not copied; a shown turn names its pictures as now, and they are read from the history while it lasts.

**[B09] Privacy is still asked at each read.** A kept turn whose session the ledger now holds as private, or holds no row for, is refused at the read exactly as [D244] says, and its copy is never sent. The page still names a record and never a session or a file, and opening still starts no session.

**[B10] Until a pick exists, a rule makes the excerpt.** A running arc, a record the backfill has not reached yet ([B15]), or the keeper switched off has no pick. Then the excerpt is the turns the records already name (a sketch's sources, an entry's `stated_by`, the first turn of each working session) and the last answer, within the same budget, read from the history. A running arc is still followed by its watch, and the newest answer replaces the last one shown. A pick made before the arc began, when its brief was recorded, still chooses *How it came about* while the arc runs; the rule chooses *The work* until a pick is made after the arc's present ending.

**[B11] A pick, once kept, changes only on a wake.** It is made when the sketch or the brief is recorded and made again when the arc joins, when *The work* is complete. It is made again too when a release raises the pick's number ([B16]), when a sketch is recorded again naming other turns, since those are the turns it came from, and once for each request to keep its cycle. When a history that kept turns came from has been swept, their half stays as it was kept and only the other is chosen again: choosing again could only lose words. A pick that lands while its mark is open is shown the next time the mark is opened, so the excerpt does not move under the reader.

**[B12] A very long answer is folded past a height.** One answer of several screens would undo the trim on its own. It is drawn to a fixed height in the transcript's own style, with "Show the rest" under it, and never cut by characters or re-flowed. The page keeps one scrollbar. The fold is on each message, the user's as well as the model's, since a long paste would undo the trim as surely as a long answer; a message always shows from its first line, which is where the recap's links land.

**[B13] The recap stays as it is.** It is already short and already verbatim. It shows every picture from the work, so the answer names them all, those in turns the excerpt leaves out included. Its in-place links keep working because the turns it quotes are always shown ([B07]).

**[B14] This reverses "whole and in order", and the documents say so.** [B05] and [B11] of `briefs/arc-conversation-brief.md`, "It is what was said, whole and in order" in `tuglaws/cycles.md`, and the matching sentences of [D244] and `docs/features.md` are rewritten in the same arc. The tests of [F08] that assert the whole text are changed to assert the new guarantee in its place: every shown word is verbatim, every omission is marked, and a pressed mark shows what it stood for. The commit says the earlier decision is reversed.

**[B15] Work that already exists is backfilled when its project opens.** At launch, and whenever a project is opened, tugcast looks through that project's cycles for entries and sketches with no current pick, and queues each for the keeper. It covers every cycle that is neither closed nor shelved, finished ones included, since those are still on every surface. So the first launch of a release with this in it fills in the user's open cycles with nothing to press, and until each pick lands its mark shows the rule-made excerpt ([B10]), which is there at once. New work and old work go through the one check, "has this no current pick?", and there is no migration of its own.

**[B16] The check for a new release is a number on the pick, not the app's version.** Every pick is stamped with the number of the picking rules that made it, a constant in the code. A record with no pick, or with one made under a lower number, is due. This works whichever releases a person skipped, runs once and not at every update, and works in a development build, where the user will see it first. A later release that picks better raises the number, and everyone's open work is picked again; one that changes nothing here costs nothing.

**[B17] The backfill gives way, and it ends.** One entry or sketch is one ask, one at a time on the keeper's one worker, behind anything the user has just done, with the most recently changed cycle first. Each result is kept as it lands, so quitting loses nothing. An entry whose histories are gone or private is stamped as having nothing to pick, and is not asked about again under that number. One with nothing to read that names a session unknown to this ledger is not stamped: records are shared by every Tug on the machine and ledgers are not, so a stamp would keep the Tug that knows the session from ever picking. It is looked at again at the next opening, which costs a read and no model turn. An ask that failed is tried again at the next launch and not before. With the keeper switched off no model turn is spent. Two copies of Tug with the project open take turns on the cycle's tend lock, and the second finds the pick made. On this machine that is at most 95 asks once ([F10]), on the keeper's model.

---

## Open Questions {#open-questions}

- **The budget's numbers.** Six and four are a first guess ([B07]). They want one look at real opened arcs, which the backfill gives on the user's own six open cycles ([B15]), and are constants in one place. Changing them raises the number of [B16], so the same cycles are picked again.

---

## Non-goals {#non-goals}

- **A summary written by a model.** Rejected in the earlier brief and still rejected: it puts another account between the reader and what was said.
- **Shortening a message by characters, or quoting part of a sentence.** An excerpt leaves out whole turns and whole passages, and marks each.
- **A second look for conversation rows.** The compact form is removed, not kept as an option.
- **Running the pass in the Observer.** [F04].
- **Copying whole transcripts, or pictures, onto records.** [B08] copies a bounded pick of text.
- **Backfilling closed or shelved cycles.** The keeper leaves both alone, and spending model turns on filed work helps nobody. They show the rule-made excerpt ([B10]) while their histories last. A cycle that is brought back is picked at its next wake or its project's next opening.
- **Asking the user before the backfill, or showing its progress.** The card is readable before, during and after it ([B10]).
- **Comparing app versions at launch.** Rejected for [B16]: it would run at every update whether or not anything here changed, and never in a development build.
- **Changing the recap, the card's header, the sidebar card or the cycle shade.**

---

## Exit {#exit}

**An arc.** Its steps, in the order they must land:

1. Keep an excerpt on a record: the kept turns with their addresses and text, the budget, and the writer's checks ([B07], [B08]).
2. Make the rule-made excerpt in the server, and serve an excerpt in place of the whole conversation, with what each gap stands for and a read of one gap's turns ([B03], [B09], [B10]).
3. Add the keeper's third job and its pick change, with its number, waking as [B06] says, and run `just keeper-eval`.
4. Backfill a project's open cycles when it opens: the check for what is due, its place behind live wakes, and what is stamped when there is nothing to pick ([B15], [B16], [B17]).
5. Draw the excerpt with the transcript's own rows, the gap marks and the fold for a long answer, and remove the compact form ([B04], [B12]).
6. Change the tests of [F08] to the new guarantee, add the app-test for a pressed gap and a swept history, and rewrite the documents of [B14], with the backfill added to the keeper's section of `tuglaws/cycles.md`.

The app-tests run with the keeper off, so they prove the excerpt on records the tests write. The backfill over real cycles is seen by the user: at the first launch of a build with this in it, with liven, slim and tug open, the six cycles of [F10] fill in.
