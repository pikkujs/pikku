//! Runs the Go inspector's own fixtures (`packages/inspector-go/testdata/*`)
//! through the Rust analysis and compares the state keys the core visitor
//! groups own against Go's `inspect.golden.json`.
//!
//! The goldens are finalized states, so the fields finalize adds after
//! analysis are stripped from the comparison: `singletonServicesOnly` and the
//! contract hashes on `functions.meta[*]`, `requiresSession` on
//! `http.meta[*][*]`. Everything else under the owned keys must be equal.

use std::path::{Path, PathBuf};

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request};
use serde_json::Value;

const OWNED_KEYS: &[&str] = &[
    "singletonServicesTypeImportMap",
    "wireServicesTypeImportMap",
    "userSessionTypeImportMap",
    "configTypeImportMap",
    "singletonServicesFactories",
    "wireServicesFactories",
    "wireServicesMeta",
    "configFactories",
    "serverLifecycleFactories",
    "outgoingWebhooks",
    "http",
    "scheduledTasks",
    "queueWorkers",
    "nodes",
    "serviceTypes",
    "coreTypeProperties",
    "rpc",
    "functions",
];

fn testdata() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../inspector-go/testdata")
}

fn source_files(root: &Path, src_dirs: &[String]) -> Vec<String> {
    fn walk(base: &Path, dir: &Path, out: &mut Vec<String>) {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let p = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if p.is_dir() {
                if p != base && (name.starts_with('.') || name == "node_modules" || name == "dist") {
                    continue;
                }
                walk(base, &p, out);
            } else if !name.starts_with('.') && name.ends_with(".ts") && !name.ends_with(".test.ts") && !name.ends_with(".spec.ts") {
                out.push(p.to_string_lossy().to_string());
            }
        }
    }
    let mut out = Vec::new();
    for d in src_dirs {
        let base = root.join(d);
        walk(&base, &base, &mut out);
    }
    out
}

fn strip(state: &mut Value) {
    if let Some(meta) = state.pointer_mut("/functions/meta").and_then(Value::as_object_mut) {
        for (_, m) in meta.iter_mut() {
            if let Some(o) = m.as_object_mut() {
                for k in ["singletonServicesOnly", "contractHash", "inputHash", "outputHash"] {
                    o.shift_remove(k);
                }
            }
        }
    }
    if let Some(http) = state.pointer_mut("/http/meta").and_then(Value::as_object_mut) {
        for (_, routes) in http.iter_mut() {
            if let Some(routes) = routes.as_object_mut() {
                for (_, r) in routes.iter_mut() {
                    if let Some(o) = r.as_object_mut() {
                        o.shift_remove("requiresSession");
                    }
                }
            }
        }
    }
}

fn check_fixture(name: &str, skip: &[&str]) {
    let root = testdata().join(name).canonicalize().unwrap();
    let config: Value = serde_json::from_slice(&std::fs::read(root.join("pikku.config.json")).unwrap()).unwrap();
    let src: Vec<String> = vec![".".to_string()];
    let tsconfig = root.join(config["tsconfig"].as_str().unwrap());
    let root_s = root.to_string_lossy().to_string();
    let req = Request {
        route_files: source_files(&root, &src),
        options: Options {
            root_dir: root_s.clone(),
            tsconfig: tsconfig.to_string_lossy().to_string(),
            is_addon: config["addon"].as_bool().unwrap_or(false),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap_or_else(|e| panic!("{name}: {e}"));
    let text = pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap().replace(&root_s, "<fixture>");
    let mut got: Value = serde_json::from_str(&text).unwrap();
    let golden: Value = serde_json::from_slice(&std::fs::read(root.join("inspect.golden.json")).unwrap()).unwrap();
    let mut want = golden["state"].clone();
    strip(&mut got);
    strip(&mut want);
    for key in OWNED_KEYS {
        if skip.contains(key) {
            continue;
        }
        // The golden's unique type names hash the fixture path; mask both sides.
        let g = mask_hashes(got.get(*key).unwrap_or(&Value::Null).to_string());
        let w = mask_hashes(want.get(*key).unwrap_or(&Value::Null).to_string());
        assert_eq!(g, w, "{name}: state.{key} differs from Go's golden");
    }
}

fn mask_hashes(s: String) -> String {
    // `<Name>_<12 hex>` -> `<Name>_<pathhash>`
    let b = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'_' && i + 13 <= b.len() && b[i + 1..i + 13].iter().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()) && !b.get(i + 13).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_') {
            out.push_str("_<pathhash>");
            i += 13;
        } else {
            out.push(b[i] as char);
            i += 1;
        }
    }
    out
}

#[test]
fn nodes_fixture() {
    check_fixture("nodes", &[]);
}

#[test]
fn hidden_factory_fixture() {
    check_fixture("hidden-factory", &[]);
}

#[test]
fn governance_fixture() {
    check_fixture("governance", &[]);
}

#[test]
fn permissions_in_body_fixture() {
    check_fixture("permissions-in-body", &[]);
}

#[test]
fn classification_fixture() {
    check_fixture("classification", &[]);
}

