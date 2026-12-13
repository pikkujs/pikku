//! Runs `inspector-parity/fixtures/trigger_setup` through the Rust analysis and compares
//! the trigger meta (title and description of each wireTrigger) and the state and diagnostics of definePlugin's `triggerSources`
//! against `expected.go.json`, which the Go inspector produced for the same
//! files (paths rewritten to `<fixture>`). The fixture hits every refusal of a
//! trigger entry and a trigger source setup, not just the happy path.

use std::path::{Path, PathBuf};

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request};
use serde_json::Value;

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../inspector-parity/fixtures/trigger_setup").canonicalize().unwrap()
}

#[test]
fn matches_go() {
    let root = fixture();
    let root_s = root.to_string_lossy().to_string();
    let mut files: Vec<String> = std::fs::read_dir(root.join("src"))
        .unwrap()
        .flatten()
        .map(|e| e.path().to_string_lossy().to_string())
        .filter(|p| p.ends_with(".ts"))
        .collect();
    files.sort();
    let req = Request {
        route_files: files,
        options: Options {
            root_dir: root_s.clone(),
            tsconfig: root.join("tsconfig.json").to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let mut res = analyze::run(&req, None).unwrap_or_else(|e| panic!("{e}"));
    let text = pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap().replace(&root_s, "<fixture>");
    let state: Value = serde_json::from_str(&text).unwrap();
    let want: Value = serde_json::from_slice(&std::fs::read(root.join("expected.go.json")).unwrap()).unwrap();

    for (key, expected) in want["state"].as_object().unwrap() {
        let got = match key.split_once('.') {
            Some((a, b)) => &state[a][b],
            None => &state[key.as_str()],
        };
        assert_eq!(got.to_string(), expected.to_string(), "state.{key} differs from Go");
    }

    // Diagnostics owned by other groups (the virtual-user role check) are not
    // part of this fixture's claim, and neither is the finalize-time check of
    // a keys step's secret (PKU373, covered by the finalize unit tests): this
    // test stops at the finalize boundary.
    let not_mine = |m: &str| m.contains("which is not declared with defin") || m.contains("which no defineSecret declares");
    // PKU374 to PKU378 are finalize-time checks (trigger_setup.rs): they are
    // left out of this analysis-time comparison and compared after finalize below.
    let finalize_time = |d: &Value| matches!(d["code"].as_str(), Some("PKU374" | "PKU375" | "PKU376" | "PKU377" | "PKU378"));
    let diags = |v: &Value| -> Vec<String> {
        v.as_array()
            .unwrap()
            .iter()
            .filter(|d| !not_mine(d["message"].as_str().unwrap_or("")) && !finalize_time(d))
            .map(|d| d.to_string())
            .collect()
    };
    let got: Vec<Value> = res.diagnostics.iter().map(|d| serde_json::to_value(d).unwrap()).collect();
    let got = Value::Array(got);
    let got_s = diags(&got).join("\n").replace(&root_s, "<fixture>");
    let want_s = diags(&want["diagnostics"]).join("\n");
    assert_eq!(got_s, want_s, "diagnostics differ from Go");

    // Finalize, then compare the trigger checks (PKU374 to PKU378) end to end,
    // message text included, in the order Go reports them.
    pikku_inspect::finalize::response(&mut res, &req.options).unwrap();
    let trigger_checks = |all: &[Value]| -> Vec<String> {
        all.iter()
            .filter(|d| matches!(d["code"].as_str(), Some("PKU374" | "PKU375" | "PKU376" | "PKU377" | "PKU378")))
            .map(|d| d.to_string())
            .collect()
    };
    let got_final: Vec<Value> = res.diagnostics.iter().map(|d| serde_json::to_value(d).unwrap()).collect();
    assert_eq!(
        trigger_checks(&got_final).join("\n").replace(&root_s, "<fixture>"),
        trigger_checks(want["diagnostics"].as_array().unwrap()).join("\n"),
        "PKU374 to PKU378 differ from Go"
    );
}
