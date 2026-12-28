/**
 * ChecklistBody — a checklist opened: its items with their checkboxes, a
 * field to add one, and whether they are done in order.
 *
 * One body for every surface that opens a checklist, on a cycle or on none.
 * In an ordered list only the first open item's checkbox is live, and the
 * others say which comes first. Unchecking a done item puts it back, and so
 * does Put Back on one that was dropped or made a sketch. Whether the list is
 * still waiting on its cycle is not asked: an item done early breaks nothing.
 *
 * An item too big for a list becomes a sketch: the press opens a new Session
 * card on the list's project with the item's words in its composer, unsent,
 * by the shell's `open-in-new-session`, as a stub's Brief does. The press
 * writes no record. The item is settled when a sketch is recorded for it.
 *
 * No other press changes anything here either: each is a control action on
 * the record, and its change comes back on the changeset feed and redraws the
 * body. A refusal is said under the part that was pressed.
 *
 * Laws: [L02] refusals enter through their hook; [L06] an item's state is a
 *       `data-*` attribute and CSS; [L11] the checkboxes and the segmented
 *       control emit and the body's responder sends; [L16] pairings declared;
 *       [L19] component authoring guide; [L20] the checkbox, the field and
 *       the buttons keep their own tokens; [L31] a refused press says why
 *       where it was pressed; [L40] what may be checked is the record's to
 *       refuse.
 *
 * @module components/tugways/cycle-surface/checklist-body
 */

import "./cycle-surface.css";
import "./checklist-body.css";

import React, { useContext, useId, useState } from "react";
import { PenLine, RotateCcw, X } from "lucide-react";

import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import {
  checklistSketchPrompt,
  readChecklist,
  type ChecklistItemRead,
} from "@/components/tugways/cycle-surface/checklist-read";
import { WorkRefusal } from "@/components/tugways/cycle-surface/work-refusal";
import { FollowedCardContext } from "@/components/tugways/followed-card";
import { TugCheckbox } from "@/components/tugways/tug-checkbox";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugInput } from "@/components/tugways/tug-input";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import type { ChecklistWire } from "@/lib/changeset-types";
import { sendChecklistAdd, sendWorkPartPress, sendWorkPress, WORK_ITSELF } from "@/lib/work-press";

const ORDERS = [
  { value: "any", label: "Any order" },
  { value: "ordered", label: "In order", tooltip: "Only the first open item can be checked" },
];

export interface ChecklistBodyProps {
  list: ChecklistWire;
  /** The checkout the record is in: where a press is sent and a session is opened. */
  projectDir: string;
  /** The title its host shows in full, so the list's name is not said twice. */
  titled?: string;
  /** Whether the user may work it here. False on a record that is only read. */
  acts: boolean;
}

export function ChecklistBody({ list, projectDir, titled, acts }: ChecklistBodyProps): React.ReactElement {
  const items = readChecklist(list);
  const live = acts && list.state !== "dropped";
  const uid = useId();
  const orderId = `${uid}:order`;
  const senderOf = (n: number): string => `${uid}:${n}`;
  const { ResponderScope, responderRef } = useResponderForm({
    toggle: Object.fromEntries(
      items.map((item) => [
        senderOf(item.n),
        (on: boolean) =>
          sendWorkPartPress(on ? "checklist_check" : "checklist_put_back", projectDir, list.id, item.n),
      ]),
    ),
    selectValue: {
      [orderId]: (value) =>
        sendWorkPress(value === "ordered" ? "checklist_ordered" : "checklist_unordered", projectDir, list.id),
    },
  });
  return (
    <ResponderScope>
      <div
        className="checklist-body"
        data-slot="checklist-body"
        data-checklist={list.id}
        data-state={list.state}
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        {list.name !== titled ? (
          <span className="checklist-body-name" data-slot="checklist-name">
            {list.name}
          </span>
        ) : null}
        {items.length > 0 ? (
          items.map((item) => (
            <ChecklistItem
              key={item.n}
              item={item}
              list={list}
              projectDir={projectDir}
              senderId={senderOf(item.n)}
              live={live}
            />
          ))
        ) : (
          <span className="cycle-surface-quiet" data-slot="checklist-no-items">
            No items yet
          </span>
        )}
        {live ? <ChecklistAdd id={list.id} projectDir={projectDir} /> : null}
        {/* A standing list takes whatever comes, so it is not asked for an order. */}
        {live && list.state !== "standing" ? (
          <div className="checklist-body-order" data-slot="checklist-order">
            <TugSegmentedControl
              size="2xs"
              items={ORDERS}
              value={list.ordered ? "ordered" : "any"}
              senderId={orderId}
              aria-label="Whether the items are done in order"
            />
          </div>
        ) : null}
        <WorkRefusal id={list.id} part={WORK_ITSELF} />
      </div>
    </ResponderScope>
  );
}

