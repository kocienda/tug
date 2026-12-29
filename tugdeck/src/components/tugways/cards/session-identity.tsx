/**
 * SessionIdentityView — one session, rendered at a declared density tier.
 *
 * Takes a resolved identity record and a tier, never a format string. Two
 * registers fall out of the tier rather than being chosen: the `chip` tier is
 * a CITATION — a surface referring to a session from foreign context — and
 * wears the session atom, a rounded pill. The `line` tier is PRESENCE — a
 * surface that IS the session — and wears the same identity as bare
 * typography, because on a surface that is the thing, an enclosure reads as a
 * link to it somewhere else.
 *
 * The two densities named here are TIERS, and the word *register* in this
 * file means the tier. The atom register — the box the chip tier draws, in
 * `lib/atom-register.ts` — is a different thing: 22px around 13px type, or
 * 26px on the two rows that hold nothing but session atoms. The row publishes
 * that; the atom has no prop for it.
 *
 * **The mark is a live pulsing dot, and it is the same mark on both registers.**
 * It says what the session is *doing* rather than what kind of thing it is,
 * which is the one thing a static glyph could never do — and it is why the
 * chatbox icon is gone rather than sitting beside it. The dot reads
 * {@link useSessionPhase}, so a session with no reachable live state shows a
 * quiet idle dot rather than a red one.
 *
 * **The title is two runs for an unnamed session**: a quieter `<project>:`
 * prefix and the callsign at full weight ({@link sessionTitleParts}). A custom
 * name replaces both. Which run gives way
 * under a width squeeze depends on the register, and both rules are the
 * gallery's: on the atom (the chip tier) the user's own words survive and the
 * minted handle elides — the tooltip and every copy path still carry it whole.
 * On a title surface (the line tier) the same instinct now runs further: the
 * callsign gives way FIRST, and from the middle, so the project prefix and the
 * callsign's last word both survive; the user's name and the bound arc are
 * what the reader keeps.
 * The `project:` prefix is the run that gives way first — the project a
 * session works against is how a reader places it, but the callsign is the
 * name — and a session with no known project degrades to the callsign alone.
 *
 * **An arc is a third run, not a badge beside the name.** An arc says where the
 * session is working, which is the same *kind* of fact as the project already
 * riding the callsign — so it joins the grammar rather than competing with the
 * mount site's chrome for a slot. Its loudness inverts with the register for
 * the same reason the elision rules do: on the line tier there is room for the
 * `git-branch` glyph and the arc name, quiet, elided first under a squeeze; on
 * the atom the glyph alone marks it and the name rides the tooltip, because a
 * citation is compact by definition and the binding is temporary while the
 * citation is not. The arc never enters {@link sessionCitation} at all — the
 * flat string outlives the binding in pastes and commits, and one carrying a
 * arc would rot.
 *
 * **The atom paints in text ink, inside one border.** The pill's run and border
 * take the ordinary text color and a `currentcolor` mix. While the session runs
 * an arc on a cycle the border is the lane's hue instead, round everything the
 * atom holds: the dot, the emblem, the number, the name and any `^arc`. The dot
 * says what the session is doing and the border says which lane it is on.
 *
 * The chip's hover carries the full identity and the citation as a
 * `TugTooltip`, not a placard: `TugTooltip` is explicitly non-interactive and
 * evaporates on any deliberate action, so a button inside one would be
 * unreachable. The acting surface is a right-click instead — the idiom every
 * other Tug chip already uses — and it is the session's whole menu
 * ({@link useSessionIdentityMenu}), not a lone Copy: how to reach the session
 * (Show it, or Resume it where no card holds it), then the two forms the chip
 * can travel as. **Copy as Atom** writes the citation as plain text with the
 * `dev.tugapp.prompt-atoms` sidecar beside it, so a paste back into a Tug surface
 * returns the chip; **Copy as Citation** writes the flat string alone, for
 * anywhere outside Tug. Both are menu items and neither is a chord: ⌘C is
 * the app's Copy, and what it copies is what the reader selected. The
 * masthead's telemetry placard carries the same citation as flat text, with
 * a copy button beside it for a click path.
 *
 * An unresolvable citation keeps its shape — the reader still needs to know
 * what kind of thing is named — takes a dashed border and muted ink, forces its
 * dot to idle, and is fully inert. With the icon gone there is nothing left to
 * slash, so shape alone states the failure, which it already did alongside the
 * slash. Liveness is never a property of a reference: sessions are never dead,
 * only unfindable.
 *
 * Laws: [L02] the dot's phase enters through `useSyncExternalStore`;
 *       [L06] appearance via CSS/DOM, never React state; [L13] motion belongs
 *       to the indicator; [L16] every foreground rule declares its surface;
 *       [L19] component authoring guide; [L20] token sovereignty — composed
 *       children keep their own tokens.
 * Decisions: [D123] one name, produced in one place.
 */

