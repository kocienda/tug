/**
 * text-card-helpers.test.ts — the pure helpers behind the Text Card
 * feature: settings resolution/parsing, language identification, and the
 * two display-string helpers. Built pure specifically to be tested here
 * without a store or a rendered component.
 */

import { describe, test, expect } from "bun:test";
import type { TaggedValue } from "@/lib/tugbank-client";
import {
  DEFAULT_TEXT_CARD_SETTINGS,
  clampTabSize,
  parseTextCardSettings,
  resolveTextCardSettings,
  type TextCardSettings,
} from "@/lib/text-card-settings";
import {
  extensionForLanguageId,
  fileExtension,
  languageIdForPath,
  languageLabelFor,
} from "@/lib/language-registry";
import { centerTruncate, TAB_TITLE_MAX } from "@/components/chrome/pane-tab-bar";

const json = (value: unknown): TaggedValue => ({ kind: "json", value } as TaggedValue);

describe("clampTabSize", () => {
  test("clamps to [1,16], rounds, and defaults on non-finite", () => {
    expect(clampTabSize(4)).toBe(4);
    expect(clampTabSize(0)).toBe(1);
    expect(clampTabSize(-3)).toBe(1);
    expect(clampTabSize(99)).toBe(16);
    expect(clampTabSize(2.6)).toBe(3);
    expect(clampTabSize(NaN)).toBe(DEFAULT_TEXT_CARD_SETTINGS.tabSize);
    // Non-finite (including Infinity) falls back to the default, not the cap.
    expect(clampTabSize(Infinity)).toBe(DEFAULT_TEXT_CARD_SETTINGS.tabSize);
  });
});

describe("parseTextCardSettings", () => {
  test("null for non-json / absent entries", () => {
    expect(parseTextCardSettings(undefined)).toBeNull();
    expect(parseTextCardSettings({ kind: "string", value: "x" } as TaggedValue)).toBeNull();
    expect(parseTextCardSettings(json(null))).toBeNull();
  });

  test("fills missing fields from defaults; clamps tabSize", () => {
    const parsed = parseTextCardSettings(json({ lineWrap: true, tabSize: 999 }));
    expect(parsed).not.toBeNull();
    expect(parsed!.lineWrap).toBe(true);
    expect(parsed!.tabSize).toBe(16);
    // Untouched fields fall back to the built-in defaults.
    expect(parsed!.lineNumbers).toBe(DEFAULT_TEXT_CARD_SETTINGS.lineNumbers);
    expect(parsed!.showTabs).toBe(DEFAULT_TEXT_CARD_SETTINGS.showTabs);
  });

  test("ignores wrong-typed fields", () => {
    const parsed = parseTextCardSettings(json({ lineNumbers: "yes", tabSize: "8" }));
    expect(parsed!.lineNumbers).toBe(DEFAULT_TEXT_CARD_SETTINGS.lineNumbers);
    expect(parsed!.tabSize).toBe(DEFAULT_TEXT_CARD_SETTINGS.tabSize);
  });
});

describe("resolveTextCardSettings", () => {
  const persisted: TextCardSettings = { ...DEFAULT_TEXT_CARD_SETTINGS, tabSize: 2 };
  test("persisted wins; else the deck-wide defaults; else built-in", () => {
    expect(resolveTextCardSettings(persisted, null).tabSize).toBe(2);
    const defaults = { ...DEFAULT_TEXT_CARD_SETTINGS, tabSize: 8 };
    expect(resolveTextCardSettings(null, defaults).tabSize).toBe(8);
    expect(resolveTextCardSettings(null, null)).toEqual(DEFAULT_TEXT_CARD_SETTINGS);
  });

  test("a stored blob still carrying the retired openTarget field drops it", () => {
    const parsed = parseTextCardSettings(json({ tabSize: 8, openTarget: "reuse" }));
    const resolved = resolveTextCardSettings(null, parsed);
    expect(resolved.tabSize).toBe(8);
    expect("openTarget" in resolved).toBe(false);
  });
});

describe("language identification", () => {
  test("fileExtension", () => {
    expect(fileExtension("/a/b/foo.TS")).toBe("ts");
    expect(fileExtension("/a/b/Makefile")).toBeNull();
    expect(fileExtension("/a/.bashrc")).toBeNull(); // leading dot = no ext
  });

  test("languageIdForPath maps extensions and aliases", () => {
    expect(languageIdForPath("/x/foo.md")).toBe("md");
    expect(languageIdForPath("/x/foo.mjs")).toBe("js"); // alias → JavaScript → js
    expect(languageIdForPath("/x/foo.htm")).toBe("html"); // alias → HTML
    expect(languageIdForPath("/x/foo.txt")).toBe("text");
    expect(languageIdForPath(null)).toBe("md"); // untitled starts on Markdown
  });

  test("Objective-C is named by extension, and in a header by its contents", () => {
    expect(languageIdForPath("/x/foo.m")).toBe("m");
    expect(languageIdForPath("/x/foo.mm")).toBe("mm");
    expect(languageLabelFor("/x/foo.m")).toBe("Objective-C");
    const h = "/x/foo.h";
    expect(languageIdForPath(h)).toBe("c");
    expect(languageIdForPath(h, "#include <stdio.h>\nint f(void);\n")).toBe("c");
    expect(languageIdForPath(h, "/**\n@class Foo\n@interface Foo\n*/\nint f(void);\n")).toBe("c");
    expect(languageIdForPath(h, "#import <AppKit/AppKit.h>\n")).toBe("m");
    expect(languageIdForPath(h, "@class A, B;\n")).toBe("m");
    expect(languageIdForPath(h, "@interface A : NSObject\n@end\n")).toBe("m");
  });

  test("extensionForLanguageId round-trips selectable ids", () => {
    expect(extensionForLanguageId("ts")).toBe("ts");
    expect(extensionForLanguageId("text")).toBeNull();
    expect(extensionForLanguageId("bogus")).toBeNull();
  });

  test("languageLabelFor", () => {
    expect(languageLabelFor("/x/foo.md")).toBe("Markdown");
    expect(languageLabelFor("/x/foo.xyz")).toBe("Plain Text");
    expect(languageLabelFor(null)).toBe("Markdown");
  });
});

describe("centerTruncate", () => {
  test("passes short strings through", () => {
    expect(centerTruncate("short.ts", TAB_TITLE_MAX)).toBe("short.ts");
    expect(centerTruncate("x".repeat(TAB_TITLE_MAX), TAB_TITLE_MAX)).toHaveLength(TAB_TITLE_MAX);
  });
  test("middle-truncates long strings, keeping head + tail", () => {
    const s = "a-very-long-file-name-indeed.tsx";
    const out = centerTruncate(s, TAB_TITLE_MAX);
    expect(out.length).toBe(TAB_TITLE_MAX);
    expect(out).toContain("…");
    expect(out.startsWith("a-very")).toBe(true);
    expect(out.endsWith(".tsx")).toBe(true);
  });
});
