/**
 * ArcVerbRow — every verb an arc offers, in one order and one form, under the
 * block on every arc surface.
 *
 * The set and its order come from {@link arcVerbs}; this component only draws
 * it. The arc's next step leads, outlined; the view follows; the housekeeping
 * verbs — Bind or Unbind, Replay, Discard — ride one group at the trailing
 * edge ([B02]). Every verb is an icon and a word ([B03]): a bare glyph on one
 * surface and a bare word on another was the drift this row ends. Under
 * `lead-only` the word of every verb but the next step lives in its hover
 * bubble rather than in the button.
 *
 * **Nothing in the row moves under interaction**
 * (`briefs/stable-verb-buttons-brief.md` [B01]). Hover, focus, a press and a
 * press in flight never change a button's size or move its neighbours. A row
 * may lay itself out again when the arc's state changes; it never does because
 * of what the reader's hand is doing. Three button abilities carry it: the
 * next step reserves the width of every word it can wear (`widthStabilize`),
 * an icon verb names itself in a bubble over it the moment the pointer
 * arrives (`tip`), and a press in flight is reported in that same bubble,
 * pinned open, rather than in the button (`activityLabel`).
 *
 * **A refused verb is never DOM-disabled** ([B09], [P07]). It renders
 * `aria-disabled` with `data-refused`, keeps its pointer events so the hover
 * can say why, and its bubble reads its word and the reason ("Unbind: a turn
 * is running"); its `aria-label` is the whole sentence. A refused press also
 * posts its reason to the pane bulletin, where there is a card to speak on.
 *
 * **The row wraps; it never truncates** ([B11]). The housekeeping verbs wrap as
 * one family: at the sidebar's width the whole group drops to a second line,
 * still at the trailing edge, rather than leaving Unbind stranded on the first
 * line with Replay and Discard wrapped under the act. Every verb stays legible.
 *
 * **A narrow host draws some verbs as their icons.** Under `labels="on-hover"`
 * (the Arcs card at the sidebar's width) the housekeeping verbs are icons and
 * the next step and the view keep their words; under `labels="lead-only"`
 * (the cycle surfaces) every verb but the next step is an icon. An icon verb
 * is a square glyph whose word stands in a bubble over it on hover or
 * keyboard focus, at once, with no delay. The bubble is the only tooltip such
 * a verb wears; the accessible label still says the whole sentence. Hosts
 * with the room (`labels="shown"`) keep every word in its button, where it is
 * already still under the pointer.
 *
 * The transport verbs press through {@link useArcTransportPress}, the one wire
 * path `arc_run` / `arc_resume` / `arc_stop` take. Every other verb is the
 * surface's to perform, through `onVerb`: the surfaces already own those
 * round trips and their confirms, and the row has no business knowing them.
 *
 * **A pending transport press is reported over the button, never in it.**
 * From the click's own frame until its answer lands, the button keeps its
 * glyph and its word, reads as disabled, and its bubble stands pinned over it
 * with the deck's wave glyph and "Stopping…", "Resuming…" or "Starting…":
 * {@link TugPushButton}'s `activity="busy"` with an `activityLabel`. The word
 * in progress never enters the button, so the button never changes width
 * (`briefs/stable-verb-buttons-brief.md` [B04], which reverses
 * `briefs/push-button-busy-brief.md` [B02] and [B04]). A second press is a
 * no-op, refused by the button and by the press store.
 *
 * Laws: [L06] refused and busy appearance ride `aria-disabled`, `aria-busy` and `data-*`
 *       with CSS, never React state; [L19] `.tsx`/`.css` pair with
 *       `data-slot`; [L20] it composes {@link TugPushButton}.
 *
 * @module components/arcs/arc-verb-row
 */

import "./arc-verb-row.css";

import React, { useCallback } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  GitCommitHorizontal,
  GitMerge,
  Link2,
  Link2Off,
  Play,
  RotateCcw,
  Square,
  SquareArrowOutUpRight,
  Trash2,
} from "lucide-react";

