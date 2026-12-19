/**
 * spike-cycle-shelf.tsx — how should the Cycles & Arcs card list the cycles
 * set aside, and let each be brought back or dropped?
 *
 * Today's Shelved section gives each cycle two lines: its bare name with the
 * project as a capitals eyebrow at the far right, then `21 of 22 landed, 1 to
 * brief` and an Unshelve button. It names a cycle the way nothing else on the
 * card does, and it has no Drop: a shelved cycle the user is done with must
 * be unshelved before it can be dropped.
 *
 * Each option draws the same shelved cycles, named as the open cycles'
 * headers are to be named (the chosen header: the emblem in its disc, the
 * project and count as an eyebrow, the name under it at body size, wrapping
 * once), with Unshelve and Drop All… on every row. The rows are live: Unshelve takes the row away,
 * Drop All… raises the confirm the open cycles use, and Reset puts the shelf
 * back.
 */

import "./spike.css";
import "./spike-cycle-header-fit.css";
import "./spike-cycle-shelf.css";

import React, { useState } from "react";
import { ArchiveRestore, ChevronDown, Trash2 } from "lucide-react";

import { CycleRailOptions } from "@/components/tugways/cycle-surface/cycle-rail";
import "@/components/tugways/cycle-surface/cycle-rail.css";
import "@/components/tugways/cycle-surface/cycle-surface.css";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugPushButton } from "@/components/tugways/tug-push-button";

import { FitDisc, FitStack, type FitCycle } from "./spike-cycle-header-fit";
import type { SpikeDef } from "./spike-registry";

/** The user's shelved cycles, and one longer than any yet. */
const SHELVED: readonly FitCycle[] = [
  { id: "s0000001", project: "buckaroo", name: "Tested investment cases", emblem: "shield", tint: 2, landed: 21, total: 22, unbriefed: 1 },
  { id: "s0000002", project: "buckaroo", name: "Research bench", emblem: "telescope", tint: 6, landed: 13, total: 20, unbriefed: 5 },
  { id: "s0000003", project: "liven", name: "Turning flat members", emblem: "hand", tint: 3, landed: 0, total: 2, unbriefed: 0 },
  { id: "s0000004", project: "liven", name: "Forms on a face", emblem: "mask", tint: null, landed: 1, total: 2, unbriefed: 0 },
  { id: "s0000005", project: "liven", name: "Hand in depth", emblem: "footprints", tint: 7, landed: 0, total: 1, unbriefed: 0 },
  { id: "s0000006", project: "liven", name: "Emoji cast", emblem: "popper", tint: 1, landed: 0, total: 16, unbriefed: 0 },
  {
    id: "s0000007",
    project: "kocienda-dot-com",
    name: "Writing archive migration and redirects",
    emblem: "scroll",
    tint: 5,
    landed: 104,
    total: 120,
    unbriefed: 14,
  },
];

/** What Drop All would drop: every entry that has not landed, briefed or not. */
function notStarted(c: FitCycle): number {
  return c.total - c.landed + c.unbriefed;
}

/** The shelf's live state: what is still on it, and which row is confirming a drop. */
function useShelf(): {
  rows: readonly FitCycle[];
  confirming: string | null;
  said: string | null;
  unshelve: (c: FitCycle) => void;
  askDrop: (c: FitCycle) => void;
  drop: (c: FitCycle) => void;
  cancel: () => void;
  reset: () => void;
} {
  const [rows, setRows] = useState<readonly FitCycle[]>(SHELVED);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  return {
    rows,
    confirming,
    said,
    unshelve: (c) => {
      setRows((r) => r.filter((x) => x.id !== c.id));
      setConfirming(null);
      setSaid(`${c.project}:${c.name} is back among the open cycles.`);
    },
    askDrop: (c) => setConfirming(c.id),
    drop: (c) => {
      setRows((r) => r.filter((x) => x.id !== c.id));
      setConfirming(null);
      setSaid(`${c.project}:${c.name} was dropped; it is listed under Dropped.`);
    },
    cancel: () => setConfirming(null),
    reset: () => {
      setRows(SHELVED);
      setConfirming(null);
      setSaid(null);
    },
  };
}

type Shelf = ReturnType<typeof useShelf>;

