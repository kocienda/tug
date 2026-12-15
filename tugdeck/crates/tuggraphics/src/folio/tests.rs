use super::*;

// The faces the voices and the figures name, as the page serves them.
const SANS_MEDIUM: &[u8] = include_bytes!("../../../../public/fonts/IBMPlexSans-Medium.woff2");
const SANS_REGULAR: &[u8] = include_bytes!("../../../../public/fonts/IBMPlexSans-Regular.woff2");
const SANS_SEMIBOLD: &[u8] = include_bytes!("../../../../public/fonts/IBMPlexSans-SemiBold.woff2");
const MONO_REGULAR: &[u8] = include_bytes!("../../../../public/fonts/IBMPlexMono-Regular.woff2");
const SERIF_ITALIC: &[u8] = include_bytes!("../../../../public/fonts/IBMPlexSerif-Italic.woff2");
const SERIF_SEMIBOLD_ITALIC: &[u8] =
    include_bytes!("../../../../public/fonts/IBMPlexSerif-SemiBoldItalic.woff2");

const CREAM: &str = include_str!("../folio-specimen-cream.json");
const BROWN: &str = include_str!("../folio-specimen-brown.json");

fn faces() -> FolioFaces<'static> {
    FolioFaces::from_woff2(&[
        ("IBMPlexSans-Medium", SANS_MEDIUM),
        ("IBMPlexSans-Regular", SANS_REGULAR),
        ("IBMPlexSans-SemiBold", SANS_SEMIBOLD),
        ("IBMPlexMono-Regular", MONO_REGULAR),
        ("IBMPlexSerif-Italic", SERIF_ITALIC),
        ("IBMPlexSerif-SemiBoldItalic", SERIF_SEMIBOLD_ITALIC),
    ])
    .unwrap()
}

/// Loads a picture the way a sheet beside the token file names it.
fn load(path: &str) -> Result<Vec<u8>, String> {
    let full = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join(path);
    std::fs::read(&full).map_err(|e| format!("{}: {e}", full.display()))
}

fn draw(sheet: &str) -> Result<Folio, String> {
    render(sheet, &faces(), &mut load)
}

#[test]
fn the_faces_the_voices_name_are_the_four_plex_faces() {
    assert_eq!(
        face_names(),
        [
            "IBMPlexMono-Regular",
            "IBMPlexSans-Medium",
            "IBMPlexSans-Regular",
            "IBMPlexSans-SemiBold",
            "IBMPlexSerif-Italic",
            "IBMPlexSerif-SemiBoldItalic"
        ]
    );
    let err = FolioFaces::from_woff2(&[("IBMPlexSans-Medium", SANS_MEDIUM)])
        .err()
        .unwrap();
    assert!(err.contains("no face named IBMPlexMono-Regular"), "{err}");
}

#[test]
fn the_cream_specimen_draws_to_stable_self_contained_svg() {
    let folio = draw(CREAM).unwrap();
    assert_eq!((folio.width, folio.height), (3600.0, 2100.0));
    // The same sheet draws the same bytes.
    assert_eq!(folio.svg, draw(CREAM).unwrap().svg);

    let svg = &folio.svg;
    assert!(
        svg.starts_with("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"3600\" height=\"2100\"")
    );
    // One flat paper, and five windows on putty.
    assert!(svg.contains("<rect width=\"3600\" height=\"2100\" fill=\"#f7ecd7\"/>"));
    assert_eq!(svg.matches("rx=\"28\" fill=\"#d9d2bd\"").count(), 5);
    // The picture is carried in the file.
    assert_eq!(svg.matches("href=\"data:image/png;base64,").count(), 1);
    // No text depends on a face the viewer may not have: every word is
    // outlined, and carried as its run's text alternative.
    assert!(!svg.contains("<text"));
    assert!(!svg.contains("@font-face"));
    assert!(svg.contains("aria-label=\"THE FOLIO: ONE PAPER, ONE GRID, THREE VOICES\""));
    assert!(svg.contains("aria-label=\"14 December, the first specimen\""));
    assert!(svg.contains("aria-label=\"paper\""));
    assert!(svg.contains("aria-label=\"TUG · THE FOLIO SPECIMEN · CREAM · 14 DECEMBER 2026\""));
    // Each voice draws in its ink: the headings in the heads red, the
    // notes in the notes brown, the colophon and params in the footer.
    assert!(svg.contains("<g fill=\"#e2262c\" aria-label=\"THE PAPERS\""));
    assert!(svg.contains("<g fill=\"#7a4e2d\" aria-label=\"stands on this sheet once.\""));
    assert!(svg.contains("<g fill=\"#8d8e88\" aria-label=\"paper\""));
    // Every glyph a run places is defined once.
    for id in svg
        .split("href=\"#")
        .skip(1)
        .map(|s| &s[..s.find('"').unwrap()])
    {
        assert_eq!(
            svg.matches(&format!("<path id=\"{id}\"")).count(),
            1,
            "{id}"
        );
    }
}