import "./session-identity.css";

import React from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { EyeOff } from "lucide-react";

import { TugArcSigil } from "@/components/tugways/tug-arc-sigil";
import { renderFilterHighlight } from "@/components/tugways/filter-highlight";
import { TugSessionPhaseDot } from "@/components/tugways/tug-session-phase-dot";
import { TugCallsign } from "@/components/tugways/tug-callsign";
import {
  TugProgressIndicator,
  type TugProgressIndicatorPhaseVisual,
} from "@/components/tugways/tug-progress-indicator";
import { sessionTip } from "@/components/tugways/cards/entity-tips";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useSessionIdentityMenu } from "@/components/tugways/cards/session-identity-menu";
import { atomIdentityAttrs } from "@/lib/atom-identity-attrs";
import { useCardIdForSession } from "@/lib/card-session-binding-store";
import { isSessionResumable } from "@/lib/session-resume";
import { performSessionOpenAct } from "@/lib/session-open";
import { arcReviewPaints, arcReviewTooltip } from "@/lib/arc-review";
import { useArcForSession } from "@/lib/arc-session-index";
import { useSessionCallsign } from "@/lib/callsign";
import { sessionSessionPhaseVisual } from "@/lib/code-session-store/session-phase-visual";
import { useCitedSession } from "@/lib/session-citation-store";
import {
  sessionCitation,
  sessionTipTitle,
  sessionTitleParts,
  useSessionIdentity,
  type SessionIdentity,
  type SessionIdentityContext,
} from "@/lib/session-identity";
import { sessionPrivateStore } from "@/lib/session-private-store";
import type { AtomSegment } from "@/lib/tug-atom-img";
import { atomRegisterMetrics } from "@/lib/atom-register";
import { markBoxForDot } from "@/components/tugways/internal/tug-progress-pulsing-dot";
import { cn } from "@/lib/utils";

/** Density tiers this component renders. Row and masthead compose these two. */
export type SessionIdentityTier = "chip" | "line";

/** The runs of an identity that give way in a narrow row, which `tooltip="truncated"` measures. */
const CUT_RUNS = ".session-identity-project, .session-identity-name, .tug-session-identity-arc-name";

const PHASE_VISUAL: (key: string) => TugProgressIndicatorPhaseVisual =
  sessionSessionPhaseVisual;

/**
 * The line tier's dot, which sits beside body-size text.
 *
 * Exported because a mount site stacking lines UNDER the identity has to know
 * what the mark advances by to start them at the title rather than at the dot —
 * the masthead's description and activity lines do exactly that. One source,
 * two readers.
 */
export const TUG_SESSION_IDENTITY_LINE_DOT_SIZE = 16;

