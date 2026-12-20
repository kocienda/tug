<!-- tug-brief: 12077cad -->
# Slim and slak tested in the lab, on three systems at once

**Purpose:** Slim's and slak's tests and readings run on this Mac, on macOS 27 alone, and the readings take the user's pointer and keyboard while they run. Every slim and slak test is to run in the Tart lab instead, on macOS 15, 26 and 27, two guests at a time, with the results reported back to the Session card that asked for them.

---

## Purpose {#purpose}

The user, after the parity audit: "doing macOS 27 only is insufficient", and then: "maybe we should even run the macOS 27/Golden Gate tests, which, of course, are running on this machine up until now. They should run in a lab too. Can we run all 3 labs at the same time and have the results piped back through to a test runner in a session card?" Asked whether three guests can run at once, the answer was two (see [F01]), and the user settled on "2 slots and 3 systems", with the instruction that "all future slim and slak related tests need to take place in the labs."

`briefs/slak-parity-search-brief.md` is left as it is. Its [B02] and the first step of its Exit asked for a lab recipe for readings, and this brief is where that recipe is built, for every slim and slak test.

---

## Evidence {#evidence}

**[F01] A host runs two macOS guests at once, and refuses a third.** Three throwaway clones of `base-sequoia`, `base-tahoe` and `base-golden-gate` were booted together on 2026-12-20: the first two ran, and the third failed with "The number of VMs exceeds the system limit (other running VMs: run-probe3-sequoia, run-probe3-tahoe)". The limit is the Virtualization framework's cap of two macOS guests per host, which Tart only reports. The host has 128 GB and 16 cores, so memory and cores are not the bound. The clones were deleted afterwards. **(verified, by running it)**

**[F02] The lab's three bases are the three systems.** `just lab-ls` lists `base-sequoia`, `base-tahoe` and `base-golden-gate`, and `scripts/lab/matrix.json` records them as 15.7.7, 26.6.2 and 27.0. The lab disk is `/Volumes/Lab-A`, with 1.4 TB free. The app's minimum is 15.0 (`LSMinimumSystemVersion` in `tugapp/Info.plist`), and `tugslim/scripts/build.sh` builds slim for that minimum, so binaries built on this host are meant to run in every guest. **(verified; that they run on 15 and 26 is not yet shown)**

