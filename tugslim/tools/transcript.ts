#!/usr/bin/env bun
/*
 * transcript.ts — a reading's log as the facts both sides share, and the two
 * compared.
 *
 * A reading leaves a log a side (`tugslim/READING.md`, *AppKit beside slak*):
 * AppKit's from `tugslim-reference`, slak's from the gallery or from the
 * replay (`tugslim-tests --replay`). Each writes the same facts in its own
 * words. This reads either log into one vocabulary, a line a fact, so the
 * two are compared line for line by a machine:
 *
 *   change <name> begin effect=<e> selection=<s>     change <name> end rows=<n>
 *   change <name> later                              effect=<e>
 *   selection=<s>                                    count -> <n>
 *   add row=<r>        remove row=<r>                height row=<r>
 *   should-change -> <b>                             should-select row=<r> -> <b>
 *   is-changing selection=<s>                        did-change selection=<s>
 *   type-select search='<s>' key='<k>' -> <b>        action clickedRow=<r> selection=<s>
 *   census with=<a>-<b> n=<n> visible=<c>-<d> rows=<n>
 *   model=<titles>
 *   animation row=<r> <what> duration=<d> curve=<c>
 *
 * AppKit's side of a section is frozen as `tugslim/readings/<section>.expected`
 * from a lab take, and is taken again only when the reference or the drive
 * script changes. The replay's log is compared with it in seconds on the
 * host; a lab take's two logs are compared with each other, system by
 * system.
 *
 *   transcript.ts normalize <log>                    print a log's facts
 *   transcript.ts freeze <section>...                write .expected from the lab's native logs
 *   transcript.ts compare <section> <slak.log>       the replay against .expected
 *   transcript.ts lab <Rn>...                        each system's native log against its slak log
 *   transcript.ts times <Rn>...                      a menu or tooltip reading's delays, both sides
 *
 * A text field's readings (R38 to R41) are read a step at a time instead:
 * each press, key and menu item, what the delegate was asked and told and
 * the owner sent in it, in order, and then where it left the edit, the
 * values and the cursor (`fieldFacts`).
 *
 * A menu's readings (R42 to R48) are read a step of the drive script at a
 * time, from the `.steps` file beside the log: what opened, what closed and
 * whether it faded, what was picked and what else the owner was sent, and then
 * the item highlighted in each menu still open (`menuFacts`). Times are not
 * compared: `transcript.ts times <Rn>...` prints them side by side.
 *
 * A tooltip's readings (R49 to R55) are read a step at a time too: each that
 * opened, how soon and where, whether one went at once or faded, and whether
 * one stands as the step ends (`tipFacts`).
 *
 * `lab` compares loosely: the gallery's rows are taller than the table's, so
 * which rows stand at the view's edge differs, and the census, the rows
 * made and dropped below the first three, and the model's echo are left
 * out. The replay tiles its rows as the table does and is compared whole.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const SLIM = resolve(dirname(new URL(import.meta.url).pathname), "..");
const EXPECTED = join(SLIM, "readings");
const LAB = join(SLIM, "build", "lab");
const SYSTEMS = ["sequoia", "tahoe", "golden-gate"];

/* Where the driving starts: the first press, key or change. Everything
 * before it is the window's opening, which each side does its own way. */
const START = /^(event app replay begins|event \S+ (leftMouseDown|keyDown)\b|call owner (change|effect=|census)|action app sendAction:to:from: .* sender=menu)/;

function bool(text: string): string {
    return text.trim();
}

/* One log line, its time dropped, as a fact; null for a line that is no
 * fact both sides share. */