function ChecklistItem({
  item,
  list,
  projectDir,
  senderId,
  live,
}: {
  item: ChecklistItemRead;
  list: ChecklistWire;
  projectDir: string;
  senderId: string;
  live: boolean;
}): React.ReactElement {
  const followed = useContext(FollowedCardContext);
  const { n, text, state } = item;
  const box = (
    // The span takes the hover a disabled checkbox does not.
    <span className="checklist-body-box">
      <TugCheckbox
        size="sm"
        checked={state === "done"}
        disabled={!live || item.press === undefined}
        senderId={senderId}
        aria-label={text}
      />
    </span>
  );
  return (
    <div className="checklist-body-item" data-slot="checklist-item" data-item={n} data-state={state}>
      {live && item.held !== undefined ? <TugTooltip content={item.held}>{box}</TugTooltip> : box}
      <span className="checklist-body-words">
        <span className="checklist-body-text">{text}</span>
        {item.became !== undefined ? <span className="cycle-surface-quiet">{item.became}</span> : null}
        <WorkRefusal id={list.id} part={n} />
      </span>
      {!live ? null : state === "open" ? (
        <>
          <TugIconButton
            size="2xs"
            icon={<PenLine />}
            aria-label={`Make a sketch of ${text}`}
            tooltip="Too big for a list: make it a sketch in a new session"
            onClick={() =>
              dispatchCommand(TUG_ACTIONS.OPEN_IN_NEW_SESSION, {
                prompt: checklistSketchPrompt(list, item),
                ...(projectDir !== "" ? { projectDir } : {}),
                ...(followed !== null ? { originCardId: followed } : {}),
              })
            }
          />
          <TugIconButton
            size="2xs"
            icon={<X />}
            aria-label={`Drop ${text}`}
            tooltip="Drop"
            onClick={() => sendWorkPartPress("checklist_drop_item", projectDir, list.id, n)}
          />
        </>
      ) : state !== "done" ? (
        <TugIconButton
          size="2xs"
          icon={<RotateCcw />}
          aria-label={`Put back ${text}`}
          tooltip="Put Back"
          onClick={() => sendWorkPartPress("checklist_put_back", projectDir, list.id, n)}
        />
      ) : null}
    </div>
  );
}

/**
 * The field that adds an item. It keeps the keyboard, so several can be added
 * in a row. It and its button are focus stops of a group of their own, which
 * Tab reaches after its host's.
 */
function ChecklistAdd({ id, projectDir }: { id: string; projectDir: string }): React.ReactElement {
  const [draft, setDraft] = useState("");
  const text = draft.trim();
  const group = `checklist-add-${id}`;
  const add = (): void => {
    if (text === "") return;
    sendChecklistAdd(projectDir, id, text);
    setDraft("");
  };
  return (
    <div className="checklist-body-add" data-slot="checklist-add">
      <TugInput
        size="sm"
        value={draft}
        placeholder="Add an item"
        aria-label="Add an item"
        focusGroup={group}
        focusOrder={0}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          add();
        }}
      />
      <TugPushButton
        size="sm"
        subtype="text"
        emphasis="outlined"
        disabled={text === ""}
        focusGroup={group}
        focusOrder={1}
        onClick={add}
      >
        Add
      </TugPushButton>
    </div>
  );
}
