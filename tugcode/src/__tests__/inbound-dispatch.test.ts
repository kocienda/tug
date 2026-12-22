/**
 * inbound-dispatch.test.ts — the verb-registry invariants ([#step-13c1]).
 *
 * These guard the two failure modes the registry refactor is meant to make
 * impossible:
 *  - `isInboundMessage` drifting from the verb set (the old hand-maintained
 *    allowlist's silent "Invalid message type" footgun), and
 *  - a verb existing in the shared contract with no dispatch handler (which
 *    would throw at runtime when that verb arrives).
 *
 * Pure data over the registry + the shared verb list — no SessionManager, no
 * mocks, no wire.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INBOUND_VERBS, isInboundMessage } from "@tugproto/inbound";
import { INBOUND_HANDLERS } from "../inbound-dispatch.ts";
import type { OutboundMessage } from "../types.ts";

// Verbs that main.ts handles inline (handshake + hot turn path), not via the
// registry. Everything else MUST have a handler.
const SPECIAL_CASED = new Set(["protocol_init", "user_message"]);

describe("isInboundMessage (derived from INBOUND_VERBS)", () => {
  test("accepts every declared verb", () => {
    for (const verb of INBOUND_VERBS) {
      expect(isInboundMessage({ type: verb })).toBe(true);
    }
  });

  test("rejects an unknown verb and non-objects", () => {
    expect(isInboundMessage({ type: "not_a_real_verb" })).toBe(false);
    expect(isInboundMessage({ type: 42 })).toBe(false);
    expect(isInboundMessage({})).toBe(false);
    expect(isInboundMessage(null)).toBe(false);
    expect(isInboundMessage("user_message")).toBe(false);
  });
});

describe("INBOUND_HANDLERS registry coverage", () => {
  test("has a handler for every non-special verb, and no extras", () => {
    const expected = INBOUND_VERBS.filter((v) => !SPECIAL_CASED.has(v)).sort();
    const actual = Object.keys(INBOUND_HANDLERS).sort();
    expect(actual).toEqual(expected);
  });

  test("does not register the special-cased verbs", () => {
    expect(INBOUND_HANDLERS).not.toHaveProperty("protocol_init");
    expect(INBOUND_HANDLERS).not.toHaveProperty("user_message");
  });
});

describe("/skills lists the plugin the session runs", () => {
  const root = mkdtempSync(join(tmpdir(), "inbound-skills-"));
  const saved = process.env.TUG_PLUGIN_DIR;
  afterEach(() => {
    if (saved === undefined) delete process.env.TUG_PLUGIN_DIR;
    else process.env.TUG_PLUGIN_DIR = saved;
    rmSync(root, { recursive: true, force: true });
  });

  test("never a tugplug/ in the open project", () => {
    const plugin = join(root, "app", "tugplug");
    const project = join(root, "project");
    for (const [dir, name] of [[plugin, "shipped"], [join(project, "tugplug"), "source"]]) {
      mkdirSync(join(dir, "skills", name), { recursive: true });
      writeFileSync(join(dir, "skills", name, "SKILL.md"), `---\nname: ${name}\n---\n`);
    }
    process.env.TUG_PLUGIN_DIR = plugin;
    const sent: OutboundMessage[] = [];
    INBOUND_HANDLERS.skills_inventory_query(
      { type: "skills_inventory_query", request_id: "r" },
      { engine: null, sessionId: "s", projectDir: project, writeLine: (m) => sent.push(m) },
    );
    const [frame] = sent;
    const names = frame.type === "skills_inventory" ? frame.skills.map((s) => s.name) : [];
    expect(names).toContain("tugplug:shipped");
    expect(names).not.toContain("tugplug:source");
  });
});
