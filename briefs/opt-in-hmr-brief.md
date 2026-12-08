<!-- tug-brief: 2f814463 -->
# Opt-in HMR for the debug app

**Purpose:** The debug app always runs its frontend through Vite's hot module reload, which makes it brittle and no longer earns its keep. HMR becomes a setting that is off by default, with a Maker menu command to reload all modules on demand.

---

## Purpose {#purpose}

The user's report: "The HMR scheme makes the app brittle. Over time the importance of this feature has gone way, way down." The ask is a setting to turn HMR on or off, off by default, and, when it is off, a Maker menu command that reloads all modules on demand.

---

## Evidence {#evidence}

**[F01] A debug build always serves through Vite.** `makerModeEnabled` in `tugapp/Sources/AppDelegate.swift` is derived from the build profile alone ("There is no setting"), and `devServingEnabled` is `makerModeEnabled && !isAppTestHarness`. When it is true the app spawns Vite (`ProcessManager.spawnViteServer`), loads the interface from the Vite port, and sends tugcast `dev_mode` enabled. **(verified)**

**[F02] The non-Vite path is already exercised by debug builds.** The app-test harness sets `TUGAPP_APP_TEST=1`, which forces `devServingEnabled` false: the same debug bundle then loads from tugcast, which serves the built dist through `with_dist` in `tugrust/crates/tugcast/src/server.rs`. Release builds take the same path. **(verified)**

**[F03] HMR carries a dev-only code path of real size.** `import.meta.hot` appears at 33 sites in 11 files under `tugdeck/src` (among them `hmr-bridge.ts`, `lib/scoped-reload.ts`, `lib/hmr-landed.ts`, `dev-error-overlay.ts`, and the four page entries), `tugdeck/vite.config.ts` carries the matching plugins (`scopedReloadPlugin`, `palette-hot-reload`, `control-token-hot-reload`), and about 90 commits in the history mention HMR, hot reload, Fast Refresh or scoped reload. **(verified)**

**[F04] Themes take a different path under Vite.** `tugdeck/src/theme-links.ts` is "Production only: the dev server serves the active theme as one HMR'd virtual module and has no per-theme assets." Under Vite a theme switch is delivered as an HMR update preceded by `tug:theme-changed`, and `theme-provider.tsx` posts to the dev-only `/__themes/activate` middleware. So Vite with its HMR socket off would break theme switching, while the built dist switches themes by the shipped link flip. **(verified)**

**[F05] Maker ▸ Reload reloads the shell page.** The `maker.reload` item (⇧⌘R, `tugapp/Sources/MenuBarBuilder.swift`) sends the `reload` control, whose action in `tugdeck/src/action-dispatch.ts` runs `deckManager.prepareForReload()` then `location.reload()`. A body can already be saved and loaded afresh on its own (`reloadForEdit` and `loadAfresh` in `tugapp/Sources/BodyViewController.swift`). Whether a shell reload also reloads every body, the overlay and the spare was not traced.

**[F06] A production build takes about 7 seconds.** `vite build` into a scratch directory on this machine: 6.97 s wall, 137 files, 12.0 MB. **(verified, one run)**

**[F07] tugcast serves the dist from the app bundle, not the checkout.** `tugcast::resources::source_tree()` reads `TUGCAST_RESOURCE_ROOT`, which `ProcessManager.swift` sets to the bundle's resource path for debug and release alike. A `vite build` into `tugdeck/dist` in the checkout therefore changes nothing a running debug app serves. **(verified)**

**[F08] Some maker features exist only as Vite dev middleware.** The Theme Editor's `/__theme-editor/apply` and `/__theme-editor/derive`, and `/__themes/activate`, are `configureServer` middleware in `tugdeck/vite.config.ts` with no tugcast route. The capabilities snapshot is a build-time plugin and is in the dist; only its live re-read on change is dev-only. **(verified)**

---

## Decisions {#decisions}

**[B01] HMR is a setting, off by default.** A "Hot Module Reload" setting, saved in tugbank, separates dev serving from maker mode: maker mode still gates the Maker menu and the dev overlay, and dev serving becomes maker mode and the setting and not the app-test harness. Off is the default because the feature's value has dropped below its upkeep ([F03]).

**[B02] With HMR off, the debug app runs the built bundle, with no Vite process.** It serves the dist from tugcast, the path release and the app-test harness already run ([F02]). This was chosen over keeping Vite with its HMR socket off, which would break theme switching ([F04]) and still load every page as hundreds of separate modules. The debug app then runs the code users get.

**[B03] With HMR off, the dist served is the checkout's `tugdeck/dist`.** A rebuild has to reach the running app, and the bundle's copy is not the place to write one ([F07]). The app-test harness keeps serving the bundle's dist, so a test run is unaffected by a rebuild in the checkout.

**[B04] Maker ▸ Reload All Modules replaces Maker ▸ Reload, on ⇧⌘R.** With HMR off it builds the frontend, then saves every card and reloads every page: the shell, the overlay, each body and the spare. At about 7 seconds ([F06]) a one-shot build is acceptable, so no background watch build is kept. With HMR on, the command reloads every page without a build, since Vite serves the sources.

**[B05] A failed build changes nothing on screen.** The pages that are up stay up, and the build's error is shown to the maker.

**[B06] With HMR on, the Vite path is unchanged.** Nothing under it is removed or rewritten here; it goes dormant by default.

**[B07] The setting takes effect at the next launch.** Switching live means moving a running deck between the Vite origin and the tugcast origin, which is the kind of fragility this work removes.

**[B08] Features served only by Vite middleware need HMR on.** The Theme Editor's apply and derive ([F08]) are not ported to tugcast here. With HMR off they are unavailable, and the surface that offers them says so rather than failing.

---

## Open Questions {#open-questions}

- **A stale dist at launch.** With HMR off, a checkout whose sources are newer than `tugdeck/dist`, or that has no dist at all, would launch on old code or on nothing. Building at launch costs about 7 seconds every time it fires ([F06]); serving the stale dist and marking it is cheaper and can mislead. The user has not said which.
- **Where the setting is shown.** A checkmarked Maker menu item, a row in the settings card, or both.

---

## Non-goals {#non-goals}

- **Removing the HMR code.** The bridge, the scoped reload and the dev theme module stay while the setting can turn them on. Deleting them is a later arc, once HMR has sat unused.
- **Vite with HMR switched off.** Rejected in [B02].
- **A background watch build.** Rejected in [B04]; revisit only if the build grows well past its measured time.
- **Porting the Theme Editor's endpoints to tugcast.** Out of scope per [B08].
- **Changing release builds or the app-test harness.** Both already serve the dist and are untouched.

---

## Exit {#exit}

**An arc.** Its first steps, roughly in order:

1. The setting and the launch branch: read it at launch, and gate Vite spawning, the interface URL and the `dev_mode` verb on it ([B01], [B02], [B07]).
2. Serving the checkout's dist when maker mode is on and HMR is off ([B03]).
3. Reload All Modules: the build, the all-pages save and reload, and the failed-build report ([B04], [B05]); trace first what a shell reload already does to the other pages ([F05]).
4. The unavailable state for the Vite-only features ([B08]), and the answer to the stale-dist question.
