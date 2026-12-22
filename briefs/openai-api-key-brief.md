<!-- tug-brief: 2b08ce7f -->
# An OpenAI API key for Codex sessions

**Purpose:** A Codex session in Tug can run only on a ChatGPT plan. Someone whose plan does not cover Codex, or who has no plan, cannot use one, and someone at their plan's limit has no other account to turn to. An OpenAI API key is the other way to pay.

---

## Purpose {#purpose}

`briefs/second-session-engine-brief.md` settled a second engine on the ChatGPT sign-in alone and left the rest for later: "An API key or interest-form path is the second phase" (its [B17]). That first phase has landed and been hardened. This brief takes up the promise.

It settles two things. The interest form is not needed and drops out. The API key is built, as an account the user chooses and Tug never turns to by itself: "changing means to access an account is a user-driven thing, not something we do automatically."

Citations of the form *engine [B17]* are to `briefs/second-session-engine-brief.md`, and *hardening [B17]* to `briefs/codex-bringup-hardening-brief.md`.

---

## Evidence {#evidence}

### What OpenAI offers

**[F01] The interest form is for paid or hosted apps.** OpenAI's overview of plan usage says: "These docs explain ChatGPT plan usage for open-source and locally hosted apps. If you're interested in offering it in a paid or remotely hosted app, complete the interest form." The form's page describes a waitlist for commercial partners, then a client that is registered, reviewed and published. Tug is MIT-licensed and runs on the user's Mac. **(verified, by reading `developers.openai.com/siwc` on 2026-12-21 and `LICENSE`)**

**[F02] Tug already has what the form would give it.** Dynamic registration issued a client and granted all six scopes, plan use among them, with no form or review (engine [F17]). **(verified by run, 2026-12-20)**

**[F03] OpenAI asks an app to offer another way to pay when the plan is not granted.** Its error guide says that a sign-in without the plan permission leaves a coding harness needing a way to pay for inference, so it should "offer a clear choice: enable ChatGPT plan usage or configure another supported billing path", and names the user's own API key as an example. It also says OpenAI does not silently move a refused request to another billing path. **(verified, by reading)**

### Tug today

**[F04] The Codex launch has one credential and one provider.** `codexConfigToml` (`tugcode/src/codex/home.ts`) writes a provider `openai_chatgpt_plan`, named "ChatGPT plan", with base URL `https://api.openai.com/v1`, its bearer read from `ACCESS_TOKEN`, and `requires_openai_auth = false`. That variable is excluded from the environment of the commands Codex runs. A key would reach the same address by the same header. **(verified for the code; that Codex runs turns on a key this way is [F14])**

**[F05] The store has no place for a key, and most of what it needs.** `tugopenai`'s record (`tugrust/crates/tugopenai/src/store.rs`) is `Stored { registration, credential }`, in a `0600` file under one lock, and a credential there is a set of OAuth tokens. `sign_out` removes the credential and keeps the registration. **(verified)**

**[F06] Token life is built on an expiry a key does not have.** `OpenaiToken` always carries `expires_at`. The ledger entry's `token_expires_at` is an `Option`, and with `None` both `token_needs_renewal` and `token_expired` are false. A turn that fails with a 401 is taken for a spent sign-in, whatever the clock says: `spent_sign_in_failure` in `tugcast/src/feeds/agent_bridge.rs` restarts the process and offers the turn again. For a revoked key that would restart on the same bad key. **(verified for the code; the consequence is inferred)**

**[F07] Being a Codex session and being on the plan are one test.** `engineOnChatgptPlan(engine)` (`tugdeck/src/lib/session-metadata-store.ts`) takes only the engine. The AI chip's caption and the AI Model Settings sheet's plan line both rest on it, so a session on a key would read "Using ChatGPT plan". **(verified)**

**[F08] Readiness means signed in with a plan.** `status_from` and `fresh_token` (`tugcast/src/feeds/openai_auth.rs`) report a sign-in without the plan scope as not signed in, with the reason `no_plan_usage`, and the row says "This ChatGPT account has no plan that includes Codex." with only the sign-in button to press again. **(verified)**

**[F09] A Codex plan limit already draws the alert a Claude one does.** `SessionUsageLimitNotice` draws both: the same component, icon and tone. The Codex one is titled "ChatGPT plan limit reached" and carries Codex's text and the Manage usage link in place of a reset time. **(verified)**

**[F10] Codex names a key's limits separately, and Tug does not know them.** The captured schema for 0.179.0 lists `apiKeySpendLimitExceeded`, `projectSpendLimitExceeded` and `organizationSpendLimitExceeded` beside `usageLimitExceeded`. Only the last is treated as a limit in `tugcode/src/codex/mapping.ts` and in the notice. **(verified; none has been seen in traffic)**

**[F11] A Codex turn reports a cost of zero.** `mapping.ts` sends `total_cost_usd: 0`, with the comment that a plan's usage is not billed by the token. On a key that is untrue, and the deck reads the field in its telemetry and usage surfaces. **(verified for the field; which of those surfaces draws it on a Codex session was not checked)**

