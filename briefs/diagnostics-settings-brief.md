<!-- tug-brief: 47b235e0 -->
# Diagnostics in Settings, behind one master switch

**Purpose:** Tug's debugging instruments are either kept out of the release, hidden behind keys set by hand, or open with no gate at all. They should ship in the release build for external developers, behind one switch in Settings → Diagnostics, default off, and every probe, eval and marionette control should be refused while it is off.

---

## Purpose {#purpose}

Until 2026-12-18 the rule was that diagnostic tools stay out of the release or hide behind a key set by hand. That rule is reversed: diagnostic tools may ship, and the one door to them is a Diagnostics section in the app-level Settings.

What is wanted:

- A "Diagnostics" section in the Settings card, beside the existing ones.
- One master switch at its head, default off, that decides whether the running app answers any probe, eval or marionette control at all. Off means every one is refused, clearly, in release and dev builds alike.
- Turning it on is the user acknowledging that the app now runs in a slightly less safe mode, because other programs can reach into it. The interface says so at that moment, and the on state stays visible while it is on.
- Under the master, every diagnostic tool is a captioned row saying what it does and what it exposes, with its own control where one makes sense. A glyph is never the only door.
- The section is the home for diagnostics added later. The first to follow is a record of connection hiccups (WebSocket reconnects and API retries), so a new tool must be a new row and not a redesign.

There was no complete list of the doors into a running Tug, so the work began with an inventory. The inventory found that the existing gate does not hold ([F01]).

---

## Evidence {#evidence}

Everything here was read out of the code on 2026-12-18. Nothing was run against a live app, so a finding marked **(verified)** is verified by reading.

**[F01] Eval is open on every instance today, release included.** `POST /api/tell` with `"action": "eval"` falls through `dispatch_action`'s catch-all in `tugrust/crates/tugcast/src/actions.rs`, which forwards any action string it does not know to a page unchanged. `eval` is not in tugcast's `ControlAction` vocabulary, so it takes that path. The deck's `registerEvalAction` (`tugdeck/src/action-dispatch.ts`) runs the code with an indirect global eval and checks nothing; its comment says tugcast gates eval twice, which is true only of `/api/eval`. The caller gets no result, because the `eval-response` matches no pending id, but the code runs. A CONTROL frame from any WebSocket client takes the same path. **(verified by reading; not tried)**

**[F02] The one existing gate covers `/api/eval` alone.** `eval_handler` in `tugrust/crates/tugcast/src/server.rs` allows a request in dev mode (`router.dev_state`), or when the tugbank key `diag/eval` is true. `tugtool deck motion enable` and `disable` set and clear that key through `/api/defaults/diag/eval`, which any loopback process can also do. No other route checks dev mode or any switch. **(verified)**

**[F03] Every `/api/*` route passes `api_gate`, which keeps web pages out and admits any local process.** `check_api_request` in `tugrust/crates/tugcast/src/auth.rs` refuses a request carrying browser marks unless it comes from the deck's origin with the deck's session cookie, and passes a request carrying none. tugcast binds `127.0.0.1` only. So a sandboxed app or another user on the Mac can reach every route a non-browser caller can. **(verified)**