function fact(line: string): string | null {
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^call owner change (.+) begin effect=(\S+)(?: duration=\S+ implicit=\S+)? selection=(\S+)$/))) {
        return `change ${m[1]} begin effect=${m[2]} selection=${m[3]}`;
    }
    if ((m = line.match(/^call owner change (.+) end rows=(\d+)$/))) {
        return `change ${m[1]} end rows=${m[2]}`;
    }
    if ((m = line.match(/^call owner change (.+) in 1\.5 s$/))) {
        return `change ${m[1]} later`;
    }
    if ((m = line.match(/^call owner (effect=\S+|pair still open selection=\S+|inner pair ended rows=\d+|change skipped: no row -?\d+)$/))) {
        return m[1];
    }
    if ((m = line.match(/^state (?:table|list) selection=(\S+)$/))) {
        return `selection=${m[1]}`;
    }
    if ((m = line.match(/^delegate (?:table|list) numberOfRowsIn(?:TableView|SlakList): -> (\d+)$/))) {
        return `count -> ${m[1]}`;
    }
    if ((m = line.match(/^delegate table tableView:didAddRowView:forRow: view=\d+ row=(-?\d+)$/)) ||
        (m = line.match(/^delegate list slakList:didAddRow: row=(-?\d+)$/))) {
        return `add row=${m[1]}`;
    }
    if ((m = line.match(/^delegate table tableView:didRemoveRowView:forRow: view=\d+ row=(-?\d+)$/)) ||
        (m = line.match(/^delegate list slakList:didRemoveRow: row=(-?\d+)$/))) {
        return `remove row=${m[1]}`;
    }
    if ((m = line.match(/^delegate (?:table tableView|list slakList):heightOfRow: row=(\d+) -> /))) {
        return `height row=${m[1]}`;
    }
    if ((m = line.match(/^delegate (?:table selectionShouldChangeInTableView|list selectionShouldChangeInSlakList): -> (\S+)$/))) {
        return `should-change -> ${bool(m[1])}`;
    }
    if ((m = line.match(/^delegate (?:table tableView|list slakList):shouldSelectRow: row=(\d+) -> (\S+)$/))) {
        return `should-select row=${m[1]} -> ${m[2]}`;
    }
    if ((m = line.match(/^delegate (?:table tableView|list slakList)SelectionIsChanging: selection=(\S+)$/))) {
        return `is-changing selection=${m[1]}`;
    }
    if ((m = line.match(/^delegate (?:table tableView|list slakList)SelectionDidChange: selection=(\S+)$/))) {
        return `did-change selection=${m[1]}`;
    }
    if ((m = line.match(/^delegate (?:table tableView|list slakList):shouldTypeSelectForEvent:withCurrentSearchString: (search='.*' key='.*' -> \S+)$/))) {
        return `type-select ${m[1]}`;
    }
    if ((m = line.match(/^action owner table(Double)?Action: sender=\S+(?: via=\S+)? clickedRow=(-?\d+) selection=(\S+)$/))) {
        return `${m[1] ? "double-action" : "action"} clickedRow=${m[2]} selection=${m[3] === "-1" ? "none" : m[3]}`;
    }
    if ((m = line.match(/^state (?:table views|list layers)=(-?\d+--?\d+) n=(\d+) visible=(-?\d+--?\d+) rows=(\d+)$/))) {
        return `census with=${m[1]} n=${m[2]} visible=${m[3]} rows=${m[4]}`;
    }
    if ((m = line.match(/^state owner model=(.*)$/))) {
        return `model=${m[1]}`;
    }
    /* A row's animation: the row's own, or its clip's on a wipe (the
     * table's clip view, slak's mask). Slak holds a gap's arriving row
     * hidden with an animation from 0 to 0, where the table hides the
     * view; that one is no motion and is left out. */
    if ((m = line.match(/^state row(?:view|layer) animation (?:view|item)=\d+ row=(-?\d+) on=(\w+) (?:key=\S+ )?keyPath=(\S+) duration=(\S+) curve=(\S+) (?:kind=\S+ )?from=(\S+) to=(\S+)/))) {
        if (m[6] === "0" && m[7] === "0") {
            return null;
        }
        const on = m[2] === "row" ? "row" : "clip";
        /* Which rows a sample catches mid-motion is the sampler's luck;
         * what animates, for how long and on what curve is the change's. */
        return `animate ${on} ${m[3]} ${m[4]}s curve=${m[5]}`;
    }
    return null;
}

/* A field's line as a fact in the step it happened in, or null. */
function fieldFact(line: string): string | null {
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^delegate (\w+) (?:control|slakField):textShouldBeginEditing: -> (\w+)$/))) {
        return `  ${m[1]} should-begin -> ${m[2]}`;
    }
    if ((m = line.match(/^delegate (\w+) (?:controlText|slakField)Did(BeginEditing|Change):$/))) {
        return `  ${m[1]} ${m[2] === "Change" ? "did-change" : "did-begin"}`;
    }
    if ((m = line.match(/^delegate (\w+) (?:control|slakField):textShouldEndEditing: (text='.*' -> \w+)$/))) {
        return `  ${m[1]} should-end ${m[2]}`;
    }
    if ((m = line.match(/^delegate (\w+) (?:controlTextDidEndEditing:|slakField:didEndEditing:) movement=(\w+)$/))) {
        return `  ${m[1]} did-end ${m[2]}`;
    }
    if ((m = line.match(/^delegate (\w+) (?:control|slakField):textView:doCommandBySelector: (\S+ -> \w+)$/))) {
        return `  ${m[1]} command ${m[2]}`;
    }
    if ((m = line.match(/^action owner (field|button|segments|switch)Action: sender=(\w+)/))) {
        return `  ${m[1]} action of ${m[2]}`;
    }
    if (/^(note contextmenu NSMenuDidBeginTrackingNotification |state menu opened )/.test(line)) {
        return "  a context menu opens";
    }
    const shared = fact(line);
    return shared && /^(should-|is-changing|did-change|action|double-action)/.test(shared) ? `  list ${shared}` : null;
}