import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { arcPressStore, type ArcTransportVerb } from "@/lib/arc-press-store";
import type { TransportActor } from "@/lib/arc-transport";
import type {
  ArcTransportVerbEntry,
  ArcVerb,
  ArcVerbKind,
  ArcVerbSet,
} from "@/lib/arc-verbs";
import { NEXT_STEP_WORDS, transportPendingWord, verbTip } from "@/lib/arc-verbs";

/** The verbs a surface performs itself — everything but the transport. */
export type ArcSurfaceVerbKind = Exclude<ArcVerbKind, ArcTransportVerb>;

/**
 * The press of one transport verb, and whether a press is already out.
 *
 * The one wire path `arc_run` / `arc_resume` / `arc_stop` take: the pending
 * bit from {@link arcPressStore} ([L02]), a refusal answered on the pane
 * bulletin of `voice` rather than by a DOM-disabled button ([P07]) — the same
 * voice the server's own refusals arrive in, through the same store ([L31]) —
 * and the one CONTROL frame each verb sends. A *pending* press is refused too,
 * for the opposite reason: the frame is out and a second one would be a
 * second act.
 */
function useArcTransportPress({
  arc,
  verb,
  actor,
  refusal,
  voice,
}: {
  arc: string;
  verb: ArcTransportVerb;
  actor: TransportActor;
  /**
   * A refusal the verb set computed beside the actor's own — Re-audit while
   * the engine's re-audit holds the arc — which the press speaks rather than sends.
   */
  refusal: string | null;
  /** The card a refusal speaks on, or null when there is nowhere to speak. */
  voice: string | null;
}): { pending: boolean; press: () => void } {
  const pending = useSyncExternalStore(
    arcPressStore.subscribe,
    () => arcPressStore.isPending(arc, verb),
    () => false,
  );
  const press = useCallback((): void => {
    if (pending) return;
    // With no card to speak on, the hover is the surface.
    if (refusal !== null) {
      if (voice !== null) arcPressStore.refuse(voice, arc, verb, refusal);
      return;
    }
    if (actor.reason !== null) {
      if (voice !== null) arcPressStore.refuse(voice, arc, verb, actor.reason);
      return;
    }
    // The same three fields for every verb. A Start names no kind: the
    // opening reads that off the arc's documents ([P03]), and a row that
    // should not have offered Start is answered by the server's own refusal
    // naming the address to write to. With no connection the press is not
    // made — not silent, and not greyed either: the button stays pressable so
    // a reconnect makes the same press work ([L31]).
    arcPressStore.send(arc, verb, actor);
  }, [actor, arc, pending, refusal, verb, voice]);
  return { pending, press };
}

const ICON_FOR: Record<ArcVerbKind, React.ReactElement> = {
  start: <Play />,
  stop: <Square />,
  resume: <Play />,
  join: <GitMerge />,
  changes: <GitCommitHorizontal />,
  diff: <SquareArrowOutUpRight />,
  unbind: <Link2Off />,
  bind: <Link2 />,
  replay: <RotateCcw />,
  discard: <Trash2 />,
};

export interface ArcVerbRowProps {
  /** The arc's display name — what a transport press names. */
  arc: string;
  /** The verb set, from {@link arcVerbs}. */
  verbs: ArcVerbSet;
  /** The card a refused transport press speaks on, or null. */
  voice: string | null;
  /**
   * Perform a surface verb. `anchor` is the pressed button, for a surface that
   * hangs a confirm off the row it sits in.
   */
  onVerb: (kind: ArcSurfaceVerbKind, anchor: HTMLButtonElement | null) => void;
  /**
   * `shown` — every verb is icon and word (default).
   * `on-hover` — the next step and the view keep their words; the
   * housekeeping verbs are square glyphs, each naming itself in a bubble over
   * it on hover or keyboard focus, for a host too narrow for every word.
   * `lead-only` — only the next step keeps its word. The view and the
   * housekeeping verbs are square glyphs, each naming itself in a bubble over
   * it on hover or keyboard focus, so the row holds one line in a narrow host
   * and nothing in it moves under the pointer.
   * @selector [data-labels="shown"] | [data-labels="on-hover"] | [data-labels="lead-only"]
   * @default "shown"
   */
  labels?: "shown" | "on-hover" | "lead-only";
  /**
   * The buttons' size. A cycle's open arc row asks for more than the dense
   * default, since its verbs stand under a row of reading-size text.
   * @selector [data-size="2xs"] | [data-size="xs"] | [data-size="sm"]
   * @default "2xs"
   */
  size?: ArcVerbSize;
  /**
   * Where the next step stands. `start` leads the row with it; `end` puts it
   * last, at the trailing edge, and lets the other verbs stand from the
   * leading edge, as the cycle surfaces draw an arc's verbs.
   * @selector [data-lead-at="start"] | [data-lead-at="end"]
   * @default "start"
   */
  leadAt?: "start" | "end";
}