export interface SessionIdentityViewProps
  extends Omit<React.ComponentPropsWithoutRef<"span">, "children" | "onClick"> {
  /** The resolved identity. Never a format string — the tier picks the form. */
  identity: SessionIdentity;
  /**
   * Density tier. `chip` is the citation register (the session atom); `line`
   * is the presence register (bare typography).
   * @selector [data-tier="chip"] | [data-tier="line"]
   * @default "line"
   */
  tier?: SessionIdentityTier;
  /**
   * The citation resolved to nothing — a post or a commit naming a session
   * nothing on this machine has a record of. Chip tier only; makes the atom
   * inert and forces its dot to idle.
   * @selector [data-missing="true"]
   * @default false
   */
  missing?: boolean;
  /**
   * The session is on this machine but in another ledger — another instance
   * recorded it, or it is in a project this one has never opened.
   *
   * Solid rather than dashed, because the session exists: dashed says "no
   * such thing" and would be a plain lie about one a reader can open and
   * read. What it loses is the dot — this client subscribes to no liveness
   * for a session it does not hold, and an idle dot would be a claim rather
   * than an absence of one.
   * @selector [data-elsewhere="true"]
   * @default false
   */
  elsewhere?: boolean;
  /**
   * The sentence appended to an `elsewhere` chip's tooltip — where the
   * session actually is, and which instance recorded it when that is known.
   */
  elsewhereNote?: string;
  /**
   * Whether the line tier paints its dot. A mount site whose own row already
   * leads with the session's dot passes `false` rather than showing two.
   * @default true
   */
  dot?: boolean;
  /**
   * A list surface's filter query, painted over the title runs.
   *
   * Applied **per run** — never to a pre-joined string. Joining first would put
   * the ` : ` separator inside a mark and defeat the truncation rule, since the
   * two runs are separately sized. A row that matched on a field it does not
   * display shows no mark, which is the shipped and correct behavior.
   */
  highlight?: string;
  /**
   * The caller's intent for a click on a chip — raise the session's card, or
   * open it. Omitted (or `missing`) leaves the atom inert. A line takes it
   * only with {@link linkLine}.
   */
  onOpen?: () => void;
  /**
   * A line tier that presses: `onOpen` makes the whole line a link to its
   * session, and its name underlines under the pointer. Off by default, so a
   * session mentioned in prose keeps the whole-entity press of the text it
   * stands in.
   */
  linkLine?: boolean;
  /**
   * The card this chip is MOUNTED IN, for the menu's go-to item. Only a chip
   * that is a card's own chrome needs to say — a pane's title bar renders
   * above the card host whose context every other mount reads. See
   * {@link SessionIdentityMenuOptions.hostCardId}.
   */
  hostCardId?: string;
  /**
   * Whether hovering the runs shows the identity card.
   *
   * Off where the mount site offers the same facts as a right-click menu. The
   * two were stepping on each other on the row surfaces: the tooltip named the
   * session and its description directly under a row already showing both, and
   * every fact it added — the citation, the lineage — was a thing the reader
   * wanted to ACT on, which a tooltip cannot offer because it is by law
   * non-interactive. The menu can, so where there is a menu the hover is
   * silence. The chip tier keeps it: a citation in a commit line or a Overview
   * post has no row under it to say any of this.
   *
   * `"truncated"` shows it only while a run is cut short, for a mount whose
   * row says the rest but may be too narrow for the name.
   * @default true
   */
  tooltip?: boolean | "truncated";
  /**
   * The arc this session is on, when the caller already holds it.
   *
   * {@link SessionArcMarker} otherwise finds it by searching the changeset
   * snapshot for the arc that lists this session — the right shape for a
   * surface that knows only a session id. A surface rendering a specific
   * arc's row already has the answer, and asking the store to re-derive it
   * makes that row's atom depend on a feed having arrived in order to say
   * something the row was built from.
   *
   * `undefined` is "ask the store", which is the default — for a surface that
   * knows only a session id. `false` says *this session is on no arc, and do
   * not ask*, so a row that read the binding and found none leaves no second
   * subscription standing beneath it. `false` is also the opt-out for the one
   * surface whose row already names the arc as its own subject (the Arcs
   * section's eyebrow), where the worker's atom saying it again would state
   * the pairing twice on one line.
   *
   * The handed-in shape is `ArcSessionFact`-compatible by construction rather
   * than through an adapter: `review` is the fact's own `string | null`, and
   * {@link arcMarkerTitle} builds the hover sentence for both branches.
   *
   * `landed` says the arc has joined and the session is on none now: the run
   * keeps its name with a check. Only a caller hands it in; the store lookup
   * above answers for live arcs alone.
   */
  arc?: { name: string; review?: string | null; ownerId?: string; landed?: boolean } | false;
  /**
   * Rendered IN PLACE OF the name run — the masthead's inline name field,
   * while its card is in rename mode. The title box stays, so the field takes
   * the name's seat in the run and the `^arc` run keeps its own.
   */
  nameEditor?: React.ReactNode;
}

/**
 * The Overview-privacy marker: a leaf subscription, composed in beside the runs.
 *
 * A leaf for the same reason the phase dot is one — privacy is not identity, it
 * is a mode the session is in, and folding it into the identity record would
 * wake every identity surface in the app on any session's toggle. It renders
 * nothing at all for a public session, which is every session by default.
 *
 * It has to exist because the state is a **resting** one: `/private`'s ack says
 * the transition happened, and after a reload only a mark on the atom can say
 * the session is still out of the channel.
 */