/* Which step a line begins, or null for one inside a step. A held key's
 * repeats are its first press's. */
function fieldStep(line: string): string | null {
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^event \w+ (left|right)MouseDown .*\bclicks=(\d+)/))) {
        return `${m[1]} press ${m[2]}`;
    }
    if ((m = line.match(/^event \w+ keyDown code=(\d+) char=(\S+) repeat=0 mods=(\S+)$/))) {
        return `key ${m[1]} ${m[2]} ${m[3]}`;
    }
    if ((m = line.match(/^call menu (.+)$/))) {
        return `menu ${m[1]}`;
    }
    return null;
}

/* The log less every cursor shape that was gone, or gone back, in 150 ms. */
function heldCursors(text: string): string {
    const lines = text.split("\n");
    const at = lines.flatMap((l, i) => (/ state cursor /.test(l) ? [{ i, t: Number(l.trim().split(/\s+/)[0]), shape: l.match(/cursor (\w+)/)?.[1] }] : []));
    const drop = new Set<number>();
    let shown: string | undefined;
    at.forEach((c, n) => {
        if ((n + 1 < at.length && at[n + 1].t - c.t < 150) || c.shape === shown) {
            drop.add(c.i);
        } else {
            shown = c.shape;
        }
    });
    return lines.filter((_, i) => !drop.has(i)).join("\n");
}

/* A text field's log, a step at a time. What an instant of a step looked
 * like is the sampler's luck, so of its samples only the last is kept. The
 * column a line is scrolled to is the font's, and is left as scrolled or not
 * (a native clip rests a few points in); the cursor turns wherever the
 * pointer crosses a field on its way, so only a reading of it keeps it, and
 * only a shape that held 150 ms; a look is what kind of ink there is, and
 * whether a field at rest shows what it first did. The last step is the
 * driver closing the window. What is pressed while the field's menu is open is
 * the menu's: a native menu takes it where the log does not see, and slak's
 * writes it down, so it is passed over. */
export function fieldFacts(text: string, cursors = false): string[] {
    const steps: { head: string; facts: string[]; edit: string; values: string }[] = [];
    let edit = "", values = "", edited = "none", menu = false;
    for (const raw of (cursors ? heldCursors(text) : text).split("\n")) {
        const line = raw.replace(/^\s*[0-9.]+\s+/, "");
        if (/^state menu (opened|closed) /.test(line)) {
            menu = line.startsWith("state menu opened");
        }
        const head = menu ? null : fieldStep(line);
        if (head) {
            steps.push({ head, facts: [], edit, values });
            continue;
        }
        const step = steps[steps.length - 1];
        let m: RegExpMatchArray | null;
        if ((m = line.match(/^state fields (editing=(\w+).*)$/))) {
            edited = m[2];
            edit = `  ${m[1].replace(/ typing=\w+/, "").replace(/ clipX=(\S+)/, (_, x) => (Number(x) > 6 ? " scrolled" : ""))}`;
        } else if ((m = line.match(/^state fields values (.*)$/))) {
            values = `  ${m[1]}`;
        } else if (step && cursors && (m = line.match(/^state cursor (\w+)/))) {
            step.facts.push(`  cursor ${m[1]}`);
        } else if (step && (m = line.match(/^look (\w+) (\w+) sig=\w+ ink=(-?[\d.]+)\.\.(-?[\d.]+)$/))) {
            const width = Number(m[4]) - Number(m[3]);
            const ink = Number(m[3]) < 0 ? "nothing" : width < 12 ? "a letter" : "text";
            step.facts.push(`  look ${m[1]} ${ink}${m[1] === edited ? "" : ` ${m[2]}`}`);
        } else if (step) {
            const f = fieldFact(line);
            if (f) {
                step.facts.push(f);
            }
        }
        if (step) {
            step.edit = edit;
            step.values = values;
        }
    }
    const facts: string[] = [];
    let lastEdit = "", lastValues = "";
    for (const step of steps.slice(0, -1)) {
        facts.push(step.head, ...step.facts);
        if (step.edit !== lastEdit) {
            facts.push((lastEdit = step.edit));
        }
        if (step.values !== lastValues) {
            facts.push((lastValues = step.values));
        }
    }
    return facts;
}

