//! The unwritten-generated-imports fixture
//! (`packages/inspector-go/testdata/unwritten-generated-imports`): the first run
//! of a new project has neither its translations nor Pikku's own output yet, so
//! only what no generator will write is reported. Go asserts the same in
//! `internal/analyze/unwritten_generated_imports_test.go`.

use std::path::{Path, PathBuf};

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request, SchemaConfig};

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../inspector-go/testdata/unwritten-generated-imports").canonicalize().unwrap()
}

#[test]
fn an_import_no_generator_has_written_yet_is_not_reported() {
    let root = fixture();
    let files: Vec<String> = ["src/i18n/messages.ts", "src/shared/barrel.ts", "src/shared/contract.ts", "src/shared/local.ts", "src/shared/more.ts", "src/uses-barrel.ts", "src/uses-contract.ts"]
        .iter()
        .map(|f| root.join(f).to_string_lossy().into_owned())
        .collect();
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
    let mut got: Vec<_> = res
        .diagnostics
        .iter()
        .filter(|d| d.code.as_deref() == Some("PKU465"))
        .map(|d| d.message.split(" (").next().unwrap().to_string())
        .collect();
    got.sort();
    assert_eq!(
        got,
        [
            "'./shared/barrel.js' has no export 'Shadowed'",
            "'./shared/barrel.js' has no export 'fallback'",
            "'./shared/contract.js' has no export 'Lost'",
            "'./shared/contract.js' has no export 'Nowhere'",
            "Cannot resolve the import './missing.js'",
        ]
    );
}