function SessionPrivacyMarker({
  sessionId,
}: {
  sessionId: string;
}): React.ReactElement | null {
  const isPrivate = useSyncExternalStore(
    sessionPrivateStore.subscribe,
    React.useCallback(
      () => sessionPrivateStore.isPrivate(sessionId),
      [sessionId],
    ),
  );
  if (!isPrivate) return null;
  return (
    <TugTooltip content="Private — kept out of the Overview">
      <span className="session-identity-private" data-slot="session-private">
        <EyeOff aria-label="Private session" />
      </span>
    </TugTooltip>
  );
}

/**
 * The arc marker: a leaf subscription, like {@link SessionPrivacyMarker} and
 * for the same reason. An arc binding is a mode the session is in, not part of
 * its identity, so folding it into the identity record would wake every
 * identity surface in the app whenever any session bound or unbound.
 *
 * Both tiers render the same run — `^<arc-name>` — because the identity is one
 * format wherever it is met. The `^` is the grammar's arc sigil and is
 * decorative to a screen reader, which hears the run's own label instead. The
 * name is only a name: the review state reaches the reader through the hover
 * sentence, where it is spelled out in words, and never as a tint on the run,
 * which carried no legend and so could not be decoded.
 */
function SessionArcMarker({
  sessionId,
}: {
  sessionId: string;
}): React.ReactElement | null {
  const arc = useArcForSession(sessionId);
  if (arc === null) return null;
  // The session lookup and the sentence are this component's; the run itself is
  // shared, so the sigil is spelled once for every surface that names an arc.
  // The arc's lane is not drawn here: the session's own mark, which leads
  // every surface that names it, already says it.
  return (
    <TugArcSigil
      name={arc.name}
      data-slot="session-identity-arc"
      title={arcMarkerTitle(arc)}
      aria-label={`On arc ${arc.name}`}
    />
  );
}

/** One sentence for the arc marker, review state folded in when it paints. */
function arcMarkerTitle(arc: {
  name: string;
  review?: string | null;
  taskList?: boolean;
  landed?: boolean;
}): string {
  if (arc.landed === true) return `Arc ${arc.name} has landed`;
  const lead = `Working on arc ${arc.name}`;
  return arcReviewPaints(arc.review, arc.taskList)
    ? `${lead} — ${arcReviewTooltip(arc.review!, null)}`
    : lead;
}

/**
 * The hover's arc row — a leaf of its own rather than a value threaded in, so
 * the identity that mounts this does not subscribe to the changeset aggregate
 * just to describe itself. The same reason the marker beside the runs is one.
 *
 * It wears `entity-tips`' own meta class, because it is a row in that tip and
 * not a thing this component styles.
 */
function SessionArcTipLine({
  sessionId,
}: {
  sessionId: string;
}): React.ReactElement | null {
  const arc = useArcForSession(sessionId);
  if (arc === null) return null;
  return <span className="tugx-tip-meta">{arcMarkerTitle(arc)}</span>;
}

/**
 * The identity's hover content: what the run cannot show — the description,
 * the lineage, where the session is working, and the citation, which is the
 * flat-text form a reader would paste elsewhere.
 *
 * The rows are {@link sessionTip}'s, because a session is an entity and an
 * entity has one hover wherever it is pointed at (`entity-tips.tsx`). This
 * once drew its own rows in its own class names — the same rows in the same
 * order, one bubble variant narrower — so a session and the commit beside it
 * described themselves in two different shapes.
 */
function identityTooltip(
  identity: SessionIdentity,
  note?: string,
): React.ReactNode {
  return sessionTip({
    identityLine: sessionTipTitle(identity),
    // An `elsewhere` chip's note takes the description's line, because there
    // is no description to show: this ledger holds none for a session it does
    // not have, and where the session IS is the fact a reader wants there.
    description: note ?? identity.description,
    citation: sessionCitation(identity, { project: true }),
    // A leaf, so the surface holding this identity does not subscribe to the
    // changeset aggregate just to be able to describe itself.
    extra: <SessionArcTipLine sessionId={identity.id} />,
  });
}

export const SessionIdentityView = React.forwardRef<
  HTMLSpanElement,
  SessionIdentityViewProps
