/**
 * own-work — the project's own open questions and checklists on the Cycles &
 * Arcs card: the spikes and lists on no cycle, a section for each kind.
 *
 * A section is an accordion of rows and stands above the card's foot, where
 * it can be moved like any other. A row opens to the body every surface opens
 * one to (`SpikeBody`, `ChecklistBody`), so it is worked where it stands. It
 * leaves the card when its record is finished or dropped, on the changeset
 * feed; a standing list never finishes, so only Drop takes it away.
 *
 * Its look is the card's (`arcs-card.css`), whose rows it stands among.
 *
 * Laws: [L02] a refused drop enters through its hook; [L11] a section's and a
 *       row's press reaches the card's responder as `toggleSection`; [L19]
 *       component authoring guide; [L20] the bodies, the menu and the buttons
 *       keep their own tokens; [L31] a refused drop says why on the row.
 *
 * @module components/arcs/own-work
 */

import "./arcs-card.css";

import React, { useState } from "react";

import { ownDropWords, type OwnList, type OwnQuestion } from "@/components/arcs/arcs-projection";
import { ChecklistBody } from "@/components/tugways/cycle-surface/checklist-body";
import { CycleRailOptions } from "@/components/tugways/cycle-surface/cycle-rail";
import { cycleSpikeRuns, spikeStanding } from "@/components/tugways/cycle-surface/cycle-read";
import { CycleSpikeButton } from "@/components/tugways/cycle-surface/cycle-start-button";
import { SpikeBody } from "@/components/tugways/cycle-surface/spike-body";
import { WorkRefusal } from "@/components/tugways/cycle-surface/work-refusal";
import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { sendWorkPress, WORK_ITSELF } from "@/lib/work-press";

export interface OwnWorkSectionProps {
  /** The section's value in the card's accordion. */
  section: string;
  /** The section's header: its title and its count. */
  header: React.ReactNode;
  rows: readonly (OwnQuestion | OwnList)[];
  /** The rows' accordion's sender id, and the rows it has open. */
  sender: string;
  open: readonly string[];
  focusGroup: string;
  /** A press on the header, which can carry the section. */
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
}

/** One kind of the project's own work, as a section of the card. */
export function OwnWorkSection({
  section,
  header,
  rows,
  sender,
  open,
  focusGroup,
  onPointerDown,
}: OwnWorkSectionProps): React.ReactElement {
  return (
    <TugAccordionItem
      value={section}
      className="arcs-section-item"
      variant="section"
      data-slot={`arcs-${section}`}
      data-section={section}
      data-section-moves=""
      onPointerDown={onPointerDown}
      trigger={header}
    >
      <TugAccordion
        type="multiple"
        value={[...open]}
        senderId={sender}
        variant="plain"
        density="compact"
        chevron="end"
        contentInset="none"
        focusGroup={focusGroup}
        className="arcs-list"
        data-slot={`arcs-${section}-list`}
        data-accordion-sender={sender}
      >
        {rows.map((row) => (
          <OwnWorkItem key={row.id} row={row} open={open.includes(row.id)} />
        ))}
      </TugAccordion>
    </TugAccordionItem>
  );
}

/**
 * One question or list: its whole title over its project and how it stands.
 * Its `…` menu holds Drop…, which raises a confirm on the row, since a whole
 * list goes at once and nothing undrops; Cancel or Escape takes it down. A
 * refused drop is said by the open body, or on the row while it is closed.
 */
function OwnWorkItem({ row, open }: { row: OwnQuestion | OwnList; open: boolean }): React.ReactElement {
  const [confirming, setConfirming] = useState(false);
  // Raised by a pointer and with no stops to ring, as a shelved cycle's is.
  useFocusTrap({ active: confirming, onEscapeDismiss: () => setConfirming(false), kbf: false });
  const pressDrop = (): void => {
    setConfirming(false);
    sendWorkPress(row.kind === "spike" ? "spike_drop" : "checklist_drop", row.dir, row.id);
  };
  return (
    <TugAccordionItem
      value={row.id}
      className="arcs-own-item"
      data-slot="arcs-own-item"
      data-kind={row.kind}
      data-work={row.id}
      data-open={open || undefined}
      fill="trailing"
      trigger={<span className="arcs-sr">{`${row.kind === "spike" ? "Question" : "Checklist"} ${row.title}`}</span>}
      trailing={
        <span className="arcs-own-row">
          <span className="arcs-own-line">
            <span className="arcs-own-title" data-slot="arcs-own-title">
              {row.title}
            </span>
            <CycleRailOptions
              name={row.title}
              items={[{ id: "drop", label: "Drop…" }]}
              onSelect={() => setConfirming(true)}
            />
          </span>
          <span className="arcs-own-note" data-slot="arcs-own-note">
            {row.note}
          </span>
          {confirming ? (
            <span className="arcs-shelved-confirm" data-slot="arcs-own-confirm" data-accordion-press="own">
              <span className="arcs-shelved-words" role="status">
                {ownDropWords(row)}
              </span>
              <span className="arcs-shelved-buttons">
                <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => setConfirming(false)}>
                  Cancel
                </TugPushButton>
                <TugPushButton size="2xs" subtype="text" emphasis="outlined" role="danger" onClick={pressDrop}>
                  Drop
                </TugPushButton>
              </span>
            </span>
          ) : null}
          {open ? null : <WorkRefusal id={row.id} part={WORK_ITSELF} />}
        </span>
      }
    >
      <div className="arcs-own-body">
        {row.kind === "spike" ? (
          <SpikeBody
            spike={row.spike}
            projectDir={row.dir}
            lead={spikeStanding(row.spike)}
            titled={row.title}
            acts
            verbs={
              cycleSpikeRuns(row.spike) ? (
                <div className="cycle-arc-verbs" data-slot="cycle-arc-verbs">
                  <CycleSpikeButton spike={row.spike} projectDir={row.dir} />
                </div>
              ) : undefined
            }
          />
        ) : (
          <ChecklistBody list={row.list} projectDir={row.dir} titled={row.title} acts />
        )}
      </div>
    </TugAccordionItem>
  );
}