const isFieldLog = (text: string) => /^\s*[0-9.]+ +state fields /m.test(text);

/* What a menu's log says at a time, in one vocabulary for the two sides. */
type MenuEvent =
    | { at: number; kind: "open" | "close"; menu: string }
    | { at: number; kind: "lit"; menu: string; item: string }
    | { at: number; kind: "pick"; item: string }
    | { at: number; kind: "action"; name: string }
    | { at: number; kind: "fade"; alpha: number }
    | { at: number; kind: "input"; what: string };

function menuEvent(raw: string): MenuEvent | null {
    const split = raw.match(/^\s*([0-9.]+)\s+(.*)$/);
    if (!split) {
        return null;
    }
    const at = Number(split[1]), line = split[2];
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^delegate menu menuWillOpen: menu=(\S+)/)) || (m = line.match(/^state menu opened menu=(\S+)/))) {
        return { at, kind: "open", menu: m[1] };
    }
    if ((m = line.match(/^delegate menu menuDidClose: menu=(\S+)/)) || (m = line.match(/^state menu closed menu=(\S+)/))) {
        return { at, kind: "close", menu: m[1] };
    }
    if ((m = line.match(/^state menu now menu=(\S+) highlighted=(\S+)/))) {
        return { at, kind: "lit", menu: m[1], item: m[2] };
    }
    if ((m = line.match(/^action owner picked: item=(\S+)/)) || (m = line.match(/^action owner popupAction: .*selected=(\S+)/))) {
        return { at, kind: "pick", item: m[1] };
    }
    if ((m = line.match(/^action owner (\w+Action):/))) {
        return { at, kind: "action", name: m[1] };
    }
    if ((m = line.match(/^state menuwindow w\d+ .*\balpha=([\d.]+)/))) {
        return Number(m[1]) < 1 ? { at, kind: "fade", alpha: Number(m[1]) } : null;
    }
    if ((m = line.match(/^event menuloop (\w+(?:Down|Up))\b/))) {
        return { at, kind: "input", what: m[1] };
    }
    return null;
}

/* A step as both sides are told it: which row or offset stands for which is
 * the page's own, so a part that is no menu's is only "there". */
function menuStep(line: string): string {
    return line
        .split(" ")
        .filter((word) => !/^-?\d+$/.test(word))
        .map((word) => (/^(row\d+|background|hover|list)$/.test(word) ? "there" : word))
        .join(" ");
}

/* A menu's log, a step of the drive script at a time. A `wait` belongs to the
 * step before it. The two clocks agree within some tens of milliseconds, and
 * a step's first consequence comes later than that. */
export function menuFacts(text: string, steps: string): string[] {
    const events = text.split("\n").map(menuEvent).filter((e) => e !== null);
    const taken = steps
        .split("\n")
        .map((l) => l.match(/^\s*([0-9.]+) (.*)$/))
        .filter((m) => m !== null)
        .map((m) => ({ at: Number(m[1]), line: m[2] }))
        .filter((s) => !s.line.startsWith("wait "));
    const facts: string[] = [];
    const open: { menu: string; item: string }[] = [];
    const lit = (menu: string) => open.findLast((o) => o.menu === menu);
    taken.forEach((step, n) => {
        const until = taken[n + 1]?.at ?? Infinity;
        const told: string[] = [];
        const closed: string[] = [];
        let faded = false;
        for (const e of events) {
            if (e.at < step.at || e.at >= until) {
                continue;
            }
            if (e.kind === "fade") {
                faded = true;
            } else if (e.kind === "open") {
                open.push({ menu: e.menu, item: "none" });
                told.push(`  opens ${e.menu}`);
            } else if (e.kind === "close") {
                const which = lit(e.menu);
                if (which) {
                    open.splice(open.indexOf(which), 1);
                }
                closed.push(e.menu);
            } else if (e.kind === "lit") {
                const which = lit(e.menu);
                if (which) {
                    which.item = e.item;
                }
            } else if (e.kind === "pick") {
                told.push(`  picks ${e.item}`);
            } else if (e.kind === "action") {
                told.push(`  ${e.name}`);
            }
        }
        if (closed.length > 0) {
            told.unshift(`  closes ${closed.sort().join(" ")}${faded ? ", fading" : ""}`);
        }
        facts.push(menuStep(step.line), ...told, ...open.map((o) => `  ${o.menu}: ${o.item}`));
    });
    return facts;
}

