/**
 * `TugDictationButton` — the microphone in a composer's Z5 trailing slot, and
 * the whole of the deck's dictation UI.
 *
 * One component mounted by both composers, because a mic in the Session entry
 * and a mic in the Overview rail are the same control over the same store: the
 * only things that differ are the size and which composer's handle it hands
 * over. Everything about *whether* dictation is available, which composer holds
 * it, and what a refusal says lives behind `dictation-store.ts`, so this file
 * is a face and a click.
 *
 * **It renders nothing rather than a dead button.** No host handler means a dev
 * browser with no Tug.app behind it; no `target.dictation` means a composer with
 * no live editor to write into. Either way a mic would be a control whose press
 * could not do the thing it depicts, which is worse than no control at all.
 *
 * **One node across every mode** ([L26]). `data-mode` carries the face and CSS
 * reads it; nothing swaps the element, and a refused mic is `aria-disabled`
 * rather than `disabled` so it still opens its tooltip and still takes a press
 * ([L31], [P07]) — the user may have just granted the permission that was
 * missing, and a button that refuses to be tried again sends them to reload the
 * deck.
 *
 * **What `live` looks like is the wave, not a tinted mic.** `TugButton` mounts
 * `icon` and `activityIcon` as two nodes and lets the cascade pick between them
 * off `data-tug-activity`, so with `activity="busy"` the mic glyph is swapped
 * *out* — this is the Submit button's own arbitration face, and `aria-pressed`
 * is what carries the toggle state once the glyph no longer can.
 *
 * References: [B03], [B04], [B07], [P03], [P07], Table T01, Table T03,
 * [L26], [L31].
 *
 * @module components/tugways/tug-dictation-button
 */

import { Mic } from "lucide-react";

import { isDictationAvailable } from "@/lib/dictation-bridge";
import { useDictationFace } from "@/lib/dictation-store";
import { cn } from "@/lib/utils";
import type { PromptInsertTarget } from "@/components/tugways/prompt-insert-target";

import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { commandShortcut } from "@/components/tugways/keymap-registry";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton, type TugPushButtonProps } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import type { TugSize } from "@/components/tugways/tug-vocabulary";

import "./tug-dictation-button.css";

/**
 * Props for {@link TugDictationButton}: the push button's, less what the mic
 * decides for itself, plus the composer it serves.
 *
 * @no-element — the mic's element is the {@link TugPushButton} it composes,
 * which carries the slot; the class and the rest reach it.
 */
export interface TugDictationButtonProps
  extends Omit<
    TugPushButtonProps,
    | "size"
    | "target"
    | "action"
    | "icon"
    | "activity"
    | "activityIcon"
    | "subtype"
    | "emphasis"
    | "role"
    | "refused"
  > {
  /**
   * Who is asking, as the store keys claims: the face reads this composer's
   * phase. Every host passes its card id, and a composer with no card id
   * renders no mic at all, because the store could not name its claim.
   */
  composerId: string;
  /**
   * The surface dictation writes into: a composer, or a Text card's editor.
   * Only its `dictation` handle is read.
   */
  target: Pick<PromptInsertTarget, "dictation">;
  /**
   * The responder that owns the toggle: the node whose `toggle-dictation`
   * handler the chord reaches. The press dispatches the same command there,
   * so the mic, the chord and the menu item are one door each onto one
   * handler ([L11], [L30]). Named rather than inferred, because a host may
   * seat the mic under a responder of its own (a Text card's status strip).
   */
  owner: string;
  /**
   * `lg` in the Session entry, `sm` in the Overview — their Submit sizes —
   * and `sm` in a Text card's status strip too, beside its popups.
   */
  size: Extract<TugSize, "xs" | "sm" | "lg">;
  /**
   * The surface cannot take text right now (a Text card showing its Markdown
   * preview). Truly disabled, unlike a refusal: there is nothing a retry
   * could change until the surface is editable again.
   */
  disabled?: boolean;
}

/** What the tooltip says, per phase. A refusal speaks Table T01 instead. */
const PHASE_TOOLTIP: Readonly<Record<string, string>> = {
  idle: "Dictate",
  starting: "Preparing dictation…",
  preparing: "Preparing dictation…",
  live: "Stop dictating",
  finishing: "Finishing dictation…",
};

export function TugDictationButton({
  composerId,
  target,
  owner,
  size,
  disabled,
  focusGroup,
  focusOrder,
  className,
  ...rest
}: TugDictationButtonProps): React.ReactElement | null {
  // Read before either early return, because a hook cannot be conditional.
  // Availability does not change over a session's life — the handler is there
  // from the moment the page loads or never — so no render depends on it.
  const face = useDictationFace(composerId);

  const handle = target.dictation;
  if (handle === undefined || !isDictationAvailable()) return null;

  const live = face.mode === "live";
  const finishing = face.mode === "finishing";
  const busy =
    live || finishing || face.mode === "preparing" || face.mode === "starting";
  const refused = face.mode === "refused";
  const label = refused ? (face.refusalText ?? "Dictate") : PHASE_TOOLTIP[face.mode];

  return (
    // The chord rides the tooltip the way Submit's does, read off the command
    // rather than spelled again here ([B01]) — a rebind moves both doors at
    // once. A refusal's tooltip carries it too: the chord is still what would
    // press this button.
    <TugTooltip content={label} shortcut={commandShortcut(TUG_ACTIONS.TOGGLE_DICTATION)}>
      <TugPushButton
        className={cn("tug-dictation-button", className)}
        {...rest}
        data-testid="tug-dictation-button"
        // The face, as an attribute CSS reads ([L06]). `data-dictation-id` is
        // what an app-test names the live session by when it pushes events in.
        data-mode={face.mode}
        data-dictation-id={face.sessionId ?? undefined}
        subtype="icon"
        size={size}
        // `ghost`, not "quiet" — there is no `quiet` emphasis on `TugButton`
        // (`filled | outlined | ghost | tinted | primary`), and `ghost` is the
        // low-emphasis one. Which is the right read anyway: the mic stands
        // beside a filled Submit, and two filled controls in one Z5 row would
        // give the eye nothing to calibrate the primary action against.
        emphasis="ghost"
        role="action"
        focusGroup={focusGroup}
        focusOrder={focusOrder}
        aria-label={label}
        // `finishing` counts as pressed: the session has not ended, the wave
        // is still showing, and a press during it is ignored ([B03]).
        aria-pressed={live || finishing}
        // Not `disabled`: a refused mic must still be pressable ([L31], [P07]).
        refused={refused}
        disabled={disabled}
        // The press is the chord's command, sent to the responder that owns
        // it; the handler there runs the store's toggle with this mic's
        // composer and handle.
        action={TUG_ACTIONS.TOGGLE_DICTATION}
        target={owner}
        icon={<Mic size={size === "lg" ? 16 : size === "sm" ? 14 : 13} strokeWidth={2.5} />}
        // `busy` for every live-ish phase — starting, preparing, live and
        // finishing — because the button says "the system is listening, getting
        // ready to, or settling what it heard" with one glyph. A phase edge
        // happens a handful of times in a session, so a render per edge is
        // cheaper than the hand-written attribute the Submit button needs.
        activity={busy ? "busy" : undefined}
        activityIcon={
          <TugProgressIndicator
            variant="wave"
            state="running"
            tone="inherit"
            size={14}
          />
        }
      />
    </TugTooltip>
  );
}
