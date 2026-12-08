<!-- tug-brief: 956667a8 -->
# The subject door

**Purpose:** Liven needs a formal, versioned door into a debug Tug through which it can stage and drive a shoot, in place of the test harness internals that `vids` imports today.

---

## Purpose {#purpose}

`vids` drives Tug by importing `tests/app-test/_harness` through a symlink and running its drivers under `just app-test`. Nothing about that is an API: the verbs are the test suite's, they change with it, and `vids` is forbidden to add what it finds missing. The direction brief, `briefs/filming-direction-brief.md`, decides that Liven drives Tug through the subject protocol ([B07] there). This brief is Tug's half: the door that speaks it.

---

## Evidence {#evidence}

**[F01] Every core verb of the protocol already has a harness verb.** The dispatch table is `tugapp/Sources/TestHarness/TestHarnessConnection.swift:326-490`:

| Protocol verb | Harness verb today |
|---|---|
| `hello` | `version` |
| `window.get` | `windowState` |
| `window.setContentSize` | `setWindowContentSize` |
| `locate` | `getElementScreenBounds` |
| `act` | `nativeKey`, `nativeType`, `nativeClick`, `nativeDrag`, `performMenuItem` |
| `wait` | `waitForCondition` |
| `quit` | `quitGracefully` |

**(verified)**

**[F02] The framing is already the protocol's.** One JSON object a line, `{id, method, …}` in and `{id, ok, value|error}` out (`TestHarnessConnection.swift:301-320`, `tests/app-test/_harness/rpc.ts:218`). `tuglaws/app-test-harness.md:346` calls it length-prefixed, which is wrong. **(verified)**

**[F03] Staging knowledge lives in TypeScript, outside the app.** `launchForMode` (`tests/app-test/site-clips/_site-clips.ts:112-173`) builds a scratch tugbank, writes `dev.tugapp.deck.layout` with the theme and deck, and launches with `visible`, `persistInTestMode`, `restoreInTestMode` and `clipMode`. The launch itself is `launchTugApp` (`tests/app-test/_harness/index.ts:3371-3400`), which builds an environment of `TUGAPP_TEST_SOCKET`, `TUG_INSTANCE_ID`, `TUGAPP_NATIVE_EVENT_MODE` and others, and per-launch database variables (`index.ts:3050-3078`). **(verified)**

**[F04] Instance safety keys on the `apptest-` prefix.** `TUG_INSTANCE_ID` is honoured only beside `TUGAPP_TEST_SOCKET` (`tugapp/Sources/InstanceConfig.swift:69-76`), the prefix constant is `apptestIDPrefix = "apptest-"` (`:195`), and the sweep, prune and janitor reclaim only `apptest-*` directories. An orphaned app-test instance removes its own sockets and data directory when it quits (`TestHarnessBridge.reclaimOwnAppTestInstance`). **(verified)**

**[F05] Driver use of harness verbs, counted across `vids`' drivers:** `evalJS` and `waitForCondition` through `app.body(card)` 118, `nativeKey` 45, `elementRect` 39, `dispatchControlAction` 36, `setWindowContentSize` 35, `driveSession` 26, `setPageZoom` 22, `spawnSessionNew` 20, `ingestSessionMetadata` 20, `seedLedger` 15, `nativeType` 14, `performMenuItem` 13. **(verified)**

**[F06] Background driving needs no grant.** In pid mode keys go by `postToPid` and mouse events are rebuilt as `NSEvent`s (`tugapp/Sources/TestHarness/NativeEventHandlers.swift:352`, `:407-440`), and `MainWindow.keepRenderingWhenCovered` keeps the window painting. **(verified)**

---

## Decisions {#decisions}

**[B01] The subject door is the harness socket, answering a second vocabulary.** The same listener, the same socket-path contract, the same `#if DEBUG`. A client that opens with `hello` is a protocol client and is answered in the subject protocol; the test suite's verbs are untouched. A second listener would double the security surface for nothing.

**[B02] The protocol vocabulary has its own version, separate from the test surface's.** `hello` answers `protocol: 1`. The test surface's `3.3.0` keeps moving with the tests, and a protocol verb's shape changes only with the protocol number. This is the whole point of the door: Liven and `vids` stop breaking when a test helper changes.

**[B03] Tug's own verbs are named `tug.<verb>` and listed in `hello`.** They are the staging verbs drivers use ([F05]): `tug.evalJS` and `tug.waitForCondition`, each taking a card; `tug.dispatchControlAction`; `tug.setPageZoom`; `tug.spawnSessionNew`; `tug.ingestSessionMetadata`; `tug.driveSession`; `tug.seedLedger`; `tug.seedDeckState`; `tug.seedSessionState`. Each is the existing harness verb under a stable name.

**[B04] `locate` accepts a CSS selector and an optional card.** An anchor for Tug is `css:<selector>`, or `card:<id> css:<selector>` for a card's body. It answers in window points, top-left origin, title bar included, so a rect and a recorded frame share one space.

**[B05] Tug declares `background` and `clip`.** A shoot launch runs in pid mode with clip mode on, as site-clip launches do today ([F06]).

**[B06] Launch is a documented contract, not a library.** A shoot client launches the app-test bundle through LaunchServices with a stated set of environment variables: the socket path, an instance id, and the shoot switches. The contract is written down in a tuglaw so that Liven can launch Tug without importing anything of Tug's.

**[B07] A shoot instance is an app-test instance.** It uses the app-test bundle (`dev.tugapp.app.apptest`) and an id of the form `apptest-shoot-<uuid>`, so every existing guard, sweep and self-reclaim covers it with no new prefix to register ([F04]). The sketch proposed a separate bundle id; that would buy nothing and cost a second signing identity to keep stable.

**[B08] Deck seeding moves behind a verb or a documented file.** What `launchForMode` does by writing a scratch tugbank before launch ([F03]) must be reachable by a client that is not TypeScript. Whether that is a `tug.seedDeck` verb called before the deck mounts or a documented pre-launch file is the arc's to settle from the code; the requirement is that Liven can stage a themed deck of named cards with no Tug source.

**[B09] The door carries no capture verb.** Liven records ([B02] of the direction brief). `captureBurst` stays a test verb until the retire brief removes its video use.

---

## Open Questions {#open-questions}

- **Can the deck be seeded after launch?** [B08]. If the layout must be in the tugbank before the first paint, seeding is a launch-contract file; if a verb can swap it, it is a verb. Reading the restore path settles it.

---

## Non-goals {#non-goals}

- **Anything in a release build.** [B03] of the direction brief.
- **A second listener or a second socket.** [B01].
- **Changing a test verb.** The test surface is left exactly as it is.
- **Removing `captureBurst`, `_site-clips.ts` or the video tests.** That is `briefs/video-drivers-retire-brief.md`, after `vids` has moved.

---

## Exit {#exit}

**An arc.** Its first steps, roughly in order:

- Add `hello` and the core verbs to the connection as names over the existing handlers ([F01]), with the protocol number.
- Add the `tug.` verbs ([B03]) and `locate`'s anchor form ([B04]).
- Settle and build deck seeding ([B08]).
- Write the tuglaw: the launch contract ([B06]), the verb table, the instance rule ([B07]), and correct the framing sentence in `tuglaws/app-test-harness.md` ([F02]).
- Prove it with a client that is not the test harness: a short script that launches, says `hello`, sizes the window, locates an anchor, acts, and quits.
