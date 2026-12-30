<!-- tug-brief: 894f862c -->
# Every build shows its progress

**Purpose:** A Bash block that compiles code should say how far it has got and what broke, whatever the build tool. Today only cargo, `tsc` and vite do.

---

## Purpose {#purpose}

The user, looking at a Slim build that ran 24 seconds with nothing on its block: "Compiling code in any/all projects should be given a report interface. We do this for cargo, eh? Why not for code in Slim? Is it a `make` deficiency we don't have covered?"

Slim's build is a shell script that calls `clang` directly, and it now reports for itself. This brief is the other half: the build tools Tug can read without the project doing anything.

---

## Evidence {#evidence}

The outputs below were captured on 2026-12-30 from small projects built through a pipe, on macOS 27 with Swift Build as SwiftPM's default engine.

**[F01] The built-in table holds three build tools** — `cargo build`, `cargo check`, `cargo clippy`, the `tsc` heads and the `vite build` heads (`built_in()` in `tugrust/crates/tugtool/src/runners.rs`). There is no row for `swift build`, `xcodebuild`, `make`, `ninja` or `cmake --build`. **(verified)**

**[F02] `swift build` is the largest silent command on record** — 273 recorded calls of 20 seconds or more include it, about 4 h 36 m in all, 261 of them in one project. Calls led by `make`, `xcodebuild`, `ninja` or `cmake` number 14 together. Read from a copy of `report_gaps.db`. A call that includes `swift build` may also have done other work, so the time is an upper bound. **(verified)**

**[F03] `swift build` prints a count whose total grows** — piped, the default engine prints this on stdout:

```text
Building for debugging...
[23 / 38]
[28 / 43] L
[40 / 46] L
[44 / 46] s-product
Build complete! (2.13 sec)
```

The name is a module or product, and is often missing. A failed build prints `path:line:col: error: message` on stderr, with colour codes even through a pipe, and prints the same error more than once, then `error: Build failed`. The deprecated `--build-system native` prints `[5/9] Compiling L a.swift`, also with a growing total. **(verified)**

**[F04] ninja prints a fixed count, all on stdout** — `[1/5] Building C object …/f1.c.o`, and on a failure `FAILED: [code=1] <output>`, the command, then the compiler's own error lines. `cmake --build` over ninja prints the same count. **(verified)**

**[F05] `cmake --build` over makefiles prints a percentage** — `[ 20%] Building C object …/main.c.o`, with no count. **(verified)**

**[F06] Plain `make` prints only the commands it runs** — `cc -c -o f1.o f1.c`. A failure ends `make: *** [f3.o] Error 1`. `make -n` could count the commands ahead of a run, but under cmake it printed 12 lines for a five-step build. **(verified)**

**[F07] `xcodebuild` prints an unnumbered line per action** — `SwiftCompile normal arm64 Compiling\ a.swift <path> (in target 'L' from project 's')`, `CompileC`, `Ld`, among many bookkeeping actions. A compile can also appear on further `SwiftCompile` lines that lack the `Compiling\ ` word. `CompileC` is `CompileC <object> <path> normal arm64 c …`, and in a release build one `SwiftCompile` line names every file of the module, once for each architecture. **(verified)**

**[F08] The line reader cannot take a runner's own count** — `LineRead` carries an item, a total and a closing tally. `take_read` adds one to `done` per item, and keeps the first total it is given (`tugrust/crates/tugtool/src/test_run.rs`). A `[28 / 43]` line needs `done` set to 28 and the total moved to 43. **(verified)**

**[F09] A new row alone would refuse real builds** — `simple_commands` in `tugrust/crates/tugtool/src/commands/hook.rs` cannot read a line holding `$(…)`, and a known runner on such a line is refused. 62 of the 273 calls in [F02] hold a `$(…)`, commonly as `swift build $(Scripts/build-config.sh optimized args) --product liven 2>&1 | tail -3`. **(verified)**

**[F10] A runner piped into `grep` or `head` is refused too** — 144 of the 273 lines hold a `swift build` with a `| grep` somewhere after it. Some of those pipes belong to another command on the line. **(verified as a text match)**

**[F11] The table matches a command's leading words** — past environment assignments, and past `tugtool file probe … --`, which `probe_inner` looks through. `time swift build`, `env X=1 swift build` and `burse_run --wait -- swift build` are not matched. **(verified)**

**[F12] A known runner is also refused in the background** — `background_refusal` applies to every row. `make` is a general command runner, so `make serve` in the background is ordinary use. **(verified in the code)**

---

## Decisions {#decisions}

