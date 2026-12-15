//! `tugtool folio render`: a sheet drawn to a self-contained SVG and a PNG
//! rasterised from the same bytes.
//!
//! Both specimens beside the folio's token file are rendered into a temp
//! dir, and the PNG is read back pixel by pixel: the paper, the putty, the
//! cyan of the leaders and the outlined title are each found where the
//! sheet put them, which a PNG drawn with missing type or a dropped picture
//! would not show.

mod common;
use common::tugtool;

use std::path::{Path, PathBuf};
use std::process::Output;

fn specimen(paper: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../tugdeck/crates/tuggraphics/src")
        .join(format!("folio-specimen-{paper}.json"))
}

fn render(sheet: &Path, out: &Path, args: &[&str]) -> Output {
    tugtool()
        .args(["folio", "render"])
        .arg(sheet)
        .arg("--out")
        .arg(out)
        .args(args)
        .output()
        .unwrap()
}

fn stdout(out: &Output) -> String {
    String::from_utf8_lossy(&out.stdout).into_owned()
}

/// How many pixels of `pixmap` inside `[x0, x1) × [y0, y1)` are exactly `rgb`.
fn count(
    pixmap: &resvg::tiny_skia::Pixmap,
    rgb: [u8; 3],
    x0: u32,
    y0: u32,
    x1: u32,
    y1: u32,
) -> usize {
    let mut n = 0;
    for y in y0..y1 {
        for x in x0..x1 {
            let p = pixmap.pixel(x, y).unwrap().demultiply();
            if [p.red(), p.green(), p.blue()] == rgb {
                n += 1;
            }
        }
    }
    n
}

#[test]
fn folio_render_writes_an_svg_and_a_png_of_both_specimens() {
    let dir = tempfile::tempdir().unwrap();
    for (paper, ground, putty, names) in [
        (
            "cream",
            [0xf7, 0xec, 0xd7],
            [0xd9, 0xd2, 0xbd],
            [0x28, 0x38, 0x46],
        ),
        (
            "brown",
            [0x9b, 0x73, 0x50],
            [0xc9, 0xad, 0x87],
            [0x1f, 0x2a, 0x36],
        ),
    ] {
        // The stem is taken whatever extension `--out` carries.
        let out = dir.path().join(format!("{paper}.svg"));
        let run = render(&specimen(paper), &out, &[]);
        assert!(
            run.status.success(),
            "{}",
            String::from_utf8_lossy(&run.stderr)
        );
        let said = stdout(&run);
        let svg_path = dir.path().join(format!("{paper}.svg"));
        let png_path = dir.path().join(format!("{paper}.png"));
        assert_eq!(
            said,
            format!(
                "wrote {} (3600×2100 px)\nwrote {} (3600×2100 px, scale 1)\n",
                svg_path.display(),
                png_path.display()
            )
        );

        // The SVG stands alone: no text in a face, and no file beside it.
        let svg = std::fs::read_to_string(&svg_path).unwrap();
        assert!(svg.starts_with(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"3600\" height=\"2100\""
        ));
        assert!(!svg.contains("<text"));
        assert!(!svg.contains("@font-face"));
        let hrefs: Vec<&str> = svg
            .match_indices(" href=\"")
            .map(|(i, _)| &svg[i + 7..])
            .collect();
        assert!(
            hrefs
                .iter()
                .all(|h| h.starts_with('#') || h.starts_with("data:image/png;base64,"))
        );

        let png = resvg::tiny_skia::Pixmap::load_png(&png_path).unwrap();
        assert_eq!((png.width(), png.height()), (3600, 2100));
        // The paper at the sheet's corner, and putty inside the first window.
        assert_eq!(count(&png, ground, 0, 0, 4, 4), 16);
        assert_eq!(count(&png, putty, 120, 200, 124, 204), 16);
        // The title's outlined capitals, solid in the names ink.
        assert!(
            count(&png, names, 800, 60, 2060, 110) > 500,
            "{paper}: no title drawn"
        );
        // The callouts' magenta, leaders and dots both, over the picture.
        assert!(
            count(&png, [0xd1, 0x00, 0x6f], 100, 185, 1410, 905) > 2000,
            "{paper}: no leaders drawn"
        );
    }
}

#[test]
fn folio_render_scales_the_png_and_reports_as_json() {
    let dir = tempfile::tempdir().unwrap();
    let out = dir.path().join("half");
    let run = render(&specimen("cream"), &out, &["--scale", "0.5", "--json"]);
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    let envelope: serde_json::Value = serde_json::from_str(&stdout(&run)).unwrap();
    assert_eq!(envelope["status"], "ok");
    let data = &envelope["data"];
    assert_eq!(
        (data["width"].as_f64(), data["height"].as_f64()),
        (Some(3600.0), Some(2100.0))
    );
    assert_eq!(
        (data["png_width"].as_u64(), data["png_height"].as_u64()),
        (Some(1800), Some(1050))
    );
    assert_eq!(data["warnings"], serde_json::json!([]));
    let png = resvg::tiny_skia::Pixmap::load_png(dir.path().join("half.png")).unwrap();
    assert_eq!((png.width(), png.height()), (1800, 1050));
    assert!(dir.path().join("half.svg").exists());
}

#[test]
fn folio_render_refuses_a_sheet_out_of_shape_with_its_place() {
    let dir = tempfile::tempdir().unwrap();
    let sheet = dir.path().join("sheet.json");
    std::fs::write(
        &sheet,
        r#"{"tugfolio": 1, "paper": "cream", "title": "t", "rows": [[{"picture": "missing.png", "caption": "c", "statement": "s"}]], "column": [], "colophon": "c"}"#,
    )
    .unwrap();
    let run = render(&sheet, &dir.path().join("out"), &[]);
    assert_eq!(run.status.code(), Some(1));
    let err = String::from_utf8_lossy(&run.stderr);
    assert!(err.contains("rows[0][0].picture: cannot read"), "{err}");
    // A picture's path is the sheet's directory's, not the shell's.
    assert!(
        err.contains(&dir.path().join("missing.png").display().to_string()),
        "{err}"
    );
    assert!(!dir.path().join("out.svg").exists());

    let run = render(&sheet, &dir.path().join("out"), &["--scale", "0"]);
    assert_eq!(run.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&run.stderr).contains("--scale is a positive number"));
}