**[F04] Four tugcast routes are diagnostic readings with no product reader.** `GET /api/pages` (read by `tugtool deck pages` and tests), `GET /api/host/state` (read by `tugtool host instance quit` on a stall, `tugrust/scripts/app-inspect.sh` and one app-test), `GET /api/ink-census` (no reader outside tests) and `GET /api/changesets` (read by `tugtool host changesets`). Each is documented as deliberately ungated. `/api/ask`, `/api/launch-health`, `/api/host`, `/api/report-gaps`, `/api/call-median` and `/api/client-fault` are read by the deck or serve a product verb. **(verified by grep for each route's readers)**

**[F05] The deck installs its diagnostic globals unconditionally and checks no gate of its own.** In every build: `window.__tugMotion` (`tugdeck/src/lib/motion-guard/diagnostics.ts`), `window.__deckTrace` (`tugdeck/src/deck-trace.ts`), `window.tugdeck.diag` and `window.tugdeck.lab` (`tugdeck/src/main.tsx`; `lab` writes state: it drives gestures, seeds a deck, creates and deletes workspaces), `__findTrace`, `__domForensics`, `__tugIngest`, `__tugMakeAhead`, `__tugBodyStale`, `__tugSwipeClaimable`. The lead recorder and commit census in `tugdeck/index.html` arm on `sessionStorage` flags (`tug-lead-recorder`, `tug-motion-record`). `__tugChainDebug` is a global set by hand. The test surface (`__tug`, `tugDevLog`, `tugPerfMonitor`, `__tugBus`) loads only under `__tugTestMode`, which the debug harness injects. **(verified)**

**[F06] The deck can read the switch before it installs anything.** The shell and every body page await `tugbankClient.ready()` before the points where `installMotionGuard` and `tugdeck.diag` are installed (`tugdeck/src/main.tsx`, `tugdeck/src/body/body-main.ts`). Four handles are installed earlier, at module load: `__deckTrace`, `__findTrace`, `__tugIngest`, `__domForensics`. `ready()` can resolve degraded at its boot horizon, before the first DEFAULTS frame. **(verified)**

**[F07] tugbank already gives every reader one source and a change signal.** `TugbankClient::get` (`tugrust/crates/tugbank-core/src/client.rs`) reads an in-memory cache, and `set` refreshes that cache before it returns. `on_domain_changed` registers a callback with no polling; auto-resume uses it (`tugrust/crates/tugcast/src/boot/supervisor.rs`). The deck learns of a change over the DEFAULTS feed and reads it with `useTugbankValue`. `/api/defaults/{domain}/{key}` has no restriction on which domain a loopback caller may write. **(verified)**

**[F08] The Swift host broadcasts tugbank changes and never observes them.** `tugapp/Sources/TugbankClient.swift` opens the database directly and sends a datagram after a write; nothing in the host receives one. Every Swift read is one-shot. The control socket between tugcast and the host (`tugapp/Sources/ControlSocket.swift`, `tugrust/crates/tugcast/src/control.rs`) is a typed NDJSON channel in both directions and already carries `ready`, `dev_mode`, `host_state_request` and others. **(verified)**

**[F09] The test harness is absent from Release.** Every file in `tugapp/Sources/TestHarness/` is wrapped in `#if DEBUG`, and `DEBUG` is defined only in the Debug configuration. It arms on `TUGAPP_TEST_SOCKET`. App-tests run a Debug bundle (`Tug-apptest.app`) on a fresh `apptest-<prefix>-<uuid>` instance per launch. **(verified)**

**[F10] Release ships several host-side doors with no gate.** Help ▸ Capture Frames (Diagnostic) writes 30 composited frames to `/tmp` and evaluates a script in the page (`tugapp/Sources/MenuBarBuilder.swift`, `tugapp/Sources/MainWindow.swift`). The `hostFrames` page message runs the display-link meter. `bodyDelays` is refused at runtime unless `TUGAPP_TEST_SOCKET` is set, an env var read in Release. `TUG_WK_FEATURES` flips WebKit private feature flags on every web view. `dev.tugapp.app/no-auth` makes `ProcessManager.swift` launch tugcast with `--no-auth`, which turns off the session, origin and `api_gate` checks. **(verified)**

**[F11] The Sparkle overrides are used on the Release bundle.** `TUG_SPARKLE_FEED`, `TUG_SPARKLE_LOCAL_ENCLOSURE` and `TUG_SPARKLE_AUTOPILOT` (`tugapp/Sources/UpdateController.swift`) are read in Release with no gate. `just update-rehearse` launches the Release bundle on the cwd-derived release instance under `TUG_SPARKLE_FEED`, and `tests/update/spike-file-enclosure.sh` uses all three. Making them debug-only would break the rehearsal. **(verified)**

**[F12] `--no-auth` is not itself a door into a running instance.** Its only users are the two test harnesses that spawn their own tugcast on a scratch bank (`tugrust/crates/tugcast/tests/common/mod.rs`, `tugdeck/src/lib/ingest/testing/real-tugcast.ts`). The only path from it to a user's instance is the key in [F10]. **(verified)**

**[F13] The auth token is logged in two places.** tugcast logs it at info (`auth.rs`, "Generated auth token"), and Swift logs the whole `auth_url` with `NSLog` (`ProcessManager.swift`). The token is single-use and the first exchange consumes it (`validate_token`), so a process that won the race would break the app's own load. **(verified)**

**[F14] The HTTP tell forwards about ninety deck actions, and product code sends two.** Registered deck actions include `quit-application`, `logout`, `close-card`, `delete-space-confirmed`, `run-card-command` (runs a local slash command in the key card, the same as typing it), the diagnostic or maker actions `eval`, `reload`, `reload-all-modules` and `source-tree`, and every server reply name (`list_sessions_ok`, `claude_auth_result` and the rest), which an outside process can therefore forge to the deck. Over HTTP, product code sends only `changeset_*` (`tugtool` claim and disclaim, `tugrust/crates/tugtool/src/changes.rs`) and `raise` (the launch hand-off, `tugapp/Sources/LaunchHandoffDelegate.swift`). The host's menus reach the deck over the control socket, not HTTP. **(verified; the handlers in the open list of [B07] were not each read)**

**[F15] All eighteen reading verbs of `tugtool deck motion` ride `/api/eval`.** `list`, `cost`, `rest`, `layers`, `pause`, `resume`, `bisect`, `input`, `probe`, `gaps`, `frames`, `demote`, `record`, `chains`, `gesture`, `slide`, `settle`, `walk`. A 403 already maps to exit 2 with a remedy sentence (`tugrust/crates/tugtool/src/commands/deck_motion.rs`). **(verified)**

**[F16] The repository already has the enforcement shapes this needs.** `api_gate` is one layer over the whole router so no route can skip it. `deck_and_tugcast_agree_on_the_control_vocabulary` (`tugrust/crates/tugcast-core/src/control.rs`) compares two lists and keeps an exemption table with a reason per entry. `feed_id_tables_do_not_drift` pins a table length so a scan cannot pass empty. `no_ad_hoc_ledger_opens` scans `production_sources()` (`tugrust/crates/tugcore/src/source_scan.rs`). `scripts/lint-checks.sh` runs per-line lints such as `tugplug-lint`. axum's `Router` has no public way to list its routes. **(verified)**

**[F17] The Settings card and an indicator pattern exist to build on.** Sections are a static `SECTIONS` array in `tugdeck/src/components/tugways/cards/settings-card.tsx`, with ids in `tugdeck/src/lib/settings-sections-pref.ts`. Rows are `TugSettingsGroup`, `TugSettingsRow` and `TugSwitch`; a setting reads with `useTugbankValue` and writes through a `put*` helper in `tugdeck/src/settings-api.ts`. `TugEdgePill` is a one-line pill on the window edge, used by `ConnectionPill` and `UpdatePill`, mounted in `AppGates` in the overlay page so it sits above every card. **(verified)**

**[F18] The DevTools card is registered in every build.** Its menu item is in the Maker menu, hidden outside maker mode, and its command registry entry has no build gate and no default chord. The registry comment says the keymap pane can bind it; the keymap pane's own code was not read. **(partly verified)**

**[F19] `__tugReach` is build-time only.** The Babel plugin that calls `__tugReachRegister` is added only when `TUG_APPTEST_REACH=1` at build (`tugdeck/vite.config.ts`). A shipped deck never carries it. **(verified)**

**[F20] Tug.app has no Web Inspector, URL scheme, AppleScript dictionary, XPC service or launch-argument reader.** `developerExtrasEnabled` stays off and `isInspectable` is never set. **(verified by grep)**

---

## Decisions {#decisions}

**[B01] The switch is a per-instance tugbank domain, `dev.tugapp.diagnostics`, and it is the only source any gate reads.** It holds an `enabled` key and one key per tool. tugcast reads it from the bank's cache on each diagnostic request and subscribes with `on_domain_changed` to act on each change ([F07]). The deck reads it with `useTugbankValue` over the DEFAULTS feed, which is L02. The Swift host is told by tugcast over the control socket with a new typed message, at `ready` and on each change, and reads the bank once at launch for launch-time gates ([F08]). Nothing polls. Per instance, so turning it on in `release-main` opens nothing in a debug instance.

**[B02] The switch is default off and persists across a relaunch.** Launch problems are a main use, so it must be on at boot when the user left it on. The visible on state ([B11]) is what makes persisting it acceptable.

**[B03] Dev and release builds obey the switch the same way.** No strong reason was found for the dev build to differ. Dev mode stops opening eval on its own; a `just app-debug` instance is switched on once in its own Settings.

**[B04] Only the deck can write the diagnostics domain.** `/api/defaults` refuses a write to `dev.tugapp.diagnostics` that does not carry the deck's session cookie. Without this the switch is theatre against exactly the callers it exists for, since today any loopback process can set `diag/eval` ([F02], [F07]).

**[B05] Diagnostic routes live in one sub-router under one gate layer.** `/api/eval`, `/api/pages`, `/api/host/state`, `/api/ink-census` and `/api/changesets` are gated; each needs the master and its own tool's switch. Every other route in [F04] is product and keeps working with the switch off. Gating `/api/host/state` costs `tugtool host instance quit` its host-state reading on a stalled quit with the switch off; it says so.

**[B06] Eval is closed by three locks, each sufficient alone.** The deck's `registerEvalAction` checks the switch at the moment a frame arrives, whatever route it took, and refuses when the page's bank has not loaded. tugcast never forwards an action named `eval` from any ingress; only the gated `/api/eval` handler sends one. `/api/eval` sits under the gate layer of [B05]. This is the answer to [F01].

**[B07] The HTTP tell stays open as a scripting door, limited to a named vocabulary.** It accepts, with the switch off, the innocuous things the app would answer over AppleScript: `quit-application`, `logout`, `close-card`, `close-pane-by-id`, `show-card`, `focus-session-card`, `raise`, `reveal-settings`, the theme verbs, the sidebar toggles, the layout and focus verbs, and `changeset_*`. Everything else is the "Drive the deck" tool and is refused unless the switch is on: `reload`, `reload-all-modules`, `source-tree`, every server reply name, and any name the table does not list. `run-card-command` and `delete-space-confirmed` are behind the switch: the first reaches landing commands such as `/commit`, and the second is the half of deleting a workspace that runs after the confirmation. **When in doubt, a command goes behind the switch.** Any entry in the open list whose handler turns out to do more than its name says moves behind it. The host's menus are unaffected, since they use the control socket ([F14]).

**[B08] Deck diagnostic globals are installed when their switch goes on and removed when it goes off.** One registry owns every install. It reads the bank cache synchronously at the points the globals are installed today, the four module-load handles move behind bank-ready, and a page whose bank arrives late starts with diagnostics off and installs on the change ([F06]). Records that product code depends on keep recording with the switch off: `__domForensics` feeds the fault log and the trace ring's always-recorded kinds stay on. Only their outside handles are gated.

**[B09] When the switch goes off, everything in flight ends.** tugcast drains its pending evals and each waiting caller gets the refusal; a late `eval-response` is dropped. The deck disarms every probe, turns recording off, lifts a motion demote so the user's animations are never left stilled, clears the `sessionStorage` recorder flags and removes the globals.

**[B10] A refused probe says where the switch is.** HTTP 403 with a JSON body, distinct from `api_gate`'s plain-text 403: `status: "refused"`, `reason: "diagnostics-off"` or `"tool-off"`, the tool id, and a message naming the instance and Settings → Diagnostics. `tugtool` prints the message and exits 2. `GET /api/diagnostics` is a product route that reports on/off and the tool list with the switch off. In the deck, `/motion-record` and `show-devtools` refuse with a bulletin naming the section, which is L31.

**[B11] Turning the switch on is an acknowledgement, and the on state stays visible.** Turning it on raises a confirmation in the Settings card before anything is written. Draft text: "While Diagnostics is on, other programs on this Mac can inspect Tug and control it: read what is on screen, run code inside it, and drive it. Turn it off when you are done." While on, a "Diagnostics on" `TugEdgePill` shows beside `ConnectionPill` from launch, and pressing it reveals the section ([F17]).

**[B12] Every tool is a captioned row drawn from one manifest, and a new tool is a new entry.** The manifest gives each tool its id, label, caption, what it exposes and its control kind. All tool rows are disabled while the master is off. With the master on, these are on by default: Run code in Tug, Drive the deck, Deck readings, Page and connection list, Host state, Ledger readings. These are off by default: Motion recording, Still looping animations, Trace ring "record all kinds". These show state only: WebKit feature override, Update feed override, Test harness (debug builds). Capture frames is a button and DevTools is an Open button. "Run code in Tug" is on by default because the confirmation already says code can be run and eighteen `tugtool` verbs are dead without it ([F15]). The connection-hiccup record will be one more entry with a "Show record" button.

**[B13] The gate is enforced so a new probe cannot ship open.** Four guards, modelled on [F16]. A source-scan test fails on any `.route("…")` literal in tugcast missing from a classification table that gives each route a class and a reason; a stale entry fails too, and the count is pinned. The scripting vocabulary of [B07] is checked against the deck's registered actions the same way. A lint in `scripts/lint-checks.sh` fails on an assignment to `window.__*` or `window.tugdeck.*` outside the diagnostics registry, with a short allow-list of product globals, each with a reason. The manifest lives in `tugproto/`, with a drift test against tugcast's tool ids, so a tool cannot be gated without also getting a row. A further scan pins that only the gated handler sends an `eval` frame.

**[B14] The test harness stays debug-only, and gains the switch as a second condition.** It does not ship in Release in this arc, and may never: it synthesizes native input and spawns binaries, which is a larger call than the probes. The harness socket arms only when `TUGAPP_TEST_SOCKET` is set and the switch is on.

**[B15] App-tests and rehearsals seed the switch in their own instance's bank; the gate has no special case.** The app-test harness and the update rehearsal scripts write the switch with the `tugbank` CLI before launch. There is no env var, instance-id prefix or build check in the gate, so nothing a release user's instance can be opened through by a network path. `tests/app-test/scripts/rest-gauge.ts` and `tugdeck/full-lane/many-pages.test.ts` move from `diag/eval` to the new key.

**[B16] Loopback stays the transport boundary, and there is no token.** `api_gate` already keeps web pages out ([F03]). A token on diagnostics alone would protect little while the product API trusts every local caller, `/api/fs/write` included. The switch stops any caller limited to the network path, such as a sandboxed app or another user. It does not stop a process running as the user that edits the settings file or runs the `tugbank` CLI; the pill of [B11] is the defence there.

**[B17] Host-side doors move behind the switch, and Capture Frames becomes a row.** `hostFrames`, `bodyDelays` and `TUG_WK_FEATURES` are honoured only while the switch is on ([F10]). The Help ▸ Capture Frames menu item is removed in favour of its row, under "one door".

**[B18] The Sparkle overrides are gated on the switch, not made debug-only.** They are honoured only while Diagnostics is on, with a row saying an update feed override is in force. Debug-only would break the Release rehearsal ([F11]).

**[B19] These are removed outright, with no compatibility bridge.** The `diag/eval` key and the dev-mode branch in `eval_handler`; `tugtool deck motion enable` and `disable`; the `dev.tugapp.app/no-auth` key ([F10], [F12]); `TUGAPP_TEST_SOCKET` as a runtime gate for `bodyDelays` in Release; `__tugChainDebug`; the Help ▸ Capture Frames menu item; the auth token in tugcast's log and the `auth_url` in Swift's ([F13]); the unconditional install of the deck's diagnostic globals; the stale comments claiming eval is gated twice. Tug has no installed base to protect.

---

## Open Questions {#open-questions}

- **Which entries of the open scripting list survive a read of their handlers.** [B07] names the list from the action names; the handlers were not each read ([F14]). The rule that settles each one is already decided: when in doubt it goes behind the switch.
- **Whether the keymap pane offers Show DevTools for binding in a release build.** The registry comment says so and the pane's code was not read ([F18]). It does not change the design: the action refuses with a bulletin when Diagnostics is off either way.

---

## Non-goals {#non-goals}

- **Shipping the test harness in Release.** Not in this arc, and maybe never ([B14]).
- **A token or any transport beyond loopback.** Rejected for this work ([B16]). That the product API trusts every local process is a separate piece of work, not attempted here.
- **A special case in the gate for app-test instances.** Rejected: an env var or id-prefix exemption is the back door the switch exists to remove ([B15]).
- **Making the Sparkle overrides debug-only.** Considered and reversed, because the rehearsal runs the Release bundle ([B18]).
- **Limiting the `--no-auth` flag.** It is not a door into a running instance once the bank key is gone ([F12]).
- **Hardening the control socket.** It has no chmod and no peer check, inside a per-user `$TMPDIR`. Out of scope here.
- **Gating always-on telemetry.** A record that only writes, such as `report_gaps.db`, the fault log and the dev log mirror, is not a probe and stays as it is.
- **The connection-hiccup record itself.** This work builds its home; the record is the next piece.
- **Auto-demotion or any actuator.** Diagnostics stay readings and hand switches. Nothing here turns the user's motion off on its own.

---

## Exit {#exit}

**An arc**, one, named `diagnostics-settings`. No gate the user holds divides it. Its steps, in the order they are meant to land:

1. **Switch and tugcast gate.** The domain, the gate layer over a diagnostic sub-router, the write guard, the refusal body, `GET /api/diagnostics`; delete `diag/eval` and the dev-mode branch.
2. **Close eval, and give the tell its vocabulary.** The deck handler's own check; tugcast refuses to forward `eval`; the scripting vocabulary table; everything outside it refuses unless "Drive the deck" is on.
3. **Enforcement.** The route test, the vocabulary test, the scan pinning the one `eval` sender, the deck-global lint, the manifest in `tugproto/` with its drift test.
4. **Deck instruments.** The registry; the four module-load handles moved behind bank-ready; install and remove on the switch's edges; the off-edge teardown.
5. **Settings section.** The section, the confirmation, the edge pill, rows from the manifest.
6. **Host.** The control message; gates on `hostFrames`, `bodyDelays`, `TUG_WK_FEATURES` and the Sparkle overrides; Capture Frames as a row; delete the `no-auth` key; stop logging the token.
7. **`tugtool`.** Remove `deck motion enable` and `disable`; print the refusal; `instance quit` says when host state was not captured.
8. **Harness and verdict.** The app-test harness and rehearsal scripts seed the switch; the debug harness arms on it; fix `rest-gauge.ts` and `many-pages.test.ts`; update `tuglaws/animation-doctrine.md` and record the design decision; one app-test verdict run.