#[test]
fn the_grid_places_windows_in_equal_cells_above_their_caption_room() {
    let grid = tokens().grid;
    // Two rows down the 1760 px leaf, two windows across the first.
    let w = window_rect(&grid, 2, 0, 2, 0);
    assert_eq!(
        w,
        Rect {
            x: 100.0,
            y: 185.0,
            w: 1310.0,
            h: 720.0
        }
    );
    // Three across the second row, the last ending inset from the leaf.
    let w = window_rect(&grid, 2, 1, 3, 2);
    assert_eq!((w.x + w.w, w.y, w.h), (2760.0, 1065.0, 720.0));
}

#[test]
fn a_centred_voice_is_centred_and_tracking_widens_a_run() {
    let faces = faces();
    let tokens = tokens();
    let paper = &tokens.papers["cream"];
    let mut pen = Pen {
        faces: &faces,
        voices: &tokens.voices.voices,
        inks: &paper.inks,
        glyphs: BTreeMap::new(),
        body: String::new(),
    };
    pen.set("caption", "ab", 500.0, 100.0).unwrap();
    // The caption voice: 26 px Sans Medium, 160 thousandths of an em
    // between its two glyphs.
    let face = &faces.faces["IBMPlexSans-Medium"];
    let scale = 26.0 / face.upem;
    let width = (face.shape("AB").1 + 160.0 / 1000.0 * face.upem) * scale;
    let left = 500.0 - width / 2.0;
    assert!(
        pen.body
            .contains(&format!("translate({} 100)", fmt_num(left))),
        "{}",
        pen.body
    );
    // The second glyph stands past the first's advance by the tracking.
    assert_eq!(pen.body.matches("<use ").count(), 2);
}

#[test]
fn a_sheet_out_of_shape_is_refused_with_its_place() {
    let mut sheet: Value = serde_json::from_str(CREAM).unwrap();
    let window = sheet["rows"][1][1].clone();
    sheet["rows"][1] = Value::Array(vec![window; 8]);
    let err = draw(&sheet.to_string()).unwrap_err();
    assert!(
        err.contains("rows[1]: a row holds 1 to 7 windows, not 8"),
        "{err}"
    );

    let mut sheet: Value = serde_json::from_str(CREAM).unwrap();
    sheet["rows"][0][1]["picture"] = Value::String("x.png".into());
    let err = draw(&sheet.to_string()).unwrap_err();
    assert!(
        err.contains("rows[0][1]: holds more than one drawing"),
        "{err}"
    );

    let mut sheet: Value = serde_json::from_str(CREAM).unwrap();
    sheet["paper"] = Value::String("blue".into());
    let err = draw(&sheet.to_string()).unwrap_err();
    assert!(err.contains("no paper named \"blue\""), "{err}");

    let mut sheet: Value = serde_json::from_str(CREAM).unwrap();
    sheet["column"][0] = serde_json::json!({ "footnote": "x" });
    assert!(draw(&sheet.to_string())
        .unwrap_err()
        .starts_with("not a folio sheet"));
}

