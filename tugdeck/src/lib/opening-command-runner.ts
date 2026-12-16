/**
 * opening-command-runner — a card opened with a command holds it, unsent.
 *
 * Open in New Session adds a Session card whose reason to exist is one
 * command or prompt. The card never runs it: running it, and choosing the
 * model it runs on, is the user's act. So the runner's one job is to put the
 * text where the user will find it — the store's draft slot, which the
 * composer takes whenever it mounts — once the session can take a prompt.
 *
 * It belongs to the card's services bag and watches the session store alone:
 * the moment the replay is done and the session can submit, it parks the
 * draft, once. A command is parked as written, as a command atom and its
 * argument text, the way a clicked command is; it names no catalog, so it
 * waits on none. A plain prompt is parked as text.
 *
 * @module lib/opening-command-runner
 */

import type { CodeSessionStore } from "./code-session-store";
import { logSessionLifecycle } from "./session-lifecycle-log";

/**
 * The text a new card opens holding: a command's bare name (no slash) and its
 * argument text, or, with `prompt`, a plain prompt in `args` and an empty
 * `name`.
 */
export interface OpeningCommand {
  name: string;
  args: string;
  /**
   * The opening is a plain prompt rather than a command: `args` is the whole
   * of the draft, as written, with no command atom before it, and `name` is
   * empty. A prompt offer's Open in New Session opens one.
   */
  prompt?: boolean;
}

/**
 * Park `command` in the card's composer as soon as the session can take it.
 * Returns the disposer, which the services bag calls when it is torn down;
 * parking disposes the runner too, so it parks at most once. Nothing is ever
 * sent.
 */
export function runOpeningCommand(
  cardId: string,
  command: OpeningCommand,
  codeSessionStore: CodeSessionStore,
): () => void {
  let done = false;
  let unsubscribe: (() => void) | null = null;

  const dispose = (): void => {
    if (done) return;
    done = true;
    unsubscribe?.();
    unsubscribe = null;
  };

  const tryPark = (): void => {
    if (done) return;
    const session = codeSessionStore.getSnapshot();
    if (!session.replayEverCompleted || !session.canSubmit) return;
    dispose();
    logSessionLifecycle("opening_command.seeded", {
      card_id: cardId,
      name: command.name,
      ...(command.prompt === true ? { prompt: true } : {}),
    });
    if (command.prompt === true) codeSessionStore.insertPromptDraft(command.args);
    else codeSessionStore.insertCommandDraft(command.name, command.args);
  };

  unsubscribe = codeSessionStore.subscribe(tryPark);
  logSessionLifecycle("opening_command.armed", { card_id: cardId, name: command.name });
  tryPark();
  return dispose;
}