**[B01] One reader serves every build tool that numbers its steps.** A `counted` reading takes `[n/m]` and `[n / m]`, sets `done` and the total from the latest line, and uses the rest of the line as the text. `swift build`, `ninja` and `cmake --build` share it. The total is allowed to grow, because holding the first one would show 46 of 38. This needs a new field on `LineRead` ([F08]).

**[B02] A tool with no count draws an open figure.** `make`, `xcodebuild` and `cmake --build` over makefiles count what has been compiled and show no total. A total guessed from `make -n` is wrong under cmake ([F06]) and runs parts of the makefile twice. A percentage is not a number of files, so it is never shown as one.

**[B03] A compiler error is the red, once.** Every build kind reads `path:line:col: error: message` after stripping colour codes, from both streams, and keeps one red per location. A tool's own failure line (`error: Build failed`, `FAILED:`, `make: ***`) is the red only when no compiler error was read. This is what makes a failed build worth more than a red dot, and it covers clang and swiftc alike.

**[B04] The hook reads past a `$(…)` in a runner's arguments, before any new row lands.** A substitution is read as one opaque word when its parentheses balance and it is not at a command position. The runner around it is wrapped and the substitution is left as typed. A runner inside a substitution, a backtick or a here-document is treated as it is today. Without this the change would refuse builds that work now ([F09]). It also frees every existing runner from the same refusal.

**[B05] `swift build` piped into `grep` is refused, as cargo is.** The rule and its reason are settled: a filter in front of a build hides the error it did not guess. The refusal names the `tail -3` form. This will be met often at first ([F10]), and that is the correction working.

**[B06] `make` is wrapped but never refused.** Its row is marked as a general command: wrapped when it is typed in the foreground on a readable line, and left alone in the background, behind a here-document or in front of a `grep` ([F12]). A project's declared `make check` row still wins, being longer.

A line that runs `make`, `ninja`, `cmake --build` or `xcodebuild` is never approved for being a runner's, because each takes the names of targets and a target such as `install` can run anything. It keeps whatever decision the engine would have made. `ninja`, `cmake --build` and `xcodebuild` are refused in the background and in front of a `grep` as the other builds are.

**[B07] Commands that run another command are looked through.** `time`, `/usr/bin/time`, `env`, `nice` and `caffeinate` are built in, and a project declares its own as `[[tugtool.report.wrapper]]` with a `match`, whose command starts after its `--`. `burse_run` is declared that way, never built in, because it is not a tool other people have. `tugtool file probe` becomes a row of the same kind rather than a special case.

**[B08] Each build records under a suite of its own**, as cargo's do, so a build never stands as the last run of a project's tests.

**[B09] Every reader is tested against captured output**, green and red, kept in `tugrust/crates/tugtool/tests/fixtures/runner-output/` beside the others.

---

## Open Questions {#open-questions}

- **Answered: a growing total does make the track step backwards.** In a large Swift build of 90 counted lines the total went from 169 to 296 while the count went from 89 to 102, so the fraction fell from 53% to 34% and took until step 163 to recover. The track keeps its furthest point and the words keep the true numbers. tugcast holds the furthest point where it already keeps a count from falling, and sends it with the report.
- **`swift build --show-bin-path` is not a build.** It answers with a path, usually inside a `$(…)`, where a build is refused. A row names the arguments that make its command a question, and such a command is left as typed.
- **A build that failed with no compiler error shows the most specific line the tool printed**, such as `ld: symbol(s) not found` or a missing product, before its bare `Build failed`. It becomes the red only when the command exits with a failure.
- **The spaces in SwiftPM’s `[23 / 38]` are thin spaces**, U+2009, so the reader matches any space there.

---

## Non-goals {#non-goals}

- **`go build`.** It has no recorded gap and Go is not installed here, so there is no output to write a reader against.
- **Reading a script that calls a compiler and prints nothing.** There is nothing to read. Such a script reports for itself with `tugtool report count`, as Slim's `scripts/build.sh` now does, and `tugtool report gaps` finds the next one.
- **Reporting from Slim's `just ci`.** It runs 20 checks at once and wants its own row in its own project.
- **Changing what a build prints.** Output passes through byte for byte, and no flag is added to make a tool more talkative.

---

## Exit {#exit}

**An arc**, `build-runners`. Its steps, in the order they must land:

1. The hook reads past `$(…)` in a runner's arguments ([B04]).
2. The hook looks through commands that run another command, built in and declared ([B07]).
3. The counted reading and the shared compiler-error reading, with `swift build` as the first tool on them ([B01], [B03], [B05]).
4. `ninja` and `cmake --build`.
5. `xcodebuild` and `make`, open figures, with `make` never refused ([B02], [B06]).
6. The prompt text and documents that name the known runners.
