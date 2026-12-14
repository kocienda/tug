//! `tugtool folio render`: a folio sheet drawn to a self-contained SVG and a
//! PNG beside it (`tuglaws/folio.md`).
//!
//! The SVG is `tuggraphics::folio`'s, with every word outlined, so it needs
//! no font wherever it is opened. The PNG is rasterised here from those same
//! bytes by `resvg`, which therefore needs no font database either: the two
//! files cannot set type differently.

use std::path::{Path, PathBuf};

use serde_json::json;
use tuggraphics::folio::{FolioFaces, face_names, render};

use crate::changes::AppError;
use crate::output::print_ok;

/// The faces the folio's voices and figures name, the very bytes the page
/// serves.
const FACES: [(&str, &[u8]); 6] = [
    (
        "IBMPlexMono-Regular",
        include_bytes!("../../../../tugdeck/public/fonts/IBMPlexMono-Regular.woff2"),
    ),
    (
        "IBMPlexSans-Medium",
        include_bytes!("../../../../tugdeck/public/fonts/IBMPlexSans-Medium.woff2"),
    ),
    (
        "IBMPlexSans-Regular",
        include_bytes!("../../../../tugdeck/public/fonts/IBMPlexSans-Regular.woff2"),
    ),
    (
        "IBMPlexSans-SemiBold",
        include_bytes!("../../../../tugdeck/public/fonts/IBMPlexSans-SemiBold.woff2"),
    ),
    (
        "IBMPlexSerif-Italic",
        include_bytes!("../../../../tugdeck/public/fonts/IBMPlexSerif-Italic.woff2"),
    ),
    (
        "IBMPlexSerif-SemiBoldItalic",
        include_bytes!("../../../../tugdeck/public/fonts/IBMPlexSerif-SemiBoldItalic.woff2"),
    ),
];

/// The two files a render writes: `<stem>.svg` and `<stem>.png`, beside
/// each other, whatever extension `out` was given with.
fn outputs(out: &Path) -> (PathBuf, PathBuf) {
    (out.with_extension("svg"), out.with_extension("png"))
}

/// Draws the sheet at `sheet` to `<stem>.svg` and `<stem>.png`, the PNG at
/// `scale` times the sheet's px. Prints a `wrote` line for each file, then a
/// `warning:` line for each callout or figure part the renderer had to move
/// or leave out, or the same as a `--json` envelope. A warning leaves the
/// exit status 0: both files were written.
pub fn run_render(sheet: &str, out: &Path, scale: f64, json: bool) -> Result<(), AppError> {
    if !(scale > 0.0 && scale.is_finite()) {
        return Err(AppError::Exit1(
            "usage",
            "--scale is a positive number".to_string(),
        ));
    }
    let source = std::fs::read_to_string(sheet)
        .map_err(|e| AppError::Exit1("failed", format!("cannot read {sheet}: {e}")))?;
    // A picture's path is relative to the sheet's own file.
    let dir = Path::new(sheet)
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let mut load = |path: &str| {
        let full = dir.join(path);
        std::fs::read(&full).map_err(|e| format!("cannot read {}: {e}", full.display()))
    };
    debug_assert_eq!(
        face_names(),
        FACES.iter().map(|(n, _)| n.to_string()).collect::<Vec<_>>()
    );
    let faces = FolioFaces::from_woff2(&FACES)
        .map_err(|e| AppError::Exit1("failed", format!("cannot read the embedded faces: {e}")))?;
    let folio = render(&source, &faces, &mut load)
        .map_err(|e| AppError::Exit1("invalid", format!("not a valid folio sheet: {e}")))?;

    let (svg_path, png_path) = outputs(out);
    std::fs::write(&svg_path, &folio.svg).map_err(|e| {
        AppError::Exit1(
            "failed",
            format!("cannot write {}: {e}", svg_path.display()),
        )
    })?;
    let (pw, ph) = rasterise(&folio.svg, folio.width, folio.height, scale, &png_path)?;

    if json {
        print_ok(
            "folio render",
            json!({
                "svg": svg_path,
                "png": png_path,
                "width": folio.width,
                "height": folio.height,
                "scale": scale,
                "png_width": pw,
                "png_height": ph,
                "warnings": folio.warnings,
            }),
        );
    } else {
        println!(
            "wrote {} ({}×{} px)",
            svg_path.display(),
            folio.width,
            folio.height
        );
        println!("wrote {} ({pw}×{ph} px, scale {scale})", png_path.display());
        for warning in &folio.warnings {
            println!("warning: {warning}");
        }
    }
    Ok(())
}

/// Rasterises `svg` at `scale` to a PNG at `png`, and returns its size.
fn rasterise(
    svg: &str,
    width: f64,
    height: f64,
    scale: f64,
    png: &Path,
) -> Result<(u32, u32), AppError> {
    let failed = |what: String| AppError::Exit1("failed", what);
    // The default resolvers decode a `data:` picture and read no font,
    // which a folio, its words outlined, never asks for.
    let tree = resvg::usvg::Tree::from_str(
        svg,
        &resvg::usvg::Options::default(),
        &resvg::usvg::Resolvers::default(),
    )
    .map_err(|e| failed(format!("the folio's SVG does not rasterise: {e}")))?;
    let pw = (width * scale).round() as u32;
    let ph = (height * scale).round() as u32;
    let mut pixmap = resvg::tiny_skia::Pixmap::new(pw, ph)
        .ok_or_else(|| failed(format!("cannot make a {pw}×{ph} px image")))?;
    let s = scale as f32;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(s, s),
        &mut pixmap.as_mut(),
    );
    pixmap
        .save_png(png)
        .map_err(|e| failed(format!("cannot write {}: {e}", png.display())))?;
    Ok((pw, ph))
}