>(function SessionIdentityView(
  {
    identity,
    tier = "line",
    missing = false,
    elsewhere = false,
    elsewhereNote,
    dot = true,
    highlight = "",
    onOpen,
    linkLine = false,
    hostCardId,
    tooltip = true,
    arc,
    nameEditor,
    className,
    style: restStyle,
    ...rest
  },
  ref,
) {
  const isChip = tier === "chip";
  const isMissing = isChip && missing;
  const isElsewhere = isChip && !isMissing && elsewhere;
  // Inert when the citation resolves to nothing, and when the caller has no
  // intent to offer. Both are the same rendering: no cursor, no handler. A
  // line tier presses only when its caller asks for a link (`linkLine`): a
  // mention in prose is handed `onOpen` too, and its press is the text's.
  const interactive = (isChip || linkLine) && !isMissing && onOpen !== undefined;
  const title = sessionTitleParts(identity);
  // The register states the dot's PAINTED diameter; the indicator is sized by
  // its glyph box, which paints a fraction of itself. One conversion, here, so
  // the live dot and the bake's circle measure the same. This is the inline
  // row's box: on a surface that publishes the taller row the stylesheet gives
  // the glyph that row's box, so no size travels through a prop.
  const dotSize = isChip
    ? markBoxForDot(atomRegisterMetrics().sessionDotSize)
    : TUG_SESSION_IDENTITY_LINE_DOT_SIZE;
  // The atom leads with the session's callsign: its dot, then its emblem, and
  // its lane number while it runs an arc on a cycle. A citation the ledger
  // cannot find has no line and no binding, so it draws the dot alone.
  const callsign = useSessionCallsign(
    isMissing ? null : identity.id,
    isMissing ? null : identity.emblem,
    isMissing ? null : identity.tint,
  );
  const marked = isChip && !isMissing && (callsign.emblem !== null || callsign.lane !== null);

  // A chip's click is its own, not the row's. Every citation surface mounts
  // this inside a click-hit region that expands a commit or a file, so the
  // click has to stop there or raising a session would fold the row under it —
  // the same guard the rows' trailing accessories already carry.
  const handleClick = React.useCallback(
    (event: React.MouseEvent<HTMLSpanElement>) => {
      event.stopPropagation();
      onOpen?.();
    },
    [onOpen],
  );

  // Right-click → the session's own menu: how to GET to the session, then the
  // two copies an atom can be (the sidecar-carrying atom, and the flat
  // citation for anywhere outside Tug) and its id. The same hook the row
  // surfaces mount, so a session answers one menu wherever it is shown — the
  // chip carries no description or activity of its own, so those two items are
  // absent here rather than permanently dead.
  const {
    ref: menuRef,
    onContextMenu: openMenu,
    contextMenu,
  } = useSessionIdentityMenu({ identity, hostCardId, enabled: isChip });
  const composedRef = React.useCallback(
    (el: HTMLSpanElement | null): void => {
      menuRef(el);
      if (typeof ref === "function") ref(el);
      else if (ref) (ref as React.MutableRefObject<HTMLSpanElement | null>).current = el;
    },
    [menuRef, ref],
  );

  // An `elsewhere` chip paints no dot at all: see the note in the body.
  const dotNode =
    (isChip || dot) && !isElsewhere ? (
      <span className="session-identity-dot">
        {isMissing ? (
          // Forced idle: a reference the ledger cannot find has no liveness
          // to report, and there is no binding to read one from either.
          <TugProgressIndicator
            variant="pulsing-dot"
            size={dotSize}
            phase="idle"
            phaseVisual={PHASE_VISUAL}
            aria-hidden
          />
        ) : (
          <TugSessionPhaseDot sessionId={identity.id} size={dotSize} />
        )}
      </span>
    ) : null;
  // The atom's lead is its callsign in the atom form: the dot, then the emblem
  // and the lane's number, with the pill's border round them and the name
  // alike. Unmarked, it is the dot alone. The line tier keeps its bare dot.
  const lead = marked ? (
    <TugCallsign
      form="atom"
      className="session-identity-callsign"
      callsign={callsign}
      dot={dotNode ?? undefined}
    />
  ) : (
    dotNode
  );

  const body = (
    <span
      ref={composedRef}
      className={cn("tug-session-identity", className)}
      data-slot="tug-session-identity"
      data-tier={tier}
      // The register's numbers are NOT published here: the skin reads them as
      // its stylesheet's fallbacks, and an atom that published them on itself
      // would overrule any host that had published them, which is how a chip
      // came to be a different size from the surface around it.
      style={restStyle}
      data-dotted={isChip && dotNode !== null ? "" : undefined}
      data-hue={marked ? callsign.lane?.hue : undefined}
      data-missing={isMissing ? "true" : undefined}
      data-elsewhere={isElsewhere ? "true" : undefined}
      data-interactive={interactive ? "true" : undefined}
      onClick={interactive ? handleClick : undefined}
      onContextMenu={isChip ? openMenu : undefined}
      {...rest}
    >
      {/* An `elsewhere` chip paints no dot at all: this client holds no
          binding for a foreign session and subscribes to no phase for it, so
          there is nothing truthful to put there. An idle dot would read as
          "asleep", which is a claim about a session this client cannot make. */}
      {lead}
      {/* One run holding the whole grammar — `project:callsign^arc`, or a
          custom name in place of the callsign. The title runs are boxed together so the tier's truncation
          rule can pick which of the two elides, and so the box as a whole can
          be clamped rather than shrunk beside the arc. The filter mark is
          painted inside each run, never across two.

          A citation that resolved to nothing has no live binding to report:
          the ledger does not hold the session, so it holds no arc for it
          either. Same rule as the privacy marker below. */}
      <span className="session-identity-run">
        <span className="session-identity-title">
          {/* Two runs: the project prefix in quiet ink (`tugtool:`, carrying
              its own separator) and the callsign — or the custom name that
              replaces it ([D141]) — at full weight. The filter mark paints
              inside each run, never across the seam. The rename field takes
              both seats. */}
          {nameEditor ?? (
            <>
              {title.project !== null ? (
                <span className="session-identity-project">
                  {renderFilterHighlight(title.project, highlight)}
                </span>
              ) : null}
              <span className="session-identity-name">
                {renderFilterHighlight(title.name, highlight)}
              </span>
            </>
          )}
        </span>
        {/* The bound arc is part of the identity wherever the identity is
            met — a session on an arc is never named without it. The one
            opt-out is `arc={false}`, for a surface whose row already names
            the arc as its own subject. */}
        {isMissing || arc === false ? null : arc !== undefined ? (
          <TugArcSigil
            name={arc.name}
            data-slot="session-identity-arc"
            title={arcMarkerTitle(arc)}
            landed={arc.landed === true}
            aria-label={arc.landed === true ? `Arc ${arc.name}, landed` : `On arc ${arc.name}`}
          />
        ) : (
          <SessionArcMarker sessionId={identity.id} />
        )}
      </span>
      {isMissing ? null : <SessionPrivacyMarker sessionId={identity.id} />}
    </span>
  );

  const cutOnly = tooltip === "truncated" ? CUT_RUNS : false;
  const tipped = !tooltip ? (
    body
  ) : isMissing ? (
    // The tooltip carries the sentence, not the tag — repeating a name the
    // reader can already see says nothing about why it did not resolve.
    <TugTooltip content="Not on this machine" truncated={cutOnly}>
      {body}
    </TugTooltip>
  ) : (
    <TugTooltip
      variant="entity"
      align="start"
      truncated={cutOnly}
      content={identityTooltip(identity, isElsewhere ? elsewhereNote : undefined)}
    >
      {body}
    </TugTooltip>
  );

  if (!isChip) return tipped;
  return (
    <>
      {tipped}
      {contextMenu}
    </>
  );
});

