/**
 * arc-sigil.tsx — an arc's name, wearing its `^`.
 *
 * The standing rule is that a bound arc shows with its sigil everywhere an arc
 * is named, with no opt-out. Two hand-rolled spellings of `^` + name is exactly
 * how a rule like that drifts, so there is one, and both surfaces compose it:
 * `SessionArcMarker` in the session identity run, and the Arcs section's
 * eyebrow.
 *
 * The eyebrow cannot simply reuse `SessionArcMarker`: that component is
 * keyed by `sessionId` and resolves its arc *through* a session, which an unbound
 * arc by definition does not have. What the two genuinely share is this
 * markup — the run element, its sigil, and its name — which would otherwise be
 * a second thing kept in step by hand.
 *
 * The sigil CHARACTER is a third party's too: the composer's session chip is a
 * Canvas bake and can render no elements at all, so it appends the same `^` as
 * text. That spelling lives in `lib/arc-sigil-text.ts` and both read it.
 *
 * An arc's name is just a name here. The run carried a review tint once, and
 * it read as inexplicable for the reason it was: a session's identity line
 * says what the session IS, a plan's review hygiene is not that, and nothing
 * beside the tint said what the color meant. The Changes shade's plan-document
 * row keeps its own tint, on a surface that spells the review state out in
 * words next to the mark — a reader who can decode it.
 *
 * Class names stay `tug-session-identity-arc*`: the styling did not move, only
 * the markup that carries it. `data-slot` is the caller's, so a test can tell
 * an identity run from an Unbound row.
 *
 * It lives in `tugways` rather than beside the Arcs card that prompted it,
 * because `tug-session-identity` is a tugways component and a tugways file
 * importing a feature's is the layering backwards.
 *
 * @module components/tugways/tug-arc-sigil
 */

import React from "react";
import { Check } from "lucide-react";

import { ARC_SIGIL } from "@/lib/arc-sigil-text";
import { cn } from "@/lib/utils";

/** Props for {@link TugArcSigil}: a span's, passed to the run, plus the arc. */
export interface TugArcSigilProps extends Omit<React.ComponentPropsWithoutRef<"span">, "children"> {
  /** The arc's short name, without the `^`. */
  name: string;
  /**
   * The name run's content, when the surface paints those characters itself
   * rather than merely printing them — a filter's marks over the ones it
   * matched. `name` still travels, because it is what the run is about; this
   * only decides how the characters are drawn.
   */
  nameContent?: React.ReactNode;
  /**
   * The arc has landed: a check stands after its name. The caller's label says
   * so in words, since a landed arc is not one anything is on.
   * @selector [data-landed]
   */
  landed?: boolean;
  /** The run's `data-slot` — how each surface names its own copy. */
  "data-slot"?: string;
  /**
   * Render the run as an **atom** — the citation register — rather than as
   * bare presence.
   *
   * The pill is not authored here and has no values of its own: the wrapper
   * wears `tug-session-identity` + `data-tier="chip"`, so the enclosure is the
   * settled session-atom skin in `session-identity.css`, the same rules a
   * session citation gets, reached by the same selectors. An arc atom and a
   * session atom are siblings by construction rather than by two sets of
   * numbers kept equal by hand.
   *
   * This is the same borrowing the class names already do — the styling did
   * not move, only the markup carrying it.
   */
  atom?: boolean;
}

/**
 * The `^name` run. Its identity — `ref`, slot, class and every native prop —
 * is the run's; the atom's enclosure, when asked for, only wraps it.
 */
export const TugArcSigil = React.forwardRef<HTMLSpanElement, TugArcSigilProps>(function TugArcSigil(
  { name, nameContent, landed = false, atom = false, className, "data-slot": dataSlot, ...rest },
  ref,
) {
  const run = (
    <span
      ref={ref}
      data-slot={dataSlot ?? "tug-arc-sigil"}
      className={cn("tug-session-identity-arc", className)}
      {...rest}
      data-landed={landed || undefined}
    >
      <span className="tug-session-identity-arc-sigil" aria-hidden="true">
        {ARC_SIGIL}
      </span>
      <span className="tug-session-identity-arc-name">{nameContent ?? name}</span>
      {landed ? <Check className="tug-session-identity-arc-landed" aria-hidden="true" /> : null}
    </span>
  );
  if (!atom) return run;
  return (
    <span className="tug-session-identity" data-tier="chip">
      {run}
    </span>
  );
});
