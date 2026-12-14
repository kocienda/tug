//! The folio: a finished illustrated plate on one paper, laid out by one
//! grid, in three voices of type (`tuglaws/folio.md`).
//!
//! The folio owns its look the way the diagram pen owns the diagrams'. It
//! writes its own SVG for everything that is not a figure — the paper, the
//! windows, every voice and the colophon — in the literal inks of
//! `folio.json`, and extends nothing in layer 0, its roles or its writer.
//! Every number it draws by is read from that token file, and every number
//! it writes goes through the crate's own formatter, so the bytes are
//! stable.
//!
//! Text is drawn as outlines, not as `<text>` in an embedded face. Each
//! glyph the sheet uses is written once, in font units, under `<defs>`, and
//! each run places those glyphs with `<use>` under one scale. The file then
//! draws the same as an `<img>` on a page with none of Tug's fonts, and a
//! rasteriser reading the same bytes needs no font database at all, so the
//! SVG and the PNG drawn from it cannot set type differently. Each run
//! carries its words as an `aria-label`, its text alternative.
//!
//! A chart or diagram in a window goes through the existing compilers,
//! unchanged, with the paper's role map as its palette, and is nested as an
//! `<svg>` scaled into its window. The compiler writes its words as
//! `<text>` in the deck's faces; the folio outlines those too, in the same
//! faces at the same sizes the layout measured them by, so a figure keeps
//! its shape and needs no font either.
//!
//! Behind the `font` feature, because it shapes and outlines real faces.

mod callout;

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;

use crate::face::Face;
use crate::measure::Measure;
use crate::num::fmt_num;
use crate::{compile_with, CompileOpts, FaceMeasurer, Layers, Palette, TypeRole};

/// The token file: papers, grid and voices.
const TOKENS: &str = include_str!("../folio.json");

#[derive(Deserialize)]
struct Tokens {
    papers: BTreeMap<String, Paper>,
    grid: Grid,
    voices: Voices,
}

#[derive(Deserialize)]
struct Paper {
    inks: BTreeMap<String, String>,
    column_panel: ColumnPanel,
    roles: BTreeMap<String, String>,
}

/// What the column's words stand on: a paper ink, drawn `outset` px
/// outside them. A panel in the paper's own ink shows nothing and is not
/// drawn.
#[derive(Deserialize)]
struct ColumnPanel {
    ink: String,
    outset: f64,
}