/**
 * A citation chip resolved from a session **id** — the shape every foreign
 * surface wants.
 *
 * The Overview's refs, the Changes card's orphan hint, and the History card's
 * commit line all hold an id and nothing else, and all three have to answer
 * the same question before they can render: does the ledger hold that session?
 * Answering it three times would mean three answers, so it is answered once,
 * here — and it is answered by the **ledger**, over `resolve_sessions`, rather
 * than by whatever this run's caches happened to accumulate. A commit's chip
 * must not be resolvable or slashed depending on whether the picker was opened.
 *
 * Four renderings, one per state of that answer:
 *
 * - **Resolved** — the atom with its live dot, the ledger's own callsign, and
 *   the caller's click intent live.
 * - **Elsewhere** — on this machine, in a ledger that is not this one. Solid
 *   and inert, with no dot: the session exists, so dashing it would be a lie,
 *   and this client subscribes to no liveness for a session it does not hold.
 *   Its name comes from the ANSWER rather than from the identity stores,
 *   which are seeded only with what this ledger knows.
 * - **Unresolvable** — the dashed inert atom with a forced idle dot, still
 *   showing whatever callsign the commit recorded (`recordedTag`), because a
 *   reference that cannot be followed is more useful naming what it named than
 *   showing a bare hash. Note what this does NOT test: liveness. A closed
 *   session resolves; a commit from another machine does not. Sessions are never
 *   dead, only unfindable.
 * - **Pending** — the round trip is in flight. Inert, and *not* dashed:
 *   claiming "not found" before asking would be the same lie in the other
 *   direction, and the chip is unclickable until it knows where a click goes.
 *
 * **The click is this component's, not the caller's.** Every citation means the
 * same thing by a click — raise the card showing that session — so the gesture
 * lives here rather than being re-passed by each surface, and it is *offered*
 * only when there is a card to raise. A resolved session with no card open is a
 * real and ordinary state; a chip that looked clickable and did nothing in it
 * would be the failure the Overview's disabled refs were written to avoid.
 */
