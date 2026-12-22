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
                const a = settled(loose(normalize(readFileSync(join(dir, `${section}-native.log`), "utf8"))));
                const b = settled(loose(normalize(readFileSync(slak, "utf8"))));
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

if (import.meta.main) {
    const [verb, ...rest] = process.argv.slice(2);
    if (verb === "normalize" && rest.length === 1) {
        console.log(normalize(readFileSync(rest[0], "utf8")).join("\n"));
    } else if (verb === "freeze" && rest.length > 0) {
        process.exit(freeze(rest));
    } else if (verb === "compare" && rest.length === 2) {
        process.exit(compare(rest[0], rest[1]));
    } else if (verb === "lab" && rest.length > 0) {
        process.exit(lab(rest));
    } else {
        console.error("usage: transcript.ts normalize <log> | freeze <section>... | compare <section> <slak.log> | lab <Rn>...");
        process.exit(2);
    }
}
