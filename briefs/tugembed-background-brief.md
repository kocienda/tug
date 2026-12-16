<!-- tug-brief: 7ae63874 -->
# The indexer yields to the user

**Purpose:** The semantic indexer's helper, `tugembed`, spent about 65% of a core at user-interactive priority for some ten hours on a reporter's M5, which is the machine that sees bursts of judder and typing lag ([issue #182](https://github.com/kocienda/tug/issues/182)). Background indexing must never compete with what the user is doing.

---

## Purpose {#purpose}

Rayan reported that on an M5 MacBook Pro with the built-in ProMotion display, scrolling the Session card's transcript judders and typing in the composer lags in bursts. Their readings, taken on 0.9.12, show the indexer as the one Tug process with steady load:

> tugembed (the indexer) held ~0.65 cores, at user-interactive QoS, on a machine with 4 performance cores (vs 12 on the M4 Max), for the first five phases. Per-second logging showed it mostly at 45–85%, once at 102–138% for 5 s, and at 0% by the final phase.

Nobody has shown that the indexer causes the bursts. Fullscreen is the stronger lead, and it is being investigated separately. But the indexer's priority is wrong whatever the bursts turn out to be: it is background work running at the priority macOS reserves for the frame the user is looking at, on a machine with only four performance cores.

---

## Evidence {#evidence}

**[F01] Every embed runs on the helper's main thread, at user-interactive priority.** In `tugapp/tugembed/main.swift`, the main loop reads stdin and calls `Service.handle`, which runs `answer` through `queue.sync` on a default-QoS serial queue. `sync` executes on the calling thread, which is the main thread. A process's main thread runs at user-interactive QoS, so the `NLContextualEmbedding` inference runs at that QoS too. **(verified, read out of the code)**

**[F02] NaturalLanguage fans the inference out across many threads, and they inherit that priority.** Rayan's `sample` shows `NLContextualEmbedding` → `NLE5Embedding` → `BNNSGraphContextExecute_v2` on about 11 worker threads on `com.apple.root.user-interactive-qos`, with the main thread inside `Service.answer` about 30% of the time and waiting on stdin the rest. **(verified, from the reporter's sample)**

**[F03] Catch-up runs about half the time.** `run_index` in `tugrust/crates/tugcast/src/semantic/ingest.rs` takes one background unit and then rests as long as that unit took (`rest_until = Instant::now() + started.elapsed()`), so the helper is busy about half of every catch-up. Each busy stretch uses NL's full fan-out, which explains readings above one core. **(verified, read out of the code)**

**[F04] Catch-up over a long-used history lasts hours.** The reporter had 958 MB under `~/.claude/projects`. The indexer was busy from launch until somewhere between 10 h 36 min and 11 h of uptime. Whether that is the expected rate at this pacing or the catch-up repeated work was not checked. **(observed by the reporter; the cause of the length is not verified)**

**[F05] The machine that sees the lag has a third of the performance cores of the machine that cannot reproduce it.** The M5 has 4 performance cores and 6 efficiency cores; the M4 Max that could not reproduce has 12 performance cores. A steady 0.65 cores at user-interactive priority takes a much larger share of the M5's performance cores. **(verified, from both machines' specs; that this matters for the bursts is inference)**

---

## Decisions {#decisions}

**[B01] The helper runs as a background process.** `tugembed` marks itself background at start, with `setpriority(PRIO_DARWIN_PROCESS, 0, PRIO_DARWIN_BG)`, which puts its CPU and I/O on the throttled background tier and lets the scheduler keep it on the efficiency cores. Every thread NaturalLanguage starts then inherits background priority, so this fixes [F02] at its source. A background-QoS queue alone would not be enough, because the main thread would still read and dispatch at user-interactive priority. The helper sets this on itself rather than relying on tugcast's spawn, because the helper is the process that knows what it is, and a hand-run helper in a test behaves the same way.

**[B02] Catch-up rests three times as long as each unit took.** That cuts catch-up's busy share from about half to about a quarter. Live work keeps its priority over catch-up, and so does the rest of `run_index`'s ordering. A first catch-up over a big history takes longer as a result, which is acceptable: the index is an aid, never a dependency (D228), and its search falls back to lexical until the catch-up is done.

**[B03] Catch-up does not start a unit while the user is at the keyboard or trackpad.** Before starting a catch-up unit, the worker reads how long the system's input has been idle (IOKit's `HIDIdleTime`, read once per unit). If input arrived within the last few seconds, the worker pushes the unit back by that same rest instead of starting it. This reads a clock that already exists at a moment the worker already wakes, so it adds no timer of its own. Live work, such as a session being written now, is not gated, because it is small and its value is that it is current.

**[B04] The change ships in 0.9.13 and is announced on #182 as making the indexer quieter, not as the fix.** The judder's cause is still open. Claiming the indexer was the cause before the reporter confirms the bursts stop would close the wrong question.

---

## Open Questions {#open-questions}

- **How many seconds of input idle counts as "away" for [B03].** Two to five seconds is the range. The answer comes from trying it while typing replies in a Session card with catch-up running. It is a tuning constant, not a design question.
- **Whether catch-up repeats work over a long history ([F04]).** Rebuilding an index from a large `~/.claude/projects` here and counting how many units ran and how many sources were embedded more than once would settle it. If it does repeat work, that is a separate defect and gets a brief of its own.

---

## Non-goals {#non-goals}

- **Fixing the judder.** The fullscreen lead, and WindowServer's 33% of a core while the deck was idle, are being investigated separately as a spike. This brief only stops the indexer competing.
- **Capping NaturalLanguage's thread count.** The framework does not expose one, and running at background priority makes the count matter far less.
- **Pausing the index while Tug is frontmost.** That would starve the index for anyone who keeps Tug in front all day, which is exactly who it serves. [B03] gates on input activity, not on which app is in front.
- **Moving the priority setting into tugcast's spawn (`taskpolicy -b` or `posix_spawnattr`).** Rejected for the reasons in [B01].

---

## Exit {#exit}

One arc. The first steps are:

1. The helper marks itself background at start, before it chooses a model ([B01]). A test runs the compiled helper and reads its priority with `getpriority(PRIO_DARWIN_PROCESS, pid)`.
2. Catch-up's rest becomes three times the unit's time ([B02]), and the existing run-loop tests in `ingest.rs` are updated to state the new ratio.
3. The input-idle gate before each catch-up unit ([B03]), behind a seam so tests can provide the idle reading.

Step 1 stands alone and could ship first if 0.9.13 cannot wait for the other two.
