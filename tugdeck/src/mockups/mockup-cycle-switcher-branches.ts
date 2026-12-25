/**
 * mockup-cycle-switcher-branches.ts: the other way to use a wide card, added to
 * the Cycle Switcher mockup once spreading columns was seen to tangle its wires.
 *
 * The mark most others hang from is set aside, and what is left falls into
 * branches that share no wire. Each branch is laid out by the shipping map and
 * kept whole, and the branches stand side by side in as many stacks as the
 * band has room for. Only the wires from the mark set aside run between
 * stacks, along one line over the top. It gives up one thing the map has
 * today: a depth no longer has one place across the card.
 *
 * A band it cannot make shorter is drawn exactly as it ships.
 *
 * @module mockups/mockup-cycle-switcher-branches
 */

import {
  CYCLE_MAP_WIRE_GAP,
  cycleMapGeometry,
  layoutCycleMap,
  measuresOf,
  sealCycleMap,
  type CycleMapBand,
  type CycleMapGeometry,
  type CycleMapPoint,
} from "@/components/tugways/cycle-surface/cycle-map-layout";

import { LANE, PANEL_ABOVE, PANEL_BELOW, roundPanel, tidy } from "./mockup-cycle-switcher-routes";
import type { SpreadBand, SpreadBox, SpreadStroke, WirePass } from "./mockup-cycle-switcher-layout";

const M = measuresOf("compact");
const GAP = M.colW - M.tileW;
const ROW_GAP = M.rowH - M.tileH;