#[test]
fn the_brown_specimen_draws_in_its_own_inks() {
    let svg = draw(BROWN).unwrap().svg;
    assert!(svg.contains("<rect width=\"3600\" height=\"2100\" fill=\"#9b7350\"/>"));
    // Five windows and the column's panel, all on putty.
    assert_eq!(svg.matches("rx=\"28\" fill=\"#c9ad87\"").count(), 6);
    assert!(!svg.contains("#f7ecd7"));
}

#[test]
fn the_column_stands_on_a_putty_panel_on_brown_and_on_the_paper_on_cream() {
    let svg = draw(BROWN).unwrap().svg;
    let panel = svg
        .lines()
        .rfind(|l| l.starts_with("<rect ") && l.contains("rx=\"28\" fill=\"#c9ad87\""))
        .unwrap();
    let attr = |name: &str| -> f64 {
        let at = panel.find(&format!(" {name}=\"")).unwrap() + name.len() + 3;
        panel[at..at + panel[at..].find('"').unwrap()]
            .parse()
            .unwrap()
    };
    let (x, y, w, h) = (attr("x"), attr("y"), attr("width"), attr("height"));
    // `outset` 32 outside the column, which starts at its grid x.
    assert_eq!(x, 2880.0 - 32.0);
    // The panel holds every word of the column: its first heading, its
    // last note line, and the widest line, and is drawn beneath them.
    let heading = run_at(&svg, "THE PAPERS");
    assert!(y < heading[1] - 20.0);
    let last = svg
        .lines()
        .rfind(|l| l.contains("transform=\"translate(2880 "))
        .unwrap();
    let at = last.find("translate(2880 ").unwrap() + 15;
    let last_y: f64 = last[at..at + last[at..].find(')').unwrap()]
        .parse()
        .unwrap();
    assert!(y + h > last_y + 32.0);
    assert!(x + w > 2880.0 + 400.0 && x + w < 3600.0);
    assert!(svg.find(panel).unwrap() < svg.find("aria-label=\"THE PAPERS\"").unwrap());

    // On cream the panel takes the paper's own ink, so none is drawn.
    let cream = draw(CREAM).unwrap().svg;
    assert_eq!(
        cream.lines().filter(|l| l.starts_with("<rect ")).count(),
        6,
        "the paper and five windows"
    );
}

#[test]
fn pictures_are_sized_from_their_headers_and_carried_as_base64() {
    assert_eq!(base64(b"Man"), "TWFu");
    assert_eq!(base64(b"Ma"), "TWE=");
    assert_eq!(base64(b"M"), "TQ==");
    let png = load("../../../../resources/AppIcon-1024b.png").unwrap();
    let image = Image::read(&png).unwrap();
    assert_eq!(
        (image.mime, image.w, image.h),
        ("image/png", 1024.0, 1024.0)
    );
    // A JPEG's size is in its frame header.
    let jpeg = [
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x2c,
        0x02, 0x58,
    ];
    let image = Image::read(&jpeg).unwrap();
    assert_eq!((image.mime, image.w, image.h), ("image/jpeg", 600.0, 300.0));
    assert!(Image::read(b"GIF89a").is_err());
    // A square fits the height of a wide area, centred across it.
    let r = fit(
        Rect {
            x: 0.0,
            y: 0.0,
            w: 200.0,
            h: 100.0,
        },
        1024.0,
        1024.0,
    );
    assert_eq!(
        r,
        Rect {
            x: 50.0,
            y: 0.0,
            w: 100.0,
            h: 100.0
        }
    );
    assert_eq!(fmt_scale(0.026), "0.026");
    assert_eq!(fmt_scale(1.0), "1");
}