export function SessionCitation({
  citedId,
  recordedTag,
  context,
  atom,
  className,
  tier = "chip",
  arc,
  openAt,
}: {
  /**
   * What the citation named: a full tug session id, or the 8-char short id a
   * commit trailer records. The ledger expands the short form.
   */
  citedId: string;
  /**
   * The callsign the citation itself recorded, when the caller read one. Shown
   * only if the ledger has no callsign of its own, and never taken as evidence
   * that the session is findable.
   */
  recordedTag?: string | null;
  /** Further facts the caller already holds — a row's state or lineage. */
  context?: SessionIdentityContext;
  /**
   * The atom this citation IS, when it was rendered from one — a session chip
   * in a transcript row stands at a `U+FFFC` in that row's substrate. Carried
   * into the DOM as the same three `data-atom-*` attributes every other chip
   * wears, so a copy that crosses it puts the atom on the clipboard rather than
   * the title it happened to be drawing.
   */
  atom?: AtomSegment;
  /**
   * Which register the citation is drawn at. `chip` is the atom — the pill —
   * and is what a citation means wherever prose is read at reading size.
   *
   * `line` is the same live citation with no enclosure, for a surface whose
   * band the pill does not fit in: the session row's description is chrome at
   * 13px in a 1.2 band, and a 22px box standing in a 15.6px one overhangs the
   * line above it — where it met the resting underline of the path in the
   * sentence before. Same arithmetic that put the commit mark's `mention`
   * form on that line (`useCommitTipPortals`), and the same answer: the mark
   * gives up its box on the one surface rather than the band growing for it.
   * Nothing about the pill changes; what changes is which surfaces draw one.
   */
  tier?: SessionIdentityTier;
  className?: string;
  /**
   * `false` when the surface already names the arc as its own subject, so the
   * chip does not say it twice — the opt-out `SessionIdentityView` documents.
   */
  arc?: false;
  /**
   * The instant, as ISO text, the press opens the session at: the turn that
   * was going on then, when the transcript holds it. Absent, or not found,
   * the press only opens the session.
   */
  openAt?: string;
}): React.ReactElement {
  const cited = useCitedSession(citedId);
  // Once the ledger answers, its row is the identity's context — a citation has
  // no card binding to borrow a project dir from, so without this a resolvable
  // session would render its callsign with no project in front of it.
  // The answer's full id for both findings: a citation may have been spelled
  // as a short id or a `project/callsign` pair, and every subscription below
  // is keyed by the real one.
  const sessionId =
    cited.status === "found" || cited.status === "elsewhere"
      ? cited.sessionId
      : citedId;
  const identity = useSessionIdentity(sessionId, {
    ...context,
    recordedTag: recordedTag ?? context?.recordedTag ?? null,
    ...(cited.status === "found"
      ? {
          projectDir: context?.projectDir ?? cited.projectDir,
          state: context?.state ?? cited.state,
          ledgerKnown: true,
        }
      : {}),
    // An `elsewhere` seeds NO identity store ([P06]), so everything the chip
    // renders has to be handed to the resolver here. `ledgerKnown` is the
    // load-bearing one: without it `identity.resolved` is false and the
    // `missing` arm below paints "Not on this machine" over a session that
    // plainly is on it.
    //
    // The CALLSIGN fills `recordedTag`, never the title. That slot is the
    // tag, and the tag is what `sessionIdentityLine` and `sessionCitation`
    // compose their `<project>/<tag>` and `<project>/<tag> (<shortId>)` out
    // of — so a title in it renders a run that looks like a pair and is not
    // one, and Copy Citation writes `eucit/Somebody else's work (0f3c1111)`,
    // a citation no reader of one can resolve. The title is a fact about the
    // session rather than a spelling of its name, so it goes where the other
    // such facts go: the tooltip, beside where the session is.
    ...(cited.status === "elsewhere"
      ? {
          projectDir: context?.projectDir ?? cited.projectDir,
          recordedTag: cited.callsign ?? recordedTag ?? null,
          ledgerKnown: true,
        }
      : {}),
  });
  const pending = cited.status === "pending" && !identity.resolved;
  // The store's own word first. `identity.resolved` is the fallback for a
  // citation nobody asked the store about, and on its own it would call every
  // `elsewhere` missing.
  const missing =
    cited.status === "unknown" || (!pending && !identity.resolved);
  const elsewhere = cited.status === "elsewhere";
  // Subscribed, so the click appears when the session's card opens and goes
  // away when it closes, with no repaint of the surrounding surface needed.
  const cardId = useCardIdForSession(sessionId);
  const canRaise = !missing && !pending && !elsewhere && cardId !== null;
  // With no card open, a `found` session offers a RESUME instead of a raise —
  // under the same predicate the right-click menu on this very pill reads, so
  // the two cannot come to disagree about one session. An `elsewhere` offers
  // neither: resuming a session this instance does not hold is not this
  // gesture.
  const resumable =
    cited.status === "found"
    && cardId === null
    && isSessionResumable({
      state: cited.state,
      background: cited.background,
      projectDir: cited.projectDir,
    });
  const resumeTarget =
    cited.status === "found"
      ? { sessionId: cited.sessionId, projectDir: cited.projectDir }
      : null;
  // Both branches are performed by `session-open.ts`, which a chart mark
  // citing a session reads at press time with no hooks: one module performs
  // the act, so the chip and the mark cannot drift.
  const onOpen = canRaise
    ? () => performSessionOpenAct({ kind: "raise", cardId }, openAt)
    : resumable && resumeTarget !== null
      ? () => performSessionOpenAct({ kind: "resume", ...resumeTarget }, openAt)
      : undefined;
  return (
    <SessionIdentityView
      identity={identity}
      tier={tier}
      // The line tier's own dot is not drawn here under either register: the
      // chip paints its own inside the pill, and a citation standing in a
      // sentence is a name rather than a row's leading mark — a 16px dot
      // throwing its ring in a 15.6px band is the box problem again, one
      // glyph smaller.
      dot={false}
      missing={missing}
      elsewhere={elsewhere}
      {...(cited.status === "elsewhere"
        ? {
            // The title leads, because it is the one thing a reader cannot
            // get from the run itself — the pill shows the reference as it
            // was written, and this is what the session is actually called.
            elsewhereNote:
              (cited.title !== null ? `${cited.title} — ` : "")
              + `On this machine — ${cited.projectDir}`
              + (cited.instance !== null ? ` (instance ${cited.instance})` : ""),
          }
        : {})}
      // The raise rides the registry's own `focus-session-card` — the same
      // funnel the Cards card rows dispatch — so a chip's click and a row's click
      // cannot drift into two raises ([L30]).
      onOpen={onOpen}
      // The citation's identity when it IS an atom, from the one function that
      // authors the contract — including the id, so an atom with bytes behind
      // it keeps them across a copy. A citation rendered from a session
      // reference rather than from an atom emits none of them, which is the
      // right answer rather than a gap: a session atom cannot be built from an
      // id alone, and `sessionAtomSegmentFor` answering `null` for an
      // unresolved session is the same rule stated one layer up.
      {...(atom !== undefined ? atomIdentityAttrs(atom) : {})}
      {...(arc === false ? { arc: false as const } : {})}
      className={className}
    />
  );
}