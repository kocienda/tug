/**
 * describe-commands-store — whether a Bash block's header says what the call
 * is for in plain words, as one page-wide fact.
 *
 * The setting is a tugbank value (`settings-api.ts`). This store watches its
 * domain and does two things with it:
 *
 *  - stamps {@link DESCRIBE_COMMANDS_ATTRIBUTE} on `<html>` while the switch is
 *    on. A Bash block keeps both its command and its description in the DOM,
 *    and CSS keyed on this attribute says which one shows, so flipping the
 *    switch re-renders no block ([L06]).
 *  - answers `getSnapshot` for the one reader that needs the value as data:
 *    Find's index, which projects the text that is on screen and so has to
 *    project the same one of the two ([L02]).
 *
 * It watches the bank's change callback; nothing here looks on a timer.
 *
 * @module lib/describe-commands-store
 */

import {
  DESCRIBE_COMMANDS_DOMAIN,
  DESCRIBE_COMMANDS_KEY,
  parseDescribeCommands,
} from "@/settings-api";
import type { TugbankClient } from "./tugbank-client";

/** Present on `<html>` while the switch is on; absent while it is off. */
export const DESCRIBE_COMMANDS_ATTRIBUTE = "data-describe-commands";

class DescribeCommandsStore {
  private on = false;
  private readonly listeners = new Set<() => void>();
  private detach: (() => void) | null = null;

  /** Read the bank now and follow it from here on. Call once per page. */
  install(client: TugbankClient): void {
    this.detach?.();
    this.set(parseDescribeCommands(client.get(DESCRIBE_COMMANDS_DOMAIN, DESCRIBE_COMMANDS_KEY)));
    this.detach = client.onDomainChanged((domain) => {
      if (domain !== DESCRIBE_COMMANDS_DOMAIN) return;
      this.set(parseDescribeCommands(client.get(DESCRIBE_COMMANDS_DOMAIN, DESCRIBE_COMMANDS_KEY)));
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): boolean => this.on;

  private set(on: boolean): void {
    if (typeof document !== "undefined") {
      document.documentElement.toggleAttribute(DESCRIBE_COMMANDS_ATTRIBUTE, on);
    }
    if (on === this.on) return;
    this.on = on;
    for (const listener of this.listeners) listener();
  }
}

/** The page's one reading of the switch. */
export const describeCommandsStore = new DescribeCommandsStore();