#[test]
fn charts_and_diagrams_nest_in_the_papers_inks_with_unique_ids() {
    let folio = draw(CREAM).unwrap();
    let svg = &folio.svg;
    // The three charts and the diagram, each nested as its own svg and
    // named by its spec's title.
    assert_eq!(svg.matches("<svg x=\"").count(), 4);
    assert!(svg.contains("aria-label=\"A sheet names its parts and the grid places them\""));
    assert!(svg.contains("aria-label=\"Each outcome draws in a role of the paper's own\""));
    // Each figure's style resolves its roles to the paper's map, never a
    // theme's, and names no font: its words are outlines.
    let roles = &tokens().papers["cream"].roles;
    let style = format!(".tgf-series-1{{fill:{}}}", roles["series-1"]);
    assert_eq!(svg.matches(&style).count(), 4);
    assert!(svg.contains(&format!(".tgf-good{{fill:{}}}", roles["good"])));
    assert!(!svg.contains(".tgt-"));
    assert!(!svg.contains("<text"));
    // The figures' words are outlined in the deck's faces, in role inks.
    assert!(svg.contains("IBMPlexSans-Regular-"));
    assert!(svg.contains("IBMPlexMono-Regular-"));
    assert!(svg.contains(&format!(
        "<g fill=\"{}\" aria-label=\"tugfolio\"",
        roles["ink"]
    )));
    // A figure's title is its text alternative, not a run drawn on it:
    // the caption names the figure.
    assert!(svg.contains("role=\"img\" aria-label=\"The title is the largest voice"));
    assert!(!svg.contains(
        "aria-label=\"The title is the largest voice and the colophon the smallest\" transform"
    ));
    // No id is defined twice on the sheet.
    let mut ids: Vec<&str> = svg
        .split(" id=\"")
        .skip(1)
        .map(|s| &s[..s.find('"').unwrap()])
        .collect();
    let n = ids.len();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), n);
    // And no figure was cut short or repaired.
    assert!(folio.warnings.is_empty(), "{:?}", folio.warnings);
}

#[test]
fn a_figure_in_the_wrong_field_or_out_of_shape_is_refused_with_its_place() {
    let mut sheet: Value = serde_json::from_str(CREAM).unwrap();
    let diagram = sheet["rows"][1][0]["tugdiagram"].take();
    sheet["rows"][1][0]
        .as_object_mut()
        .unwrap()
        .remove("tugdiagram");
    sheet["rows"][1][0]["tugchart"] = diagram;
    let err = draw(&sheet.to_string()).unwrap_err();
    assert!(err.starts_with("rows[1][0].tugchart"), "{err}");

    let mut sheet: Value = serde_json::from_str(CREAM).unwrap();
    sheet["rows"][0][1]["tugchart"]["form"] = Value::String("pie".into());
    let err = draw(&sheet.to_string()).unwrap_err();
    assert!(err.starts_with("rows[0][1].tugchart"), "{err}");
}

#[test]
fn a_figure_word_is_read_from_the_compilers_text() {
    let t = FigureText::read(
        "<text x=\"12.5\" y=\"30\" class=\"tgt-mono tgf-ink-muted\" text-anchor=\"end\" dominant-baseline=\"central\" opacity=\"0.5\">a &amp; &lt;b&gt;</text>",
    )
    .unwrap();
    assert_eq!((t.x, t.y, t.role), (12.5, 30.0, TypeRole::Mono));
    assert_eq!((t.fill.as_str(), t.anchor.as_str()), ("ink-muted", "end"));
    assert_eq!(
        (t.baseline.as_str(), t.opacity.as_deref()),
        ("central", Some("0.5"))
    );
    assert_eq!(t.text, "a & <b>");
    assert!(FigureText::read("<text x=\"1\">no class</text>").is_none());
}

/// The leaders a folio drew, from the words to the dot, in drawing order.
fn leaders(svg: &str) -> Vec<callout::Segment> {
    let attr = |line: &str, name: &str| -> f64 {
        let at = line.find(&format!(" {name}=\"")).unwrap() + name.len() + 3;
        line[at..at + line[at..].find('"').unwrap()]
            .parse()
            .unwrap()
    };
    svg.lines()
        .filter(|l| l.starts_with("<line ") && l.contains("stroke=\"#d1006f\""))
        .map(|l| {
            (
                [attr(l, "x1"), attr(l, "y1")],
                [attr(l, "x2"), attr(l, "y2")],
            )
        })
        .collect()
}