/* The delays in a menu's log, in milliseconds: from a parent lit to its
 * submenu open, from the event that picked to the fade's start, the menu
 * closed and the action sent, and from the event that closed one with no pick
 * to its being closed. */
export function menuTimes(text: string): Record<string, number[]> {
    const times: Record<string, number[]> = { submenu: [], "pick to fade": [], "pick to closed": [], "pick to action": [], "dismiss to closed": [] };
    let input = NaN, fade = NaN, closed = NaN, lit = NaN;
    const open: string[] = [];
    for (const raw of text.split("\n")) {
        const e = menuEvent(raw);
        if (!e) {
            continue;
        }
        if (e.kind === "input") {
            input = e.at;
            fade = closed = NaN;
        } else if (e.kind === "lit" && e.menu === open[0]) {
            lit = e.item === "none" ? NaN : e.at;
        } else if (e.kind === "open") {
            if (open.length > 0 && !Number.isNaN(lit)) {
                times.submenu.push(e.at - lit);
            }
            open.push(e.menu);
        } else if (e.kind === "fade" && Number.isNaN(fade)) {
            fade = e.at;
        } else if (e.kind === "close") {
            open.splice(open.lastIndexOf(e.menu), 1);
            if (open.length === 0) {
                closed = e.at;
                times["dismiss to closed"].push(closed - input);
            }
        } else if (e.kind === "pick") {
            times["dismiss to closed"].pop();
            times["pick to fade"].push(fade - input);
            times["pick to closed"].push(closed - input);
            times["pick to action"].push(e.at - input);
        }
    }
    return times;
}

const isMenuReading = (section: string) => /^R4[2-8]\b/.test(section);
const isTipReading = (section: string) => /^(R49|R5[0-5])\b/.test(section);

/* One tooltip's stay on the screen: when it was first seen whole, its bubble,
 * the pointer then, when its fade was first seen and when it was gone or
 * another had taken its place. */
export interface TipStay {
    from: number;
    x: number;
    y: number;
    w: number;
    h: number;
    pointer: { x: number; y: number };
    fade: number | null;
    to: number;
    replaced: boolean;
}

/* A tooltip reading's log as the stays in it. AppKit's window is the bubble.
 * Slak's is larger by a margin its page writes for each size, and one of any
 * other size is a menu's; AppKit's menus stand at a level of their own. */
const MENU_LAYER = "101";
export function tipStays(text: string): TipStay[] {
    const margins = new Map([...text.matchAll(/state tips window=(\S+) margin=(\d+)/g)].map((m) => [m[1], Number(m[2])]));
    const stays: TipStay[] = [];
    let pointer = { x: 0, y: 0 };
    let now: TipStay | null = null;
    let shown = "";
    const end = (at: number, replaced: boolean) => {
        if (now) {
            now.to = at;
            now.replaced = replaced;
            now = null;
        }
    };
    for (const raw of text.split("\n")) {
        const m = raw.match(/^\s*([0-9.]+)\s+state (pointer|tipwindow) (.*)$/);
        if (!m) {
            continue;
        }
        const at = Number(m[1]);
        if (m[2] === "pointer") {
            const p = m[3].match(/at=(-?[\d.]+),(-?[\d.]+)/);
            pointer = p ? { x: Number(p[1]), y: Number(p[2]) } : pointer;
            continue;
        }
        const window = m[3].split(" ")[0];
        const f = m[3].match(/frame=(-?\d+),(-?\d+),(\d+)x(\d+) alpha=([\d.]+)(?: layer=(\d+))?/);
        if (!f) {
            if (window === shown) {
                end(at, false);
            }
            continue;
        }
        const size = `${f[3]}x${f[4]}`;
        if (margins.size > 0 ? !margins.has(size) : f[6] === MENU_LAYER) {
            continue;
        }
        const margin = margins.get(size) ?? 0;
        const [x, y, w, h] = [Number(f[1]) + margin, Number(f[2]) + margin, Number(f[3]) - 2 * margin, Number(f[4]) - 2 * margin];
        const alpha = Number(f[5]);
        const same: boolean = now !== null && now.x === x && now.y === y && now.w === w;
        if (alpha === 1 && !(same && now?.fade === null)) {
            end(at, true);
            now = { from: at, x, y, w, h, pointer, fade: null, to: Infinity, replaced: false };
            shown = window;
            stays.push(now);
        } else if (alpha < 1 && now && same && now.fade === null) {
            now.fade = at;
        }
    }
    return stays;
}

