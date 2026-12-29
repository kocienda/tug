/**
 * A host↔page message is declared in the host vocabulary or it does not
 * exist.
 *
 * Before the vocabulary, every page module reached
 * `window.webkit.messageHandlers.<name>` with its own cast, and the host
 * parsed each body by hand out of `[String: Any]` in one long switch. This
 * scan holds the line on both sides: a page reaches the host only through
 * `host/channel.ts`, and the host reads a message's body only in
 * `HostChannel.swift`, the one dispatcher that decodes it. The way back is
 * held the same way: only `host/` defines a `__tugBridge` member, no page
 * installs a `__tug…Callback` global, and the host evaluates script in a
 * page only in `HostChannel.swift` — or to read the page, under the marker
 * `// host-channel: diagnostic read` in the three lines above the call.
 * And every host message is typed on the host's side: no host source names
 * `[String: Any]`, so nothing can read a field the decode did not check —
 * except the files that carry tugcast's control channel, whose JSON is not
 * a host message, each named below with what its JSON is.
 *
 * The DEBUG spike (`body/spike-page.ts`, `TestHarness/SpikeBodyHandlers.swift`)
 * and the harness (`TestHarness/`) are exempt by name: they read pages and
 * run experiments with their own handlers, and carry no message of the
 * product. So is the GPU canary (`GpuCanary.swift`), which loads a page of
 * its own in a web view of its own to judge whether the Mac can draw, and
 * reads the one pixel that page posts back: no deck page, no host message.
 *
 * @covers tugdeck/src/host/channel.ts
 * @covers tugapp/Sources/HostChannel.swift
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const TUGDECK_SRC = join(import.meta.dir, "..", "..");
const CHECKOUT = join(TUGDECK_SRC, "..", "..");
const TUGAPP_SOURCES = join(CHECKOUT, "tugapp", "Sources");

/** Every file under `root` whose name matches `ext`, skipping `skip` directories. */
function files(root: string, ext: RegExp, skip: readonly string[]): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skip.includes(entry.name)) walk(path);
      } else if (ext.test(entry.name)) {
        out.push({ path, text: readFileSync(path, "utf8") });
      }
    }
  };
  walk(root);
  return out;
}

/** Page sources: no tests, which fake the host to observe it. */
const PAGE = files(TUGDECK_SRC, /\.tsx?$/, ["node_modules", "__tests__"]);
/** Host sources: the harness evaluates and reads pages, and is exempt. */
const HOST = files(TUGAPP_SOURCES, /\.swift$/, ["TestHarness"]);

/** Where `pattern` matches a code line (not a comment), as checkout-relative `file:line`. */
function hits(sources: Array<{ path: string; text: string }>, pattern: RegExp, allowed: readonly string[]): string[] {
  const found: string[] = [];
  for (const { path, text } of sources) {
    const rel = relative(CHECKOUT, path);
    if (allowed.includes(rel)) continue;
    text.split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      if (pattern.test(line)) found.push(`${rel}:${i + 1}`);
    });
  }
  return found;
}

/** The comment that marks a host-evaluated script as a read of the page, not a message. */
const DIAGNOSTIC_MARKER = "// host-channel: diagnostic read";

/**
 * Where the host evaluates script in a page, as `file:line`, other than in
 * `allowed` files or within three lines under the diagnostic marker.
 */
function unmarkedEvaluations(allowed: readonly string[]): string[] {
  const found: string[] = [];
  for (const { path, text } of HOST) {
    const rel = relative(CHECKOUT, path);
    if (allowed.includes(rel)) continue;
    const lines = text.split("\n");
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      if (!/\b(evaluateJavaScript|callAsyncJavaScript)\(/.test(line)) return;
      const above = lines.slice(Math.max(0, i - 3), i);
      if (above.some((l) => l.includes(DIAGNOSTIC_MARKER))) return;
      found.push(`${rel}:${i + 1}`);
    });
  }
  return found;
}

const CHANNEL = "tugdeck/src/host/channel.ts";
const HOST_DIR = "tugdeck/src/host/";
const SPIKE_PAGE = "tugdeck/src/body/spike-page.ts";
const HOST_CHANNEL = "tugapp/Sources/HostChannel.swift";
const GPU_CANARY = "tugapp/Sources/GpuCanary.swift";

describe("no hand-made host channel", () => {
  test("the scan reads both trees", () => {
    expect(PAGE.some(({ path }) => relative(CHECKOUT, path) === CHANNEL)).toBe(true);
    expect(HOST.some(({ path }) => relative(CHECKOUT, path) === "tugapp/Sources/MainWindow.swift")).toBe(true);
  });

  test("messageHandlers is named only by the channel", () => {
    expect(hits(PAGE, /messageHandlers/, [CHANNEL, SPIKE_PAGE])).toEqual([]);
  });

  test("no page module but the channel reaches the webkit global to post", () => {
    expect(hits(PAGE, /(?<![-\w])webkit\b/, [CHANNEL, SPIKE_PAGE])).toEqual([]);
  });

  test("the host reads a message's body only in its one dispatcher", () => {
    expect(hits(HOST, /\bmessage\.body\b/, [HOST_CHANNEL, GPU_CANARY])).toEqual([]);
  });

  test("only host/ defines a __tugBridge member", () => {
    const outsideHost = PAGE.filter(({ path }) => !relative(CHECKOUT, path).startsWith(HOST_DIR));
    expect(hits(outsideHost, /__tugBridge\s*\?\?=|__tugBridge\s*=(?!=)|__tugBridge\??\.\w+\s*=(?!=)/, [])).toEqual([]);
  });

  test("no page installs a __tug…Callback global", () => {
    expect(hits(PAGE, /__tug\w*Callback\s*=(?!=)/, [])).toEqual([]);
  });

  test("the host evaluates script in a page only through its channel, or to read it", () => {
    expect(unmarkedEvaluations([HOST_CHANNEL])).toEqual([]);
  });

  test("no host-message file on the host names [String: Any]", () => {
    const NOT_HOST_MESSAGES = [
      // tugcast's control socket: the frames it reads and writes.
      "ControlSocket.swift",
      // tugcast's control frames (`sendControl`, `ControlParams`), its quiesce report, and the instance list it reads.
      "ProcessManager.swift",
      // The run-loop probe's answer (`Snapshot.json`), as the control socket carries it.
      "HostRunLoopWatch.swift",
      // The bundle's own `Info.plist` (`UTImportedTypeDeclarations`), read for its declared text extensions.
      "OpenableFiles.swift",
      // A page-load stall reading's `trigger.json` and `stall.json`, written to disk for a person and the app-test runner to read.
      "PageLoadStallReading.swift",
      // `UserDefaults` persistent domains, laid over one another when v0.9.5's stranded preferences are adopted.
      "InstanceAdoption.swift",
      // IOKit's power-source descriptions (`IOPSGetPowerSourceDescription`), read for the battery's charge while keep-awake is held.
      "KeepAwake.swift",
      // The GPU canary's own page, which posts back the pixel it read; not the deck's channel.
      "GpuCanary.swift",
      // AppKit's web archive of a Rich Text share, a property list (`WebMainResource`) rewritten to give each picture its size.
      "ShareRenderOutput.swift",
    ].map((name) => `tugapp/Sources/${name}`);
    expect(NOT_HOST_MESSAGES.every((rel) => HOST.some(({ path }) => relative(CHECKOUT, path) === rel))).toBe(true);
    expect(hits(HOST, /\[String:\s*Any\]/, NOT_HOST_MESSAGES)).toEqual([]);
  });
});
