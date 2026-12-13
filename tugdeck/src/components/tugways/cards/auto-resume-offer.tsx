/**
 * AutoResumeOffer — the auto-resume after a usage limit, drawn on the row
 * that refused: the plain session's usage-limit notice, or an arc's stop
 * receipt ([B04], [B10]).
 *
 * The scheduler in tugcast owns the resume; this reads its state for the
 * card's session from {@link autoResumeStore} and draws one of four:
 *
 * | State  | Says                                              | Buttons                     |
 * |--------|---------------------------------------------------|-----------------------------|
 * | Armed  | Resumes automatically in 2h 14m (9:10 PM)          | Cancel auto-resume (asks)   |
 * | Off    | Resets at 9:10 PM                                  | Resume, Auto-Resume         |
 * | Missed | The limit reset at 9:10 PM (or Friday at 9:10 PM)  | Resume now, Not now         |
 * | Done   | Resumed automatically at 9:11 PM                   | none                        |
 *
 * **Only the anchored row.** The host passes `matches`, which says whether
 * the entry belongs to *this* row — the notice whose message the refusal was,
 * or the receipt whose arc and reset it names — so an older notice further up
 * the transcript stays plain. The frozen row's own text is never written to.
 *
 * **The countdown is a text node a timer rewrites** ([L06]): a ref and an
 * interval, never React state, so a minute's tick re-renders nothing.
 *
 * Laws: [L02] the store through `useSyncExternalStore`; [L06] the countdown
 * through the DOM.
 */

import "./auto-resume-offer.css";

import React, { useCallback, useContext, useEffect, useRef } from "react";
import { TimerReset } from "lucide-react";

import { TugInlineDialog } from "@/components/tugways/tug-inline-dialog";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import {
  TugConfirmPopover,
  type TugConfirmPopoverHandle,
} from "@/components/tugways/tug-confirm-popover";
import { CardIdContext } from "@/lib/card-id-context";
import { cardSessionBindingStore } from "@/lib/card-session-binding-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  type AutoResumeEntry,
  autoResumeLine,
  autoResumeSleepLine,
  autoResumeStore,
} from "@/lib/auto-resume-store";

/** How often the armed countdown's text is rewritten. */
const COUNTDOWN_TICK_MS = 15_000;

export const AUTO_RESUME_TITLES: Record<AutoResumeEntry["state"], string> = {
  armed: "Auto-resume is on",
  off: "Resume when the limit resets",
  missed: "Resume now?",
  done: "Resumed",
};

/** The card's bound session, read from the binding store ([L02]). */
function useCardSession(): string | null {
  const cardId = useContext(CardIdContext);
  return useSyncExternalStore(
    cardSessionBindingStore.subscribe,
    () =>
      cardId === null ? null : (cardSessionBindingStore.getBinding(cardId)?.tugSessionId ?? null),
    () => null,
  );
}

export interface AutoResumeOfferProps {
  /** Whether the session's entry belongs to this row. */
  matches: (entry: AutoResumeEntry) => boolean;
  /**
   * What the row draws when the session has no entry of its own — an arc
   * receipt's plain Resume, for a stop the scheduler holds nothing for.
   */
  fallback?: React.ReactNode;
}

export function AutoResumeOffer({
  matches,
  fallback = null,
}: AutoResumeOfferProps): React.ReactElement | null {
  const session = useCardSession();
  const entry = useSyncExternalStore(
    autoResumeStore.subscribe,
    () => (session === null ? null : autoResumeStore.get(session)),
    () => null,
  );
  if (session === null || entry === null || !matches(entry)) return <>{fallback}</>;
  return <AutoResumeOfferBody session={session} entry={entry} />;
}

function AutoResumeOfferBody({
  session,
  entry,
}: {
  session: string;
  entry: AutoResumeEntry;
}): React.ReactElement {
  const lineRef = useRef<HTMLSpanElement | null>(null);
  const confirmRef = useRef<TugConfirmPopoverHandle | null>(null);

  // The countdown: rewrite the line in place while armed ([L06]).
  useEffect(() => {
    if (entry.state !== "armed") return;
    const write = (): void => {
      if (lineRef.current !== null) lineRef.current.textContent = autoResumeLine(entry, Date.now());
    };
    write();
    const handle = setInterval(write, COUNTDOWN_TICK_MS);
    return () => clearInterval(handle);
  }, [entry]);

  const resumeNow = useCallback(() => {
    autoResumeStore.resumeNow(session);
  }, [session]);
  const arm = useCallback(() => {
    autoResumeStore.arm(session);
  }, [session]);
  const notNow = useCallback(() => {
    autoResumeStore.cancel(session);
  }, [session]);
  const askCancel = useCallback(() => {
    void confirmRef.current?.confirm().then((confirmed) => {
      if (confirmed) autoResumeStore.cancel(session);
    });
  }, [session]);

  let actions: React.ReactNode = null;
  switch (entry.state) {
    case "armed":
      actions = (
        <TugConfirmPopover
          ref={confirmRef}
          message="Turn off auto-resume? You can resume by hand when the limit resets."
          confirmLabel="Turn off"
          cancelLabel="Keep it on"
        >
          <TugPushButton
            emphasis="outlined"
            role="action"
            size="xs"
            onClick={askCancel}
            data-testid="auto-resume-cancel"
          >
            Cancel auto-resume
          </TugPushButton>
        </TugConfirmPopover>
      );
      break;
    case "off":
      actions = (
        <>
          <TugPushButton
            emphasis="primary"
            role="action"
            size="xs"
            onClick={resumeNow}
            data-testid="auto-resume-resume"
          >
            Resume
          </TugPushButton>
          {entry.resetsAt !== null ? (
            <TugPushButton
              emphasis="outlined"
              role="action"
              size="xs"
              onClick={arm}
              data-testid="auto-resume-arm"
            >
              Auto-Resume
            </TugPushButton>
          ) : null}
        </>
      );
      break;
    case "missed":
      actions = (
        <>
          <TugPushButton
            emphasis="primary"
            role="action"
            size="xs"
            onClick={resumeNow}
            data-testid="auto-resume-now"
          >
            Resume now
          </TugPushButton>
          <TugPushButton
            emphasis="outlined"
            role="action"
            size="xs"
            onClick={notNow}
            data-testid="auto-resume-not-now"
          >
            Not now
          </TugPushButton>
        </>
      );
      break;
    case "done":
      break;
  }

  const line = autoResumeLine(entry, Date.now());
  // Keep-awake let go for a low battery: said quietly, under the countdown.
  const sleepLine = autoResumeSleepLine(entry);
  return (
    <TugInlineDialog
      icon={<TimerReset />}
      title={AUTO_RESUME_TITLES[entry.state]}
      className="auto-resume-offer"
      data-auto-resume-state={entry.state}
      description={
        line.length > 0 ? (
          <>
            <span ref={lineRef} className="auto-resume-offer-line" data-tugx-findable="">
              {line}
            </span>
            {sleepLine.length > 0 ? (
              <span className="auto-resume-offer-sleep" data-tugx-findable="">
                {sleepLine}
              </span>
            ) : null}
          </>
        ) : undefined
      }
      trailing={actions}
    />
  );
}