**[F03] `lab-app-test` is the pattern, and parts of it collide with a second run.** `scripts/lab/lab-app-test` stages one folder (the tree and the bundle as archives, the guest script, the host's `bun` and `just`), clones a fresh run from a base, boots it headless with that folder shared read-only, runs `scripts/lab/guest-app-test` over `tart exec`, and deletes the clone; `--fetch` copies a file back. It reports its phases to the calling block through `tugrust/scripts/report-phase.sh`. Its clone is named `run-apptest-<base>`, so two runs on one base would take the same name, and nothing in it limits how many guests run at once. `scripts/lab/guest-app-test` grants `kTCCServiceAccessibility` and `kTCCServicePostEvent` in the guest (its bases boot with SIP off), which is the permission `tugslim-drive` checks for with `CGPreflightPostEventAccess`. **(verified, the scripts)**

**[F04] A lab run costs about a minute and a half; the slim suite on the host costs 18 s.** `tugtool report gaps` records `scripts/lab/lab-app-test golden-gate` at a median of 87 s over 8 calls, and `just lab-app-test` at 84 s over 3. `tugtool test last --suite slim` records the last host run at 124 tests in 18 s. A matrix of three systems in two slots is therefore about two lab runs long. I estimate three minutes for the suite; it has not been measured. **(verified, the records; the matrix's length is an estimate)**

**[F05] Slim and slak run on the host in five places.** `just test-slim` (in `just test-fast`, `just ci` and `just ci-full`), the `slim` arc surface in `.tugtool/config.toml` (which runs `just test-slim` and the token check), `just slim-reading` (`tugslim/scripts/reading.sh`, which drives each window with `tugslim-drive` and takes the pointer and keyboard), `just slim-oracle` (Playwright's WebKit against slim's drawing), and the report-runner row for `just test-slim`. **(verified, `Justfile` and `.tugtool/config.toml`)**

**[F06] Slim's Metal cases skip when there is no Metal device.** `tugslim/tests/test_pipelines.m` and `tugslim/tests/test_fidelity.m` skip each case when `MTLCreateSystemDefaultDevice()` returns nil. A guest with no Metal device would pass those suites having drawn nothing. Whether the lab's guests have a Metal device has not been checked. **(verified, the code; the guests not checked)**

**[F07] The machine-wide gate is a mutex.** `tugtool host gate run` holds one named gate on a localhost port, exclusively; it has no count. Two slots are two gates. **(verified, `tugtool host gate --help`)**

---

## Decisions {#decisions}

**[B01] Every slim and slak test runs in the lab, on macOS 15, 26 and 27.** That covers the slim suite (`tugslim-tests`, slak's tests among them), every driven reading, and the oracle. macOS 27 runs in `base-golden-gate` like the other two, never on this Mac: a guest is a clean machine with nobody's settings, and it takes nobody's pointer. Building stays on the host: `just slim-build` is a build, not a test, and its binaries are what every guest runs [F02].

**[B02] The lab has two slots, and every guest takes one.** Two named gates, `lab-vm-1` and `lab-vm-2`, held through `tugtool host gate`, are the two slots [F01] [F07]. A run takes whichever is free and waits, reporting the wait on its block (`tugtool report wait`), when neither is. `lab-app-test` and `lab-update-rehearsal` take a slot too, so a slim run and an app-test lab run never meet the system's refusal. Clone names carry the run's own id (`run-slim-<os>-<id>`), so two runs never share one, and a run deletes its clone however it ends; clones a dead run left behind are deleted by the next run, by that prefix.

**[B03] One matrix recipe runs the three systems in the two slots.** Sequoia and Tahoe start together, and Golden Gate takes the first slot that frees. The recipe builds once, stages one folder for every guest, and fetches what each guest wrote back to `tugslim/build/lab/<os>/`. A guest that runs past its budget is stopped and its system is red, with the reason.

**[B04] The results come back to the Session card that ran the recipe, per system.** The block plans every cell before the first guest boots: one per system for the suite, one per system and reading for readings. Each cell moves as its guest finishes it, so the two running guests fill the panel side by side. Each system's suite is recorded in the test ledger as a suite of its own (`slim@sequoia`, `slim@tahoe`, `slim@golden-gate`), so `tugtool test last --failures` names which test went red on which system. The run ends on one verdict line naming every red system, so `tail -3` reads it.

**[B05] The existing recipes become the lab's, under the same names.** `just test-slim` runs the suite matrix, and the `slim` arc surface and `just ci-full` run it in the lab. `just slim-reading <Rn…>` runs those readings on all three systems; `--os <key>` narrows it to one. `just slim-oracle` runs in the guests as well. With the lab disk absent, each recipe is red and says so: there is no fallback to the host, which would be the host run this brief retires.

**[B09] `just ci` does not get slower.** The user: "Do not slow down `just ci`." A lab matrix is about three minutes where the host suite was 18 s [F04], so `just test-slim` leaves `just test-fast`, and with it `just ci`; it is not replaced there by a host run, which [B01] retires. Slim is checked in the lab by the `slim` arc surface on every arc that touches `tugslim/`, by `just ci-full` nightly and before a release, and by hand with `just test-slim`. The token check stays where it is (`just lint-audit`, in `just ci`), since it is a check of the theme files and runs no slim code. `just ci-full` now needs the lab disk mounted.

**[B06] A case that skips in a guest is not a pass.** The matrix reports skips per system, and a case that skips on all three systems is red, since in the lab it would otherwise test nothing [F06]. The first lab run of the suite says whether the guests have a Metal device.

**[B07] The rule is written where a session will read it.** `CLAUDE.md` (its `tugslim/` row and its Testing section) says that slim and slak are tested only in the lab, by these recipes, and never by running `tugslim-tests`, `tugslim/scripts/reading.sh` or `tugslim-drive` on the host. `tugslim/READING.md` says how to take a reading in the lab. `.tugtool/config.toml`'s report-runner rows name the new recipes. These are written by the arc in the same step as the recipes they name, never before, so no session is told to use a recipe that does not exist yet.

**[B08] A reading by hand stays on the host.** `reading.sh --by-hand` waits for a person to make the gesture at this Mac's screen. It has no lab form and is no automated test, so [B01] does not reach it.

---

## Open Questions {#open-questions}

- **What the suite's Metal cases do if a guest has no Metal device.** [B06] makes them red rather than skipped. If no guest has a device, those two files cannot pass in the lab at all, and the user decides between keeping those two files alone on the host and giving them up. The first lab run answers whether this question has to be asked.

---

## Non-goals {#non-goals}

- **A third slot.** The system refuses it [F01]; nothing here works around the limit.
- **App-tests in the matrix.** `lab-app-test` keeps its own recipe; it only learns to take a slot [B02].
- **Gestures by hand in a guest.** [B08].
- **Changing `briefs/slak-parity-search-brief.md`.** It is left as it is, at the user's word; its lab step is this brief's work.

---

## Exit {#exit}

**An arc**, `slim-lab`, which lands before `slak-parity-search`, since that arc's tests run in the lab. Steps, in order:

1. The two slots: the gates, unique clone names, and the sweep of left-behind clones, with `lab-app-test` and `lab-update-rehearsal` taking a slot [B02].
2. The guest script for slim: run `tugslim-tests` and the readings in a guest, granted what the driver needs [F03].
3. The matrix recipe and its reporting: cells planned up front, one suite per system in the ledger, the verdict line [B03] [B04].
4. `just test-slim` moved onto the matrix and out of `just test-fast`, proved on all three systems, with skips reported and the Metal answer written down [B05] [B06] [B09].
5. `just slim-reading` and `just slim-oracle` moved onto the matrix, with R8 taken first to show a headless guest serves a reading that needs a key window [B05].
6. The rule written into `CLAUDE.md`, `tugslim/READING.md` and `.tugtool/config.toml` [B07].
