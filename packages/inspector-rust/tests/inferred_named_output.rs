//! An output inferred from a returned object literal holds named types
//! (`packages/inspector-go/testdata/inferred-named-output`). They are reachable
//! only through the literal, so the custom type has to record them as references
//! or the schema program never imports them: PKU456 "unknown node <nil>", then
//! PKU463. A type that contains itself must not overflow the stack while its
//! references are collected. The schemas are compared with Go's `golden.json`.

use std::path::{Path, PathBuf};

use pikku_inspect::analyze;
use pikku_inspect::diag::Level;
use pikku_inspect::diag::codes::CONTRACT_TYPE_IS_LOOSE;
use pikku_inspect::protocol::{Options, Request, SchemaConfig};
use serde_json::{Map, Value};

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../inspector-go/testdata/inferred-named-output").canonicalize().unwrap()
}

#[test]
fn inferred_named_output_schemas_match_go_golden() {
    let root = fixture();
    let files: Vec<String> =
        ["helper.ts", "main.ts", "types.ts"].iter().map(|f| root.join("src").join(f).to_string_lossy().into_owned()).collect();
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
    // The fixture writes `unknown` on purpose, which is reported and does not
    // change what is generated.
    let bad: Vec<_> = res
        .diagnostics
        .iter()
        .filter(|d| {
            d.level == Level::Critical || d.level == Level::Error && d.code.as_deref() != Some(CONTRACT_TYPE_IS_LOOSE)
        })
        .collect();
    assert!(bad.is_empty(), "{bad:?}");

    let st = res.state.as_ref().unwrap();
    let mut got = Map::new();
    for n in ["ReceiveOutput", "LinesOutput", "Tree"] {
        got.insert(n.to_string(), st.schemas.get(n).unwrap_or_else(|| panic!("no schema {n}")).value().unwrap().clone());
    }
    let want: Value = serde_json::from_slice(&std::fs::read(root.join("golden.json")).unwrap()).unwrap();
    assert_eq!(Value::Object(got), want);
}