**[F12] `OPENAI_API_KEY` in Tug's environment reaches Codex, unused.** Nothing in Tug names it. tugcast removes only its own variables and Anthropic's, and `codexSpawnEnv` copies the rest, so Codex and the commands it runs inherit it. The provider in [F04] does not read it. **(verified, by reading)**

**[F13] The model list may not be the same on a key.** Tug's model settings are drawn from `GET /v1/models` under the plan's token, whose entries carry display names, visibility and reasoning levels (engine [F19]). Whether a key gets those fields was not known when this was written; [F15] answers it. Codex has a `model/list` request of its own, which OpenAI calls a catalog and not an entitlement check. **(verified since, by [F15])**

---

### Codex on a real key

Every finding here is from `scripts/codex-capture.ts`'s `key-*` probes against Codex 0.179.0, recorded in `capabilities-codex/0.179.0/`.

**[F14] Codex runs turns on a key through a provider shaped like the plan's.** Text and shell turns completed with the key read from the provider's `env_key` and no Codex sign-in. A command Codex ran did not see the variable once it was excluded. The default model was the plan's, and the `auto` mode's reviewer decided an escalation, though `codex-auto-review` is not in the key's model list. **(verified by run, 2026-12-21)**

**[F15] The model list on a key is ids alone.** `GET /v1/models` answers a `data` array of `id`, `object`, `created`, `owned_by` and `shutdown_date`: 95 entries, speech, image and embedding models among them, with no names, visibility or reasoning levels. Codex's `model/list` gives those, and works on a key. Its 12 models that are not hidden are all in the key's list. It gives the same 12 to a process with no credential at all, so asking it needs no key. **(verified by run)**

**[F16] A thread cannot move to another provider, and can move to another account under one.** `thread/resume` naming a second provider is refused: "Cannot change this thread's model provider from `openai_chatgpt_plan` to `openai_api_key` on resume." With no provider named, the thread keeps the one it began on. Under one provider whose variable held first one credential and then the other, a thread went from the plan to the key and back, and another from the key to the plan. Each turn completed and saw what came before, with reasoning made on the other account in its history. **(verified by run)**

**[F17] A refused key takes about eight seconds to fail, and the message quotes it.** Codex retries a 401 five times, then ends the turn as failed with `httpConnectionFailed`, status 401. The message reads "Incorrect API key provided: …", followed by the key in some form; the capture scrubs it, so how much OpenAI stars out was not recorded. A spent plan token fails with the same status, so only the kind of credential tells the two apart. **(verified by run, with a made-up key)**

---

## Decisions {#decisions}

**[B01] The interest form drops out.** Tug is the app OpenAI's open-source flow is for ([F01]) and that flow already grants what Tug uses ([F02]). Two things would reopen it: Tug becoming paid or remotely hosted, or OpenAI closing dynamic registration.

**[B02] An API key is a second account for Codex sessions, and the plan always comes first.** The choice between them is app-wide, shown wherever the accounts are, and changes only when the user changes it:

- With a plan signed in, Codex sessions use the plan, whether or not a key is stored. Adding a key beside a plan stores it and changes nothing.
- The user may choose the key while a plan is signed in. That choice stands until they choose the plan again or complete a ChatGPT sign-in. A sign-in that was granted no plan usage gives no plan to choose, so it leaves the key in use rather than ending a working account.
- With no usable plan at the time, adding a key is the user choosing it.
- A plan that ends, by signing out or by a refused renewal, leaves Codex signed out even when a key is stored. The row says the key is there and offers it.
- Removing the key in use, likewise, leaves Codex signed out until the user chooses.

A key is billed by the token, so a session must never start spending on one because something else stopped working. This is [F03]'s rule as well.

**[B03] A plan limit shows the alert a Claude limit shows, and does nothing else.** The notice stays as it is ([F09]): same component, Manage usage link, no key offered in it and no switch made. A user who wants to go on with a key changes the account themselves, in the place accounts are changed.

**[B04] The key is pasted into Tug, in Configure Tug or in Settings.** Both surfaces draw the same Codex rows (`codex-setup-rows.tsx`), which gain an API-key row beside the ChatGPT one: a masked field to add a key, then the key's last four characters, with the choice of [B02] and a Remove. The section stays optional. The `no_plan_usage` row points to it ([F08]). The two rows are the choice: the account in use wears the check, and the other's button offers it. The notice on a session with no account to run on names both.

**[B05] The key is checked once, when it is added.** Tug asks for the model list with it. A 401 refuses the key and says so, and nothing is stored. Any other failure stores the key and says it could not be checked, because a restricted key or a lost network is not a wrong key.

**[B06] The key lives in the store the sign-in uses, and never leaves it for a surface.** It is a field of its own in the same `0600` record, under the same lock, never the Keychain (hardening [B17]). An existing record reads without it. Signing out of ChatGPT leaves the key, and removing the key leaves the sign-in. The key crosses from the deck to tugcast once, when it is added. It is never sent back, logged, or held in the deck's state after that; a surface gets the last four characters. OpenAI's refusal quotes the key ([F17]), so that text is not shown or logged as it came. It reaches Codex only through the process's environment, and is kept out of the commands Codex runs, as the token is ([F04]).

