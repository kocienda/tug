<!-- tug-brief: 2f10cfa5 -->
# `/compact-then`: compact, then send the prompt that was waiting

**Purpose:** Compacting so that a new piece of work starts with room takes two gestures and a wait: `/compact`, watch it finish, then type the prompt. The user wants one command that compacts and then sends the next prompt by itself, without spending more of the usage limit on the compaction than it needs.

---

## Purpose {#purpose}

The user's words: "I want to compact and the message that I append onto the compact message is the *exact prompt* that I want to issue after the compact completes, and I want that continuation post-compact to be automatic."

On which model compacts: "Ideally, I wouldn't use the most expensive models to do the compaction, so there should be some sort of policy, or heuristic that chooses a sufficiently powerful, but doesn't have to be the most leading edge, most expensive model to do the compaction, but the post-compact work should continue on with the model that was selected at the moment that /compact-then was issued."

The user refined this in conversation. Take the cheapest path: "If a beefier model is warm and would run more cheaply, let's do that." The cost is measured against the usage limit: "Fewer tokens is better." The compaction should "keep the required information for the post-compact *then* prompt to run with as much context as it needs and can be preserved."

---

## Evidence {#evidence}

The spike ran on 2026-12-11 with `claude` 2.1.335. One long-lived `--input-format stream-json` process per arm, driven the way tugcode drives claude (each message sent after the previous turn's `result`), in a scratch project outside the checkout. The context was the first 120 KB of `tuglaws/design-decisions.md`, about 62K tokens, with a unique first line per arm so no arm read another arm's cache.

**[F01] `set_model` moves the compaction to the model it names.** After a `set_model haiku` control request, the `/compact` turn's `result.modelUsage` was keyed `claude-haiku-5-5` and nothing else. A `set_model opus` after it put the next ordinary turn back on `claude-opus-5-5`. Sonnet behaved the same way. Every control request answered `success`. **(verified)**

**[F02] A compaction on the model whose cache is warm reads the conversation from that cache.** On warm Opus, the `/compact` turn read 57,629 tokens from cache and paid for 1,998 uncached input, 4,450 cache-written (5-minute) and 1,886 output: $0.080 at list price. **(verified)**

**[F03] A compaction on any other model rewrites the conversation into a cache of its own.** Haiku and Sonnet each read only the ~12K of shared system prompt from cache and wrote about 50,100 tokens, at the 5-minute lifetime. Measured costs, with the cold-Opus row derived from Opus rates applied to the same token counts rather than measured:

| Compactor | Cache read | Cache written | Output | Cost (list) |
|---|---|---|---|---|
| Haiku 5.5, cold | 11,952 | 50,127 | 898 | $0.007 |
| Opus 5.5, warm | 57,629 | 4,450 | 1,886 | $0.080 |
| Sonnet 5.5, cold | 11,951 | 50,128 | 1,809 | $0.149 |
| Opus 5.5, cold (derived) | ~12,000 | ~50,100 | ~1,900 | ~$0.30 |

**(verified, except the derived row)**

**[F04] Haiku's summary dropped almost all of the document's substance, and Sonnet's matched Opus's.** The document holds 31 `[D##]` decision ids. The summaries kept 15 (Opus, 5,054 chars), 16 (Sonnet, 4,629 chars) and 1 (Haiku, 2,578 chars). That is a single document and a single measure, but the gap is not marginal. **(verified)**

**[F05] The prompt cache this user's sessions write lives for one hour.** Across 6,255 recent turns in this project's Claude Code transcripts, 27.9M tokens were written to the 1-hour cache and 9.3K to the 5-minute cache. Each turn's usage reports `ephemeral_1h_input_tokens` and `ephemeral_5m_input_tokens` (in `modelUsage`, `cacheCreationEphemeral1hInputTokens` / `…5m…`), so the lifetime can be read from the last turn rather than assumed. **(verified)**

**[F06] The compaction's own requests write at the 5-minute lifetime.** Every compaction arm reported its writes as `cacheCreationEphemeral5mInputTokens`. **(verified)**

**[F07] `claude` already uses a `/compact` argument as compaction instructions.** In the bundle, the text after `/compact` becomes the `customInstructions` passed to the compaction request (`claude` 2.1.335 bundle, function `lda`). `CLAUDE_CODE_COLD_COMPACT` is an autocompact gate for remote sessions and has no part in model choice. **(verified, read from the minified bundle)**

**[F08] Tug already has every part this needs, in three places.**
- **The card's typed `/compact`** is the `compact:` handler at `tugdeck/src/components/tugways/cards/session-card.tsx:4635`. It refuses mid-turn or when claude is too old, sends the command as a substrate, and opens the compaction run with `useCompactionRun` (`tugdeck/src/components/tugways/cards/session-compaction-run.tsx`). That run settles off store snapshots, with Cancel.
- **The arc runner already sends a prompt for a session between turns, from tugcast:** a notice plus a `CODE_INPUT` user message under one submission id (`tugrust/crates/tugcast/src/feeds/arc_runner.rs`, after `PromptKind::Resume`).
- **A model change is a `model_change` inbound frame** (`tugproto/src/inbound.ts:144`, dispatched at `tugcode/src/inbound-dispatch.ts:89`). tugcode records it in `currentModel` and sends `set_model` (`tugcode/src/session.ts`, `handleModelChange`). `currentModel` is what every respawn re-applies.

**(verified)**

---

## Decisions {#decisions}

**[B01] `/compact-then <prompt>` is a local command that compacts and then sends `<prompt>` verbatim, atoms included, as an ordinary user turn.** It is registered beside `compact` in `tugdeck/src/lib/slash-commands.ts` with `takesArgs: true`. It makes the same refusals as `/compact` (a turn in flight, a claude too old) and one more: an empty prompt, which is a plain `/compact`. The prompt is never rewritten, and nothing is added to it. The sent turn is the user's own prompt and is recorded as one: it goes into prompt history, and it is never attributed to the wheel.

**[B02] tugcast holds the prompt and runs the sequence, not the card.** A compaction runs for many seconds to minutes. A prompt held in the card would be lost to a deck reload or a closed card. The arc runner already sends prompts from tugcast between turns ([F08]), and this follows the same pattern. The card sends one request carrying the prompt, its atoms and the model live at issue, then opens the same compaction run `/compact` opens.

**[B03] The compaction model is the one that costs the fewest uncached tokens, weighted by model, and no lighter than the floor.** The usage limit is the meter, and the measure of what the usage limit charges is the list-price cost each turn already reports (`modelUsage.costUSD`, `costBasis: "list"`). The rule:
- **Warm:** the last turn ended inside the cache lifetime, so compact on the current model. It reads the conversation from cache ([F02]), and that beats switching even when the current model is the heavier one ([F03]: warm Opus $0.080 against cold Sonnet $0.149).
- **Cold:** compact on the lightest model at or above the floor, if it is lighter than the current one ([F03]: cold Sonnet $0.149 against cold Opus ~$0.30).
- **Already at or below the floor:** never switch.

The floor exists because quality decides everything after the compaction, and [F04] shows the lightest model fails that.

**[B04] The floor is the Sonnet tier, and it is a setting.** Haiku is twenty times cheaper than cold Sonnet, but it kept 1 of 31 decisions where Sonnet kept 16 ([F04]). The setting lets the floor be lowered if the user decides that trade differently, and lets the tier follow the model line as it moves.

**[B05] "Warm" is read, not assumed.** The lifetime comes from the last turn's own usage: a 1-hour write means an hour, a 5-minute write five minutes ([F05]). Warm means the last turn ended less than that long ago. With no turn to read, the cache counts as cold.

**[B06] The model switch is transient and never touches `currentModel`.** A switch to the compaction model must not be recorded as the session's model, or a respawn during the compaction would revive claude on the compaction model. After the compaction succeeds, the model recorded at issue is restored before the prompt is sent. A transient override in tugcode is the means. Sending an ordinary `model_change` is not, because that rewrites `currentModel`.

**[B07] The compaction is told what the held prompt will need.** tugcast sends `/compact` with instructions ([F07]) shaped like: "Compact so that the next request can be carried out with as much of the context it needs as can be preserved. Keep verbatim the files, decisions, constraints, open findings and exact identifiers that request depends on; summarize the rest. The next request is: `<prompt>`". This affects only what the summary keeps. The prompt itself is still sent exactly as typed ([B01]).

**[B08] On failure or Cancel, nothing is sent and nothing is lost.** The model is restored, and the prompt goes back into the card's composer as a draft, atoms included. A held prompt is never sent over a conversation that did not compact. While the compaction runs, the transcript shows the held prompt as a queued row.

---

## Open Questions {#open-questions}

- **Which model each tier's floor resolves to.** The floor is a tier ("Sonnet"), and claude takes the selector `sonnet` ([F01]). Whether Tug's setting stores the selector or a model id is the arc's call, made against how `/model`'s own choices are stored.

---

## Non-goals {#non-goals}

- **Haiku as the default compactor.** It is the cheapest by far, but [F04] shows it keeps almost none of a working session's substance. It stays reachable only by lowering the floor ([B04]).
- **Always compacting on a cheaper model.** This was the opening intuition. [F02]/[F03] show that with a warm cache it costs more, not less.
- **A held prompt in the card.** Rejected in [B02]: a reload or a closed card would lose it.
- **The wheel using `/compact-then`.** The arc runner's compaction between stages has its own resume ask and its own record. Moving it onto this command is a separate decision.
- **Rewriting or wrapping the prompt.** The user asked for the exact prompt ([B01]). Shaping the compaction ([B07]) is how the prompt's needs are served.

---

## Exit {#exit}

**An arc.** It touches three layers, and the steps land in this order:

1. **tugcode:** a transient model override that leaves `currentModel` alone ([B06]), with its restore, and a test that a respawn during the override comes back on the recorded model.
2. **tugcast:** the held prompt and its sequence: pick the compactor ([B03]–[B05]), switch if cold, `/compact` with instructions ([B07]), restore, send the prompt as the user's turn ([B01], [B02]), and the failure path ([B08]). The policy is a pure function of the last turn's usage, the current model and the floor, so it can be unit-tested against the measured rows of [F03].
3. **tugdeck:** the `compact-then` registry entry and handler, the queued row, the draft returned on failure, and the floor setting ([B04]).

Covering the whole thing end to end needs a real compaction, and the spike's driver shape is the model for that: one stream-json process per case, reading `modelUsage` off each `result`.