#[test]
fn wire_rules_fixture() {
    // queueWorkers is derived from workflows in finalize, which this harness skips.
    check_fixture("wire-rules", &["queueWorkers"]);
}

#[test]
fn mock_functions_fixture() {
    check_fixture("mock-functions", &[]);
}

/// A function declared `mock: true` that also has a body is refused, with the
/// message Go writes into `mock-functions-invalid/inspect.golden.json`.
#[test]
fn mock_functions_invalid_diagnostics() {
    let root = testdata().join("mock-functions-invalid").canonicalize().unwrap();
    let req = Request {
        route_files: source_files(&root, &["src".to_string()]),
        options: Options {
            root_dir: root.to_string_lossy().to_string(),
            tsconfig: root.join("tsconfig.json").to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let got: Vec<String> = res
        .diagnostics
        .iter()
        .filter(|d| d.code.as_deref() == Some("PKU124"))
        .map(|d| format!("{:?} {}", d.level, d.message))
        .collect();
    let golden: Value = serde_json::from_slice(&std::fs::read(root.join("inspect.golden.json")).unwrap()).unwrap();
    let want: Vec<String> = golden["diagnostics"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|d| d["code"] == "PKU124")
        .map(|d| format!("Critical {}", d["message"].as_str().unwrap()))
        .collect();
    assert_eq!(want.len(), 1, "golden should hold the one refusal");
    assert_eq!(got, want);
}

/// The diagnostics of `wire-rules` must match Go's byte for byte
/// (inspector-go/internal/analyze/classification_test.go `wireRulesWant`).
#[test]
fn wire_rules_diagnostics() {
    let root = testdata().join("wire-rules").canonicalize().unwrap();
    let req = Request {
        route_files: source_files(&root, &["src".to_string()]),
        options: Options {
            root_dir: root.to_string_lossy().to_string(),
            tsconfig: root.join("tsconfig.json").to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let mut got: Vec<String> = res
        .diagnostics
        .iter()
        .filter(|d| matches!(d.code.as_deref(), Some("PKU941" | "PKU942" | "PKU943")))
        .map(|d| {
            assert_eq!(format!("{:?}", d.level), "Critical", "{:?} must be critical", d.code);
            format!("{} {}", d.code.as_deref().unwrap(), d.message)
        })
        .collect();
    got.sort();
    let tail = " \u{2014} a wire stays bound to the function. What the callee does with it is invisible to the inspector (gates, wiring, rpc and workflow edges), so nothing can check it. Make the call in the handler itself, or pass plain data.";
    let mut want = vec![
        "PKU941 \u{2022} computedNames calls rpc.invoke(name) with a computed name \u{2014} the deploy planner cannot bind its unit to the callee's, so the call fails with \"No service binding\" if the two are deployed apart. Use a literal RPC name.".to_string(),
        "PKU941 \u{2022} computedNames calls rpc.mesh(`x:${name}`) with a computed name \u{2014} the deploy planner cannot bind its unit to the callee's, so the call fails with \"No service binding\" if the two are deployed apart. Use a literal RPC name.".to_string(),
        "PKU941 \u{2022} computedNames calls rpc.startWorkflow(name) with a computed name \u{2014} the deploy planner cannot bundle that workflow's meta into computedNames's unit, so the deployed call fails with \"Workflow not found\" unless the unit has it for another reason. Use a literal workflow name.".to_string(),
    ];
    for (f, w, c) in [
        ("leaksWires", "the wire", "helper"),
        ("leaksWires", "wire.rpc", "helper"),
        ("leaksWires", "wire.channel", "helper"),
        ("leaksWires", "wire.http", "helper"),
        ("leaksWires", "wire.workflow", "helper"),
        ("leaksWires", "wire.rpc", "util.run"),
        ("leaksWires", "wire.rpc", "new Keeper"),
        ("leaksDestructured", "wire.rpc", "helper"),
        ("closures", "wire.rpc", "helper"),
        ("localForwards", "wire.rpc", "helper"),
        ("callsModuleHelper", "wire.rpc", "moduleHelper"),
        ("callsUserHelper", "wire.rpc", "helper"),
        ("callsUnresolved", "wire.rpc", "untyped.run"),
        ("callsUnresolved", "wire.rpc", "untyped['run']"),
        ("callsWrapper", "wire.rpc", "wrapper"),
    ] {
        want.push(format!("PKU942 \u{2022} {f} passes {w} to {c}(){tail}"));
    }
    want.sort();
    assert_eq!(got, want);
}

/// `subscribe-func`: pikkuSubscribeFunc diagnostics and meta must match Go's
/// (inspector-go/internal/analyze/subscribe_func_test.go).
#[test]
fn subscribe_func_fixture() {
    let root = testdata().join("subscribe-func").canonicalize().unwrap();
    let root_s = root.to_string_lossy().to_string();
    let req = Request {
        route_files: source_files(&root, &["src".to_string()]),
        options: Options {
            root_dir: root_s.clone(),
            tsconfig: root.join("tsconfig.json").to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let mut got: Vec<String> = res
        .diagnostics
        .iter()
        .filter(|d| matches!(d.code.as_deref(), Some("PKU955" | "PKU956" | "PKU957")))
        .map(|d| {
            assert_eq!(format!("{:?}", d.level), "Critical", "{:?} must be critical", d.code);
            format!("{} {}", d.code.as_deref().unwrap(), d.message)
        })
        .collect();
    got.sort();
    let hint = "A subscribe function is wired only as an `sse: true` HTTP route or a channel `onMessageWiring` action, because only those streams can be subscribed to a topic.";
    let mut want = vec![
        "PKU955 Subscribe function 'bareEvents' declares the topic type 'string', which names no shape. Declare a string literal or a template literal such as `order:${string}` as its second type argument, so publish can refuse topics no subscribe function returns.".to_string(),
        format!("PKU956 Subscribe function 'plainGetEvents' is wired as Route 'GET /plain'. {hint}"),
        format!("PKU956 Subscribe function 'connectEvents' is wired as Channel 'live' onConnect. {hint}"),
        "PKU957 'rogue.ts' imports '@pikku/core/internal/event-hub', the event hub's internal path. Functions get only the publisher (services.eventHub); subscribing is a pikkuSubscribeFunc.".to_string(),
    ];
    want.sort();
    assert_eq!(got, want);

    let text = pikku_inspect::jsjson::to_string(res.state.as_ref().unwrap().as_ref()).unwrap();
    let state: Value = serde_json::from_str(&text).unwrap();
    let meta = |id: &str| state["functions"]["meta"][id].clone();
    for (id, pattern) in [
        ("orderEvents", "order:${string}"),
        ("aliasedEvents", "order:${string}"),
        ("newsEvents", "news"),
        ("messageEvents", "board:${string}"),
        ("http:get:/inline", "inline"),
    ] {
        assert_eq!(meta(id)["subscribe"]["topicPattern"], pattern, "{id} topicPattern");
        assert!(state["rpc"]["internalMeta"].get(id).is_none(), "{id} is registered as an RPC");
    }
    assert_eq!(meta("orderEvents")["sessionless"], false, "a subscribe function wants a session");
    assert_eq!(meta("newsEvents")["sessionless"], true, "auth: false makes the topic public");
    assert!(state["rpc"]["internalMeta"].get("ordinary").is_some(), "an ordinary pikkuFunc stays an RPC");
}

#[test]
fn named_services_fixture() {
    let root = testdata().join("named-services").canonicalize().unwrap();
    let req = Request {
        route_files: source_files(&root, &["src".to_string()]),
        options: Options {
            root_dir: root.to_string_lossy().to_string(),
            tsconfig: root.join("tsconfig.json").to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let mut reads: Vec<_> = res.state.as_ref().unwrap().named_services.iter()
        .map(|r| format!("{}:{}.{}", r.func_id, r.service, r.name)).collect();
    reads.sort();
    assert_eq!(reads, [":timeSeries.health", "anySeries:timeSeries.*", "direct:graph.infrastructure", "direct:messaging.slack", "direct:messaging.sms",
        "dynamic:graph.infrastructure", "dynamic:messaging.*", "readings:timeSeries.health", "whole:graph.social", "whole:messaging.email"]);
    let mut errors: Vec<_> = res.diagnostics.iter().filter(|d| d.code.as_deref() == Some("PKU958"))
        .map(|d| {
            assert_eq!(d.level, pikku_inspect::diag::Level::Critical);
            assert!(d.message.contains("dynamicServices"));
            d.message.split('\'').nth(1).unwrap().to_string()
        }).collect();
    errors.sort();
    assert_eq!(errors, ["computed", "escaped", "rest", "series"]);
}

/// PKU959: only a send on the imported provider goes around the service.
#[test]
fn messaging_sends() {
    let root = std::fs::canonicalize("../inspector-go/testdata/messaging-sends").unwrap();
    let file = |name: &str| root.join("src").join(name).to_string_lossy().to_string();
    let req = Request {
        route_files: vec![file("functions.ts"), file("slack.messaging.ts")],
        options: Options {
            root_dir: root.to_string_lossy().to_string(),
            tsconfig: root.join("tsconfig.json").to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let found: Vec<_> = res.diagnostics.iter().filter(|d| d.code.as_deref() == Some("PKU959")).collect();
    assert_eq!(found.len(), 1);
    assert!(found[0].message.contains("src/functions.ts:5") && found[0].message.contains("messaging.slack.send"));
}

/// The setup pass writes the types, so it has to know messaging.slack too.
#[test]
fn messaging_named_in_setup() {
    let root = std::fs::canonicalize("../inspector-go/testdata/messaging-sends").unwrap();
    let req = Request {
        route_files: vec![root.join("src/slack.messaging.ts").to_string_lossy().to_string()],
        options: Options { root_dir: root.to_string_lossy().to_string(), setup_only: true, ..Default::default() },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let named: Vec<_> = res.state.as_ref().unwrap().named_services.iter().map(|n| format!("{}.{}", n.service, n.name)).collect();
    assert_eq!(named, ["messaging.slack"]);
}
