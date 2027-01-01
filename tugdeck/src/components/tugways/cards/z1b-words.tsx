/**
 * z1b-words.tsx — the words of a Z1B row: how the entry ended, its measures,
 * and the `•` between them.
 *
 * The Session card's turn foot and the Overview's post foot say the same
 * things in the same row, so both draw them with these. Every word is 11px
 * whatever its role, which is what lets the row centre its parts: boxes of one
 * type and one height, centred, share a baseline.
 *
 * Laws: [L06] the outcome is a tone the CSS paints, [L19] paired with
 *       `z1b-words.css`
 *
 * @module components/tugways/cards/z1b-words
 */

import "./z1b-words.css";

import React from "react";

import type { EndStateBadge } from "@/lib/code-session-store/end-state";
import { cn } from "@/lib/utils";

/** An ending's role as a tone. An ordinary ending has none. */
const VERDICT_TONE: Record<EndStateBadge["role"], "caution" | "bad" | undefined> = {
  inherit: undefined,
  caution: "caution",
  danger: "bad",
};

/** How the entry ended: a glyph and a word or two, in the outcome's color. */
export function Z1BVerdict({ badge, icon }: { badge: EndStateBadge; icon: React.ReactNode }): React.ReactElement {
  return (
    <span className="z1b-verdict" data-type-role="key" data-type-tone={VERDICT_TONE[badge.role]}>
      {icon}
      <span>{badge.text}</span>
    </span>
  );
}

/** A clock, a time or a count. */
export function Z1BMeasure(props: React.ComponentPropsWithoutRef<"span">): React.ReactElement {
  return <span {...props} data-type-role="measure" />;
}

/** The `•` between two parts. `beside` is a cluster's, which fades with it. */
export function Z1BDot({ beside = false }: { beside?: boolean }): React.ReactElement {
  return (
    <span className={cn("z1b-dot", beside && "z1b-separator")} data-type-role="measure" aria-hidden="true">
      •
    </span>
  );
}
