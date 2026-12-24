<!-- tug-brief: d75813b5 -->
# No frame too large to arrive

**Purpose:** Tug sends its pages wire frames larger than the 16 MB they accept, and the pages discard them. Restored session cards silently lose part of their transcript, and nothing on screen says so.

---

## Purpose {#purpose}

The user asked why pages drop frames larger than 16 MB, what is lost when it happens, and what the fix should be, with the condition that "raising the limit alone is not a fix unless you can show why it is enough."

The worst case found is an arc's session card that restores without any of the arc's earlier stages. The transcripts on disk are intact, but reopening the card builds the same frame and drops it again.

---

## Evidence {#evidence}

**[F01] The limit is checked only on arrival** — `MAX_PAYLOAD_SIZE` is 16 MB in `tugdeck/src/protocol.ts` and `tugrust/crates/tugcast-core/src/protocol.rs`. `Frame::encode` and `ClientSink::send_frame` (`tugrust/crates/tugcast/src/router.rs`) never compare a payload with it. `FramePeeler` (`tugdeck/src/lib/ingest/frame-peeler.ts`) does, then resets its buffer and logs only the length. Any feed can therefore send a frame that is lost. **(verified, by reading)**

**[F02] An arc's earlier stages are sent as one batch of any size** — `runReplay` in `tugcode/src/replay-runner.ts` pushes the whole lineage prefix into the batch in a loop and tests `REPLAY_BATCH_SIZE` (256) only after the next translated event. Running the real `ReplayRunner` over copies of session `552805d3-5df5-476d-b4f5-4b05d879f3f0` and its nine ancestors gave one `replay_batch` of 6,630 events and 56,667,481 bytes. The logged drops were 56,667,923 bytes. **(verified)** The 442-byte difference is probably the arc and document names, which the reproduction left blank; that was not confirmed.

**[F03] A batch within the 256 limit can also be too large** — the same runner over a copy of session `5f13846e-917d-4016-82ed-8924c8690748`, with a window of ten turns, gave a batch of 256 events and 27,866,785 bytes, exactly the logged size. Two other batches in that replay were over 15.7 MB. **(verified)**

**[F04] Images make up most of those bytes, and appear twice** — 27.4 MB of the 27.9 MB batch is base64, with the same amount in `tool_result` and in `tool_use_structured`. **(verified)** That the two hold the same images is inferred from the equal sizes.

**[F05] What the user loses** — for `552805d3`, 54 of 58 turns and all nine stage dividers. For `5f13846e`, 256 events from the middle of one turn, including a compaction marker, so the turn commits with a hole in it. **(verified, from the contents of the dropped batches)**

**[F06] Nothing on screen says so** — the page writes a log line. The load bar counts turns from the transcript, takes its total from the figure tugcast stamps for the whole lineage, and says "All loaded" whenever the window starts at turn zero, so the arc card should read about "4 of 58 · All loaded" with no button. This comes from reading `deriveLoadStatus` in `tugdeck/src/components/tugways/cards/session-load-control-bar-state.ts` and the stamp in `tugrust/crates/tugcast/src/feeds/agent_bridge.rs`; it was not seen on screen.

**[F07] Replaying again does not recover it** — the same content builds the same batches. The 56,667,923-byte frame was logged 16 times. A later replay helps only when the batch boundaries happen to move. **(verified in the logs)**

**[F08] It is old and common** — the release instance's retained logs begin on 2026-10-21. The first drop is on 2026-10-25, with 414 drops over 50 days and a largest frame of about 271 MB. Batching dates from 2026-06-16 (`54fb1d0fd`, which added `replay_batch`) and the uncapped prefix from 2026-08-25 (`0acdb76a7`, which first ran an arc from its documents). **(verified)** By timing alone, 242 drops follow a replay with a lineage over 256 events, 59 follow another replay, and 113 have no replay in the five seconds before.

**[F09] A Git diff reply has no size limit** — the `GIT_DIFF` adapter in `tugrust/crates/tugcast/src/boot/feeds.rs` serializes whatever `build_git_diff_snapshot` returns, with untracked files included whole. **(verified, by reading)** It is the likely source of the drops on 2026-12-15 that grew from 17 to 34 MB while the `buckaroo` project was gathering data files. That was not proven: the page's log line names no feed.

**[F10] A lost diff reply leaves the view loading** — `GitDiffStore` (`tugdeck/src/lib/git-diff-store.ts`) moves to `loading` on a request and leaves it only when the matching reply arrives. It has no timeout. **(verified, by reading)**

**[F11] No single event over the limit was found, and one is possible** — the longest line among the 379 transcripts over 8 MB in the project folders is 9.9 MB. Nothing prevents a longer one. **(verified)**

**[F12] A connection that has not subscribed receives everything** — `ClientSink::new` starts with no feed filter and every session. The reconnect bug left superseded sockets that never subscribed, which explains one drop being logged 7 and 9 times on 2026-12-24. The default is **(verified, by reading)**; the link to those repeats is inferred from the timing, and the socket count does not match exactly.