#[derive(Deserialize)]
struct Grid {
    size: [f64; 2],
    leaf: Rect,
    column: ColumnGrid,
    title_at: [f64; 2],
    window: WindowGrid,
    leader: Leader,
    callout: CalloutGrid,
    colophon_at: [f64; 2],
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
struct Rect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[derive(Deserialize)]
struct ColumnGrid {
    x: f64,
    y: f64,
    legend_pitch: f64,
    note_pitch: f64,
}

#[derive(Deserialize)]
struct WindowGrid {
    caption_room: f64,
    inset_x: f64,
    inset_y: f64,
    pad: f64,
    figure_scale: f64,
    radius: f64,
    max_across: usize,
    caption_dy: f64,
    statement_dy: f64,
}

/// A callout's leader and its dot: the leader's stroke width, the dot's
/// diameter, the paper ink both draw in, and that they draw in front of
/// the drawing.
#[derive(Deserialize)]
struct Leader {
    width: f64,
    dot: f64,
    ink: String,
    in_front: bool,
}

/// How a window's callouts are set in its margins: the note's baseline
/// below the name's, the space between two callouts, the gap between the
/// words and their leader, and the gap between a margin and the drawing.
#[derive(Deserialize)]
struct CalloutGrid {
    note_dy: f64,
    spacing: f64,
    standoff: f64,
    gap: f64,
}

#[derive(Deserialize)]
struct Voices {
    tracking_unit: String,
    #[serde(flatten)]
    voices: BTreeMap<String, Voice>,
}

#[derive(Deserialize)]
struct Voice {
    face: String,
    size: f64,
    tracking: f64,
    case: Case,
    ink: String,
    align: Align,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
enum Case {
    Upper,
    AsWritten,
    /// Set as the author wrote it: a note is written in sentence case, and
    /// a line that continues a sentence must not gain a capital.
    Sentence,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "kebab-case")]
enum Align {
    Left,
    Center,
}

impl Voice {
    /// `text` in the voice's case.
    fn cased(&self, text: &str) -> String {
        match self.case {
            Case::Upper => text.to_uppercase(),
            Case::AsWritten | Case::Sentence => text.to_string(),
        }
    }
}

fn tokens() -> Tokens {
    let tokens: Tokens = serde_json::from_str(TOKENS).expect("folio.json is a valid token file");
    assert_eq!(
        tokens.voices.tracking_unit, "em/1000",
        "the folio reads tracking in thousandths of an em"
    );
    assert!(
        tokens.grid.leader.in_front,
        "a callout's leader draws in front of the drawing"
    );
    tokens
}

/// The face a figure sets each type role in, at the role's deck size: the
/// faces `tugtool chart render` measures a figure with.
const FIGURE_FACES: [(TypeRole, &str); 4] = [
    (TypeRole::Title, "IBMPlexSans-SemiBold"),
    (TypeRole::Label, "IBMPlexSans-Regular"),
    (TypeRole::Value, "IBMPlexSans-Regular"),
    (TypeRole::Mono, "IBMPlexMono-Regular"),
];

fn figure_face(role: TypeRole) -> &'static str {
    FIGURE_FACES
        .iter()
        .find(|(r, _)| *r == role)
        .map(|(_, f)| *f)
        .expect("every role has a figure face")
}

/// The faces every voice and every figure role names, sorted: the woff2
/// files a caller must hand [`FolioFaces::from_woff2`].
pub fn face_names() -> Vec<String> {
    let mut names: Vec<String> = tokens()
        .voices
        .voices
        .values()
        .map(|v| v.face.clone())
        .chain(FIGURE_FACES.iter().map(|(_, f)| (*f).to_string()))
        .collect();
    names.sort();
    names.dedup();
    names
}

/// The folio's faces, parsed once, keyed by the name a voice gives, and the
/// measurer a figure is laid out against.
pub struct FolioFaces<'a> {
    faces: BTreeMap<String, Face<'a>>,
    measurer: FaceMeasurer<'a>,
}

