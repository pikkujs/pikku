//! Which keys the surface lists, ported from
//! `packages/inspector-go/internal/surface/collect_test.go`.

use std::path::PathBuf;

use pikku_inspect::helpers::dispatch;
use serde_json::{Value, json};

fn write_fixture(name: &str, files: &[(&str, &str)]) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(name);
    std::fs::create_dir_all(dir.join("src")).unwrap();
    let package = r#"{"name":"fixture","type":"module","exports":{".":"./src/index.ts"}}"#;
    std::fs::write(dir.join("package.json"), package).unwrap();
    for (file, content) in files {
        std::fs::write(dir.join(file), content).unwrap();
    }
    dir
}

fn member_lines(dir: &PathBuf, params: Value, symbol: &str) -> Vec<String> {
    let mut params = params;
    params["packageDir"] = json!(dir.to_string_lossy());
    let (raw, error) = dispatch("collectSurface", params.to_string().as_bytes());
    assert!(error.is_none(), "{}", error.unwrap().message);
    let entries: Value = serde_json::from_str(raw.get()).unwrap();
    let symbols = entries[0]["symbols"].as_array().unwrap();
    let found = symbols.iter().find(|s| s["name"] == symbol).unwrap_or_else(|| panic!("{symbol} not collected"));
    let members = found["members"].as_array().cloned().unwrap_or_default();
    members.iter().map(|m| m["line"].as_str().unwrap().to_string()).collect()
}

/// A package documented as itself lists the keys it declares; a project does not.
#[test]
fn own_members() {
    let index = "export interface Store {\n  /** Reads one. */\n  get(key: string): string\n}\n";
    let dir = write_fixture("surface-own-members", &[("src/index.ts", index)]);
    assert_eq!(member_lines(&dir, json!({}), "Store"), Vec::<String>::new());
    let own = member_lines(&dir, json!({ "ownMembers": true }), "Store");
    assert_eq!(own, ["get: (key: string) => string"]);
}

/// Keys codegen writes for every project carry a doc comment and are kept; the
/// rest of a generated file is the project's own.
#[test]
fn keeps_documented_keys_of_generated_file() {
    let types = "export interface Generated {\n  /** Runs one step. */\n  do(step: string): void\n  projectOwn: string\n}\n";
    let files = [("src/index.ts", "export type { Generated } from './types.gen.js'\n"), ("src/types.gen.ts", types)];
    let dir = write_fixture("surface-generated-keys", &files);
    assert_eq!(member_lines(&dir, json!({}), "Generated"), ["do: (step: string) => void"]);
}
