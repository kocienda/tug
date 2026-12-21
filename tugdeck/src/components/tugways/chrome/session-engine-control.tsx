/**
 * `SessionEngineControl` — the Session card's AI Engine control in the Z4B
 * strip: a choice between Claude Code and OpenAI Codex, the selected item
 * being the engine the session runs on.
 *
 * OpenAI Codex is offered only when `codex` is installed at or above its
 * floor and the user is signed in with ChatGPT; otherwise its item is
 * disabled and its tooltip says what is missing. Choosing the other engine
 * asks for confirmation in a popover anchored to the control, and a yes hands
 * the choice to `onSwitch`. The whole control is disabled while a turn is in
 * flight, read from the turn lifecycle's published `canSubmit` — the same
 * projection the Mode, Model and Effort chips decline against — never from a
 * flag of its own. A right click opens the engine's version report.
 *
 * Laws:
 *  - [L02] the engine, `canSubmit` and the Codex facts enter through
 *    `useSyncExternalStore`.
 *  - [L06] the report's disclosure is `TugPopover`'s, opened imperatively.
 *  - [L11] the segmented control emits `selectValue`; this control's
 *    responder handles it by sender and holds no value of its own.
 *  - [L19] file pair (`.tsx` + `.css`); the root carries
 *    `data-slot="session-engine-control"`.
 *  - [L20] owns no tokens; composes `TugSegmentedControl`, `TugPopover` and
 *    the confirm popover, each keeping its own.
 *  - [L22] the confirm question is asked through `useTugConfirm`'s promise,
 *    not round-tripped through React state.
 *  - [L28] the in-flight gate is the published `canSubmit`.
 *  - [L43] the control is one focus stop in the card's cycle group.
 *
 * @module components/tugways/chrome/session-engine-control
 */

import "./session-engine-control.css";

import React, { useCallback, useId, useRef } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import {
  TugPopover,
  TugPopoverAnchor,
  TugPopoverContent,
  type TugPopoverHandle,
} from "@/components/tugways/tug-popover";
import { useResponder } from "@/components/tugways/use-responder";
import { useTugConfirm } from "@/components/tugways/use-tug-confirm";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import type { ActionEvent } from "@/components/tugways/responder-chain";
import type { CodeSessionStore } from "@/lib/code-session-store";
import {
  ENGINES,
  engineDisplayName,
  type SessionMetadataStore,
} from "@/lib/session-metadata-store";
import { codexAvailability, useOpenaiAuth } from "@/lib/openai-auth-store";

import { SessionEngineReport, useEngineVersionFacts } from "./session-route-indicator-badge";

export interface SessionEngineControlProps {
  codeSessionStore: CodeSessionStore;
  sessionMetadataStore: SessionMetadataStore;
  /** Called with the chosen engine once the user confirms the switch. */
  onSwitch: (engine: string) => void;
  /** Author the control into a focus group, as one stop. */
  focusGroup?: string;
  /** Order within {@link focusGroup}. */
  focusOrder?: number;
}

/** The question a switch asks, naming the engine it moves to. */
export function switchQuestion(engine: string): string {
  return `Switch this session to ${engineDisplayName(engine)}? The conversation comes with it.`;
}

export function SessionEngineControl({
  codeSessionStore,
  sessionMetadataStore,
  onSwitch,
  focusGroup,
  focusOrder,
}: SessionEngineControlProps): React.ReactElement {
  const facts = useEngineVersionFacts(codeSessionStore, sessionMetadataStore);
  const canSubmit = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(() => codeSessionStore.getSnapshot().canSubmit, [codeSessionStore]),
  );
  const codex = useOpenaiAuth();
  const availability = codexAvailability(codex);

  const items = ENGINES.map(({ name, displayName }) => {
    const unavailable = name === "codex" && name !== facts.engine && !availability.available;
    return {
      value: name,
      label: displayName,
      disabled: unavailable,
      tooltip: unavailable && !availability.available ? availability.reason : undefined,
    };
  });

  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<TugPopoverHandle>(null);
  const { ask, confirmPopover } = useTugConfirm({ side: "top", align: "end", showArrow: true });
  const senderId = useId();

  const { ResponderScope, responderRef } = useResponder({
    id: `session-engine-control-${senderId}`,
    actions: {
      [TUG_ACTIONS.SELECT_VALUE]: (event: ActionEvent) => {
        if (event.sender !== senderId) return;
        const next = event.value;
        if (typeof next !== "string") return;
        const current = sessionMetadataStore.getSnapshot().engine;
        if (next === current || !codeSessionStore.getSnapshot().canSubmit) return;
        const anchor = rootRef.current;
        if (anchor === null) return;
        void ask(
          { message: switchQuestion(next), confirmLabel: "Switch" },
          { anchor },
        ).then((confirmed) => {
          if (confirmed) onSwitch(next);
        });
      },
    },
  });

  const composedRef = useCallback(
    (el: HTMLDivElement | null) => {
      rootRef.current = el;
      (responderRef as (el: HTMLDivElement | null) => void)(el);
    },
    [responderRef],
  );

  const handleContextMenu = (e: React.MouseEvent): void => {
    e.preventDefault();
    popoverRef.current?.open();
  };

  return (
    <ResponderScope>
      <TugPopover ref={popoverRef}>
        <TugPopoverAnchor asChild>
          <div
            ref={composedRef}
            className="session-engine-control"
            data-slot="session-engine-control"
            data-engine={facts.engine}
            data-codex-unavailable={availability.available ? undefined : availability.reason}
            title={`${engineDisplayName(facts.engine)} ${facts.displayVersion ?? "?"} — right-click for its version report`}
            onContextMenu={handleContextMenu}
          >
            <TugSegmentedControl
              items={items}
              value={facts.engine}
              senderId={senderId}
              size="sm"
              disabled={!canSubmit}
              focusGroup={focusGroup}
              focusOrder={focusOrder}
              aria-label="AI Engine"
            />
          </div>
        </TugPopoverAnchor>
        <TugPopoverContent side="top" align="end" sideOffset={8} showArrow spaceDismisses>
          <SessionEngineReport facts={facts} codex={codex} />
        </TugPopoverContent>
      </TugPopover>
      {confirmPopover}
    </ResponderScope>
  );
}
