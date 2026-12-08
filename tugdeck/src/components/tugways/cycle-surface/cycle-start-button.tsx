/**
 * `CycleStartButton` — a ready entry's Start, and the menu under it.
 *
 * A press on Start leaves the entry's arc command in the prompt of the
 * Session card the surface follows, unsent (the host's `onStart`). A
 * right-click offers the other ways to take the same command:
 *
 *   - **Run in New Session** opens a Session card on the cycle's project and
 *     runs the command as its first turn, the same shell verb a command line
 *     in the transcript offers.
 *   - **Copy Command** and **Copy Command as Plain Text**, the pair every
 *     command offers: backticked with a code flavor, and bare.
 *
 * Run in This Session and Insert into Prompt are not offered, because the
 * press itself is that act, and a transcript's Share from Here… names a turn
 * this surface does not have.
 *
 * The menu is the button's own: it stops the right-click so the line under it
 * opens nothing of its own.
 *
 * **Laws:** [L11] — the items are typed actions dispatched to this button's
 * responder. [L07] — the handlers read the command from a ref at dispatch.
 *
 * @module components/tugways/cycle-surface/cycle-start-button
 */

import React, { useCallback, useMemo, useRef } from "react";
import { Play } from "lucide-react";

import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import type { CycleRead, CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import { useFollowedCard } from "@/components/tugways/followed-card";
import type { ActionEvent, ActionHandlerResult } from "@/components/tugways/responder-chain";
import type { TugEditorContextMenuEntry } from "@/components/tugways/tug-editor-context-menu";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useOptionalResponder } from "@/components/tugways/use-responder";
import { useTextSurfaceContextMenu } from "@/components/tugways/use-text-surface-context-menu";
import { ARC_COMMAND, arcCommandArgs, entryStatedArc } from "@/lib/arc-statement";
import { clipboardOriginFor } from "@/lib/clipboard-origin";
import { escapeHtml, writeCopyClipboard } from "@/lib/copy-clipboard";
import {
  newSessionModelLabel,
  newSessionModelOf,
  readNewSessionModels,
} from "@/lib/new-session-models";

/**
 * The menu under Start: the run, the same run on each model claude currently
 * serves, a rule, then the two copies. Built as the menu opens, so the model
 * rows are the live catalog's (`new-session-models.ts`) and never a list
 * written here.
 */
function startMenu(): TugEditorContextMenuEntry[] {
  return [
    { action: TUG_ACTIONS.RUN_COMMAND_IN_NEW_SESSION, label: "Run in New Session" },
    ...readNewSessionModels().map((model) => ({
      action: TUG_ACTIONS.RUN_COMMAND_IN_NEW_SESSION,
      label: newSessionModelLabel(model),
      value: { model: model.selector },
    })),
    { type: "separator" },
    { action: TUG_ACTIONS.COPY_COMMAND, label: "Copy Command" },
    { action: TUG_ACTIONS.COPY_COMMAND_AS_PLAIN_TEXT, label: "Copy Command as Plain Text" },
  ];
}

export interface CycleStartButtonProps {
  entry: CycleReadEntry;
  read: CycleRead;
  onStart: (entry: CycleReadEntry) => void;
}

export function CycleStartButton({ entry, read, onStart }: CycleStartButtonProps): React.ReactElement {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const followed = useFollowedCard();
  const args = arcCommandArgs(entryStatedArc(entry));
  const facts = useRef({ args, projectDir: read.projectDir, followed });
  facts.current = { args, projectDir: read.projectDir, followed };

  const origin = useCallback((): string | null => clipboardOriginFor(rootRef.current), []);

  const actions = useMemo(
    () => ({
      [TUG_ACTIONS.COPY_COMMAND]: (): ActionHandlerResult => {
        const command = `/${ARC_COMMAND} ${facts.current.args}`;
        writeCopyClipboard("`" + command + "`", `<code>${escapeHtml(command)}</code>`, origin(), null);
      },
      [TUG_ACTIONS.COPY_COMMAND_AS_PLAIN_TEXT]: (): ActionHandlerResult => {
        writeCopyClipboard(`/${ARC_COMMAND} ${facts.current.args}`, null, origin(), null);
      },
      // A continuation, as the transcript's: the card opens after the menu's
      // activation blink, not inside it.
      [TUG_ACTIONS.RUN_COMMAND_IN_NEW_SESSION]: (event: ActionEvent): ActionHandlerResult => {
        const { args: now, projectDir, followed: card } = facts.current;
        const model = newSessionModelOf(event.value);
        return () => {
          dispatchCommand(TUG_ACTIONS.RUN_COMMAND_IN_NEW_SESSION, {
            name: ARC_COMMAND,
            args: now,
            ...(projectDir !== "" ? { projectDir } : {}),
            ...(card !== null ? { originCardId: card } : {}),
            ...(model !== undefined ? { model } : {}),
          });
        };
      },
    }),
    [origin],
  );

  const responderId = React.useId();
  const { ResponderScope, responderRef } = useOptionalResponder({ id: responderId, actions });
  const { onMouseDown, onContextMenu, menu } = useTextSurfaceContextMenu({
    adapterRef: null,
    extraEntries: startMenu,
    hideStandardItems: () => true,
    wholeEntityTarget: () => rootRef.current,
  });
  const setRef = useCallback(
    (node: HTMLSpanElement | null): void => {
      rootRef.current = node;
      (responderRef as (node: HTMLElement | null) => void)(node);
    },
    [responderRef],
  );
  const handleContextMenu = useCallback(
    (event: React.MouseEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      onContextMenu(event.nativeEvent);
    },
    [onContextMenu],
  );

  return (
    <ResponderScope>
      <span
        ref={setRef}
        className="tug-cycle-arc-start"
        data-slot="cycle-arc-start"
        onContextMenu={handleContextMenu}
        onMouseDown={(event) => onMouseDown(event.nativeEvent)}
      >
        <TugPushButton
          size="xs"
          subtype="icon-text"
          emphasis="outlined"
          icon={<Play />}
          onClick={() => onStart(entry)}
        >
          Start
        </TugPushButton>
      </span>
      {menu}
    </ResponderScope>
  );
}