/** The cycle as the chosen header names it: its disc, then the eyebrow and the name. */
function ShelfHead({ c, project = true }: { c: FitCycle; project?: boolean }): React.ReactElement {
  return (
    <>
      <FitDisc c={c} />
      <FitStack c={c} count project={project} size="md" />
    </>
  );
}

/** The confirm a Drop All… raises, under its row, as an open cycle's foot raises it. */
function ShelfConfirm({ c, shelf }: { c: FitCycle; shelf: Shelf }): React.ReactElement | null {
  if (shelf.confirming !== c.id) return null;
  const n = notStarted(c);
  return (
    <div className="sp-shelf-confirm" role="group" aria-label={`Drop ${c.name}`}>
      <span className="sp-shelf-confirm-words">
        Drop the {n} {n === 1 ? "entry" : "entries"} not landed, and close the cycle? Nothing undrops.
      </span>
      <span className="sp-shelf-confirm-verbs">
        <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={shelf.cancel}>
          Cancel
        </TugPushButton>
        <TugPushButton size="2xs" subtype="text" emphasis="outlined" role="danger" onClick={() => shelf.drop(c)}>
          Drop All
        </TugPushButton>
      </span>
    </div>
  );
}

/** The `…` a row ends on: Unshelve, then Drop All…. */
function ShelfMenu({ c, shelf }: { c: FitCycle; shelf: Shelf }): React.ReactElement {
  return (
    <CycleRailOptions
      name={c.name}
      items={[
        { id: "unshelve", label: "Unshelve" },
        { id: "drop-all", label: "Drop All…" },
      ]}
      onSelect={(id) => (id === "unshelve" ? shelf.unshelve(c) : shelf.askDrop(c))}
    />
  );
}

/** A: each cycle as a folded open cycle's header, its verbs in its `…`. */
function RowsAsHeaders({ shelf }: { shelf: Shelf }): React.ReactElement {
  return (
    <>
      {shelf.rows.map((c) => (
        <div key={c.id} className="sp-shelf-row" data-style="headers">
          <div className="sp-shelf-line">
            <ShelfHead c={c} />
            <ShelfMenu c={c} shelf={shelf} />
          </div>
          <ShelfConfirm c={c} shelf={shelf} />
        </div>
      ))}
    </>
  );
}

/** B: the header, and under it the two verbs, always there. */
function RowsWithVerbs({ shelf }: { shelf: Shelf }): React.ReactElement {
  return (
    <>
      {shelf.rows.map((c) => (
        <div key={c.id} className="sp-shelf-row" data-style="verbs">
          <div className="sp-shelf-line">
            <ShelfHead c={c} />
          </div>
          <div className="sp-shelf-verbs">
            <TugPushButton size="2xs" subtype="icon-text" emphasis="ghost" icon={<ArchiveRestore />} onClick={() => shelf.unshelve(c)}>
              Unshelve
            </TugPushButton>
            <TugPushButton size="2xs" subtype="icon-text" emphasis="ghost" role="danger" icon={<Trash2 />} onClick={() => shelf.askDrop(c)}>
              Drop All…
            </TugPushButton>
          </div>
          <ShelfConfirm c={c} shelf={shelf} />
        </div>
      ))}
    </>
  );
}

/** C: grouped under each project, so a row names only its cycle. */
function RowsByProject({ shelf }: { shelf: Shelf }): React.ReactElement {
  const projects = [...new Set(shelf.rows.map((c) => c.project))];
  return (
    <>
      {projects.map((p) => (
        <div key={p} className="sp-shelf-group">
          <span className="sp-fit-eyebrow sp-shelf-group-head">{p}</span>
          {shelf.rows
            .filter((c) => c.project === p)
            .map((c) => (
              <div key={c.id} className="sp-shelf-row" data-style="grouped">
                <div className="sp-shelf-line">
                  <ShelfHead c={c} project={false} />
                  <ShelfMenu c={c} shelf={shelf} />
                </div>
                <ShelfConfirm c={c} shelf={shelf} />
              </div>
            ))}
        </div>
      ))}
    </>
  );
}

