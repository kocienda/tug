/**
 * `ShellLiveBand` — what a `$`-route command's block says about its run: how
 * long it has run and how long ago it last printed, and, once the shell has
 * asked about it, the question with its two answers.
 *
 * It is the `progress` of the exchange's `BlockChrome`, so it shows whether
 * the block is collapsed or open, and it stays when the command ends, at the
 * height it ran at: the reading then says how long the command ran and how
 * much it printed. The reading is a notice band, in the `progress` tone while
 * the command runs.
 * The question is a second row under it: "No output for 2 minutes. This
 * command might be stuck." with **Terminate** and **Keep Waiting**. Neither
 * button is pressed for the user: an unanswered question leaves the command
 * running. Only a press takes the row away. When the command prints or ends by
 * itself the row says that instead, and its buttons go.
 *
 * The shell session arrives by `RunOfferShellContext`, the door a runnable
 * offer's frame takes it through. Outside a provider, as on a shared page,
 * nothing is running and only an ended command's reading is drawn.
 *
 * Laws:
 *  - [L02] whether a question stands enters React through
 *    `useSyncExternalStore`, taken from the gesture scope's door; the snapshot is the store's own object, so a
 *    piece of output that changes nothing about the question renders nothing.
 *  - [L06] the clock is text written to the DOM once a second, never state.
 *  - [L22] the liveness store drives that write directly.
 *  - [L19] file pair, `data-slot` on the root.
 *
 * @module components/tugways/cards/shell-live-band
 */

import React from "react";

import { BlockNoticeBand } from "../blocks/block-notice";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import {
  LivenessClock,
  QUIET_KEEP_LABEL,
  QUIET_TERMINATE_LABEL,
  quietQuestion,
  quietWords,
  setLivenessReading,
  setRanReading,
} from "@/lib/run-liveness";
import type { RunQuiet } from "@/lib/run-offer-store";
import type { ShellSessionStore } from "@/lib/shell-session-store";
import { RunOfferShellContext } from "./use-run-offers";
import "./shell-live-band.css";

export interface ShellLiveBandProps {
  /** The running exchange. */
  exchangeId: string;
  /** When it started, for a reading taken before the store has one. */
  startedAtMs: number;
  /** How it ran, once it has ended: `1.2s`, and `3 lines`. */
  ran: { duration: string; printed: string } | null;
}

export const ShellLiveBand: React.FC<ShellLiveBandProps> = (props) => {
  const shell = React.useContext(RunOfferShellContext);
  if (shell === null && props.ran === null) return null;
  return <LiveBand shell={shell} {...props} />;
};

const noSubscription = (): (() => void) => () => {};

const LiveBand: React.FC<ShellLiveBandProps & { shell: ShellSessionStore | null }> = ({
  shell,
  exchangeId,
  startedAtMs,
  ran,
}) => {
  const quiet = useSyncExternalStore(
    shell?.liveness.subscribe ?? noSubscription,
    (): RunQuiet | null => shell?.liveness.quietOf(exchangeId) ?? null,
  );
  const ended = ran !== null;
  const duration = ran?.duration ?? "";
  const printed = ran?.printed ?? "";

  const clockRef = React.useRef<HTMLSpanElement | null>(null);
  React.useLayoutEffect(() => {
    const reading = clockRef.current;
    if (reading === null) return;
    if (ended) {
      setRanReading(reading, duration, printed);
      return;
    }
    if (shell === null) return;
    const point = (): void => {
      const live = shell.liveness.get();
      const mine = live !== null && live.exchangeId === exchangeId ? live : null;
      setLivenessReading(
        reading,
        mine?.startedAtMs ?? startedAtMs,
        mine?.lastOutputAtMs ?? null,
        Date.now(),
      );
    };
    point();
    const release = shell.liveness.subscribe(point);
    const clock = new LivenessClock(() => reading.parentElement);
    clock.check();
    return () => {
      release();
      clock.stop();
    };
  }, [shell, exchangeId, startedAtMs, ended, duration, printed]);

  return (
    <div data-slot="shell-live-band" className="shell-live-band">
      <BlockNoticeBand
        tone={ended ? "info" : "progress"}
        maxLines={1}
        says="line"
        text={<span ref={clockRef} className="shell-live-clock" data-type-role="measure" />}
      />
      {quiet !== null ? (
        <div
          data-slot="shell-quiet-band"
          className="shell-quiet-band"
          data-type-depth="inner"
          data-over={quiet.over !== undefined ? "" : undefined}
          role="group"
          aria-label="This command has gone quiet"
        >
          {/* The question holds the row's size under whatever it says next. */}
          <span className="shell-quiet-text" data-type-role="line" data-question={quietQuestion(quiet.quietMs)}>
            <span className="shell-quiet-words">{quietWords(quiet)}</span>
          </span>
          <span className="shell-quiet-actions">
            <TugPushButton
              data-slot="shell-quiet-terminate"
              emphasis="outlined"
              size="xs"
              onClick={() => shell?.kill()}
            >
              {QUIET_TERMINATE_LABEL}
            </TugPushButton>
            <TugPushButton
              data-slot="shell-quiet-keep"
              emphasis="outlined"
              size="xs"
              onClick={() => shell?.keepWaiting()}
            >
              {QUIET_KEEP_LABEL}
            </TugPushButton>
          </span>
        </div>
      ) : null}
    </div>
  );
};
