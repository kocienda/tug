/**
 * session-picker-new-project — where the Choose Session sheet asks what a new
 * project is called.
 *
 * It stands in the project directory strip's place while the list's "New
 * project in X" row is the selection, at the strip's height, so picking the row
 * moves nothing. Return in the field is Open.
 *
 * On a Mac with no git Tug can use there is nothing to name yet, because a new
 * project is a repository; the notice that installs git stands here instead.
 *
 * Laws: [L20] composes `TugInput` and `RepoNotice`, which keep their own
 * tokens.
 *
 * @module components/tugways/cards/session-picker-new-project
 */

import type { ReactElement } from "react";

import { TugInput } from "@/components/tugways/tug-input";

import { RepoNotice } from "./repo-notice";

export interface NewProjectFieldProps {
  /** The name so far. */
  value: string;
  onChange: (name: string) => void;
  onSubmit: () => void;
  /** The last name asked for was refused. */
  refused: boolean;
  /** The project is being made. */
  making: boolean;
  /** There is no git to make a repository with. */
  noGit: boolean;
  focusGroup: string;
  focusOrder: number;
}

export function NewProjectField({
  value,
  onChange,
  onSubmit,
  refused,
  making,
  noGit,
  focusGroup,
  focusOrder,
}: NewProjectFieldProps): ReactElement {
  if (noGit) return <RepoNotice kind="no-git" />;
  return (
    <label className="session-card-picker-field">
      <span className="session-card-picker-label">Project name</span>
      <TugInput
        size="sm"
        type="text"
        spellCheck={false}
        autoComplete="off"
        placeholder="my-project"
        aria-label="Project name"
        data-testid="session-card-picker-project-name"
        value={value}
        readOnly={making}
        validation={refused ? "invalid" : "default"}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          // Return that ends a composition is the input method's.
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onSubmit();
        }}
        focusGroup={focusGroup}
        focusOrder={focusOrder}
      />
    </label>
  );
}