function stepsTaken(steps: string): { at: number; line: string }[] {
    return steps
        .split("\n")
        .map((l) => l.match(/^\s*([0-9.]+) (.*)$/))
        .filter((m) => m !== null)
        .map((m) => ({ at: Number(m[1]), line: m[2] }))
        .filter((s) => !s.line.startsWith("wait "));
}

/* A bubble's place against the pointer, or against the screen's right edge
 * when that held it back. A pointer still moving is a few points on by the
 * time the window is seen. */
function tipPlace(stay: TipStay, screen: number, moving: boolean): string {
    const below = stay.y - stay.pointer.y, above = stay.pointer.y - (stay.y + stay.h);
    /* The log has the pointer to a tenth, so one it writes as 516.0 may be
     * short of it, and the whole point to its left is then 515. */
    const at = stay.pointer.x;
    const across = stay.x === Math.floor(at - 0.05) ? 0 : stay.x - Math.floor(at);
    const edge = Math.round(screen - stay.x - stay.w);
    return [
        across === 0 || (moving && Math.abs(across) <= 5) ? "left edge at the pointer" : edge <= 4 ? "against the right edge" : `${across} across`,
        below > 0 ? `${Math.round(below)} below` : `${Math.round(above)} above`,
    ].join(", ");
}

/* The pointer enters a control within some tens of milliseconds of its step;
 * the two waits are 0.3 s and 1.5 s, so how soon is told as one or the other. */
const TIP_SOON_MS = 1100;

export function tipFacts(text: string, steps: string): string[] {
    const stays = tipStays(text);
    const taken = stepsTaken(steps);
    const screen = Number(text.match(/state screen frame=[^ ]*,([\d.]+)x/)?.[1] ?? Infinity);
    /* After the last wait the driver closes the window, which is no step. */
    const ending = steps.trimEnd().match(/([0-9.]+) wait ([0-9.]+)$/);
    const over = ending ? Number(ending[1]) + 1000 * Number(ending[2]) : Infinity;
    const facts: string[] = [];
    taken.forEach((step, n) => {
        const until = taken[n + 1]?.at ?? over;
        const within = (at: number) => at >= step.at && at < until;
        const told: { at: number; line: string }[] = [];
        for (const stay of stays) {
            if (within(stay.to) && !stay.replaced) {
                told.push({ at: stay.to, line: stay.fade === null ? "  goes at once" : "  goes, fading" });
            }
            if (within(stay.from)) {
                const soon = stay.from - step.at < TIP_SOON_MS ? "soon" : "in full time";
                told.push({ at: stay.from, line: `  opens ${soon}: ${tipPlace(stay, screen, step.line.startsWith("sweep "))}` });
            }
        }
        facts.push(step.line, ...told.sort((a, b) => a.at - b.at).map((t) => t.line));
        /* Whether it has begun to fade is not told: a step of half a second
         * ends as the fade begins, on either side of it. */
        if (stays.some((s) => s.from < until && s.to >= until)) {
            facts.push("  one is up");
        }
    });
    return facts;
}

/* A tooltip reading's lengths, in milliseconds: from the pointer's last rest
 * outside or the step that brought it to one seen whole, from the step that
 * took it away to the first of a fade, and the fade itself. */
export function tipTimes(text: string, steps: string): Record<string, number[]> {
    const taken = stepsTaken(steps);
    const before = (at: number) => taken.findLast((s) => s.at <= at)?.at ?? NaN;
    const times: Record<string, number[]> = { opens: [], "leaves to fade": [], fade: [], "closed at once": [] };
    for (const stay of tipStays(text)) {
        times.opens.push(stay.from - before(stay.from));
        if (stay.fade !== null) {
            times["leaves to fade"].push(stay.fade - before(stay.fade));
            if (!stay.replaced && stay.to !== Infinity) {
                times.fade.push(stay.to - stay.fade);
            }
        } else if (!stay.replaced && stay.to !== Infinity) {
            times["closed at once"].push(stay.to - before(stay.to));
        }
    }
    return times;
}


/* One side of a lab take, as the two sides are compared. */
function labSide(section: string, text: string, steps: string): string[] {
    if (isMenuReading(section)) {
        return menuFacts(text, steps);
    }
    if (isTipReading(section)) {
        return tipFacts(text, steps);
    }
    return isFieldLog(text) ? fieldFacts(text, section === "R41-cursor") : settled(loose(normalize(text)));
}