**[B07] `OPENAI_API_KEY` in the environment is ignored, and Tug says so.** It is removed from a Codex session's environment, as Anthropic's variables are from every session, so a key exported for other work cannot be what a session spends. When it is set in tugcast's environment, the API-key row says that Tug does not use it. A Claude session keeps it, since there it can only be something the user's own commands read.

**[B08] A key has no expiry, and a refused key is not renewed.** The credential handed to a Codex child says which kind it is, and carries an expiry only for the plan. No renewal, restart margin or turn offered again applies to a key. A 401 on a key ends the turn with a message that OpenAI refused the key, and points to its row ([F06]).

**[B09] Both accounts run under one provider in Codex's configuration, with a neutral name.** Codex binds a thread to the provider it began on ([F16]), so a provider for each account would strand every thread at a change of account. The provider keeps the id `openai_chatgpt_plan`, because the threads people already have are bound to it and Codex would not move them to a new one. Its name, "ChatGPT plan", becomes one that is true of either account. That name is "OpenAI account". The credential in its variable is what differs, so which account a process is on is Tug's to remember and cannot be read from Codex. *(Revised 2026-12-21 by step 1's capture; it was a provider for each account.)*

**[B10] Changing the account reaches a running session between turns.** The process restarts and resumes its thread, by the path token renewal already uses. A turn in flight finishes on the account it started with. No conversation is handed over, because the engine has not changed. An idle session restarts at once rather than at its next message, so the label of [B11] never names an account the next turn will not spend. Replacing the key in use with another is a change of account too. The news travels inside one running Tug: a session in a second copy takes the change up when its process next starts. Codex keeps nothing of a thread before its first turn and refuses to resume it, so a session that has had no turn starts a new thread, and one whose conversation Codex has lost still fails and says so.

**[B11] A session says which account it is on.** On a key, the chip's caption and the settings sheet read "Using API key", with a link to OpenAI's API usage page in place of Manage usage. The per-turn tokens and context use stay. The label follows the account the session's process was started with, not the engine ([F07]).

**[B12] Tug shows no dollar figure for a key.** An estimate would need a price table Tug has to keep true. The cost of zero in [F11] must not be drawn as a price on a key session either: the cost is absent.

**[B13] A key's spend limits draw the same alert.** The three errors in [F10] draw `SessionUsageLimitNotice` with a title that names an API spend limit, Codex's text, and the API usage link. Like the plan's limit, it stops there.

**[B14] The differences are kept on the list.** `tuglaws/engine-divergences.md` describes the Codex credential as the ChatGPT sign-in alone, and its rows on the sign-in and on plan usage change in the same commit as the behaviour.

---

## Open Questions {#open-questions}

None is left. The three this brief opened with were settled by the capture of 2026-12-21, on a key the user supplied:

- **Does Codex run turns on a key through a provider like [F04]'s?** Yes ([F14]).
- **What does the model list hold on a key?** Ids alone ([F15]). The default is taken: names and reasoning levels come from Codex's `model/list`, and Tug shows the models both lists hold, leaving out what Codex hides.
- **Does a thread begun under one provider resume under another?** No ([F16]). The default is taken: one provider with a neutral name for both accounts ([B09]).

---

## Non-goals {#non-goals}

- **The interest form, or a reviewed OAuth client.** Ruled out by [B01], with the two conditions that would reopen it.
- **Falling back to a key when the plan runs out, or offering one in the limit alert.** Rejected by the user ([B02], [B03]).
- **Reading a key from `OPENAI_API_KEY`, from `~/.codex`, or from a helper command.** The key is pasted ([B04], [B07]).
- **An account per session or per project, or more than one key.** The choice is app-wide.
- **A dollar estimate, or a usage meter for a key.** Ruled out by [B12].
- **An API key for Claude Code.** Claude Code signs itself in, and Tug's handling of its login sources is `briefs/claude-login-sources-brief.md`.
- **Other services, such as Azure or an OpenAI-compatible server.** A key here is one for `api.openai.com`.
- **Key verbs in `tugtool openai`.** Its verbs stay the ChatGPT sign-in's. They must go on working against a record that holds a key.

---

## Exit {#exit}

**One arc.** Its steps, in the order the pieces depend on each other:

1. Capture probes on a real key for the three open questions, recorded in `capabilities-codex/`.
2. The store: the key, the account choice and its rules, with the check on adding ([B02], [B05], [B06]).
3. tugcast: readiness and the credential handed to a spawn, by account; no expiry or renewal for a key; the 401; the environment variable ([B07], [B08]).
4. tugcode: the one neutral provider, the environment, the spend-limit errors and the absent cost ([B09], [B12], [B13]).
5. A change of account reaching running sessions between turns ([B10]).
6. The API-key row and the choice, in Configure Tug and Settings ([B04]).
7. The session's label and link, the spend-limit alert, and the divergences list ([B11], [B13], [B14]).