/** One band with its branches side by side. */
export function layBranches(
  band: CycleMapBand,
  follows: ReadonlyMap<string, string>,
  width: number,
  open: readonly { n: number; height: number }[],
  pass: WirePass,
): SpreadBand {
  const sealed = sealCycleMap(band.sources, band.sketches, follows, band.carried);
  const whole = layoutCycleMap(sealed.entries, { room: { width, opens: false }, size: "compact" });
  // Every drawn wire, by the marks it reaches, a block's one wire for each member.
  const feeds = new Map<number, Set<number>>();
  const membersOf = (n: number, block: number | undefined): readonly number[] =>
    block === undefined ? [n] : whole.blocks[block]!.members;
  for (const w of whole.wires) {
    for (const from of membersOf(w.from, w.fromBlock)) {
      for (const to of membersOf(w.to, w.toBlock)) feeds.set(to, (feeds.get(to) ?? new Set()).add(from));
    }
  }
  const rowOf = new Map(whole.nodes.map((node) => [node.n, node.row]));
  const topOf = (members: readonly number[]): number => Math.min(...members.map((n) => rowOf.get(n) ?? 0));
  const reach = (n: number): number => [...feeds.values()].filter((froms) => froms.has(n)).length;
  const hub =
    whole.nodes
      .filter((node) => node.col === 0 && reach(node.n) > 1)
      .map((node) => node.n)
      .sort((a, b) => reach(b) - reach(a))[0] ?? null;

  // The branches: marks joined by any wire but the hub's. A block of lone
  // marks stays one block, as the map draws it now.
  const rest = sealed.entries.map((e) => e.n).filter((n) => n !== hub);
  const root = new Map(rest.map((n) => [n, n]));
  const find = (n: number): number => (root.get(n) === n ? n : find(root.get(n)!));
  for (const [to, froms] of feeds) {
    for (const from of froms) if (to !== hub && from !== hub) root.set(find(to), find(from));
  }
  for (const block of whole.blocks) {
    for (const n of block.members) if (n !== hub) root.set(find(n), find(block.members[0]!));
  }
  const groups = new Map<number, number[]>();
  for (const n of rest) groups.set(find(n), [...(groups.get(find(n)) ?? []), n]);
  const branches = [...groups.values()].sort((a, b) => topOf(a) - topOf(b));

  const lay = (members: readonly number[], room: number) => {
    const own = new Set(members);
    const entries = sealed.entries
      .filter((e) => own.has(e.n))
      .map((e) => ({ ...e, waits: e.waits.filter((w) => own.has(w)) }));
    const layout = layoutCycleMap(entries, { room: { width: room, opens: false }, size: "compact" });
    const geometry = cycleMapGeometry(layout, "compact");
    return { members, rows: layout.rows, blocked: layout.blocks.length > 0, geometry, inner: geometry.width - M.pad * 2 };
  };
  type Laid = ReturnType<typeof lay>;
  interface Pack {
    stacks: { parts: { part: Laid; row: number }[]; width: number }[];
    rows: number;
    width: number;
  }
  const narrow = branches.map((b) => lay(b, 0));
  const hubWidth = hub === null ? 0 : M.colW;
  const packInto = (count: number): Pack | null => {
    // The tallest first, each to the shortest stack, then back in reading order.
    const piles = Array.from({ length: count }, () => ({ parts: [] as Laid[], rows: 0 }));
    for (const part of [...narrow].sort((a, b) => b.rows - a.rows)) {
      const to = piles.reduce((a, b) => (b.rows < a.rows ? b : a));
      to.parts.push(part);
      to.rows += part.rows;
    }
    for (const pile of piles) pile.parts.sort((a, b) => topOf(a.members) - topOf(b.members));
    piles.sort((a, b) => topOf(a.parts[0]!.members) - topOf(b.parts[0]!.members));
    const widths = piles.map((p) => Math.max(...p.parts.map((part) => part.inner)));
    let spare = width - M.pad * 2 - hubWidth - (count - 1) * GAP - widths.reduce((a, b) => a + b, 0);
    if (spare < 0) return null;
    // A block takes the room its own stack has, then what the band has left.
    const stacks = piles.map((pile, i) => {
      const parts = pile.parts.map((p) => (p.blocked ? lay(p.members, widths[i]! + spare + M.pad * 2) : p));
      const wide = Math.max(widths[i]!, ...parts.map((p) => p.inner));
      spare -= wide - widths[i]!;
      let row = 0;
      return {
        width: wide,
        parts: parts.map((part) => {
          const at = { part, row };
          row += part.rows;
          return at;
        }),
        rows: row,
      };
    });
    return {
      stacks,
      rows: Math.max(...stacks.map((s) => s.rows)),
      width: M.pad * 2 + hubWidth + (count - 1) * GAP + stacks.reduce((sum, s) => sum + s.width, 0),
    };
  };
  let best: Pack | null = null;
  for (let count = 2; count <= branches.length; count += 1) {
    const tried = packInto(count);
    if (tried !== null && tried.rows < (best?.rows ?? whole.rows)) best = tried;
  }

  // Everything closed, in pixels.
  const boxes: SpreadBox[] = [];
  const blocks: SpreadBand["blocks"] = [];
  const strokes: SpreadStroke[] = [];
  const add = (g: CycleMapGeometry, dx: number, dy: number): void => {
    for (const b of g.boxes) boxes.push({ n: b.n, left: b.left + dx, top: b.top + dy });
    for (const b of g.blocks) {
      blocks.push({ key: b.members[0]!, left: b.left + dx, top: b.top + dy, width: b.width, height: b.height });
    }
    for (const s of g.strokes) {
      const points = s.points.map(([x, y]): CycleMapPoint => [x + dx, y + dy]);
      strokes.push({ from: s.from, to: s.to, fromAll: s.fromAll, points });
    }
  };
  const rows = best?.rows ?? whole.rows;
  // Room over the first row for the line that joins the stacks.
  const lift = best === null || hub === null ? 0 : 6;
  if (best === null) add(cycleMapGeometry(whole, "compact"), 0, 0);
  else {
    const hubY = M.pad + lift + M.tileH / 2;
    const over = M.pad + lift - 6;
    if (hub !== null) boxes.push({ n: hub, left: M.pad, top: M.pad + lift });
    let left = hubWidth;
    best.stacks.forEach((stack, i) => {
      const trunk = left + M.pad - GAP + M.lead + 4;
      for (const { part, row } of stack.parts) {
        const dy = lift + row * M.rowH;
        add(part.geometry, left, dy);
        if (hub === null) continue;
        const done = new Set<number>();
        for (const n of part.members) {
          if (feeds.get(n)?.has(hub) !== true) continue;
          const block = part.geometry.blocks.find((b) => b.members.includes(n));
          const key = block?.members[0] ?? n;
          if (done.has(key)) continue;
          done.add(key);
          const box = part.geometry.boxes.find((b) => b.n === n)!;
          const toY = dy + (block === undefined ? box.top + M.tileH / 2 : block.top + block.height / 2);
          const tip = left + (block?.left ?? box.left) - CYCLE_MAP_WIRE_GAP;
          const start = M.pad + M.tileW;
          const first = start + M.lead + 4;
          const points: CycleMapPoint[] = [[start, hubY], [first, hubY]];
          if (i > 0) points.push([first, over], [trunk, over]);
          if (box.left > M.pad + 1) {
            // Past the branch's first column the wire comes in over its row.
            const along = dy + box.top - 5;
            const turn = tip - M.head - 3;
            points.push([trunk, along], [turn, along], [turn, toY], [tip, toY]);
          } else points.push([trunk, toY], [tip, toY]);
          strokes.push({ from: hub, to: key, fromAll: [hub], points: tidy(points) });
        }
      }
      left += stack.width + GAP;
    });
  }

  // An opened arc pushes everything under its row down, and wires stretch.
  const at = new Map(boxes.map((b) => [b.n, b]));
  const opened = open
    .flatMap(({ n, height }) => {
      const box = at.get(n);
      return box === undefined ? [] : [{ n, height, box, foot: box.top + M.tileH }];
    })
    .sort((a, b) => a.foot - b.foot || a.box.left - b.box.left);
  const shift = (y: number): number =>
    y + opened.reduce((sum, o) => (y > o.foot + ROW_GAP / 2 ? sum + o.height + PANEL_BELOW : sum), 0);
  let under = 0;
  const panels = opened.map((o, i) => {
    under = opened[i - 1]?.foot === o.foot ? under + opened[i - 1]!.height + PANEL_BELOW : 0;
    const top = shift(o.foot) + PANEL_ABOVE + 1 + under;
    return { ...o, top, bottom: top + o.height };
  });
  for (const s of strokes) s.points = s.points.map(([x, y]): CycleMapPoint => [x, shift(y)]);
  const gutterOf = new Map<number, number>();
  if (pass === "around") {
    for (const s of strokes) {
      const crosses = panels.some((p) =>
        s.points.some((a, i) => {
          const b = s.points[i + 1];
          return b !== undefined && a[0] === b[0] && Math.min(a[1], b[1]) < p.top && Math.max(a[1], b[1]) > p.bottom;
        }),
      );
      if (crosses && !gutterOf.has(s.from)) gutterOf.set(s.from, gutterOf.size);
    }
    for (const s of strokes) {
      const k = gutterOf.get(s.from);
      if (k === undefined) continue;
      for (const p of panels) s.points = roundPanel(s.points, { top: p.top, foot: p.bottom }, M.pad + k * LANE, k);
    }
  }
  const gutter = gutterOf.size > 0 ? gutterOf.size * LANE + 8 : 0;
  const foot = rows === 0 ? 0 : lift + M.pad + rows * M.rowH - ROW_GAP;
  return {
    boxes: boxes.map((b) => ({ ...b, top: shift(b.top) })),
    blocks: blocks.map((b) => ({ ...b, top: shift(b.top), height: shift(b.top + b.height) - shift(b.top) })),
    strokes,
    panels: panels.map((p) => ({
      n: p.n,
      left: M.pad + gutter,
      top: p.top,
      width: width - M.pad * 2 - gutter,
      stemX: p.box.left + M.tileW / 2,
      stemTop: shift(p.box.top) + M.tileH,
    })),
    letters: sealed.letters,
    carried: band.carried,
    width: best?.width ?? cycleMapGeometry(whole, "compact").width,
    height: opened.reduce((sum, o) => sum + o.height + PANEL_BELOW, foot + (rows === 0 ? 0 : M.pad)),
    rows,
  };
}