/// Where a run whose text is `label` starts and stands: its translate.
fn run_at(svg: &str, label: &str) -> [f64; 2] {
    let line = svg
        .lines()
        .find(|l| l.contains(&format!("aria-label=\"{label}\" transform=\"translate(")))
        .unwrap_or_else(|| panic!("no run {label}"));
    let at = line.find("translate(").unwrap() + 10;
    let inner = &line[at..at + line[at..].find(')').unwrap()];
    let mut parts = inner.split(' ').map(|v| v.parse::<f64>().unwrap());
    [parts.next().unwrap(), parts.next().unwrap()]
}

/// A sheet of two rows of one picture window each, the first carrying
/// `callouts`.
fn picture_sheet(callouts: serde_json::Value) -> String {
    serde_json::json!({
        "tugfolio": 1, "paper": "cream", "title": "callouts are laid by the renderer",
        "rows": [
            [{ "picture": "../../../../resources/AppIcon-1024b.png", "caption": "a", "statement": "b",
               "callouts": callouts }],
            [{ "picture": "../../../../resources/AppIcon-1024b.png", "caption": "c", "statement": "d" }]
        ],
        "column": [], "colophon": "tug"
    })
    .to_string()
}

#[test]
fn the_specimens_callouts_are_laid_in_their_margins_without_crossing() {
    let folio = draw(CREAM).unwrap();
    assert_eq!(folio.warnings, Vec::<String>::new());
    let svg = &folio.svg;
    // Eight callouts: eight 5 px leaders and eight 24 px dots, all one
    // uncased magenta, every one after the drawings so none is covered.
    let lines: Vec<&str> = svg
        .lines()
        .filter(|l| l.starts_with("<line ") && l.contains("#d1006f"))
        .collect();
    assert_eq!(lines.len(), 8);
    assert!(lines
        .iter()
        .all(|l| l.contains("stroke=\"#d1006f\" stroke-width=\"5\"")));
    assert_eq!(svg.matches("r=\"12\" fill=\"#d1006f\"/>").count(), 8);
    let first_leader = svg.find("stroke=\"#d1006f\"").unwrap();
    assert!(svg.rfind("<image ").unwrap() < first_leader);
    // The picture window's dots draw after its leaders.
    let first_dot = svg.find("fill=\"#d1006f\"").unwrap();
    assert!(first_leader < first_dot);
    assert_eq!(svg[..first_dot].matches("stroke=\"#d1006f\"").count(), 6);

    let leaders = leaders(svg);
    for (i, a) in leaders.iter().enumerate() {
        for b in &leaders[i + 1..] {
            assert!(!callout::crosses(*a, *b), "{a:?} crosses {b:?}");
        }
    }

    // The picture's words stand in its margins, each beside the drawing on
    // its own side, and a margin reads top to bottom in its dots' order.
    let image = svg.lines().find(|l| l.starts_with("<image ")).unwrap();
    let x_at = image.find(" x=\"").unwrap() + 4;
    let image_x: f64 = image[x_at..x_at + image[x_at..].find('"').unwrap()]
        .parse()
        .unwrap();
    for name in ["SMOKE", "CABIN", "STERN"] {
        assert!(
            run_at(svg, name)[0] < image_x,
            "{name} stands left of the picture"
        );
    }
    for name in ["FUNNEL", "WHEELHOUSE", "BOW"] {
        assert!(
            run_at(svg, name)[0] > image_x,
            "{name} stands right of the picture"
        );
    }
    assert!(run_at(svg, "SMOKE")[1] < run_at(svg, "CABIN")[1]);
    assert!(run_at(svg, "CABIN")[1] < run_at(svg, "STERN")[1]);
    assert!(run_at(svg, "FUNNEL")[1] < run_at(svg, "WHEELHOUSE")[1]);
    assert!(run_at(svg, "WHEELHOUSE")[1] < run_at(svg, "BOW")[1]);
    // A note stands under its name, in the statements ink.
    assert!(run_at(svg, "THE PLUME OFF THE FUNNEL")[1] > run_at(svg, "SMOKE")[1]);
    assert!(svg.contains("<g fill=\"#46525e\" aria-label=\"THE PLUME OFF THE FUNNEL\""));
}

