//! The `caches` fixture is shared with Go (`inspector-go/testdata`).
//! `defineCache` reaches `state.caches` with its ttl in seconds, and the build
//! refuses what no backend would accept: a ttl under a minute.

use std::path::{Path, PathBuf};

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request, Response};
use serde_json::Value;

fn root(fixture: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../inspector-go/testdata").join(fixture).canonicalize().unwrap()
}

fn inspect(fixture: &str, files: &[&str]) -> (Response, Value) {
    let root = root(fixture);
    let req = Request {
        route_files: files.iter().map(|f| root.join(f).to_string_lossy().to_string()).collect(),
        options: Options {
            root_dir: root.to_string_lossy().to_string(),
            tsconfig: root.join("tsconfig.json").to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let state: Value = serde_json::from_str(&pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap()).unwrap();
    (res, state)
}

#[test]
fn define_cache_reaches_state_in_seconds() {
    let (res, st) = inspect("caches", &["src/caches.ts"]);
    let defs = st["caches"]["definitions"].as_array().expect("state.caches.definitions");
    assert_eq!(defs.len(), 2, "every other declaration is an error: {defs:?}");
    assert_eq!(defs[0]["prefix"], "items");
    assert_eq!(defs[0]["ttl"], 300);
    assert_eq!(defs[0]["schema"], "CacheSchema_items");
    assert_eq!(defs[0]["description"], "The item list");
    assert_eq!(defs[1]["prefix"], "seconds");
    assert_eq!(defs[1]["ttl"], 3600);
    assert!(defs[1].get("description").is_none());
    assert_eq!(st["caches"]["files"].as_array().unwrap().len(), 1);

    let want = [
        ("Cache 'bad prefix' has an invalid 'prefix'", "PKU124"),
        ("Cache 'short' has a 'ttl' of 30 seconds", "PKU124"),
        ("Cache 'millis' has an invalid 'ttl': '500ms'", "PKU124"),
        ("Cache 'under' has a 'ttl' of 59 seconds", "PKU124"),
        ("Cache 'computed' has a non-literal 'ttl'", "PKU124"),
        ("Cache has a non-literal 'prefix': `PREFIX`", "PKU118"),
        ("Cache 'schemaless' is missing the required 'schema'", "PKU111"),
        ("Cache 'items' is declared with different schemas: 'itemsSchema'", "PKU124"),
    ];
    for (msg, code) in want {
        assert!(
            res.diagnostics.iter().any(|d| d.message.contains(msg) && d.code.as_deref() == Some(code)),
            "no {code} diagnostic containing {msg:?}: {:?}",
            res.diagnostics.iter().map(|d| &d.message).collect::<Vec<_>>()
        );
    }
    assert_eq!(res.diagnostics.len(), want.len(), "{:?}", res.diagnostics.iter().map(|d| &d.message).collect::<Vec<_>>());
}
