//! The inline-unresolved fixture (`packages/inspector-go/testdata/inline-unresolved`):
//! two inline routes with an unresolved type at the same path are two reports,
//! each naming its own function. Go asserts the same in
//! `internal/analyze/inline_unresolved_test.go`.

use std::path::{Path, PathBuf};

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request, SchemaConfig};

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../inspector-go/testdata/inline-unresolved").canonicalize().unwrap()
}

#[test]
fn inline_routes_are_reported_apart() {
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
    let got: Vec<_> = res.diagnostics.iter().filter(|d| d.code.as_deref() == Some("PKU465")).collect();
    assert_eq!(got.len(), 2, "want one per route: {got:#?}");
}
