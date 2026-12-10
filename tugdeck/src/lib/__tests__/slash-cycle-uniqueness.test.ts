/**
 * slash-cycle-uniqueness.test.ts — the bare `/cycle` belongs to the
 * `tugplug:cycle` skill, and reaches it only while nothing else claims the
 * name.
 *
 * What makes a bare skill name work is that it is in no explicit tier (no
 * local command, nothing hidden or unlisted) and that exactly one catalog
 * entry has it as its leaf. Claude's own commands come from the shipped
 * `capabilities/LATEST` capture, so a capture that brings a `cycle` of
 * claude's — a built-in, an account skill, another plugin — is the moment this
 * goes red. The plugin's half of the catalog is read from the skills the
 * plugin ships rather than from the capture, because the capture records the
 * plugin as it was on the day it was taken: a skill added since is in the
 * bundle and in claude's live catalog, and not yet in any capture.
 */

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  LOCAL_SLASH_COMMANDS,
  matchLocalSlashCommand,
} from "@/lib/slash-commands";
import {
  canonicalizeBareCommandLine,
  classifySlashCommand,
  isHiddenSlashCommand,
  isKnownSlashCommandName,
  isUnknownRemoteCommand,
  isUnlistedSlashCommand,
  resolveRemoteCommand,
} from "@/lib/slash-supported";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");
const CAPABILITIES_ROOT = join(REPO_ROOT, "capabilities");
const latestVersion = readFileSync(
  join(CAPABILITIES_ROOT, "LATEST"),
  "utf-8",
).trim();
const CAPTURED = (readFileSync(
  join(CAPABILITIES_ROOT, latestVersion, "system-metadata.jsonl"),
  "utf-8",
)
  .split("\n")
  .filter((line) => line.trim().length > 0)
  .map((line) => JSON.parse(line) as Record<string, unknown>)
  .find((record) => Array.isArray(record.slash_commands))?.slash_commands ??
  []) as string[];

const SKILLS_ROOT = join(REPO_ROOT, "tugplug", "skills");
const PLUGIN_SKILLS = readdirSync(SKILLS_ROOT)
  .filter((dir) => existsSync(join(SKILLS_ROOT, dir, "SKILL.md")))
  .map((dir) => `tugplug:${dir}`);

const NOT_THE_PLUGIN = CAPTURED.filter((entry) => !entry.startsWith("tugplug:"));
const CATALOG = [...NOT_THE_PLUGIN, ...PLUGIN_SKILLS];

describe(`the bare /cycle reaches tugplug:cycle on claude ${latestVersion}`, () => {
  test("the plugin ships the skill", () => {
    expect(PLUGIN_SKILLS).toContain("tugplug:cycle");
  });

  test("it is no local command", () => {
    const names: readonly string[] = LOCAL_SLASH_COMMANDS.map((c) => c.name);
    expect(names).not.toContain("cycle");
    expect(matchLocalSlashCommand("/cycle this")).toBeNull();
  });

  test("it is neither hidden nor unlisted", () => {
    expect(isHiddenSlashCommand("cycle")).toBe(false);
    expect(classifySlashCommand("cycle")).toBe("pass-through");
    expect(isUnlistedSlashCommand("tugplug:cycle")).toBe(false);
  });

  test("nothing of claude's has the leaf", () => {
    const hits = NOT_THE_PLUGIN.filter(
      (entry) => entry.slice(entry.lastIndexOf(":") + 1) === "cycle",
    );
    expect(hits).toEqual([]);
  });

  test("so it resolves, is a chip, raises no alert, and the wire carries the qualified form", () => {
    expect(resolveRemoteCommand("cycle", CATALOG)).toBe("tugplug:cycle");
    expect(isKnownSlashCommandName("cycle", CATALOG)).toBe(true);
    expect(isUnknownRemoteCommand("cycle", CATALOG)).toBe(false);
    expect(canonicalizeBareCommandLine("/cycle the import rewrite", CATALOG)).toBe(
      "/tugplug:cycle the import rewrite",
    );
  });
});