/** D: a quiet list, one line each, the verbs as icons that show under the pointer. */
function RowsQuiet({ shelf }: { shelf: Shelf }): React.ReactElement {
  return (
    <>
      {shelf.rows.map((c) => (
        <div key={c.id} className="sp-shelf-row" data-style="quiet">
          <div className="sp-shelf-line">
            <ShelfHead c={c} />
            <span className="sp-shelf-quiet-verbs">
              <TugIconButton size="2xs" icon={<ArchiveRestore />} aria-label={`Unshelve ${c.name}`} tooltip="Unshelve" onClick={() => shelf.unshelve(c)} />
              <TugIconButton size="2xs" role="danger" icon={<Trash2 />} aria-label={`Drop ${c.name}`} tooltip="Drop All…" onClick={() => shelf.askDrop(c)} />
            </span>
          </div>
          <ShelfConfirm c={c} shelf={shelf} />
        </div>
      ))}
    </>
  );
}

type ShelfStyle = "headers" | "verbs" | "grouped" | "quiet";

const SHELF_STYLES: readonly { key: ShelfStyle; label: string; note: string; Rows: (p: { shelf: Shelf }) => React.ReactElement }[] = [
  {
    key: "headers",
    label: "A · Folded headers, verbs in the …",
    note: "Each shelved cycle looks as it did open, folded: the disc, the eyebrow and the name, and the … that now holds Unshelve and Drop All….",
    Rows: RowsAsHeaders,
  },
  {
    key: "verbs",
    label: "B · Folded headers, the verbs always shown",
    note: "A, with Unshelve and Drop All… as quiet buttons under the name, so nothing is behind a menu. Two lines a cycle.",
    Rows: RowsWithVerbs,
  },
  {
    key: "grouped",
    label: "C · Grouped by project",
    note: "The project is said once, over its cycles, and each row's eyebrow carries only its count; verbs in the …. Fewest words when a project shelves several.",
    Rows: RowsByProject,
  },
  {
    key: "quiet",
    label: "D · Verbs under the pointer",
    note: "A's row with no …: Unshelve and Drop show as icons at its end under the pointer or keyboard focus, and the row is otherwise still.",
    Rows: RowsQuiet,
  },
];

/** The Shelved section, as the card draws it open, in one style. */
function ShelfCard({ style }: { style: (typeof SHELF_STYLES)[number] }): React.ReactElement {
  const shelf = useShelf();
  const { Rows } = style;
  return (
    <div className="sp-emblem-block">
      <span className="sp-cs-join-label">{style.label}</span>
      <span className="sp-emblem-label">{style.note}</span>
      <div className="sp-shelf-card" data-style={style.key}>
        <div className="sp-shelf-head">
          <ChevronDown size={14} aria-hidden="true" />
          <span className="sp-fit-eyebrow">Shelved</span>
          <span className="sp-shelf-head-count">{shelf.rows.length}</span>
        </div>
        <Rows shelf={shelf} />
        {shelf.rows.length === 0 ? <span className="sp-emblem-label">Nothing is shelved.</span> : null}
      </div>
      <div className="sp-shelf-foot">
        {shelf.said !== null ? <span className="sp-emblem-label">{shelf.said}</span> : <span />}
        <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={shelf.reset}>
          Reset
        </TugPushButton>
      </div>
    </div>
  );
}

function SpikeCycleShelf(): React.ReactElement {
  return (
    <div className="sp-content">
      <section className="sp-section">
        <h2 className="sp-section-title">The Shelved section, named as the open cycles are, with Drop</h2>
        <span className="sp-emblem-label">
          Each option draws the user&rsquo;s six shelved cycles and one longer than any yet, at 360 px, named as the
          chosen header names a cycle: the emblem in its disc, the project and count as an eyebrow, and the name
          under it at body size, wrapping once. Every row can be unshelved or dropped; Drop All… asks first.
        </span>
        {SHELF_STYLES.map((s) => (
          <ShelfCard key={s.key} style={s} />
        ))}
      </section>
    </div>
  );
}

export const spike: SpikeDef = {
  name: "cycle-shelf",
  title: "Cycle Shelf",
  blurb: "How should the Cycles & Arcs card list shelved cycles, and let each be unshelved or dropped?",
  icon: "Archive",
  size: {
    min: { width: 420, height: 350 },
    preferred: { width: 520, height: 720 },
  },
  component: () => <SpikeCycleShelf />,
};