export function normalize(text: string): string[] {
    const facts: string[] = [];
    let started = false;
    let last: string | null = null;
    /* A change's animations are sampled many times and in no order: each
     * is told once, sorted, after the rest of what its change wrote. */
    let moving = new Set<string>();
    const settle = () => {
        facts.push(...[...moving].sort());
        moving = new Set();
    };
    for (const raw of text.split("\n")) {
        const line = raw.replace(/^\s*[0-9.]+\s+/, "");
        if (!started) {
            if (!START.test(line)) {
                continue;
            }
            started = true;
        }
        const f = fact(line);
        if (!f) {
            continue;
        }
        if (f.startsWith("animate ")) {
            moving.add(f);
            continue;
        }
        if (/^change .* begin /.test(f) || f.startsWith("effect=")) {
            settle();
        }
        /* The reference echoes the selection after each did-change; slak's
         * page does not, and the did-change has said it. */
        if (f.startsWith("selection=") && last?.startsWith("did-change ")) {
            continue;
        }
        facts.push(f);
        last = f;
    }
    settle();
    return facts;
}

/* The facts a lab take's two sides are compared on: the gallery's rows are
 * taller than the table's, so what stands at the view's edge is its own. */
function loose(facts: string[]): string[] {
    return facts.filter((f) => {
        const m = f.match(/^(?:add|remove) row=(-?\d+)$/);
        if (m) {
            return Number(m[1]) < 3;
        }
        return !f.startsWith("census ") && !f.startsWith("height ");
    });
}

/* What a clock writes: the census and the model's echo, a second after a
 * change, and the row an insert pushed out of sight, let go a quarter of a
 * second after it. Where each falls among the facts of a press or a key
 * still under way is the clock's doing (AppKit's own side differs between
 * systems there), so they are compared in their own order, after the rest.
 * The row let go is the first one removed after an insert's end, before
 * any row is added. */
function settled(facts: string[]): string[] {
    const ordered: string[] = [], floating: string[] = [];
    let owed = false;
    for (const f of facts) {
        if (f.startsWith("census ") || f.startsWith("model=")) {
            floating.push(f);
            continue;
        }
        if (/^change .*insert.* end /.test(f)) {
            owed = true;
        } else if (f.startsWith("add row=") || /^change .* begin /.test(f)) {
            owed = false;
        } else if (owed && f.startsWith("remove row=")) {
            owed = false;
            floating.push(f);
            continue;
        }
        ordered.push(f);
    }
    return [...ordered, ...floating];
}

function diff(nameA: string, a: string[], nameB: string, b: string[]): string | null {
    const dir = join(tmpdir(), `transcript-${process.pid}`);
    mkdirSync(dir, { recursive: true });
    const fa = join(dir, "a"), fb = join(dir, "b");
    writeFileSync(fa, a.join("\n") + "\n");
    writeFileSync(fb, b.join("\n") + "\n");
    const out = spawnSync("diff", ["-U2", "--label", nameA, "--label", nameB, fa, fb], { encoding: "utf8" });
    return out.status === 0 ? null : out.stdout;
}

function expectedPath(section: string): string {
    return join(EXPECTED, `${section}.expected`);
}

function readExpected(section: string): string[] {
    return readFileSync(expectedPath(section), "utf8")
        .split("\n")
        .filter((l) => l.length > 0 && !l.startsWith("#"));
}

/* The sections of a reading that have a native log in the lab's results. */
function labSections(name: string, system: string): string[] {
    const dir = join(LAB, system, "readings");
    if (!existsSync(dir)) {
        return [];
    }
    return readdirSync(dir)
        .filter((f) => f.endsWith("-native.log") && (f === `${name}-native.log` || f.startsWith(`${name}-`)))
        .map((f) => f.replace(/-native\.log$/, ""))
        .sort();
}

