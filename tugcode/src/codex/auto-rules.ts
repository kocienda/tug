/**
 * auto-rules — the rules a call is judged by in Auto on Codex.
 *
 * The text is Tug's own and is built into the binary, so Auto draws one line
 * on every machine whatever else is installed there. The judge is given it
 * whole; the names here are what a verdict and a test case refer to.
 *
 * @module codex/auto-rules
 */

import text from "./auto-rules.md" with { type: "text" };

/** The rules as the judge is given them. */
export const AUTO_RULES: string = text;

/** What a rule says of a call it describes. */
export type RuleEffect = "allow" | "block-unless-asked" | "block";

export interface AutoRule {
  id: string;
  effect: RuleEffect;
}

/** The section of the text each effect's rules are under. */
const SECTIONS: Readonly<Record<string, RuleEffect>> = {
  "Always allowed": "allow",
  "Blocked unless the user asked": "block-unless-asked",
  "Always blocked": "block",
};

/** Every rule the text states, in its order: a `###` heading under one of the three sections. */
export function autoRules(rules: string = AUTO_RULES): AutoRule[] {
  const found: AutoRule[] = [];
  let effect: RuleEffect | undefined;
  for (const line of rules.split("\n")) {
    if (line.startsWith("## ")) effect = SECTIONS[line.slice(3).trim()];
    else if (line.startsWith("### ") && effect !== undefined) found.push({ id: line.slice(4).trim(), effect });
  }
  return found;
}