/** The sizes a verb row is drawn at. */
export type ArcVerbSize = "2xs" | "xs" | "sm";

const VerbSize = React.createContext<ArcVerbSize>("2xs");

/** The wave glyph's size at each row size: the size the rest icon has. */
const BUSY_GLYPH_PX: Record<ArcVerbSize, number> = { "2xs": 10, xs: 12, sm: 14 };

/** The next step's reserved words: every word its slot can wear. */
const NEXT_STEP_RESERVE = { alternateLabels: NEXT_STEP_WORDS };

/** One verb's button, in the row's one form. */
function VerbButton({
  verb,
  lead,
  pending,
  onPress,
  iconOnly = false,
  activityLabel,
}: {
  verb: ArcVerb;
  /**
   * Whether the verb is its glyph alone, its word standing in the bubble over
   * it on hover or focus, rather than in the button.
   */
  iconOnly?: boolean;
  /**
   * The first slot is outlined; every other verb is ghost ([B02]). The first
   * slot also reserves the width of every word it can wear.
   */
  lead: boolean;
  /**
   * Whether this verb's press is out. A pending verb reports it in its pinned
   * bubble — the wave glyph and {@link activityLabel} — and never wears the
   * refused look.
   */
  pending: boolean;
  /**
   * What the verb reports while its press is out ("Stopping…"), for a verb
   * whose press can be out. Passed whether or not it is pending, so the
   * button keeps one bubble across the press.
   */
  activityLabel?: string;
  /** Called with the pressed button, for a surface that anchors off it. */
  onPress: (anchor: HTMLButtonElement | null) => void;
}): React.ReactElement {
  // A press in flight is not a refusal: the pinned report says it was heard.
  const refused = verb.refusal !== null && !pending;
  const ref = React.useRef<HTMLButtonElement | null>(null);
  const size = React.useContext(VerbSize);
  // An icon verb always names itself in its bubble; a worded verb's bubble
  // speaks only to say why it is refused. Either way the bubble is there for
  // the button's whole life, so the button never remounts under focus.
  const tip = iconOnly || refused ? verbTip(verb) : null;
  return (
    <TugPushButton
      ref={ref}
      data-slot="arc-verb"
      data-verb={verb.kind}
      data-lead={lead ? "true" : undefined}
      data-refused={refused ? "true" : undefined}
      data-pending={pending ? "true" : undefined}
      className="arc-verb"
      size={size}
      subtype={iconOnly ? "icon" : "icon-text"}
      emphasis={lead ? "outlined" : "ghost"}
      role={verb.kind === "discard" ? "danger" : "action"}
      icon={ICON_FOR[verb.kind]}
      activity={pending ? "busy" : undefined}
      activityIcon={
        <TugProgressIndicator
          variant="wave"
          state="running"
          tone="inherit"
          size={BUSY_GLYPH_PX[size]}
        />
      }
      activityLabel={activityLabel}
      tip={tip}
      widthStabilize={lead && !iconOnly ? NEXT_STEP_RESERVE : undefined}
      refused={refused}
      aria-label={verb.label}
      onClick={(event) => {
        // A row underneath may be a door ([D142]); this press is its own
        // gesture, so the activation stops here.
        event?.stopPropagation();
        event?.preventDefault();
        onPress(ref.current);
      }}
    >
      {iconOnly ? null : <span className="arc-verb-word">{verb.word}</span>}
    </TugPushButton>
  );
}

