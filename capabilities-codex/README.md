# capabilities-codex/

Recorded captures of what OpenAI's `codex app-server` offers and how it
behaves, one directory per Codex release, for Tug's Codex session engine.
Each `<version>/` holds what `scripts/codex-capture.ts` wrote against that
release:

```
capabilities-codex/
  LATEST                     # text file — the newest captured version, e.g. "0.179.0\n"
  FLOOR                      # text file — the oldest Codex Tug runs against, e.g. "0.166.0\n"
  0.179.0/
    protocol.v2.schema.json  # Codex's own JSON Schema bundle for the protocol
    methods.json             # every method, by direction, read from the schema
    traffic.jsonl            # every line sent and received, per probe, scrubbed
    summary.json             # each probe's verdict and what it saw
```

**Canonical version format:** `X.Y.Z`, as `codex --version` prints it, with no
`v` prefix in the directory name, `LATEST` or `FLOOR`.

## Consumers

- **tugcode's Codex engine tests** replay `traffic.jsonl` of the `LATEST`
  capture, so the engine is held to what Codex actually sent rather than to a
  hand-written shape.
- **tugcast** reads `FLOOR` and `LATEST` at build time. `FLOOR` is the
  version below which a Codex session is refused with the upgrade named;
  `LATEST` is the version the engine was validated against.

## The floor

`FLOOR` is the one file here a person writes. A capture never moves it. Raise
it only when Tug starts depending on something a newer Codex introduced,
because every raise is a forced Codex update for somebody; it must never be
above `LATEST`, which would be a floor nobody captured against. Until an older
release is captured, a floor below `LATEST` is a claim, not a recording.

## How captures get here

```sh
just capture-codex-capabilities
```

It runs real `codex` on the ChatGPT sign-in `tugtool openai` holds, in a
scratch `CODEX_HOME` and a scratch project, so it never reads or writes the
user's `~/.codex`. The access token reaches Codex by environment only and is
scrubbed from everything kept, as are home paths and e-mail addresses. A run
whose every probe is ok rolls `LATEST` to the captured version.

A probe added after a release was captured is recorded without running the
rest again:

```sh
bun scripts/codex-capture.ts --only context-window
```

That runs `initialize` and the probes named, and puts their traffic and their
verdicts in `summary.json` in place of any the capture of the installed Codex
version already had. The schema, every other probe and `LATEST` are left as
they were. A probe that makes no model request needs no sign-in; one that does is
run under the sign-in, as the recipe runs the whole capture:

```sh
tugrust/target/debug/tugtool openai run -- bun scripts/codex-capture.ts --only stream-output
```

The `key-*` probes run on an OpenAI API key instead, read from
`~/.config/tug-openai-capture-key` and billed by the token. A full capture
leaves them out when that file is absent. `key-thread-crossing` moves a thread
between the plan and the key, so it needs the sign-in as well:

```sh
tugrust/target/debug/tugtool openai run -- bun scripts/codex-capture.ts --only key-thread-crossing
```

## Retention

Never delete an old version directory: it keeps what an older Codex did
reproducible, which is what a floor below `LATEST` would be checked against.
