<!-- tug-brief: bffc092f -->
# Background work diet

**Purpose:** Typing, scrolling and the first two minutes after launch compete with work Tug starts on its own, and on a Mac with four performance cores the user loses. This brief settles what that work is and what becomes of each piece.

---

## Purpose {#purpose}

The user asked for "general across the board optimizations … particularly on the main thread", to "make tug run faster in the general use case" on a constrained Mac. The shared report, target and reading rules are in `briefs/constrained-mac-brief.md`; this brief cites its decisions as direction [B01] to [B04].

Four groups of work were found. None needs the fullscreen finding to start.

---

## Evidence {#evidence}

Findings marked **(sweep)** were read from the code by a read-only sweep on 2026-12-17 and not each re-read line by line; the arc confirms a site before changing it.

### Defaults

**[F01] Every tugbank write rebroadcasts every domain** — the DEFAULTS feed's change callback calls `build_defaults_frame` for all domains and sends it on a `watch` channel (`tugrust/crates/tugcast/src/feeds/defaults.rs`, whose header says "The frame contains *all* domains on every send"). **(verified)**

**[F02] Every page parses all of it on its main thread** — `handleDefaultsFrame` decodes and `JSON.parse`s the whole payload, then compares generations (`tugdeck/src/lib/tugbank-client.ts:244`). The shell, the overlay and each card body hold a client of their own. **(verified)**

**[F03] A scroll or a typing pause is a tugbank write** — `use-card-dirty-state.ts` marks dirty on scroll and on `selectionchange`; after two 250 ms debounces `putCardState` sends `PUT /api/defaults/dev.tugapp.deck.cardstate/<id>`. On the owner's deck the frame was about 69 KB, 47 KB of it card state across 29 cards. **(sweep)**

### The keystroke path

**[F04] The composer writes `scrollTop` in the measure phase with no equality guard** — `keepCaretVisible` (`tugdeck/src/components/tugways/tug-text-editor/extensions.ts:123`). The reporter's sample caught a `requestAnimationFrame` callback setting `scrollTop` and forcing a synchronous layout during typing. **(sweep; the sample is the reporter's)**

**[F05] Work done on every key that changes nothing** — the update listener in `tugdeck/src/components/tugways/cards/prompt-entry.tsx` writes `data-empty` every key, walks the document for atoms every key, and restarts the dirty debounce. **(sweep)**

**[F06] The save path reads layout across the card on each pause and each caret move** — `captureFormControls` and `captureRegionScrolls` in `tugdeck/src/components/chrome/card-host.tsx` run `querySelectorAll` and read `scrollTop` per region. **(sweep)**

**[F07] A card-lifetime observer wakes a frame per mutation** — a whole-subtree MutationObserver in `card-host.tsx` schedules a `requestAnimationFrame` on every DOM mutation and never disconnects once settled. **(sweep)**

**[F08] A status row ticks once a second on a parked session** — `use-lifecycle-tick.ts` runs a 1 s interval whenever the phase is not idle or errored, which includes waiting on a permission. **(sweep)**

### tugcast and tugcode

**[F09] Nothing in tugcast or tugcode sets a thread priority** — no QoS class, no `setpriority`. The runtime is a default multi-thread one, so its workers number the machine's cores. Only `tugembed` runs in the background tier. **(sweep)**

**[F10] Blocking work runs on runtime workers** — the 1 Hz process-table walk (`feeds/activity/resource.rs`, measured at 11 to 21 ms a walk in its own comment), ledger SQL in the changes compose and its 2 s probe, and the file-tree fuzzy score. **(sweep)**

**[F11] A plain bump recomposes every open project after 150 ms, with no rest** — `feeds/changeset_all.rs`; scoped marks rest at least a second and compose one repo. Plain bumps come from every attributed write and from arc-log writes, which arrive twice (the watcher and the 2 s probe). Each compose spawns several `git` processes per project and per arc. **(sweep)**

**[F12] One `git check-ignore` is spawned per file-system batch** — `feeds/git_watch.rs`, limited only by the watcher's 100 ms debounce. **(sweep)**

**[F13] Scrolling a transcript asks tugcast uncached questions** — up to four `git` processes per hex token that looks like a commit (`feeds/git.rs`), a full read of the arc log per arc-name lookup (2.6 MB in this checkout), and a synchronous score of up to 50,000 paths per bare filename. **(sweep)**

**[F14] Timers that never park** — the activity tape publisher wakes at 4 Hz while any session is open, and each tugcode process runs a 250 ms interval for its whole life (`tugcode/src/session.ts`). **(sweep)**

### Launch

**[F15] Every launch copies the ledgers** — `spawn_checkpoint_watchdog` (`tugrust/crates/tugcast/src/boot/ledgers.rs`) runs `VACUUM INTO` at once, on a runtime worker, holding the ledger's one connection lock. On the owner's instance that is about 745 MB of sessions and 198 MB of changes each launch. **(sweep; the file sizes were read on disk)**

