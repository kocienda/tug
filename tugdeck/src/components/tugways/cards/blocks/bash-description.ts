/**
 * A Bash call's description as its header shows it.
 *
 * The block and Find's projection both go through this, so they agree on
 * which calls have a description to show.
 *
 * @module components/tugways/cards/blocks/bash-description
 */

/** The description trimmed, and absent when there is nothing to read. */
export function bashDescription(description: string | undefined): string | undefined {
  const text = description?.trim();
  return text === undefined || text === "" ? undefined : text;
}