function freeze(sections: string[]): number {
    let status = 0;
    mkdirSync(EXPECTED, { recursive: true });
    for (const section of sections) {
        const taken: { system: string; facts: string[] }[] = [];
        for (const system of SYSTEMS) {
            const log = join(LAB, system, "readings", `${section}-native.log`);
            if (existsSync(log)) {
                taken.push({ system, facts: settled(normalize(readFileSync(log, "utf8"))) });
            }
        }
        if (taken.length === 0) {
            console.error(`freeze: ${section}: no native log under ${LAB}; take it with just slim-reading`);
            status = 1;
            continue;
        }
        const first = taken[0];
        const differing = taken.slice(1).filter((t) => diff(first.system, first.facts, t.system, t.facts) !== null);
        if (differing.length > 0) {
            for (const t of differing) {
                console.error(`freeze: ${section}: ${t.system} differs from ${first.system}:`);
                console.error(diff(first.system, first.facts, t.system, t.facts));
            }
            status = 1;
            continue;
        }
        const systems = taken.map((t) => t.system).join(" ");
        const head = [
            `# ${section}: AppKit's side, frozen from a lab take (tugslim/tools/transcript.ts freeze).`,
            `# systems: ${systems}`,
        ];
        writeFileSync(expectedPath(section), head.concat(first.facts).join("\n") + "\n");
        console.log(`froze ${section}: ${first.facts.length} facts, alike on ${systems}`);
    }
    return status;
}

function compare(section: string, log: string): number {
    if (!existsSync(expectedPath(section))) {
        console.error(`compare: ${section}: nothing frozen at ${expectedPath(section)}`);
        return 2;
    }
    /* Frozen as settled. */
    const want = readExpected(section);
    const got = settled(normalize(readFileSync(log, "utf8")));
    const d = diff(`${section} AppKit`, want, `${section} slak`, got);
    if (d === null) {
        console.log(`agrees  ${section}  ${want.length} facts`);
        return 0;
    }
    console.log(`DIFFERS ${section}`);
    console.log(d);
    return 1;
}

function lab(names: string[]): number {
    let status = 0;
    for (const system of SYSTEMS) {
        for (const name of names) {
            const sections = labSections(name, system);
            if (sections.length === 0) {
                console.log(`missing ${system} ${name}: no logs`);
                status = 1;
            }
            for (const section of sections) {
                const dir = join(LAB, system, "readings");
                const slak = join(dir, `${section}-slak.log`);
                if (!existsSync(slak)) {
                    console.log(`native-only ${system} ${section}`);
                    continue;
                }
                const side = (name: string) => {
                    const steps = join(dir, `${section}-${name}.steps`);
                    const log = readFileSync(join(dir, `${section}-${name}.log`), "utf8");
                    return labSide(section, log, existsSync(steps) ? readFileSync(steps, "utf8") : "");
                };
                const a = side("native");
                const b = side("slak");
                const d = diff(`${section} AppKit ${system}`, a, `${section} slak ${system}`, b);
                if (d === null) {
                    console.log(`agrees  ${system} ${section}  ${a.length} facts`);
                } else {
                    console.log(`DIFFERS ${system} ${section}`);
                    console.log(d);
                    status = 1;
                }
            }
        }
    }
    return status;
}

function times(names: string[]): number {
    for (const system of SYSTEMS) {
        for (const section of names.flatMap((name) => labSections(name, system))) {
            for (const side of ["native", "slak"]) {
                const log = join(LAB, system, "readings", `${section}-${side}.log`);
                if (!existsSync(log)) {
                    continue;
                }
                const text = readFileSync(log, "utf8");
                const steps = log.replace(/log$/, "steps");
                const taken = isTipReading(section) && existsSync(steps) ? tipTimes(text, readFileSync(steps, "utf8")) : menuTimes(text);
                const found = Object.entries(taken).filter(([, ms]) => ms.length > 0);
                const told = found.map(([what, ms]) => `${what} ${ms.map((t) => Math.round(t)).join(" ")}`);
                console.log(`${system} ${section} ${side}: ${told.join("; ") || "none"}`);
            }
        }
    }
    return 0;
}

if (import.meta.main) {
    const [verb, ...rest] = process.argv.slice(2);
    if (verb === "normalize" && rest.length === 1) {
        const text = readFileSync(rest[0], "utf8");
        console.log((isFieldLog(text) ? fieldFacts(text) : normalize(text)).join("\n"));
    } else if (verb === "freeze" && rest.length > 0) {
        process.exit(freeze(rest));
    } else if (verb === "compare" && rest.length === 2) {
        process.exit(compare(rest[0], rest[1]));
    } else if (verb === "lab" && rest.length > 0) {
        process.exit(lab(rest));
    } else if (verb === "times" && rest.length > 0) {
        process.exit(times(rest));
    } else {
        console.error("usage: transcript.ts normalize <log> | freeze <section>... | compare <section> <slak.log> | lab <Rn>... | times <Rn>...");
        process.exit(2);
    }
}