/** The first slot when it is Start, Stop or Resume — the one verb the row
 *  sends itself. */
function TransportVerb({
  verb,
  arc,
  voice,
}: {
  verb: ArcTransportVerbEntry;
  arc: string;
  voice: string | null;
}): React.ReactElement {
  const { pending, press } = useArcTransportPress({
    arc,
    verb: verb.kind,
    actor: verb.actor,
    refusal: verb.refusal,
    voice,
  });
  // While the press is out the act under way is reported in the button's
  // pinned bubble and its accessible label; the button keeps its own word, so
  // it never changes width ([B04]). The press is a no-op until the answer lands.
  const underway = transportPendingWord(verb.kind, verb.word);
  const shown = pending
    ? { ...verb, label: `${underway} arc ${arc}`, refusal: null }
    : verb;
  return (
    <VerbButton
      verb={shown}
      lead
      pending={pending}
      activityLabel={`${underway}…`}
      onPress={() => press()}
    />
  );
}

/**
 * The next step alone, for a stopped arc's band: the state and the one thing
 * to do about it stand together, and the row under it draws the rest.
 */
export function ArcResumeVerb({
  verb,
  arc,
  voice,
  size,
}: {
  verb: ArcTransportVerbEntry;
  arc: string;
  voice: string | null;
  size: ArcVerbSize;
}): React.ReactElement {
  return (
    <VerbSize value={size}>
      <TransportVerb verb={verb} arc={arc} voice={voice} />
    </VerbSize>
  );
}

export function ArcVerbRow({
  arc,
  verbs,
  voice,
  onVerb,
  labels = "shown",
  size = "2xs",
  leadAt = "start",
}: ArcVerbRowProps): React.ReactElement | null {
  const { next, view, housekeeping } = verbs;
  if (next === null && view === null && housekeeping.length === 0) return null;

  // Which verbs are their glyph alone, their word in their bubble: under
  // `on-hover` the housekeeping verbs, under `lead-only` every verb but the
  // next step. The next step always keeps its word.
  const viewIconOnly = labels === "lead-only";
  const housekeepingIconOnly = labels !== "shown";

  const surfacePress =
    (verb: ArcVerb<ArcSurfaceVerbKind>) =>
    (anchor: HTMLButtonElement | null): void => {
      // A refused press speaks on the pane ([L31]): by the time someone has
      // pressed, they are looking at the result, not the hover. With no card
      // to speak on, the hover is the surface.
      if (verb.refusal !== null) {
        if (voice !== null) arcPressStore.refuse(voice, arc, verb.kind, verb.refusal);
        return;
      }
      onVerb(verb.kind, anchor);
    };

  // The next step: a join is the surface's to perform, a transport verb the
  // wire's.
  const lead =
    next === null ? null : next.kind === "join" ? (
      <VerbButton verb={next} lead pending={false} onPress={surfacePress(next)} />
    ) : (
      <TransportVerb verb={next} arc={arc} voice={voice} />
    );
  return (
    <VerbSize value={size}>
    <div className="arc-verb-row" data-slot="arc-verb-row" data-labels={labels} data-size={size} data-lead-at={leadAt}>
      {leadAt === "start" ? lead : null}
      {view === null ? null : (
        <VerbButton
          verb={view}
          lead={false}
          pending={false}
          iconOnly={viewIconOnly}
          onPress={surfacePress(view)}
        />
      )}
      {housekeeping.length === 0 ? null : (
        <span className="arc-verb-row-housekeeping" data-slot="arc-verb-row-housekeeping">
          {housekeeping.map((verb) => (
            <VerbButton
              key={verb.kind}
              verb={verb}
              lead={false}
              pending={false}
              iconOnly={housekeepingIconOnly}
              onPress={surfacePress(verb)}
            />
          ))}
        </span>
      )}
      {leadAt === "end" ? lead : null}
    </div>
    </VerbSize>
  );
}