**[F13] An oversized frame can harm its neighbours** — fed to the real `FramePeeler`, one oversized frame in a message of its own cost only itself. Coalesced with the next frame, it took that frame too. Split into 64 KiB messages, it produced 321 error reports, because later chunks were read as headers. **(verified)** The release logs look like the first case.

---

## Decisions {#decisions}

**[B01] Replay batches are limited by bytes as well as by count, and every event goes through the one limit.** A batch is flushed at 256 events or 4 MB of encoded UTF-8, whichever comes first, and the lineage prefix, the pending-row events and the relocation divider join it by the same function as translated events. This fixes both reproduced causes (F02, F03). Four megabytes leaves ample room for what tugcast adds to a line, while keeping batches large enough to preserve what batching is for. Order and content are unchanged; only the grouping moves.

**[B02] A single event too large to send keeps its place and loses its bulk.** tugcode replaces the oversized content with a short text saying it is too large to show and how large it was, keeping the event's type and ids. The turn then still completes, and the tool call still pairs with its result. The rule covers live events as well as replayed ones, because the limit is the wire's. The transcript on disk is never changed.

**[B03] tugcast never sends a frame the page will discard.** `ClientSink::send_frame` is the single gate for every outgoing frame, so the check lives there. Over the limit, it logs an error naming the feed, the session when there is one, the frame's type and its size, then sends the page a small control notice with the same facts, plus the request id when the reply had one. The connection stays up and later frames are unaffected. This makes the loss visible for every feed, including ones nobody has measured.

**[B04] A loss is shown where it happened.** On the notice, a session card says that part of its transcript could not be loaded, and a diff view moves to its error state instead of loading forever. The load bar does not say "All loaded" for a card with a known loss. The notice drives all three, not arithmetic on turn counts, because the displayed count and the stamped total come from different counters and can differ harmlessly. A later replay that rebuilds the whole transcript without a loss clears the message. A replay rebuilds the whole transcript only on a card that holds no committed turn when it opens: a turn already held keeps its first copy when a replay repeats it, so a replay read over held turns could leave a hole in one and still close cleanly.

**[B05] Git diffs are bounded where they are built.** The reply keeps every file, its status and its added and removed counts, and leaves out diff bodies once a byte budget is spent, marking each file it did that to. The view says that file's diff is too large to show. A file marked this way can still be landed whole; its hunks cannot be chosen, since they are not shown. Its hunk ids are still sent, because its landing may already be narrowed, by an earlier choice or by another session's claim on the same file: the row goes on saying how many hunks will land, and offers to land the whole file instead. The budget sits well below the wire limit and applies to the working-tree, arc and commit diffs alike.

**[B06] A body page hears no session until it subscribes.** A connection whose hello says it is a body starts with an empty session scope. Feeds that belong to no session reach it as before. The shell keeps today's default. This closes the general form of F12, so a future socket bug cannot again send every session's transcript to every page.

**[B07] The limit stays at 16 MB.** Frames of 271 MB were logged, so no reasonable limit covers the cases, and a larger one makes a page hold and parse more at once.

**[B08] The page's own oversize check stays as it is.** With B03 in place an oversized length can only mean a corrupt stream, which is what the reset in `FramePeeler` is for.

---

## Open Questions {#open-questions}

- Whether the drops of 2026-12-15 were diff replies (F09). Nothing recorded can settle it. The log line in B03 will name the feed if it happens again, and no decision here depends on the answer.

---

## Non-goals {#non-goals}

- **Raising the limit.** Rejected in B07.
- **Sending each image once.** F04 suggests replay carries every image twice. Removing one copy needs a check of what reads each, and the fix here does not depend on it.
- **Splitting one event across several frames.** It would need reassembly on the page for a case nobody has seen (F11). B02 covers it more simply.
- **Paging an arc's earlier stages.** They are still sent whole when a card opens, in more and smaller batches.
- **Repairing cards already open.** Transcripts on disk are complete, so reopening a card after the fix restores it.
- **The reconnect bug.** Its fix is separate and already written.

---

## Exit {#exit}

One arc, `oversized-frames`. The reconnect fix is uncommitted on `main` as this is written, and it changes `tugdeck/src/lib/ingest/wire-socket.ts` and `tuglaws/ingest-and-render.md`; landing it first keeps the arc's worktree from starting without it.

A sketch of the steps:

1. **Byte-limited replay batches** (B01). Tests: a lineage of thousands of events, image-heavy events under the count limit, multi-byte text measured in bytes, and the same events in the same order as before.
2. **One oversized event** (B02). Tests: a 20 MB tool result, replayed and live, whose turn still completes.
3. **The send guard and its notice** (B03). Tests: a payload exactly at the limit is sent, one byte over is refused and reported, and the next frame still arrives.
4. **Showing the loss** (B04). It needs the notice from step 3. Tests: the session card's message and its clearing, the diff view's error, and the load bar.
5. **Bounded diffs** (B05). Tests: a large untracked file keeps its row and counts, and small files beside it keep their bodies.
6. **No sessions before subscribing** (B06). Tests: an unsubscribed body gets no session frames, still gets the other feeds, and gets its session's frames once it subscribes.

The rule that no frame over the limit is sent, and that a refused one is reported, belongs in `tuglaws/ingest-and-render.md`, landed with step 3.