**[F16] Every launch checks about 1 GB of ledgers before serving** — `PRAGMA quick_check(1)` on each ledger at open. **(sweep; its wall time was not measured)**

**[F17] The semantic index settles 30 s after launch** — migration, arena load and a read-only check over a file that is 2.5 GB on the owner's instance, then history reads in tugcast at normal priority. D228 records settle parts of 15.4 s, 4.2 s, 0.81 s and 3.6 s on a 2.83 GB file. **(sweep; the file size was read on disk)**

**[F18] Every session restores at once** — N cards mean N bun and N claude spawns and N transcript replays together, with no stagger; a warm scan of external sessions uses every core. **(sweep)**

---

## Decisions {#decisions}

**[B01] The DEFAULTS feed sends a changed domain, not the snapshot, and a page receives only domains it asked for.** A new connection still gets the whole state once. The card-state domain is written by one page and read back by none of the others, so its writes reach no page but the shell's restore path, if that. [F01] to [F03] make this the largest single cost on the typing and scrolling path, and it grows with every card the user opens.

**[B02] A keystroke that changes nothing writes nothing and reads no layout.** The `scrollTop` write is guarded on the value changing; `data-empty` is written on a transition; the atom walk runs only when the change touched an atom's range. The reading is a native sample of the card's main thread while typing at the composer's height cap.

**[B03] Saving a card's state reads layout once per pause, never per caret move.** `selectionchange` alone does not mark a card dirty for the scroll and form capture; a caret move saves the caret. The observer in [F07] disconnects once the card is settled and re-arms on the events that can unsettle it.

**[B04] A session waiting on the user ticks nothing.** The 1 s status tick runs only while something on screen changes with the clock.

**[B05] tugcast's work is in two tiers, and only what the user is waiting on is in the upper one.** Indexing reads, backups, the warm scan, the janitor and catch-up work run at utility priority. Feed delivery, session traffic and anything answering a request the user made stay where they are. `tugembed` already does this; tugcast is where its reads still compete as equals.

**[B06] Blocking work leaves the runtime's workers.** The process walk, ledger SQL in the compose and its probe, and the file-tree score move to the blocking pool or a thread of their own.

**[B07] A plain bump rests and scopes as a scoped one does.** An attributed write recomposes the repo it wrote to; an arc-log write bumps once; a whole-aggregate recompose is for the cases that name no repo. This finishes what `0248d428c` and `6942b188f` started and deliberately reverses `6942b188f`'s "never rest a plain bump" only for bumps that can name their repo.

**[B08] A lookup the transcript asks twice is answered once.** Commit tokens resolve through one `git` process and a server-side cache keyed by sha; the arc log is read through its existing index; `check-ignore` is batched across watcher batches inside a short window.

**[B09] A timer with nothing to do is not running.** The tape publisher parks when no session has work in a bin, and tugcode's activity flush is armed by activity.

**[B10] A launch does not copy the ledgers.** A backup runs when the newest one is more than a day old, at a moment the user is away, on the blocking pool, at utility priority. The five-copy retention is unchanged. A launch that finds no backup at all still makes one, after the deck has settled.

**[B11] Restores are staggered and the warm scan leaves cores free.** The card the user is looking at restores first; the rest follow a few at a time. The scan uses fewer threads than the machine has performance cores.

**[B12] The semantic settle waits for the user to be away, as its catch-up already does.** Search answers lexically until then, which D228 already allows.

---

## Open Questions {#open-questions}

- **How long does the launch integrity check take on a 1 GB ledger, cold?** It was not measured. If it is under a second it stays where it is; if it is several, the arc brings the reading back and the check's place is the user's call, because it guards against the 2026-07-27 corruption.
- **Which pages read which defaults domains.** [B01] needs the list; it is read from the `onDomainChanged` subscribers in each page's entry point.

---

## Non-goals {#non-goals}

- **The compositor.** Layers, opacity-0 pages and at-rest loops are `briefs/compositor-at-rest-brief.md`, which waits on the fullscreen finding.
- **Removing the integrity check or the backups.** They exist because a ledger was corrupted once. This work moves and paces them.
- **Rewriting the changes feed.** Three commits on 2026-12-15 reshaped it; [B07] is the remainder.
- **Fewer processes per session.** One bun and one claude per session is the architecture.

---

## Exit {#exit}

An arc, `background-work-diet`. A shape for its steps, in an order that reads the largest cost first:

1. The before readings under direction [B01]: typing, scrolling, and the first three minutes after launch, per process.
2. Defaults by changed domain, and per-page subscription ([B01]).
3. The composer's per-key work ([B02]).
4. The save path and the card observer ([B03]), and the parked-session tick ([B04]).
5. tugcast's two tiers ([B05]) and blocking work off the workers ([B06]).
6. Plain bumps ([B07]).
7. Lookup caching and `check-ignore` batching ([B08]).
8. Parked timers in tugcast and tugcode ([B09]).
9. Backups off the launch ([B10]).
10. Staggered restores and the warm scan ([B11]).
11. The semantic settle's gate ([B12]).
12. The after readings, against step 1.
