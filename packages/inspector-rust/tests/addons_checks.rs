//! Port of the Go analyze tests for the classification scan and the addon
//! bans (`internal/analyze/classification_test.go`, the addon-bans golden),
//! plus a differential fixture for the addon loader: `inspector-parity/fixtures/addon-load`
//! is run through the Go inspector and the keys the loader owns are stored in
//! `go.golden.json` (with the fixture root as `<ROOT>`).

use std::path::{Path, PathBuf};

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request};
use serde_json::Value;

fn go_testdata(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../inspector-go/testdata").join(name).canonicalize().unwrap()
}

fn ts_files(dir: &Path) -> Vec<String> {
    fn walk(dir: &Path, out: &mut Vec<String>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let p = e.path();
            if p.is_dir() {
                walk(&p, out);
            } else if p.to_string_lossy().ends_with(".ts") {
                out.push(p.to_string_lossy().into_owned());
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, &mut out);
    out
}

fn run(root: &Path, opts: impl FnOnce(&mut Options)) -> pikku_inspect::protocol::Response {
    let mut options = Options {
        root_dir: root.to_string_lossy().into_owned(),
        tsconfig: root.join("tsconfig.json").to_string_lossy().into_owned(),
        ..Default::default()
    };
    opts(&mut options);
    let req = Request { route_files: ts_files(&root.join("src")), options, changed_files: vec![] };
    analyze::run(&req, None).unwrap_or_else(|e| panic!("{e}"))
}

/// diagnostics.golden.json is the TypeScript inspector's output for the
/// fixture, so this is a parity check on the messages byte for byte.
#[test]
fn classification_scan_matches_the_ts_golden() {
    let root = go_testdata("classification");
    let res = run(&root, |o| o.classification_check = true);
    let got: Vec<(String, String)> = res
        .diagnostics
        .iter()
        .filter(|d| matches!(d.code.as_deref(), Some("PKU953" | "PKU954" | "PKU910")))
        .map(|d| (d.code.clone().unwrap(), d.message.clone()))
        .collect();
    let want: Vec<Value> = serde_json::from_slice(&std::fs::read(root.join("diagnostics.golden.json")).unwrap()).unwrap();
    let want: Vec<(String, String)> =
        want.iter().map(|w| (w["code"].as_str().unwrap().to_string(), w["message"].as_str().unwrap().to_string())).collect();
    assert_eq!(got.len(), want.len(), "diagnostic count");
    for (i, (g, w)) in got.iter().zip(&want).enumerate() {
        assert_eq!(g, w, "diagnostic {i}");
    }
}

/// Off by default: it is a `pikku all --security` lint, not codegen.
#[test]
fn classification_scan_is_opt_in() {
    let res = run(&go_testdata("classification"), |_| {});
    assert!(!res.diagnostics.iter().any(|d| matches!(d.code.as_deref(), Some("PKU953" | "PKU954" | "PKU910"))));
}

#[test]
fn addon_bans_match_the_golden() {
    let root = go_testdata("addon-bans");
    let res = run(&root, |o| o.is_addon = true);
    let root_s = root.to_string_lossy().into_owned();
    let got: Vec<(Option<String>, String)> = res
        .diagnostics
        .iter()
        .filter(|d| matches!(d.code.as_deref(), Some("PKU920" | "PKU921")) || d.message.starts_with("wireAddon("))
        .map(|d| (d.code.clone(), d.message.replace(&root_s, "<fixture>")))
        .collect();
    let golden: Value = serde_json::from_slice(&std::fs::read(root.join("inspect.golden.json")).unwrap()).unwrap();
    let want: Vec<(Option<String>, String)> = golden["diagnostics"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|d| matches!(d["code"].as_str(), Some("PKU920" | "PKU921")) || d["message"].as_str().unwrap().starts_with("wireAddon("))
        .map(|d| (d["code"].as_str().map(String::from), d["message"].as_str().unwrap().to_string()))
        .collect();
    assert_eq!(got, want);
    // A non-addon project is not subject to the bans.
    let res = run(&root, |_| {});
    assert!(!res.diagnostics.iter().any(|d| matches!(d.code.as_deref(), Some("PKU920" | "PKU921"))));
}

/// Copies the fixture to a temp dir, renaming `modules` to `node_modules` and
/// `dot-pikku` to `.pikku` (both are ignored or hidden in a checkout).
fn materialise_fixture(name: &str) -> PathBuf {
    fn copy(from: &Path, to: &Path) {
        std::fs::create_dir_all(to).unwrap();
        for e in std::fs::read_dir(from).unwrap().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let target_name = match name.as_str() {
                "modules" => "node_modules".to_string(),
                "dot-pikku" => ".pikku".to_string(),
                _ => name,
            };
            let (src, dst) = (e.path(), to.join(target_name));
            if src.is_dir() {
                copy(&src, &dst);
            } else {
                std::fs::copy(&src, &dst).unwrap();
            }
        }
    }
    let dst = std::env::temp_dir().join(format!("pikku-rs-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dst);
    copy(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../inspector-parity/fixtures").join(name), &dst);
    dst.canonicalize().unwrap()
}

#[test]
fn addon_loader_matches_go_on_the_fixture() {
    let root = materialise_fixture("addon-load");
    let res = run(&root, |_| {});
    let root_s = root.to_string_lossy().into_owned();
    let text = pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap();
    let state: Value = serde_json::from_str(&text.replace(&root_s, "<ROOT>")).unwrap();
    let golden: Value = serde_json::from_slice(
        &std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../inspector-parity/fixtures/addon-load/go.golden.json")).unwrap(),
    )
    .unwrap();
    for (key, want) in golden.as_object().unwrap() {
        if key == "diagnostics" {
            continue;
        }
        let got = match key.split_once('.') {
            Some((a, b)) => state.get(a).and_then(|v| v.get(b)),
            None => state.get(key),
        };
        // Compare the serialised text: key order is part of the output.
        assert_eq!(
            got.map(|v| v.to_string()).unwrap_or_default(),
            want.to_string(),
            "state.{key} differs from Go"
        );
    }
    let diags: Vec<(Option<String>, String)> = res
        .diagnostics
        .iter()
        .filter(|d| matches!(d.code.as_deref(), Some("PKU356" | "PKU343")) || d.message.starts_with("wireAddon("))
        .map(|d| (d.code.clone(), d.message.replace(&root_s, "<ROOT>")))
        .collect();
    let want: Vec<(Option<String>, String)> = golden["diagnostics"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| (d["code"].as_str().map(String::from), d["message"].as_str().unwrap().to_string()))
        .collect();
    assert_eq!(diags, want);
    let _ = std::fs::remove_dir_all(&root);
}

/// A webhook source's events register their schemas like a function's input
/// schema does, and an inline one is left out with a warning; the state and the
/// warning are what Go gives for `inspector-parity/fixtures/webhook_events`.
#[test]
fn webhook_source_events_register_their_schemas_like_go() {
    let root = materialise_fixture("webhook_events");
    let res = run(&root, |_| {});
    let root_s = root.to_string_lossy().into_owned();
    let text = pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap();
    let state: Value = serde_json::from_str(&text.replace(&root_s, "<fixture>")).unwrap();
    let golden: Value = serde_json::from_slice(
        &std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../inspector-parity/fixtures/webhook_events/expected.go.json")).unwrap(),
    )
    .unwrap();
    for (key, want) in golden["state"].as_object().unwrap() {
        let got = match key.split_once('.') {
            Some((a, b)) => &state[a][b],
            None => &state[key.as_str()],
        };
        assert_eq!(got.to_string(), want.to_string(), "state.{key} differs from Go");
    }
    let diags: Vec<Value> = res
        .diagnostics
        .iter()
        .filter(|d| d.message.starts_with("Webhook source"))
        .map(|d| serde_json::to_value(d).unwrap())
        .collect();
    assert_eq!(Value::Array(diags).to_string(), golden["diagnostics"].to_string(), "diagnostics differ from Go");
    let _ = std::fs::remove_dir_all(&root);
}

/// Same sources and wording as Go's `TestWiringsAreTopLevel`.
#[test]
fn wirings_are_top_level() {
    let root = std::env::temp_dir().join(format!("pikku-rs-wiring-top-level-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(root.join("src")).unwrap();
    for (name, text) in [
        (
            "tsconfig.json",
            r#"{"compilerOptions":{"target":"ES2022","module":"Node16","moduleResolution":"Node16","strict":true,"noEmit":true,"skipLibCheck":true},"include":["src"]}"#,
        ),
        (
            "src/nested.ts",
            "import { wireAddon } from '@pikku/core/addon'\nimport { wireHTTP } from '@pikku/core/http'\n\nexport function optInToJobs() {\n  wireAddon({ name: 'shop', package: '@fixture/shop-addon' })\n}\n\nexport const addRoute = () => {\n  wireHTTP({ route: '/a', func: {} as any })\n}\n",
        ),
        (
            "src/enclosures.ts",
            "import { wireHTTP as wire } from '@pikku/core/http'\n\nclass Wirer {\n  attach() {\n    wire({ route: '/b', func: {} as any })\n  }\n}\n\nexport const later = function () {\n  wire({ route: '/c', func: {} as any })\n}\n\nvoid Wirer\n",
        ),
        (
            "src/wrapper.ts",
            "import { wireHTTP as coreWireHTTP } from '@pikku/core/http'\n\nexport const wireHTTP = (config: any) => {\n  coreWireHTTP(config)\n}\n",
        ),
        (
            "src/top.ts",
            "import { wireAddon } from '@pikku/core/addon'\n\nwireAddon({ name: 'top', package: '@fixture/top-addon' })\n",
        ),
    ] {
        std::fs::write(root.join(name), text).unwrap();
    }
    let root = root.canonicalize().unwrap();
    let options = Options {
        root_dir: root.to_string_lossy().into_owned(),
        tsconfig: root.join("tsconfig.json").to_string_lossy().into_owned(),
        ..Default::default()
    };
    let req = Request {
        route_files: ["src/nested.ts", "src/enclosures.ts", "src/top.ts", "src/wrapper.ts"].iter().map(|f| root.join(f).to_string_lossy().into_owned()).collect(),
        options,
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap_or_else(|e| panic!("{e}"));
    let got: Vec<String> =
        res.diagnostics.iter().filter(|d| d.code.as_deref() == Some("PKU367")).map(|d| d.message.clone()).collect();
    assert_eq!(
        got,
        [
            "wireHTTP must be called at the top level of a file, not inside a function (inside attach, src/enclosures.ts:4)",
            "wireHTTP must be called at the top level of a file, not inside a function (inside later, src/enclosures.ts:9)",
            "wireAddon must be called at the top level of a file, not inside a function (inside optInToJobs, src/nested.ts:4)",
            "wireHTTP must be called at the top level of a file, not inside a function (inside addRoute, src/nested.ts:8)",
        ]
    );
    let _ = std::fs::remove_dir_all(&root);
}

fn wirings_addons_golden() -> Value {
    serde_json::from_slice(&std::fs::read(go_testdata("wirings-addons").join("inspect.golden.json")).unwrap()).unwrap()
}

/// What each wireAddon declared, against Go's golden of
/// `testdata/wirings-addons`.
#[test]
fn wire_addon_declarations_match_the_wirings_addons_golden() {
    let root = go_testdata("wirings-addons");
    let root_s = root.to_string_lossy().into_owned();
    let res = run(&root, |_| {});
    let text = pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap();
    let state: Value = serde_json::from_str(&text.replace(&root_s, "<fixture>")).unwrap();
    let golden = wirings_addons_golden();
    assert_eq!(state["rpc"]["wireAddonDeclarations"].to_string(), golden["state"]["rpc"]["wireAddonDeclarations"].to_string());
}

/// A mounted addon route whose function is a `pikkuSubscribeFunc`: kept as a
/// stream, refused without `sse: true`, as Go's golden has it.
#[test]
fn a_mounted_subscribe_route_must_stream() {
    let res = run(&go_testdata("wirings-addons"), |_| {});
    let text = pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap();
    let state: Value = serde_json::from_str(&text).unwrap();
    let routes = &state["http"]["meta"]["get"];
    assert_eq!(routes["/api/shop/stock"]["sse"], true);
    assert!(routes["/api/shop/stock-now"].is_null());
    assert!(res
        .diagnostics
        .iter()
        .any(|d| d.code.as_deref() == Some("PKU956") && d.message.contains("Route 'GET /api/shop/stock-now'")));
}

/// The app's addHTTPMiddleware patterns and tag groups apply to a route it
/// mounts from an addon, against Go's golden of `testdata/wirings-addons`.
#[test]
fn a_mounted_route_carries_the_apps_middleware() {
    let res = run(&go_testdata("wirings-addons"), |_| {});
    let text = pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap();
    let state: Value = serde_json::from_str(&text).unwrap();
    let golden = wirings_addons_golden();
    let want = golden["state"]["http"]["meta"].as_object().unwrap();
    let mut mounted = 0;
    for (method, routes) in want {
        for (route, meta) in routes.as_object().unwrap() {
            assert_eq!(state["http"]["meta"][method][route]["middleware"], meta["middleware"], "{method} {route}");
            mounted += usize::from(meta["middleware"].is_array());
        }
    }
    assert!(mounted > 0);
}

/// Same sources as Go's `TestProjectServicesRead`: what the project's
/// pikkuServices factory destructures from its second parameter.
#[test]
fn project_services_read_is_the_destructured_second_parameter() {
    let cases: [(&str, &str, Vec<&str>); 4] = [
        ("destructured", "pikkuServices(async (config, { nats }) => ({ queue: nats }))", vec!["nats"]),
        (
            "sorted unique, renamed, rest skipped",
            "pikkuServices(async (config, { nats, db: conn, nats: again, ...others }) => ({}))",
            vec!["db", "nats"],
        ),
        ("no second parameter", "pikkuServices(async (config) => ({}))", vec![]),
        ("plain identifier", "pikkuServices(async (config, existingServices) => ({ ...existingServices }))", vec![]),
    ];
    for (name, factory, want) in cases {
        let root = std::env::temp_dir().join(format!("pikku-rs-services-read-{}-{}", std::process::id(), name.len()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(
            root.join("tsconfig.json"),
            r#"{"compilerOptions":{"target":"ES2022","module":"Node16","moduleResolution":"Node16","strict":true,"noEmit":true,"skipLibCheck":true},"include":["src"]}"#,
        )
        .unwrap();
        std::fs::write(
            root.join("src/services.ts"),
            format!("import {{ pikkuServices }} from '#pikku'\nexport const createSingletonServices = {factory}\n"),
        )
        .unwrap();
        let root = root.canonicalize().unwrap();
        let res = run(&root, |_| {});
        let text = pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap();
        let state: Value = serde_json::from_str(&text).unwrap();
        let got: Vec<String> = state["projectServicesRead"]
            .as_array()
            .map(|a| a.iter().map(|v| v.as_str().unwrap().to_string()).collect())
            .unwrap_or_default();
        assert_eq!(got, want, "{name}");
        let _ = std::fs::remove_dir_all(&root);
    }
}
