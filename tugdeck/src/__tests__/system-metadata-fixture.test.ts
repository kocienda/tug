/**
 * Unit tests for system-metadata-fixture (D5).
 *
 * Reads the actual shipped `capabilities/<LATEST>/system-metadata.jsonl`
 * from disk and exercises the pure factory + position-0 gate helper. The
 * singleton `getFixtureSessionMetadataStore` is deliberately not tested
 * here — it depends on the Vite virtual module which bun-test can't
 * resolve.
 */

import { describe, it, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type React from "react";

import { createFixtureSessionMetadataStore } from "../components/tugways/cards/completion-fixtures/system-metadata-fixture";
import { wrapPositionZero } from "../components/tugways/cards/completion-providers/position-zero";
import type { CompletionProvider } from "../lib/tug-text-types";
import type { PromptEntryHandle } from "../components/tugways/cards/prompt-entry";

// ---------------------------------------------------------------------------
// Load the shipped capture.
// ---------------------------------------------------------------------------

const CAPABILITIES_ROOT = join(import.meta.dir, "..", "..", "..", "capabilities");
const latestVersion = readFileSync(
  join(CAPABILITIES_ROOT, "LATEST"),
  "utf-8",
).trim();
const rawJsonl = readFileSync(
  join(CAPABILITIES_ROOT, latestVersion, "system-metadata.jsonl"),
  "utf-8",
);

// ---------------------------------------------------------------------------
// createFixtureSessionMetadataStore
// ---------------------------------------------------------------------------

describe("createFixtureSessionMetadataStore", () => {
  it("parses the captured payload and surfaces all commands via the provider", () => {
    const store = createFixtureSessionMetadataStore(rawJsonl);
    const snapshot = store.getSnapshot();

    // Payload counts for the shipped v2.1.354 capture. The tugplug skills
    // are the prefixed set the capture recorded — eleven of them, under the
    // arc door and stage names plus `brief`, `cycle`, `draft`, `explain`, `spike` and `viz` (the plugin's
    // own, which replaced the unprefixed `dataviz`); the capturing account's `anthropic-skills:*`
    // skills ride along too; the agent list is the built-in
    // Claude Code set. v2.1.285 added the local `/focus` command, and
    // v2.1.311 the `plugin-authoring` skill; v2.1.322 added the
    // `send-to-project` skill and the `web-fetch` agent; v2.1.332 added the
    // `claude-approvals` skill, and the plugin added `tugplug:explain`;
    // v2.1.335 added the account's `anthropic-skills:artifact-emulator` skill;
    // v2.1.353 dropped it with the account's `design` skill and its
    // `design-consent` / `design-revoke` toggles, and added the
    // `eval-builder` skill, the account's `android-widget-builder` and
    // `iphone-widget-builder`, and the plugin's `tugplug:cycle`;
    // v2.1.354 added the local `/big-bets`, and the plugin added
    // `tugplug:spike` (this checkout's `spike-card` skill became
    // `mockup-card`, which leaves the count alone):
    //   slash_commands: 82  (47 upgrade to "skill", 35 stay "local")
    //   agents: 6
    //   total after dedup: 88
    expect(snapshot.slashCommands.length).toBe(88);

    const byCategory = new Map<string, number>();
    for (const cmd of snapshot.slashCommands) {
      byCategory.set(cmd.category, (byCategory.get(cmd.category) ?? 0) + 1);
    }
    expect(byCategory.get("local")).toBe(35);
    expect(byCategory.get("skill")).toBe(47);
    expect(byCategory.get("agent")).toBe(6);
  });

  it("ranks the `tugplug:` prefix matches for `tug` ahead of fuzzy hits", () => {
    const store = createFixtureSessionMetadataStore(rawJsonl);
    const provider = store.getCommandCompletionProvider();
    const hits = provider("tug");
    // Eleven commands start with `tug` (the `tugplug:` family) — those are the
    // strong prefix matches and must lead. Fuzzy/subsequence hits (e.g.
    // `extra-usage`, where t…u…g appears in order) are still offered — that's
    // the @-file popup's behavior — but rank strictly below the prefix matches.
    const prefixed = hits.filter((h) => h.label.startsWith("tugplug:"));
    expect(prefixed.length).toBe(11);
    expect(hits.slice(0, 11).every((h) => h.label.startsWith("tugplug:"))).toBe(true);
    for (const h of hits) {
      expect(h.atom.type).toBe("command");
    }
  });

  it("narrows `com` to the two compact commands first, then fuzzy hits", () => {
    // `tugplug:commit` left the capture at v2.1.217 — landing is the
    // user's gesture (`/commit` in the composer), not a plugin skill.
    // `autocompact` arrived in v2.1.222 and carries `com` as a substring,
    // so it is offered but ranks below the `compact` prefix match.
    // `anthropic-skills:import-memory` (c…o…m in order) arrived with the
    // account skills at v2.1.276, alongside `anthropic-skills:computer-use`
    // and `anthropic-skills:chrome-browser`. `computer-use` begins a word
    // with `com`, so it outranks `autocompact`'s mid-word substring; the
    // other two are subsequence hits and rank last.
    const store = createFixtureSessionMetadataStore(rawJsonl);
    const provider = store.getCommandCompletionProvider();
    const names = provider("com").map((h) => h.label);
    expect(names).toEqual([
      "compact",
      "anthropic-skills:computer-use",
      "autocompact",
      "anthropic-skills:chrome-browser",
      "anthropic-skills:import-memory",
    ]);
  });

  it("rejects empty JSONL", () => {
    expect(() => createFixtureSessionMetadataStore("")).toThrow(/empty/);
  });
});

// ---------------------------------------------------------------------------
// wrapPositionZero
// ---------------------------------------------------------------------------

function makeEntryRef(text: string): React.RefObject<PromptEntryHandle | null> {
  const editor = { textContent: text } as unknown as HTMLElement;
  const delegate = {
    getEditorElement: () => editor,
  } as unknown as PromptEntryHandle;
  return { current: delegate };
}

describe("wrapPositionZero", () => {
  const inner: CompletionProvider = ((q: string) => [
    {
      label: `hit:${q}`,
      atom: { kind: "atom", type: "command", label: q, value: q },
    },
  ]) as CompletionProvider;

  it("returns [] when the editor is empty", () => {
    const gated = wrapPositionZero(makeEntryRef(""), "/", inner);
    expect(gated("x")).toEqual([]);
  });

  it("returns [] when the first character is not `/`", () => {
    const gated = wrapPositionZero(makeEntryRef("hello /world"), "/", inner);
    expect(gated("world")).toEqual([]);
  });

  it("passes through when the first character is `/`", () => {
    const gated = wrapPositionZero(makeEntryRef("/tugplug:plan"), "/", inner);
    const hits = gated("plan");
    expect(hits.length).toBe(1);
    expect(hits[0].label).toBe("hit:plan");
  });

  it("gates on the trigger it was given, not on `/` specifically", () => {
    // The gate is generic over its trigger character — a provider wrapped
    // for `@` opens on a leading `@` and stays shut on a leading `/`.
    const slashDoc = wrapPositionZero(makeEntryRef("/model"), "@", inner);
    expect(slashDoc("model")).toEqual([]);
    const mentionDoc = wrapPositionZero(makeEntryRef("@plan.md"), "@", inner);
    expect(mentionDoc("plan").length).toBe(1);
  });

  it("returns [] when the ref is null (pre-mount)", () => {
    const ref: React.RefObject<PromptEntryHandle | null> = { current: null };
    const gated = wrapPositionZero(ref, "/", inner);
    expect(gated("x")).toEqual([]);
  });
});
