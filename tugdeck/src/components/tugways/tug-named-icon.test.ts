/**
 * Pure-logic tests for `iconNamed`, the one lookup from a name carried in
 * data to the lucide component it stands for.
 *
 * A name comes from a registration, a pane's meta or an alert off the wire,
 * so the lookup is total: a name lucide holds returns that component, and
 * anything else — no name, an empty one, a name another lucide release had,
 * or a key the table inherits rather than holds — returns `null`, which the
 * drawing primitive renders as nothing.
 */

import { describe, expect, test } from "bun:test";
import { FileText, GitBranch, icons } from "lucide-react";

import { iconNamed } from "./tug-named-icon";

describe("iconNamed", () => {
  test("a name lucide holds returns that component", () => {
    expect(iconNamed("FileText")).toBe(FileText);
    expect(iconNamed("GitBranch")).toBe(GitBranch);
  });

  test("no name, or an empty one, is no icon", () => {
    expect(iconNamed(null)).toBeNull();
    expect(iconNamed(undefined)).toBeNull();
    expect(iconNamed("")).toBeNull();
  });

  test("a name lucide does not hold is no icon", () => {
    expect(iconNamed("NotAnIcon")).toBeNull();
    // Names are lucide's component names, case and all.
    expect(iconNamed("filetext")).toBeNull();
  });

  test("a key the table inherits is not a name it holds", () => {
    expect(iconNamed("toString")).toBeNull();
    expect(iconNamed("constructor")).toBeNull();
    expect(iconNamed("__proto__")).toBeNull();
  });

  test("every name the table holds resolves to its own entry", () => {
    for (const [name, icon] of Object.entries(icons)) {
      expect(iconNamed(name)).toBe(icon);
    }
  });
});