#[test]
fn an_overfull_margin_moves_its_furthest_in_callout_across_or_warns() {
    // Twenty noted callouts on the left of one window: the left margin
    // holds some, the right takes the furthest in, and the rest are
    // warned of rather than crowded.
    let callouts: Vec<serde_json::Value> = (0..20)
        .map(|i| {
            serde_json::json!({
                "name": format!("part {i}"), "note": "what it does", "side": "left",
                "at": [0.02 + 0.048 * i as f64, 0.02 + 0.048 * i as f64]
            })
        })
        .collect();
    let folio = draw(&picture_sheet(serde_json::Value::Array(callouts))).unwrap();
    let moved: Vec<&String> = folio
        .warnings
        .iter()
        .filter(|w| w.contains("moved to the right margin, since the left cannot hold it"))
        .collect();
    let dropped: Vec<&String> = folio
        .warnings
        .iter()
        .filter(|w| w.contains("not drawn, since neither margin can hold it"))
        .collect();
    assert!(!moved.is_empty(), "{:?}", folio.warnings);
    assert!(!dropped.is_empty(), "{:?}", folio.warnings);
    // The furthest in goes first: the last callout's dot is furthest right.
    assert!(
        folio
            .warnings
            .iter()
            .any(|w| w.starts_with("rows[0][0].callouts[19]:")),
        "{:?}",
        folio.warnings
    );
    assert!(folio
        .warnings
        .iter()
        .all(|w| !w.starts_with("rows[0][0].callouts[0]:")));
    let drawn = folio.svg.matches("fill=\"#d1006f\"").count();
    assert_eq!(drawn + dropped.len(), 20);
    let leaders = leaders(&folio.svg);
    for (i, a) in leaders.iter().enumerate() {
        for b in &leaders[i + 1..] {
            assert!(!callout::crosses(*a, *b));
        }
    }
}

#[test]
fn a_leader_that_would_cross_another_is_warned_of_not_drawn() {
    // Two left callouts at one height stack, so the second's leader climbs
    // across the drawing to its far dot; a right callout's level leader
    // into the middle would cross it.
    let callouts = serde_json::json!([
        { "name": "near", "side": "left", "at": [0.1, 0.5] },
        { "name": "far", "side": "left", "at": [0.9, 0.5] },
        { "name": "middle", "side": "right", "at": [0.3, 0.505] }
    ]);
    let folio = draw(&picture_sheet(callouts)).unwrap();
    assert_eq!(
        folio.warnings,
        ["rows[0][0].callouts[2]: not drawn, since its leader would cross another"]
    );
    assert_eq!(folio.svg.matches("fill=\"#d1006f\"").count(), 2);
    assert!(!folio.svg.contains("aria-label=\"MIDDLE\""));
}

#[test]
fn a_callout_out_of_shape_is_refused_with_its_place() {
    let err = draw(&picture_sheet(serde_json::json!([
        { "name": "off", "side": "left", "at": [1.2, 0.5] }
    ])))
    .unwrap_err();
    assert_eq!(
        err,
        "rows[0][0].callouts[0].at: a place in the drawing is two fractions from 0 to 1"
    );
    let err = draw(&picture_sheet(serde_json::json!([
        { "name": "up", "side": "top", "at": [0.5, 0.5] }
    ])))
    .unwrap_err();
    assert!(err.contains("unknown variant `top`"), "{err}");
}