impl<'a> FolioFaces<'a> {
    /// Parses each `(name, woff2 bytes)` pair. Every face in
    /// [`face_names`] must be given.
    pub fn from_woff2(faces: &[(&str, &'a [u8])]) -> Result<FolioFaces<'a>, String> {
        let mut parsed = BTreeMap::new();
        let mut bytes_of = BTreeMap::new();
        for (name, bytes) in faces {
            // Parsed at one px: a voice scales the outlines it places.
            let face = Face::parse(bytes, 1.0).map_err(|e| format!("{name} face: {e}"))?;
            parsed.insert((*name).to_string(), face);
            bytes_of.insert(*name, *bytes);
        }
        for name in face_names() {
            if !parsed.contains_key(&name) {
                return Err(format!("no face named {name}"));
            }
        }
        let roles: Vec<(TypeRole, &'a [u8], f64)> = FIGURE_FACES
            .iter()
            .map(|(role, face)| (*role, bytes_of[face], role.fixed_size()))
            .collect();
        let measurer = FaceMeasurer::from_woff2(&roles)?;
        Ok(FolioFaces {
            faces: parsed,
            measurer,
        })
    }
}

/// A drawn folio: the SVG, its size in px, and what the renderer had to
/// repair or could not lay.
#[derive(Debug)]
pub struct Folio {
    pub svg: String,
    pub width: f64,
    pub height: f64,
    pub warnings: Vec<String>,
}

// ---------------------------------------------------------------------------
// The sheet

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Sheet {
    tugfolio: u32,
    paper: String,
    title: String,
    rows: Vec<Vec<WindowSpec>>,
    column: Vec<ColumnItem>,
    colophon: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WindowSpec {
    picture: Option<String>,
    tugchart: Option<Value>,
    tugdiagram: Option<Value>,
    caption: String,
    statement: String,
    #[serde(default)]
    callouts: Vec<callout::Callout>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase", deny_unknown_fields)]
enum ColumnItem {
    Heading(String),
    Legend(String),
    Key(String),
    Param(String),
    Notes(Notes),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Notes {
    head: String,
    lines: Vec<String>,
}

/// What a window holds: exactly one drawing.
enum Drawing<'s> {
    Picture(&'s str),
    Figure(&'s Value, Layers, &'static str),
}

impl WindowSpec {
    fn drawing(&self) -> Result<Drawing<'_>, String> {
        match (&self.picture, &self.tugchart, &self.tugdiagram) {
            (Some(p), None, None) => Ok(Drawing::Picture(p)),
            (None, Some(s), None) => Ok(Drawing::Figure(s, Layers::Chart, "tugchart")),
            (None, None, Some(s)) => Ok(Drawing::Figure(s, Layers::Diagram, "tugdiagram")),
            (None, None, None) => {
                Err("holds no drawing: give one of picture, tugchart or tugdiagram".into())
            }
            _ => Err(
                "holds more than one drawing: give one of picture, tugchart or tugdiagram".into(),
            ),
        }
    }
}

// ---------------------------------------------------------------------------
// Rendering

/// Draws a sheet. `picture` loads a window's picture by the path the sheet
/// gives, which is relative to the sheet's own file.
pub fn render(
    sheet: &str,
    faces: &FolioFaces<'_>,
    picture: &mut dyn FnMut(&str) -> Result<Vec<u8>, String>,
) -> Result<Folio, String> {
    let sheet: Sheet =
        serde_json::from_str(sheet).map_err(|e| format!("not a folio sheet: {e}"))?;
    if sheet.tugfolio != 1 {
        return Err(format!(
            "tugfolio: {} is not a version this renderer draws",
            sheet.tugfolio
        ));
    }
    let tokens = tokens();
    let paper = tokens
        .papers
        .get(&sheet.paper)
        .ok_or_else(|| format!("paper: no paper named {:?}", sheet.paper))?;
    let grid = &tokens.grid;
    if sheet.rows.is_empty() {
        return Err("rows: a sheet holds at least one row of windows".into());
    }
    for (r, row) in sheet.rows.iter().enumerate() {
        if row.is_empty() || row.len() > grid.window.max_across {
            return Err(format!(
                "rows[{r}]: a row holds 1 to {} windows, not {}",
                grid.window.max_across,
                row.len()
            ));
        }
    }

    let mut pen = Pen {
        faces,
        voices: &tokens.voices.voices,
        inks: &paper.inks,
        glyphs: BTreeMap::new(),
        body: String::new(),
    };
    let mut warnings = Vec::new();
    let ink = |name: &str| -> Result<&str, String> {
        paper
            .inks
            .get(name)
            .map(String::as_str)
            .ok_or_else(|| format!("paper {} has no {name} ink", sheet.paper))
    };

    let [width, height] = grid.size;
    pen.body.push_str(&format!(
        "<rect width=\"{}\" height=\"{}\" fill=\"{}\"/>\n",
        fmt_num(width),
        fmt_num(height),
        ink("paper")?
    ));

    // The title, centred on its point by its capitals.
    let [tx, ty] = grid.title_at;
    let cap = pen.cap_height("title")?;
    pen.set("title", &sheet.title, tx, ty + cap / 2.0)?;

    // The windows.
    for (r, row) in sheet.rows.iter().enumerate() {
        for (c, spec) in row.iter().enumerate() {
            let at = format!("rows[{r}][{c}]");
            let drawing = spec.drawing().map_err(|e| format!("{at}: {e}"))?;
            let win = window_rect(grid, sheet.rows.len(), r, row.len(), c);
            pen.body.push_str(&format!(
                "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"{}\" fill=\"{}\"/>\n",
                fmt_num(win.x),
                fmt_num(win.y),
                fmt_num(win.w),
                fmt_num(win.h),
                fmt_num(grid.window.radius),
                ink("putty")?
            ));
            let area = Rect {
                x: win.x + grid.window.pad,
                y: win.y + grid.window.pad,
                w: win.w - 2.0 * grid.window.pad,
                h: win.h - 2.0 * grid.window.pad,
            };
            let plan = callout::Plan::new(&pen, grid, &spec.callouts, area, &at, &mut warnings)?;
            let area = plan.drawing_area(grid);
            let placed = match drawing {
                Drawing::Picture(path) => {
                    let bytes = picture(path).map_err(|e| format!("{at}.picture: {e}"))?;
                    let image = Image::read(&bytes).map_err(|e| format!("{at}.picture: {e}"))?;
                    let fit = fit(area, image.w, image.h);
                    pen.body.push_str(&format!(
                        "<image x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" href=\"data:{};base64,{}\"/>\n",
                        fmt_num(fit.x),
                        fmt_num(fit.y),
                        fmt_num(fit.w),
                        fmt_num(fit.h),
                        image.mime,
                        base64(&bytes)
                    ));
                    fit
                }
                Drawing::Figure(spec, layers, field) => {
                    let figure = Figure {
                        spec,
                        layers,
                        at: format!("{at}.{field}"),
                        id_prefix: format!("f{r}-{c}"),
                    };
                    let (svg, placed) = pen.figure(
                        &figure,
                        area,
                        grid.window.figure_scale,
                        &paper.roles,
                        &mut warnings,
                    )?;
                    pen.body.push_str(&svg);
                    placed
                }
            };
            plan.draw(
                &mut pen,
                grid,
                placed,
                ink(&grid.leader.ink)?,
                &at,
                &mut warnings,
            )?;
            let cx = win.x + win.w / 2.0;
            let caption_y = win.y + win.h + grid.window.caption_dy;
            pen.set("caption", &spec.caption, cx, caption_y)?;
            pen.set(
                "statement",
                &spec.statement,
                cx,
                caption_y + grid.window.statement_dy,
            )?;
        }
    }

    // The column: one item a line at its pitch, and a blank legend line
    // before a heading, or a run of notes, that follows anything else.
    let col = &grid.column;
    let mut y = col.y;
    /// One column line in its voice at `y`, and the pen down a pitch.
    fn line<'s>(
        lines: &mut Vec<(&'static str, &'s str, f64)>,
        voice: &'static str,
        text: &'s str,
        y: &mut f64,
        pitch: f64,
    ) {
        lines.push((voice, text, *y));
        *y += pitch;
    }
    let mut lines: Vec<(&'static str, &str, f64)> = Vec::new();
    for (i, item) in sheet.column.iter().enumerate() {
        let opens = matches!(item, ColumnItem::Heading(_) | ColumnItem::Notes(_));
        if opens && i > 0 {
            y += col.legend_pitch;
        }
        match item {
            ColumnItem::Heading(s) => line(&mut lines, "heading", s, &mut y, col.legend_pitch),
            ColumnItem::Legend(s) => line(&mut lines, "legend", s, &mut y, col.legend_pitch),
            ColumnItem::Key(s) => line(&mut lines, "key", s, &mut y, col.legend_pitch),
            ColumnItem::Param(s) => line(&mut lines, "param", s, &mut y, col.legend_pitch),
            ColumnItem::Notes(notes) => {
                line(&mut lines, "note-head", &notes.head, &mut y, col.note_pitch);
                for text in &notes.lines {
                    line(&mut lines, "note", text, &mut y, col.note_pitch);
                }
            }
        }
    }

    // The panel the column's words stand on, where the paper asks for
    // one: `outset` outside the words' ink.
    let panel = &paper.column_panel;
    if panel.ink != "paper" && !lines.is_empty() {
        let (mut top, mut bottom, mut right) = (f64::MAX, f64::MIN, col.x);
        for &(voice, text, y) in &lines {
            let (a, d) = pen.ink_height(voice, text)?;
            top = top.min(y - a);
            bottom = bottom.max(y + d);
            right = right.max(col.x + pen.width(voice, text)?);
        }
        let o = panel.outset;
        pen.body.push_str(&format!(
            "<rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" rx=\"{}\" fill=\"{}\"/>\n",
            fmt_num(col.x - o),
            fmt_num(top - o),
            fmt_num(right - col.x + 2.0 * o),
            fmt_num(bottom - top + 2.0 * o),
            fmt_num(grid.window.radius),
            ink(&panel.ink)?
        ));
    }
    for (voice, text, y) in lines {
        pen.set(voice, text, col.x, y)?;
    }

    let [fx, fy] = grid.colophon_at;
    pen.set("colophon", &sheet.colophon, fx, fy)?;

    let mut svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{w}\" height=\"{h}\" viewBox=\"0 0 {w} {h}\" role=\"img\" aria-label=\"{t}\">\n<title>{t}</title>\n<defs>\n",
        w = fmt_num(width),
        h = fmt_num(height),
        t = escape(&sheet.title)
    );
    for (id, d) in &pen.glyphs {
        svg.push_str(&format!("<path id=\"{id}\" d=\"{d}\"/>\n"));
    }
    svg.push_str("</defs>\n");
    svg.push_str(&pen.body);
    svg.push_str("</svg>\n");
    Ok(Folio {
        svg,
        width,
        height,
        warnings,
    })
}

/// A window's rectangle: the leaf cut into equal rows, each row into equal
/// cells, and the window its cell less the insets, sitting half the
/// caption room above the cell's centre.
fn window_rect(grid: &Grid, down: usize, r: usize, across: usize, c: usize) -> Rect {
    let wg = &grid.window;
    let cell_h = grid.leaf.h / down as f64;
    let cell_w = grid.leaf.w / across as f64;
    let w = cell_w - wg.inset_x;
    let h = cell_h - wg.caption_room - wg.inset_y;
    let cx = grid.leaf.x + cell_w * (c as f64 + 0.5);
    let cy = grid.leaf.y + cell_h * (r as f64 + 0.5) - wg.caption_room / 2.0;
    Rect {
        x: cx - w / 2.0,
        y: cy - h / 2.0,
        w,
        h,
    }
}

/// The largest rectangle of the image's proportions centred in `area`.
fn fit(area: Rect, w: f64, h: f64) -> Rect {
    let scale = (area.w / w).min(area.h / h);
    let (fw, fh) = (w * scale, h * scale);
    Rect {
        x: area.x + (area.w - fw) / 2.0,
        y: area.y + (area.h - fh) / 2.0,
        w: fw,
        h: fh,
    }
}

/// Sets type in voices: outlines each run, and remembers every glyph it
/// placed so each is written once.
struct Pen<'t, 'f, 'a> {
    faces: &'f FolioFaces<'a>,
    voices: &'t BTreeMap<String, Voice>,
    inks: &'t BTreeMap<String, String>,
    glyphs: BTreeMap<String, String>,
    body: String,
}

impl<'t, 'f, 'a> Pen<'t, 'f, 'a> {
    fn voice(&self, name: &str) -> Result<(&'t Voice, &'f Face<'a>), String> {
        let (voices, faces): (&'t BTreeMap<String, Voice>, &'f FolioFaces<'a>) =
            (self.voices, self.faces);
        let voice = voices
            .get(name)
            .ok_or_else(|| format!("folio.json has no {name} voice"))?;
        let face = faces
            .faces
            .get(&voice.face)
            .ok_or_else(|| format!("no face named {}", voice.face))?;
        Ok((voice, face))
    }

    /// The height of the voice's capitals, in px.
    fn cap_height(&self, voice: &str) -> Result<f64, String> {
        let (voice, face) = self.voice(voice)?;
        Ok(face.ink("H").a * voice.size)
    }

    /// How far `text`'s ink stands above and below its baseline in
    /// `voice`, in px.
    fn ink_height(&self, voice_name: &str, text: &str) -> Result<(f64, f64), String> {
        let (voice, face) = self.voice(voice_name)?;
        let ink = face.ink(&voice.cased(text));
        Ok((ink.a * voice.size, ink.d * voice.size))
    }

    /// How wide `text` stands in `voice`, tracking included, in px.
    fn width(&self, voice_name: &str, text: &str) -> Result<f64, String> {
        let (voice, face) = self.voice(voice_name)?;
        let (placed, advance) = face.shape(&voice.cased(text));
        let track = voice.tracking / 1000.0 * face.upem;
        let gaps = placed.len().saturating_sub(1) as f64;
        Ok((advance + track * gaps) * voice.size / face.upem)
    }

    /// Sets `text` in `voice` on the baseline `y`, starting at `x` for a
    /// left voice and centred on it for a centred one.
    fn set(&mut self, voice_name: &str, text: &str, x: f64, y: f64) -> Result<(), String> {
        let (voice, _) = self.voice(voice_name)?;
        let ink = self
            .inks
            .get(&voice.ink)
            .ok_or_else(|| format!("the {voice_name} voice names no ink of this paper"))?
            .clone();
        let text = voice.cased(text);
        let run = self.run(&Run {
            face: &voice.face,
            size: voice.size,
            tracking: voice.tracking,
            text: &text,
            x,
            baseline: y,
            anchor: match voice.align {
                Align::Left => 0.0,
                Align::Center => 0.5,
            },
            fill: &ink,
            opacity: None,
        })?;
        self.body.push_str(&run);
        Ok(())
    }

    /// Outlines one run of type: its glyphs placed with `<use>` under one
    /// scale from font units, each glyph's outline remembered once.
    fn run(&mut self, run: &Run<'_>) -> Result<String, String> {
        let faces = self.faces;
        let face = faces
            .faces
            .get(run.face)
            .ok_or_else(|| format!("no face named {}", run.face))?;
        let (placed, advance) = face.shape(run.text);
        // Tracking in font units: thousandths of an em between glyphs.
        let track = run.tracking / 1000.0 * face.upem;
        let gaps = placed.len().saturating_sub(1) as f64;
        let scale = run.size / face.upem;
        let width = (advance + track * gaps) * scale;
        let left = run.x - width * run.anchor;
        let mut out = format!("<g fill=\"{}\"", run.fill);
        if let Some(opacity) = run.opacity {
            out.push_str(&format!(" opacity=\"{opacity}\""));
        }
        out.push_str(&format!(
            " aria-label=\"{}\" transform=\"translate({} {}) scale({})\">",
            escape(run.text),
            fmt_num(left),
            fmt_num(run.baseline),
            fmt_scale(scale)
        ));
        for (i, (glyph, pen)) in placed.iter().enumerate() {
            let Some(d) = face
                .glyph_path(*glyph)
                .map_err(|e| format!("{}: {e}", run.face))?
            else {
                continue;
            };
            let id = format!("{}-{glyph}", run.face);
            self.glyphs.entry(id.clone()).or_insert(d);
            out.push_str(&format!(
                "<use href=\"#{id}\" x=\"{}\"/>",
                fmt_num(pen + track * i as f64)
            ));
        }
        out.push_str("</g>\n");
        Ok(out)
    }

    /// Compiles a figure through the chart or diagram compiler with the
    /// paper's role map as its palette, outlines its words, and nests it
    /// as an `<svg>` scaled into `area`: laid out at `area`'s width over
    /// `scale`, and drawn at most `scale` times its own size, so its type
    /// stands in proportion to the sheet's.
    fn figure(
        &mut self,
        figure: &Figure<'_>,
        area: Rect,
        scale: f64,
        roles: &BTreeMap<String, String>,
        warnings: &mut Vec<String>,
    ) -> Result<(String, Rect), String> {
        let faces = self.faces;
        let opts = CompileOpts {
            width: Some(area.w / scale),
            id_prefix: figure.id_prefix.clone(),
            motion: false,
            layers: figure.layers,
            // Words are outlined below, so the figure's style needs only
            // its colours.
            palette: Some(Palette {
                colours: roles.clone(),
                fonts: BTreeMap::new(),
            }),
            // The caption names a figure in a folio, and the statement says
            // what to see; the spec's title is kept as its text alternative.
            figure_title: false,
        };
        let place = |path: &str| {
            if path.is_empty() {
                figure.at.clone()
            } else {
                format!("{}.{path}", figure.at)
            }
        };
        let compiled =
            compile_with(&figure.spec.to_string(), &opts, &faces.measurer).map_err(|errors| {
                let listed: Vec<String> = errors
                    .iter()
                    .map(|e| format!("{}: {}", place(&e.path), e.message))
                    .collect();
                listed.join("; ")
            })?;
        warnings.extend(
            compiled
                .warnings
                .iter()
                .map(|w| format!("{}: {}", place(&w.path), w.message)),
        );

        // The compiler's own opening tag is replaced by the nesting one,
        // and each of its words by an outlined run.
        let svg = compiled.svg.trim_end();
        let open = svg.find('\n').ok_or("a figure with no body")?;
        let inner = svg[open + 1..]
            .strip_suffix("</svg>")
            .ok_or("a figure that does not close")?;
        let mut body = String::new();
        for line in inner.lines() {
            if line.starts_with("<text ") {
                let text = FigureText::read(line).ok_or_else(|| {
                    format!("{}: a figure word the folio cannot read: {line}", figure.at)
                })?;
                let fill = roles
                    .get(&text.fill)
                    .ok_or_else(|| format!("{}: the paper has no {} role", figure.at, text.fill))?;
                let metrics = faces
                    .measurer
                    .measure(text.role, &text.text)
                    .ok_or_else(|| format!("{}: no face for {}", figure.at, text.role.name()))?;
                // The baselines are the font box's, as the layout measured
                // them.
                let baseline = match text.baseline.as_str() {
                    "text-before-edge" => text.y + metrics.a,
                    "central" => text.y + (metrics.a - metrics.d) / 2.0,
                    "text-after-edge" => text.y - metrics.d,
                    _ => text.y,
                };
                let anchor = match text.anchor.as_str() {
                    "middle" => 0.5,
                    "end" => 1.0,
                    _ => 0.0,
                };
                body.push_str(&self.run(&Run {
                    face: figure_face(text.role),
                    size: text.role.fixed_size(),
                    tracking: 0.0,
                    text: &text.text,
                    x: text.x,
                    baseline,
                    anchor,
                    fill,
                    opacity: text.opacity.as_deref(),
                })?);
            } else {
                body.push_str(line);
                body.push('\n');
            }
        }

        let (fw, fh) = (compiled.width, compiled.height);
        let s = (area.w / fw).min(area.h / fh).min(scale);
        let (w, h) = (fw * s, fh * s);
        let title = figure
            .spec
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or("");
        let placed = Rect {
            x: area.x + (area.w - w) / 2.0,
            y: area.y + (area.h - h) / 2.0,
            w,
            h,
        };
        let svg = format!(
            "<svg x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" viewBox=\"0 0 {} {}\" role=\"img\" aria-label=\"{}\">\n{body}</svg>\n",
            fmt_num(placed.x),
            fmt_num(placed.y),
            fmt_num(w),
            fmt_num(h),
            fmt_num(fw),
            fmt_num(fh),
            escape(title)
        );
        Ok((svg, placed))
    }
}

/// One run of type to outline.
struct Run<'r> {
    face: &'r str,
    size: f64,
    /// Thousandths of an em between glyphs.
    tracking: f64,
    text: &'r str,
    x: f64,
    baseline: f64,
    /// How much of the run's width stands left of `x`: 0, a half, or all.
    anchor: f64,
    fill: &'r str,
    opacity: Option<&'r str>,
}

/// A figure a window holds, and where in the sheet it stands.
struct Figure<'s> {
    spec: &'s Value,
    layers: Layers,
    at: String,
    id_prefix: String,
}

/// One `<text>` the figure compiler wrote: its place, type role, colour
/// role, anchor, baseline and words.
struct FigureText {
    x: f64,
    y: f64,
    role: TypeRole,
    fill: String,
    anchor: String,
    baseline: String,
    opacity: Option<String>,
    text: String,
}

impl FigureText {
    fn read(line: &str) -> Option<FigureText> {
        let close = line.find('>')?;
        let head = &line[..close];
        let attr = |name: &str| -> Option<String> {
            let key = format!(" {name}=\"");
            let start = head.find(&key)? + key.len();
            let len = head[start..].find('"')?;
            Some(head[start..start + len].to_string())
        };
        let class = attr("class")?;
        let mut role = None;
        let mut fill = None;
        for c in class.split_whitespace() {
            if let Some(r) = c.strip_prefix("tgt-") {
                role = TypeRole::parse(r);
            } else if let Some(f) = c.strip_prefix("tgf-") {
                fill = Some(f.to_string());
            }
        }
        let text = line[close + 1..].strip_suffix("</text>")?;
        Some(FigureText {
            x: attr("x")?.parse().ok()?,
            y: attr("y")?.parse().ok()?,
            role: role?,
            fill: fill?,
            anchor: attr("text-anchor")?,
            baseline: attr("dominant-baseline")?,
            opacity: attr("opacity"),
            text: unescape(text),
        })
    }
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
}

/// A scale from font units to px, which is far below one: written to six
/// decimals, from integer arithmetic like [`fmt_num`].
fn fmt_scale(v: f64) -> String {
    let n = (v * 1e6).round() as i64;
    let (int, frac) = (n / 1_000_000, n % 1_000_000);
    let frac = format!("{frac:06}");
    let frac = frac.trim_end_matches('0');
    if frac.is_empty() {
        int.to_string()
    } else {
        format!("{int}.{frac}")
    }
}

/// A picture's type and natural size, read from its header.
struct Image {
    mime: &'static str,
    w: f64,
    h: f64,
}

impl Image {
    fn read(bytes: &[u8]) -> Result<Image, String> {
        let be16 = |i: usize| -> Option<u32> {
            Some(u32::from(*bytes.get(i)?) << 8 | u32::from(*bytes.get(i + 1)?))
        };
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") && bytes.len() >= 24 {
            let be32 =
                |i: usize| u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
            let (w, h) = (be32(16), be32(20));
            if w > 0 && h > 0 {
                return Ok(Image {
                    mime: "image/png",
                    w: f64::from(w),
                    h: f64::from(h),
                });
            }
        }
        if bytes.starts_with(&[0xff, 0xd8]) {
            let mut i = 2;
            while i + 3 < bytes.len() {
                if bytes[i] != 0xff {
                    break;
                }
                let marker = bytes[i + 1];
                if marker == 0xff {
                    i += 1;
                    continue;
                }
                let is_frame =
                    (0xc0..=0xcf).contains(&marker) && ![0xc4, 0xc8, 0xcc].contains(&marker);
                if is_frame {
                    if let (Some(h), Some(w)) = (be16(i + 5), be16(i + 7)) {
                        if w > 0 && h > 0 {
                            return Ok(Image {
                                mime: "image/jpeg",
                                w: f64::from(w),
                                h: f64::from(h),
                            });
                        }
                    }
                    break;
                }
                let Some(len) = be16(i + 2) else { break };
                i += 2 + len as usize;
            }
        }
        Err("not a PNG or JPEG image the folio can size".into())
    }
}

fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = u32::from(b[0]) << 16 | u32::from(b[1]) << 8 | u32::from(b[2]);
        for k in 0..4 {
            if k <= chunk.len() {
                out.push(ALPHABET[(n >> (18 - 6 * k) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(ch),
        }
    }
    out
}

#[cfg(test)]
mod tests;
