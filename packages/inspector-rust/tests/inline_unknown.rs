//! The inline-unknown fixture (`packages/inspector-go/testdata/inline-unknown`):
//! a function written inline in a wiring says `unknown` in its own input and
//! output exactly as a named one does, so PKU492 leaves those places alone and
//! still reports a hole its source did not write. Go asserts the same in
//! `internal/analyze/inline_unknown_test.go`.

use std::path::{Path, PathBuf};

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request, SchemaConfig};

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../inspector-go/testdata/inline-unknown").canonicalize().unwrap()
}

#[test]
fn inline_wiring_function_declared_unknowns() {
    let root = fixture();
    let mut files: Vec<String> = std::fs::read_dir(root.join("src"))
        .unwrap()
        .map(|e| e.unwrap().path().to_string_lossy().into_owned())
        .filter(|p| p.ends_with(".ts"))
        .collect();
    files.sort();
    let tsconfig = root.join("tsconfig.json").to_string_lossy().into_owned();
    let req = Request {
        route_files: files,
        options: Options {
            root_dir: root.to_string_lossy().into_owned(),
            tsconfig: tsconfig.clone(),
            schema_config: Some(SchemaConfig { tsconfig, ..Default::default() }),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap_or_else(|e| panic!("{e}"));
    let got: Vec<_> = res.diagnostics.iter().filter(|d| d.code.as_deref() == Some("PKU492")).collect();
    assert_eq!(got.len(), 1, "want only the never element: {got:#?}");
    assert!(got[0].message.contains("output schema"), "{}", got[0].message);
    assert!(got[0].message.contains("at '.tags[]'"), "{}", got[0].message);
}
