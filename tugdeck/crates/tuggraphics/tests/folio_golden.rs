//! Byte-for-byte goldens for the folio: each specimen sheet beside the
//! token file, `src/folio-specimen-<paper>.json`, draws to exactly
//! `tests/folio-golden/<paper>.svg`.
//!
//! After a deliberate change to the output, rewrite them with
//! `TUGGRAPHICS_BLESS=1 cargo test -p tuggraphics --features font --test folio_golden`
//! and read the diff before committing it.

#![cfg(feature = "font")]

use std::fs;
use std::path::Path;

use tuggraphics::folio::{face_names, render, FolioFaces};

#[test]
fn folio_specimen_goldens() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let fonts = root.join("../../public/fonts");
    let bytes: Vec<(String, Vec<u8>)> = face_names()
        .into_iter()
        .map(|name| {
            let woff2 = fs::read(fonts.join(format!("{name}.woff2"))).unwrap();
            (name, woff2)
        })
        .collect();
    let named: Vec<(&str, &[u8])> = bytes
        .iter()
        .map(|(n, b)| (n.as_str(), b.as_slice()))
        .collect();
    let faces = FolioFaces::from_woff2(&named).unwrap();
    let bless = std::env::var_os("TUGGRAPHICS_BLESS").is_some();
    let dir = root.join("tests/folio-golden");

    let mut failed = Vec::new();
    for paper in ["cream", "brown"] {
        let sheet =
            fs::read_to_string(root.join(format!("src/folio-specimen-{paper}.json"))).unwrap();
        // A picture's path is relative to the sheet's own file.
        let mut load =
            |path: &str| fs::read(root.join("src").join(path)).map_err(|e| e.to_string());
        let folio = render(&sheet, &faces, &mut load)
            .unwrap_or_else(|e| panic!("folio-specimen-{paper}.json does not draw: {e}"));
        assert!(
            folio.warnings.is_empty(),
            "{paper}: the specimen draws with warnings: {:?}",
            folio.warnings
        );
        let golden = dir.join(format!("{paper}.svg"));
        if bless {
            fs::create_dir_all(&dir).unwrap();
            fs::write(&golden, &folio.svg).unwrap();
            continue;
        }
        let want = fs::read_to_string(&golden).unwrap_or_default();
        if want != folio.svg {
            // The first line that differs, not two whole sheets.
            let at = want
                .lines()
                .zip(folio.svg.lines())
                .position(|(a, b)| a != b)
                .unwrap_or_else(|| want.lines().count().min(folio.svg.lines().count()));
            failed.push(format!(
                "{paper}: line {}\n  golden: {}\n  drawn:  {}",
                at + 1,
                want.lines().nth(at).unwrap_or("(end)"),
                folio.svg.lines().nth(at).unwrap_or("(end)")
            ));
        }
    }
    assert!(
        failed.is_empty(),
        "folio goldens differ:\n{}",
        failed.join("\n")
    );
}
