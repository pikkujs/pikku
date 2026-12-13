//! Go's own finalize tests (internal/finalize/*_test.go), as the expected
//! values. The global-permission test, which analyzes real source, is left to
//! the visitor ports.

use super::contracts::*;
use super::jsval::V;
use super::*;
use crate::diag::{codes, Level};
use crate::state::{AuthDefinition, FunctionMeta, Map, Raw, Strings};

fn parse(s: &str) -> V {
    V::from_json(&serde_json::from_str(s).unwrap())
}

fn raw(s: &str) -> Raw {
    Raw::of(serde_json::from_str(s).unwrap())
}

fn fn_meta(f: impl FnOnce(&mut FunctionMeta)) -> FunctionMeta {
    let mut m = FunctionMeta::default();
    f(&mut m);
    m
}

#[test]
fn to_kebab() {
    for (input, want) in [
        ("checkoutWorkflow", "checkout-workflow"),
        ("refundOrderWorkflow", "refund-order-workflow"),
        ("HTTPServerStep", "http-server-step"),
        ("step2Done", "step2-done"),
        ("plain", "plain"),
    ] {
        assert_eq!(utils::to_kebab(input), want, "{input}");
    }
}

#[test]
fn prose_opens_with_virtual_user() {
    for (prose, user, want) in [
        ("Alice opens the cart", "Alice", true),
        ("alice opens the cart", "Alice", true),
        ("  \u{201c}Alice\u{2019}s cart is empty", "Alice", true),
        (" Alice's cart", "Alice", true),
        ("Alicey opens the cart", "Alice", false),
        ("Then Alice opens the cart", "Alice", false),
        ("A.B. pays", "A.B.", false), // \b after a non-word char needs a word char next
        ("Alice opens", "", false),
    ] {
        assert_eq!(scenarios::prose_opens_with_virtual_user(prose, user), want, "{prose:?} / {user:?}");
    }
}

#[test]
fn template_value() {
    let t = |s: &str| if s.is_empty() { V::Undef } else { parse(s) }.template_string();
    assert_eq!(t(""), "undefined");
    assert_eq!(t(r#""x""#), "x");
    assert_eq!(t(r#"{"a":1}"#), "[object Object]");
    assert_eq!(t(r#"["a",null,1,true]"#), "a,,1,true");
    assert_eq!(t("null"), "null");
    assert_eq!(t("12"), "12");
    assert_eq!(t("false"), "false");
}

#[test]
fn mark_live_scope_functions() {
    let mut st = State::new(".");
    st.scopes.definitions = vec![
        raw(r#"{"name":"admin","scopes":{"users":{"live":true,"scopes":{"ban":{},"view":{"live":false}}}}}"#),
        raw(r#"{"name":"root","live":true,"scopes":{"child":{}}}"#),
        raw(r#"{"name":"plain","scopes":{"read":{}}}"#),
    ];
    let cases: [(&str, &[&str], bool); 8] = [
        ("direct", &["admin:users"], true),
        ("inherited", &["admin:users:ban"], true),
        ("wildcard", &["admin:users:*"], true),
        ("rootLive", &["root:child"], true),
        ("parent", &["admin"], false),
        ("optedOut", &["admin:users:view"], false),
        ("plain", &["plain:read"], false),
        ("none", &[], false),
    ];
    for (id, scopes, _) in cases {
        let meta = fn_meta(|m| m.scopes = scopes.iter().map(|s| s.to_string()).collect());
        st.functions.meta.set(id, meta);
    }

    scopes::mark_live_scope_functions(&mut st);

    for (id, _, want) in cases {
        let got = st.functions.meta.get(id).unwrap().live_scopes;
        assert_eq!(got, want.then_some(true), "{id}");
    }
}

#[test]
fn apply_declared_scopes_and_flatten() {
    let mut st = State::new(".");
    st.scopes.definitions = vec![raw(r#"{"name":"orders","scopes":{"read":{}}}"#)];
    let mut declared: Map<String> = Map::new();
    declared.set("orders:write", "a.ts".to_string());
    declared.set("billing:invoices:read", "b.ts".to_string());
    declared.set("orders:read", "c.ts".to_string());
    st.scopes.declared = Some(declared);

    scopes::apply_declared_scopes(&mut st);

    assert_eq!(st.scopes.definitions.len(), 2);
    let billing = jv(&st.scopes.definitions[1]);
    assert_eq!(billing.get("name").as_str(), Some("billing"));
    assert_eq!(billing.get("sourceFile").as_str(), Some("b.ts"));
    assert_eq!(
        serde_json::to_string(&st.scopes.definitions[0]).unwrap(),
        r#"{"name":"orders","scopes":{"read":{},"write":{}}}"#
    );
}

#[test]
fn is_package_resolvable() {
    let root = std::env::temp_dir().join(format!("pikku-finalize-resolve-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let write = |rel: &str, body: &str| {
        let p = root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, body).unwrap();
    };
    write("node_modules/@scope/dep/package.json", r#"{"name":"@scope/dep"}"#);
    write("node_modules/plain.js", "");
    write("app/package.json", r#"{"name":"@me/app","exports":{".":"./index.js"}}"#);
    write("lib/package.json", r#"{"name":"@me/lib"}"#);
    let (app, lib) = (root.join("app").to_string_lossy().to_string(), root.join("lib").to_string_lossy().to_string());

    let s = |v: &[&String]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    assert!(addons::is_package_resolvable("@scope/dep", &s(&[&app]))); // found walking up from app
    assert!(addons::is_package_resolvable("plain", &s(&[&app])));
    assert!(addons::is_package_resolvable("@me/app", &s(&[&app]))); // self-reference through exports
    assert!(!addons::is_package_resolvable("@me/lib", &s(&[&lib]))); // no exports, no self-reference
    assert!(!addons::is_package_resolvable("missing", &s(&[&app, &lib])));
    let _ = std::fs::remove_dir_all(&root);
}

fn convert(input: &str) -> Result<String, String> {
    openapi_convert::convert_schema_to_openapi(&parse(input)).and_then(|v| v.stringify())
}

// Expected outputs are @openapi-contrib/json-schema-to-openapi-schema 4.3.4's,
// called as serialize-openapi-json.ts calls it.
#[test]
fn convert_schema_to_openapi() {
    let cases = [
        (
            r##"{"$schema":"http://json-schema.org/draft-07/schema#","type":["string","null"],"const":"x","examples":["a"]}"##,
            r#"{"type":"string","nullable":true,"enum":["x"],"example":"a"}"#,
        ),
        (
            r##"{"type":"object","properties":{"a":{"$ref":"#/definitions/A"},"b":{"$ref":"#/definitions/A"}},"definitions":{"A":{"type":"number","exclusiveMinimum":3}},"patternProperties":{"^x":{"type":"string"}}}"##,
            r#"{"type":"object","properties":{"a":{"type":"number","exclusiveMinimum":true,"minimum":3},"b":{"type":"number","exclusiveMinimum":true,"minimum":3}},"definitions":{"A":{"type":"number","exclusiveMinimum":true,"minimum":3}},"x-patternProperties":{"^x":{"type":"string"}},"additionalProperties":true}"#,
        ),
        (
            r#"{"type":"array","if":{"type":"string"},"then":{"minLength":1},"dependencies":{"a":["b"]},"foo":1}"#,
            r#"{"type":"array","allOf":[{"oneOf":[{"not":{"required":["a"]}},{"required":["a","b"]}]}],"oneOf":[{"allOf":[{"type":"string"},{"minLength":1}]},{"allOf":[{"not":{"type":"string"}}]}],"items":{},"x-foo":1}"#,
        ),
        (
            r##"{"$ref":"#/definitions/R","definitions":{"R":{"type":"object","properties":{"x":{"$ref":"#/definitions/R/properties/y"},"y":{"type":"integer"}}}}}"##,
            r#"{"type":"object","properties":{"x":{"type":"integer"},"y":{"type":"integer"}},"definitions":{"R":{"type":"object","properties":{"x":{"type":"integer"},"y":{"type":"integer"}}}}}"#,
        ),
    ];
    for (input, want) in cases {
        assert_eq!(convert(input).unwrap(), want, "convert({input})");
    }
    // A recursive type dereferences into a cycle, which JSON.stringify then
    // refuses, as the TypeScript spec does.
    let err = convert(
        r##"{"type":"object","properties":{"o":{"$ref":"#/definitions/O"}},"definitions":{"O":{"type":"object","properties":{"m":{"$ref":"#/definitions/O"}}}}}"##,
    )
    .unwrap_err();
    assert!(err.contains("Converting circular structure to JSON"), "{err}");
    assert_eq!(convert(r#"{"type":"wat"}"#).unwrap_err(), r#"InvalidTypeError: Type "wat" is not a valid type"#);
}

#[test]
fn parse_versioned_id_cases() {
    for (id, base, version) in [("getItem", "getItem", None), ("getItem@v2", "getItem", Some(2)), ("a@b@v10", "a@b", Some(10)), ("getItem@vx", "getItem@vx", None)] {
        assert_eq!(parse_versioned_id(id), (base.to_string(), version), "{id}");
    }
}

fn entry(key: &str, version: i64, c: &str, i: &str, o: &str) -> ContractEntry {
    ContractEntry { function_key: key.into(), version, contract_hash: c.into(), input_hash: i.into(), output_hash: o.into() }
}

#[test]
fn validate_and_update_manifest() {
    let manifest = parse(
        r#"{"manifestVersion":1,"contracts":{
		"a":{"latest":1,"versions":{"1":"old"}},
		"b":{"latest":3,"versions":{"1":{"inputHash":"i","outputHash":"o"},"2":{"inputHash":"i","outputHash":"o"}}},
		"c":{"latest":1,"versions":{"1":"c1"}},
		"d":{"latest":2,"versions":{"2":"d2"}}}}"#,
    );
    let mut current = Contracts::default();
    current.set("a", entry("a", 1, "new", "ni", "no"));
    current.set("b@v2", entry("b", 2, "h", "i", "o"));
    current.set("c@v3", entry("c", 3, "c3", "x", "y"));
    current.set("d", entry("d", 1, "d1", "x", "y"));
    let msgs: Vec<String> = validate_contracts(&manifest, &current)
        .iter()
        .map(|e| format!("{} {}", e.get("code").template_string(), e.get("message").template_string()))
        .collect();
    assert_eq!(
        msgs,
        vec![
            "PKU861 Contract for a@v1 has changed (recorded: old, current: new). Existing versions are immutable.",
            "PKU864 Version 3 for c skips versions. Latest is 1, next must be 2.",
            "PKU863 Version 1 for d is <= latest (2) but not recorded. Possible merge conflict.",
            "PKU865 Manifest integrity error for b: latest field (3) inconsistent with version keys (max: 2).",
        ]
    );
    assert_eq!(
        update_manifest(&manifest, &current).stringify().unwrap(),
        r#"{"manifestVersion":1,"contracts":{"a":{"latest":1,"versions":{"1":{"inputHash":"ni","outputHash":"no"}}},"b":{"latest":3,"versions":{"1":{"inputHash":"i","outputHash":"o"},"2":{"inputHash":"i","outputHash":"o"}}},"c":{"latest":3,"versions":{"1":"c1","3":{"inputHash":"x","outputHash":"y"}}},"d":{"latest":2,"versions":{"1":{"inputHash":"x","outputHash":"y"},"2":"d2"}}}}"#
    );
}

#[test]
fn derive_workflow_plan() {
    let steps = |s: &str| convert_dsl_to_graph::steps_of(&parse(s));
    let (simple, _) = convert_dsl_to_graph::derive_workflow_plan(&steps(r#"[{"type":"rpc","stepName":"a","rpcName":"f"}]"#));
    assert!(simple, "a single rpc step should be simple");
    let (looped, _) = convert_dsl_to_graph::derive_workflow_plan(&steps(r#"[{"type":"fanout","stepName":"each","child":{"type":"rpc","stepName":"x","rpcName":"f"}}]"#));
    assert!(!looped, "a fanout step should not be simple");
}

// A remote function's callers are other services, so its contract is
// versioned like any other; only webhook receivers stay out.
#[test]
fn contracts_include_remote_functions() {
    let mut st = State::new("/tmp");
    st.functions.meta.set("remoteFunc", fn_meta(|m| {
        m.remote = Some(true);
        m.contract_hash = "remotehash123456".into();
    }));
    st.functions.meta.set("remoteFunc@v2", fn_meta(|m| {
        m.remote = Some(true);
        m.contract_hash = "remotehash654321".into();
    }));
    st.functions.meta.set("hook", fn_meta(|m| {
        m.webhook_receive = Some(true);
        m.contract_hash = "hookhash12345678".into();
    }));
    let extracted = extract_contracts_from_meta(&st);
    assert!(extracted.entries.contains_key("remoteFunc") && extracted.entries.contains_key("remoteFunc@v2"), "{:?}", extracted.ids);
    assert!(!extracted.entries.contains_key("hook"), "webhook receiver should not carry a contract");
    let e = &extracted.entries["remoteFunc@v2"];
    assert_eq!((e.function_key.as_str(), e.version), ("remoteFunc", 2));
    let built = build_current_contracts(&st);
    assert!(built.entries.contains_key("remoteFunc") && !built.entries.contains_key("hook"), "{:?}", built.ids);
}

// A mocked function has no contract yet: its shape may change freely until it
// is implemented, so the version manifest leaves it out (Go:
// TestContractsLeaveOutMockedFunctions).
#[test]
fn contracts_leave_out_mocked_functions() {
    let mut st = State::new("/tmp");
    st.functions.meta.set("realFunc", fn_meta(|m| {
        m.contract_hash = "realhash12345678".into();
    }));
    st.functions.meta.set("mockedFunc", fn_meta(|m| {
        m.mock = Some(true);
        m.contract_hash = "mockhash12345678".into();
    }));
    let extracted = extract_contracts_from_meta(&st);
    assert!(extracted.entries.contains_key("realFunc"), "{:?}", extracted.ids);
    assert!(!extracted.entries.contains_key("mockedFunc"), "a mocked function should not carry a contract");
}

fn admin_addon_state(blanket: bool) -> State {
    let mut st = State::new(".");
    let mut fns = crate::state::Record::new();
    let svc = |n: &str| fn_meta(|m| {
        m.services.optimized = true;
        m.services.services = vec![n.to_string()];
    });
    fns.set("listIncomingWebhookReceipts", svc("incomingWebhookService"));
    fns.set("listScopes", svc("scopeService"));
    if blanket {
        fns.set("ownStore", svc("addonOwnStore"));
        st.service_aggregation.used_functions.add("admin:ownStore");
    }
    st.addon_functions.set("admin", fns);
    st.addon_required_parent_services = Strings::from(["scopeService".to_string(), "incomingWebhookService".to_string()]);
    st.addon_required_parent_services_by_namespace.insert("admin".into(), vec!["scopeService".into(), "incomingWebhookService".into()]);
    st.service_aggregation.used_functions.add("admin:listIncomingWebhookReceipts");
    st.service_aggregation.used_functions.add("admin:listScopes");
    st
}

#[test]
fn addon_forwarded_incoming_webhook_service_needs_a_webhook_wiring() {
    for blanket in [false, true] {
        let mut st = admin_addon_state(blanket);
        services::aggregate_required_services(&mut st);
        let required = &st.service_aggregation.required_services;
        assert!(!required.has("incomingWebhookService"), "blanket={blanket}: {:?}", required.values().collect::<Vec<_>>());
        assert!(required.has("scopeService"), "blanket={blanket}: scopeService dropped");
    }
}

#[test]
fn wired_incoming_webhooks_still_require_the_service() {
    let mut st = admin_addon_state(false);
    st.functions.meta.set("queue:pikku-incoming-webhooks", FunctionMeta::default());
    services::aggregate_required_services(&mut st);
    assert!(st.service_aggregation.required_services.has("incomingWebhookService"));
}

#[test]
fn subscribe_function_requires_the_event_hub() {
    let mut st = State::new(".");
    st.functions.meta.set("orderEvents", fn_meta(|m| {
        m.subscribe = Some(crate::state::SubscribeMeta { topic_pattern: "order:${string}".into() });
    }));
    services::aggregate_required_services(&mut st);
    assert!(st.service_aggregation.required_services.has("eventHub"));
    let mut plain = State::new(".");
    services::aggregate_required_services(&mut plain);
    assert!(!plain.service_aggregation.required_services.has("eventHub"));
}

fn parent_services_state(declared: &[&str]) -> State {
    let mut st = admin_addon_state(false);
    st.service_types = Some(crate::state::ServiceTypes {
        singleton_services: Some(Strings::from(declared.iter().map(|s| s.to_string()).collect::<Vec<_>>())),
        services: Some(Strings::from(Vec::<String>::new())),
        ..Default::default()
    });
    services::aggregate_required_services(&mut st);
    st
}

#[test]
fn addon_function_services_must_be_declared_by_the_project() {
    let mut log = crate::diag::Logger::new();
    addons::validate_addon_parent_services(&mut log, &parent_services_state(&["scopeService"]));
    assert!(log.entries().is_empty(), "{:?}", log.entries());

    let mut log = crate::diag::Logger::new();
    addons::validate_addon_parent_services(&mut log, &parent_services_state(&[]));
    let found: Vec<_> = log.entries().into_iter().filter(|d| d.code.as_deref() == Some("PKU368")).collect();
    assert_eq!(found.len(), 1, "{found:?}");
    assert!(found[0].message.contains("'admin:listScopes'") && found[0].message.contains("'scopeService'"));
}

fn parent_services_state_with_wire(declared: &[&str], wire: &[&str]) -> State {
    let mut st = admin_addon_state(false);
    st.service_types = Some(crate::state::ServiceTypes {
        singleton_services: Some(Strings::from(declared.iter().map(|s| s.to_string()).collect::<Vec<_>>())),
        services: Some(Strings::from(wire.iter().map(|s| s.to_string()).collect::<Vec<_>>())),
        ..Default::default()
    });
    services::aggregate_required_services(&mut st);
    st
}

fn parent_service_reports(st: &State) -> Vec<String> {
    let mut log = crate::diag::Logger::new();
    addons::validate_addon_parent_services(&mut log, st);
    log.entries().into_iter().filter(|d| d.code.as_deref() == Some("PKU368")).map(|d| d.message).collect()
}

#[test]
fn a_wire_service_does_not_provide_what_an_addon_takes_from_its_project() {
    let found = parent_service_reports(&parent_services_state_with_wire(&[], &["scopeService"]));
    assert_eq!(found.len(), 1, "{found:?}");
    assert!(found[0].contains("'scopeService'"));
}

#[test]
fn an_addon_function_with_unknown_services_is_checked_for_every_parent_service() {
    let build = |declared: &[&str]| {
        let mut st = parent_services_state(declared);
        let mut legacy = FunctionMeta::default();
        legacy.nil_slices.services = true;
        st.addon_functions.get_mut("admin").unwrap().set("legacy", legacy);
        st.service_aggregation.used_functions = Default::default();
        st.service_aggregation.used_functions.add("admin:legacy");
        services::aggregate_required_services(&mut st);
        st
    };
    let found = parent_service_reports(&build(&[]));
    assert_eq!(found.len(), 1, "{found:?}");
    assert!(found[0].contains("'admin:legacy'") && found[0].contains("'scopeService'"));
    assert!(parent_service_reports(&build(&["scopeService"])).is_empty());
}

// Two addons in one project: `mail` takes `mailer`, `tools` takes `scopeService`.
fn two_addon_state(tools_services: Option<&[&str]>, declared: &[&str]) -> State {
    let mut st = parent_services_state(declared);
    let mut mail = crate::state::Record::new();
    mail.set("send", fn_meta(|m| {
        m.services.optimized = true;
        m.services.services = vec!["mailer".to_string()];
    }));
    st.addon_functions.set("mail", mail);
    let mut tools = crate::state::Record::new();
    tools.set("greet", match tools_services {
        Some(list) => fn_meta(|m| {
            m.services.optimized = true;
            m.services.services = list.iter().map(|s| s.to_string()).collect();
        }),
        None => {
            let mut m = FunctionMeta::default();
            m.nil_slices.services = true;
            m
        }
    });
    st.addon_functions.set("tools", tools);
    st.addon_required_parent_services = Strings::from(["mailer".to_string(), "scopeService".to_string()]);
    st.addon_required_parent_services_by_namespace.insert("mail".into(), vec!["mailer".into()]);
    st.addon_required_parent_services_by_namespace.insert("tools".into(), vec!["scopeService".into()]);
    st.service_aggregation.used_functions = Default::default();
    st.service_aggregation.used_functions.add("mail:send");
    st.service_aggregation.used_functions.add("tools:greet");
    services::aggregate_required_services(&mut st);
    st
}

#[test]
fn an_unknown_services_function_is_blamed_only_for_its_own_addons_parent_services() {
    let found = parent_service_reports(&two_addon_state(None, &["scopeService"]));
    assert_eq!(found.len(), 1, "{found:?}");
    assert!(found[0].contains("'mail:send'") && found[0].contains("'mailer'"), "{found:?}");
    let found = parent_service_reports(&two_addon_state(None, &["mailer"]));
    assert_eq!(found.len(), 1, "{found:?}");
    assert!(found[0].contains("'tools:greet'") && found[0].contains("'scopeService'"), "{found:?}");
}

#[test]
fn a_function_using_a_service_outside_the_project_checks_its_addons_whole_parent_list() {
    let found = parent_service_reports(&two_addon_state(Some(&["toolsOwnStore"]), &["mailer"]));
    assert_eq!(found.len(), 1, "{found:?}");
    assert!(found[0].contains("'tools:greet'") && found[0].contains("'scopeService'"), "{found:?}");
    assert!(parent_service_reports(&two_addon_state(Some(&["toolsOwnStore"]), &["mailer", "scopeService"])).is_empty());
}

#[test]
fn addon_parent_services_are_skipped_when_the_types_are_unresolved() {
    let mut st = admin_addon_state(false);
    services::aggregate_required_services(&mut st);
    let mut log = crate::diag::Logger::new();
    addons::validate_addon_parent_services(&mut log, &st);
    assert!(log.entries().is_empty());
}

fn grant_state(decl: &str, with_auth: bool) -> State {
    let mut st = State::default();
    st.rpc.wire_addon_declarations.set("auth-addon", raw(decl));
    if with_auth {
        st.auth.definition = Some(AuthDefinition::default());
    }
    st
}

fn criticals(log: &Logger) -> Vec<crate::diag::Diagnostic> {
    log.entries().into_iter().filter(|d| d.level == Level::Critical).collect()
}

// The better-auth scaffold's auth-secrets.gen.ts is written after the first
// inspection of a fresh project, so a grant of BETTER_AUTH_SECRET must not
// fail that inspection when the project has auth.
#[test]
fn secret_grant_of_better_auth_secret_with_auth() {
    for decl in [
        r#"{"package":"@addon/auth","secretGrants":["BETTER_AUTH_SECRET"]}"#,
        r#"{"package":"@addon/auth","secretGrants":["AUTH_SECRET"],"secretOverrides":{"AUTH_SECRET":"BETTER_AUTH_SECRET"}}"#,
    ] {
        let mut log = Logger::new();
        addons::validate_secret_overrides(&mut log, &grant_state(decl, true));
        assert!(criticals(&log).is_empty(), "{decl}: {:?}", criticals(&log));
    }
}

#[test]
fn secret_grant_of_better_auth_secret_without_auth() {
    let mut log = Logger::new();
    addons::validate_secret_overrides(&mut log, &grant_state(r#"{"package":"@addon/auth","secretGrants":["BETTER_AUTH_SECRET"]}"#, false));
    let c = criticals(&log);
    assert!(c.len() == 1 && c[0].code.as_deref() == Some(codes::INVALID_VALUE) && c[0].message.contains("Available secrets: none"), "{c:?}");
}

#[test]
fn nil_slices_round_trip_as_null() {
    let m: FunctionMeta = serde_json::from_str(r#"{"pikkuFuncId":"f","inputSchemaName":null,"outputSchemaName":null,"sessionless":true}"#).unwrap();
    let out = serde_json::to_string(&m).unwrap();
    assert!(out.contains(r#""services":{"optimized":false,"services":null}"#) && out.contains(r#""inputs":null,"outputs":null"#), "{out}");
}

#[test]
fn response_marks_the_validation_pass() {
    let mut res = Response { state: Some(Box::new(State::new("/tmp/x"))), diagnostics: vec![], ..Response::default() };
    response(&mut res, &Options::default()).unwrap();
    assert!(res.finalized);
    assert_eq!(res.validation_pass.map(|p| (p.start, p.end)), Some((0, 0)));
}

fn rpc_json(name: &str) -> String {
    format!(r#"{{"type":"rpc","stepName":"{name}","rpcName":"{name}"}}"#)
}

fn if_json(then: &[String], els: Option<&[String]>) -> String {
    let els = els.map(|e| format!(r#","elseSteps":[{}]"#, e.join(","))).unwrap_or_default();
    format!(r#"{{"type":"branch","branches":[{{"condition":{{"type":"simple","expression":"data.go"}},"steps":[{}]}}]{els}}}"#, then.join(","))
}

fn switch_json(case_steps: &[String], default: Option<&[String]>) -> String {
    let d = default.map(|e| format!(r#","defaultSteps":[{}]"#, e.join(","))).unwrap_or_default();
    format!(r#"{{"type":"switch","expression":"data.k","cases":[{{"value":"a","steps":[{}]}}]{d}}}"#, case_steps.join(","))
}

fn try_json(try_steps: &[String], catch_steps: &[String]) -> String {
    format!(r#"{{"type":"try","trySteps":[{}],"catchSteps":[{}]}}"#, try_steps.join(","), catch_steps.join(","))
}

/// The `next` of each named node after converting `steps`, "" when it has none.
fn nexts(steps: &[String], ids: &[&str]) -> Vec<String> {
    let meta = parse(&format!(r#"{{"steps":[{}]}}"#, steps.join(",")));
    let graph = convert_dsl_to_graph::convert_dsl_to_graph("w", &meta);
    let nodes = graph.get("nodes");
    ids.iter()
        .map(|id| {
            let n = nodes.get(id);
            assert!(n.is_obj(), "no node {id} in {:?}", nodes.keys());
            n.get("next").as_str().unwrap_or("").to_string()
        })
        .collect()
}

#[test]
fn if_ending_in_if_links_the_inner_arms() {
    let steps = [if_json(&[rpc_json("Push"), if_json(&[rpc_json("Scaffold")], None)], None), rpc_json("After")];
    assert_eq!(nexts(&steps, &["Scaffold", "step_0_branch0_1", "Push"]), ["After", "After", "step_0_branch0_1"]);
}

#[test]
fn if_ending_in_if_else_links_every_arm() {
    let inner = if_json(&[rpc_json("InnerThen")], Some(&[rpc_json("InnerElse")]));
    let steps = [if_json(&[rpc_json("Outer"), inner], Some(&[rpc_json("OuterElse")])), rpc_json("After")];
    assert_eq!(nexts(&steps, &["InnerThen", "InnerElse", "OuterElse"]), ["After", "After", "After"]);
}

#[test]
fn if_in_else_links_the_inner_arms() {
    let steps = [if_json(&[rpc_json("Then")], Some(&[rpc_json("Other"), if_json(&[rpc_json("InElse")], None)])), rpc_json("After")];
    assert_eq!(nexts(&steps, &["Then", "InElse"]), ["After", "After"]);
}

#[test]
fn switch_ending_an_if_links_the_cases() {
    let sw = switch_json(&[rpc_json("CaseA")], Some(&[rpc_json("Fallback")]));
    let steps = [if_json(&[rpc_json("Lead"), sw], None), rpc_json("After")];
    assert_eq!(nexts(&steps, &["CaseA", "Fallback"]), ["After", "After"]);
}

#[test]
fn if_ending_a_switch_case_links_the_inner_arms() {
    let steps = [switch_json(&[rpc_json("CaseA"), if_json(&[rpc_json("InCase")], None)], None), rpc_json("After")];
    assert_eq!(nexts(&steps, &["InCase"]), ["After"]);
}

#[test]
fn try_ending_an_if_continues_from_the_try_node() {
    let steps = [if_json(&[rpc_json("Lead"), try_json(&[rpc_json("Risky")], &[rpc_json("Recover")])], None), rpc_json("After")];
    assert_eq!(nexts(&steps, &["step_0_branch0_1", "Risky", "Recover"]), ["After", "", ""]);
}

#[test]
fn if_inside_a_try_block_continues_within_the_block() {
    let steps = [try_json(&[rpc_json("Risky"), if_json(&[rpc_json("InTry")], None)], &[rpc_json("Recover")]), rpc_json("After")];
    assert_eq!(nexts(&steps, &["InTry", "step_0"]), ["", "After"]);
}

#[test]
fn three_levels_of_if_link_the_innermost_arm() {
    let steps = [if_json(&[if_json(&[if_json(&[rpc_json("Deep")], None)], None)], None), rpc_json("After")];
    assert_eq!(nexts(&steps, &["Deep"]), ["After"]);
}

#[test]
fn terminal_inner_arms_stay_terminal() {
    let inner = if_json(&[r#"{"type":"return"}"#.to_string()], Some(&[rpc_json("Else")]));
    let steps = [if_json(&[rpc_json("Lead"), inner], None), rpc_json("After")];
    assert_eq!(nexts(&steps, &["Else", "step_0_branch0_1_branch0_0"]), ["After", ""]);
}

#[test]
fn loop_ending_an_if_arm_keeps_its_body_open() {
    let lp = format!(r#"{{"type":"fanout","mode":"sequential","itemVar":"m","sourceVar":"data.ids","body":[{}]}}"#, rpc_json("Notify"));
    let steps = [if_json(&[rpc_json("Lead"), if_json(&[lp], None)], None), rpc_json("After")];
    assert_eq!(nexts(&steps, &["step_0_branch0_1_branch0_0", "Notify"]), ["After", ""]);
}

fn case_json(value: &str, breaks: bool, steps: &[String]) -> String {
    let breaks = if breaks { r#","breaks":true"# } else { "" };
    format!(r#"{{"value":"{value}","steps":[{}]{breaks}}}"#, steps.join(","))
}

fn switch_of(cases: &[String]) -> String {
    format!(r#"{{"type":"switch","expression":"data.k","cases":[{}]}}"#, cases.join(","))
}

fn graph_of(steps: &[String]) -> V {
    let meta = parse(&format!(r#"{{"steps":[{}]}}"#, steps.join(",")));
    convert_dsl_to_graph::convert_dsl_to_graph("w", &meta).get("nodes")
}

fn case_entries(steps: &[String]) -> Vec<String> {
    graph_of(steps).get("step_0").get("cases").items().iter().map(|c| c.get("entry").as_str().unwrap_or("").to_string()).collect()
}

#[test]
fn empty_if_arm_goes_to_the_continuation() {
    let empty = r#"{"condition":{"type":"simple","expression":"data.a"},"steps":[]}"#;
    let steps = [format!(r#"{{"type":"branch","branches":[{empty}],"elseSteps":[{}]}}"#, rpc_json("ElseX")), rpc_json("After")];
    let nodes = graph_of(&steps);
    let branch = nodes.get("step_0");
    assert!(!branch.get("branches").items()[0].get("entry").truthy());
    assert_eq!(branch.get("next").as_str(), Some("After"));
    assert_eq!(branch.get("elseEntry").as_str(), Some("ElseX"));
    assert_eq!(nexts(&steps, &["ElseX"]), ["After"]);
}

#[test]
fn empty_else_if_arm_keeps_its_place() {
    let cond = r#"{"type":"simple","expression":"data.a"}"#;
    let steps = [
        format!(
            r#"{{"type":"branch","branches":[{{"condition":{cond},"steps":[{}]}},{{"condition":{cond},"steps":[]}}],"elseSteps":[{}]}}"#,
            rpc_json("A"),
            rpc_json("C")
        ),
        rpc_json("After"),
    ];
    let arms = graph_of(&steps).get("step_0").get("branches").items();
    assert_eq!(arms.len(), 2);
    assert_eq!(arms[0].get("entry").as_str(), Some("A"));
    assert!(!arms[1].get("entry").truthy());
}

#[test]
fn break_only_case_goes_to_the_continuation() {
    let steps = [switch_of(&[case_json("a", true, &[]), case_json("b", true, &[rpc_json("B")])]), rpc_json("After")];
    assert_eq!(case_entries(&steps), ["", "B"]);
    assert_eq!(nexts(&steps, &["B"]), ["After"]);
}

#[test]
fn stacked_labels_still_fall_through() {
    let steps = [switch_of(&[case_json("a", false, &[]), case_json("b", false, &[rpc_json("B")])]), rpc_json("After")];
    assert_eq!(case_entries(&steps), ["B", "B"]);
}

#[test]
fn labels_before_a_break_only_case_do_nothing() {
    let steps = [
        switch_of(&[case_json("a", false, &[]), case_json("b", true, &[]), case_json("c", true, &[rpc_json("C")])]),
        rpc_json("After"),
    ];
    assert_eq!(case_entries(&steps), ["", "", "C"]);
}

#[test]
fn duplicate_node_ids_finds_a_step_named_like_a_generated_id() {
    let meta = parse(&format!(r#"{{"steps":[{},{},{}]}}"#, rpc_json("step_1"), if_json(&[rpc_json("X")], None), rpc_json("After")));
    assert_eq!(convert_dsl_to_graph::duplicate_node_ids(&meta), ["step_1"]);
    let ok = parse(&format!(r#"{{"steps":[{},{}]}}"#, if_json(&[rpc_json("X")], None), rpc_json("After")));
    assert!(convert_dsl_to_graph::duplicate_node_ids(&ok).is_empty());
}

fn gateway_state(studio: Option<&str>, addon_studio: Option<&str>) -> State {
    let mut st = State::default();
    st.gateways.meta.set("slack-in", raw(r#"{"name":"slack-in","platform":"slack"}"#));
    st.gateways.meta.set("plain", raw(r#"{"name":"plain"}"#));
    if let Some(s) = studio {
        st.studio = raw(s);
    }
    if let Some(s) = addon_studio {
        st.addon_studio = raw(s);
    }
    st
}

fn gateway_diagnostics(st: &State, strict_meta: bool) -> Vec<crate::diag::Diagnostic> {
    let mut log = Logger::new();
    let opts = Options { strict_meta, ..Default::default() };
    gateway_setup::validate_gateway_setup(&mut log, st, &opts);
    log.entries()
}

#[test]
fn a_gateway_with_no_setup_is_a_warning_and_a_critical_under_strict_meta() {
    let st = gateway_state(Some(r#"{"title":"t","gateways":[{"platform":"discord"}]}"#), None);
    let loose = gateway_diagnostics(&st, false);
    assert!(loose.len() == 1 && loose[0].level == Level::Warn && loose[0].code.as_deref() == Some(codes::GATEWAY_SETUP_MISSING), "{loose:?}");
    assert!(loose[0].message.contains("'slack-in'") && loose[0].message.contains("'slack'"), "{loose:?}");
    let strict = gateway_diagnostics(&st, true);
    assert!(strict.len() == 1 && strict[0].level == Level::Critical, "{strict:?}");
}

#[test]
fn a_gateway_setup_in_the_app_or_in_an_addon_satisfies_it_and_a_gateway_without_a_platform_needs_none() {
    let own = gateway_state(Some(r#"{"title":"t","gateways":[{"platform":"slack"}]}"#), None);
    assert!(gateway_diagnostics(&own, true).is_empty());
    let addon = gateway_state(None, Some(r#"{"slack":{"title":"t","gateways":[{"platform":"slack"}]}}"#));
    assert!(gateway_diagnostics(&addon, true).is_empty());
}

fn gateway_secret_diagnostics(st: &State, strict_meta: bool) -> Vec<crate::diag::Diagnostic> {
    let mut log = Logger::new();
    let opts = Options { strict_meta, ..Default::default() };
    gateway_setup::validate_gateway_secrets(&mut log, st, &opts);
    log.entries()
}

const KEYS_STUDIO: &str = r#"{"title":"t","gateways":[{"platform":"slack","title":"g","setup":[{"kind":"keys","secret":"SLACK_CREDENTIALS","text":"k"},{"kind":"check","expect":"verified","text":"c"}]}]}"#;

#[test]
fn a_keys_step_secret_no_define_secret_declares_is_a_warning_and_a_critical_under_strict_meta() {
    let st = gateway_state(Some(KEYS_STUDIO), None);
    let loose = gateway_secret_diagnostics(&st, false);
    assert!(
        loose.len() == 1 && loose[0].level == Level::Warn && loose[0].code.as_deref() == Some(codes::GATEWAY_SECRET_NOT_DECLARED),
        "{loose:?}"
    );
    assert!(loose[0].message.contains("'SLACK_CREDENTIALS'") && loose[0].message.contains("'slack'"), "{loose:?}");
    let strict = gateway_secret_diagnostics(&st, true);
    assert!(strict.len() == 1 && strict[0].level == Level::Critical, "{strict:?}");
}

#[test]
fn a_declared_secret_satisfies_a_keys_step_and_an_addons_setup_is_not_checked() {
    let mut st = gateway_state(Some(KEYS_STUDIO), None);
    st.secrets.definitions.push(raw(r#"{"secretId":"SLACK_CREDENTIALS"}"#));
    assert!(gateway_secret_diagnostics(&st, true).is_empty());
    let addon = gateway_state(
        None,
        Some(r#"{"slack":{"title":"t","gateways":[{"platform":"slack","setup":[{"kind":"keys","secret":"ADDON_OWN","text":"k"}]}]}}"#),
    );
    assert!(gateway_secret_diagnostics(&addon, true).is_empty());
}

#[test]
fn the_missing_setup_message_names_where_a_define_plugin_is_read() {
    let st = gateway_state(None, None);
    let got = gateway_diagnostics(&st, false);
    assert!(got.len() == 1 && got[0].message.contains("wired with `ui: true`") && !got[0].message.contains("src/studio.ts"), "{got:?}");
}

fn trigger_state(studio: Option<&str>) -> State {
    let mut st = State::default();
    st.triggers.webhook_source_meta = Some(Default::default());
    let sources = st.triggers.webhook_source_meta.as_mut().unwrap();
    sources.set("bank", raw(r#"{"name":"bank","events":["payment.received"],"credential":"bankWebhookSecret"}"#));
    st.triggers.meta.set("bank:payment.received", raw(r#"{"name":"bank:payment.received"}"#));
    st.triggers.add_listener_source("ticker");
    st.triggers.meta.set("ticker", raw(r#"{"name":"ticker"}"#));
    if let Some(s) = studio {
        st.studio = raw(s);
    }
    st
}

const TRIGGERS_STUDIO: &str = r#"{"title":"t","triggers":[{"name":"bank:payment.received","title":"a","description":"b"},{"name":"ticker","title":"a","description":"b"}],"triggerSources":[{"source":"bank","title":"t","setup":[{"kind":"keys","secret":"bankWebhookSecret","text":"k"},{"kind":"manual","text":"m"}]}]}"#;

fn trigger_diagnostics(st: &State, strict_meta: bool) -> Vec<crate::diag::Diagnostic> {
    let mut log = Logger::new();
    let opts = Options { strict_meta, ..Default::default() };
    trigger_setup::validate_trigger_sources(&mut log, st, &opts);
    trigger_setup::validate_trigger_setup(&mut log, st, &opts);
    log.entries()
}

#[test]
fn a_fully_declared_trigger_wiring_draws_nothing() {
    let st = trigger_state(Some(TRIGGERS_STUDIO));
    assert!(trigger_diagnostics(&st, true).is_empty(), "{:?}", trigger_diagnostics(&st, true));
}

#[test]
fn a_trigger_no_source_fires_is_a_warning_and_a_critical_under_strict_meta() {
    let mut st = trigger_state(Some(TRIGGERS_STUDIO));
    st.triggers.meta.set("ghost:event", raw(r#"{"name":"ghost:event"}"#));
    let by_code = |all: Vec<crate::diag::Diagnostic>| all.into_iter().filter(|d| d.code.as_deref() == Some(codes::TRIGGER_SOURCE_MISSING)).collect::<Vec<_>>();
    let loose = by_code(trigger_diagnostics(&st, false));
    assert!(loose.len() == 1 && loose[0].level == Level::Warn && loose[0].message.contains("'ghost:event'"), "{loose:?}");
    let strict = by_code(trigger_diagnostics(&st, true));
    assert!(strict.len() == 1 && strict[0].level == Level::Critical, "{strict:?}");
}

#[test]
fn a_source_no_trigger_listens_to_is_always_a_plain_warning() {
    let mut st = trigger_state(Some(TRIGGERS_STUDIO));
    st.triggers.add_listener_source("idle");
    st.triggers.webhook_source_meta.as_mut().unwrap().set("quiet", raw(r#"{"name":"quiet","events":[]}"#));
    for strict in [false, true] {
        let got: Vec<_> = trigger_diagnostics(&st, strict).into_iter().filter(|d| d.code.as_deref() == Some(codes::TRIGGER_SOURCE_UNUSED)).collect();
        assert!(got.len() == 2 && got.iter().all(|d| d.level == Level::Warn), "{got:?}");
        assert!(got[0].message.contains("'idle'") && got[1].message.contains("'quiet'"), "{got:?}");
    }
}

#[test]
fn a_disabled_trigger_keeps_its_source_used_and_is_never_reported() {
    let mut st = trigger_state(Some(TRIGGERS_STUDIO));
    st.triggers.add_listener_source("paused");
    st.triggers.add_disabled_trigger("paused");
    st.triggers.add_disabled_trigger("ghost:off");
    assert!(trigger_diagnostics(&st, true).is_empty(), "{:?}", trigger_diagnostics(&st, true));
}

#[test]
fn a_trigger_and_a_webhook_source_with_no_entry_are_flagged_and_strict_meta_fails_them() {
    let st = trigger_state(Some(r#"{"title":"t","triggers":[],"triggerSources":[]}"#));
    let loose = trigger_diagnostics(&st, false);
    let codes_seen: Vec<_> = loose.iter().map(|d| d.code.clone().unwrap()).collect();
    assert_eq!(codes_seen, [codes::TRIGGER_SETUP_MISSING, codes::TRIGGER_SETUP_MISSING, codes::TRIGGER_SOURCE_SETUP_MISSING]);
    assert!(loose.iter().all(|d| d.level == Level::Warn), "{loose:?}");
    assert!(loose[2].message.contains("triggerSources['bank']"), "{loose:?}");
    assert!(trigger_diagnostics(&st, true).iter().all(|d| d.level == Level::Critical));
}

#[test]
fn a_keys_step_must_name_a_declared_secret_or_the_sources_credential() {
    let studio = TRIGGERS_STUDIO.replace("bankWebhookSecret", "BANK_API_KEY");
    // Neither declared nor the credential: flagged.
    let st = trigger_state(Some(&studio));
    let loose = trigger_diagnostics(&st, false);
    assert!(
        loose.len() == 1 && loose[0].code.as_deref() == Some(codes::TRIGGER_SOURCE_SECRET_MISMATCH) && loose[0].level == Level::Warn,
        "{loose:?}"
    );
    assert!(loose[0].message.contains("'BANK_API_KEY'") && loose[0].message.contains("'bankWebhookSecret'"), "{loose:?}");
    assert_eq!(trigger_diagnostics(&st, true)[0].level, Level::Critical);
    // A defineSecret of the app makes it a valid provider API key step.
    let mut declared = trigger_state(Some(&studio));
    declared.secrets.definitions.push(raw(r#"{"secretId":"BANK_API_KEY"}"#));
    assert!(trigger_diagnostics(&declared, true).is_empty(), "{:?}", trigger_diagnostics(&declared, true));
    // A source with no `verify` has no credential: a declared secret is fine, an
    // undeclared one is flagged without the credential detail.
    let mut no_verify = trigger_state(Some(&studio));
    no_verify.triggers.webhook_source_meta.as_mut().unwrap().set("bank", raw(r#"{"name":"bank","events":[]}"#));
    let bad = trigger_diagnostics(&no_verify, false);
    assert!(bad.len() == 1 && !bad[0].message.contains("credential '"), "{bad:?}");
    no_verify.secrets.definitions.push(raw(r#"{"secretId":"BANK_API_KEY"}"#));
    assert!(trigger_diagnostics(&no_verify, true).is_empty());
}

#[test]
fn a_webhook_source_name_with_a_colon_is_matched_by_its_longest_prefix() {
    let mut st = State::default();
    st.triggers.webhook_source_meta = Some(Default::default());
    let sources = st.triggers.webhook_source_meta.as_mut().unwrap();
    sources.set("acme:eu", raw(r#"{"name":"acme:eu","events":["ping"]}"#));
    sources.set("acme", raw(r#"{"name":"acme","events":["other"]}"#));
    st.triggers.meta.set("acme:eu:ping", raw(r#"{"name":"acme:eu:ping"}"#));
    let got = trigger_diagnostics(&st, true);
    assert!(!got.iter().any(|d| d.code.as_deref() == Some(codes::TRIGGER_SOURCE_MISSING)), "{got:?}");
    let unused: Vec<_> = got.iter().filter(|d| d.code.as_deref() == Some(codes::TRIGGER_SOURCE_UNUSED)).collect();
    assert!(unused.len() == 1 && unused[0].message.contains("'acme'") && !unused[0].message.contains("'acme:eu'"), "{got:?}");
}

fn addon_trigger_gaps(wired: &str, projected: &[(&str, &str)], ns: &str, manifest: &str) -> Vec<crate::diag::Diagnostic> {
    let mut st = State::default();
    st.triggers.webhook_source_meta = Some(Default::default());
    for (name, meta) in projected {
        st.triggers.webhook_source_meta.as_mut().unwrap().set(*name, raw(meta));
    }
    st.triggers.meta.set(wired, raw(&format!(r#"{{"name":"{wired}"}}"#)));
    st.addon_functions.set(ns, Default::default());
    st.addon_studio = raw(&format!(r#"{{"{ns}":{manifest}}}"#));
    trigger_diagnostics(&st, true).into_iter().filter(|d| d.code.as_deref() == Some(codes::TRIGGER_SETUP_MISSING)).collect()
}

#[test]
fn an_addons_triggers_keys_match_every_spelling_the_project_can_wire() {
    let multi = [
        ("bank-ledger", r#"{"name":"bank-ledger","events":["posted"],"packageName":"@acme/bank"}"#),
        ("bank-cards", r#"{"name":"bank-cards","events":["declined"],"packageName":"@acme/bank"}"#),
    ];
    for key in ["posted", "ledger:posted", "bank-ledger:posted", "bank:ledger:posted", "bank:posted"] {
        let manifest = format!(
            r#"{{"title":"b","triggers":[{{"name":"{key}","title":"t","description":"d"}}],"triggerSources":[{{"source":"ledger","title":"t","setup":[{{"kind":"manual","text":"x"}}]}}]}}"#
        );
        let got = addon_trigger_gaps("bank-ledger:posted", &multi, "bank", &manifest);
        assert!(got.is_empty(), "multi-source key {key}: {got:?}");
    }
    let single = [("payments", r#"{"name":"payments","events":["charge.refunded"],"packageName":"@acme/stripe"}"#)];
    for key in ["charge.refunded", "stripe:charge.refunded", "payments:charge.refunded"] {
        let manifest = format!(r#"{{"title":"b","triggers":[{{"name":"{key}","title":"t","description":"d"}}]}}"#);
        let got = addon_trigger_gaps("payments:charge.refunded", &single, "payments", &manifest);
        assert!(got.is_empty(), "single-source key {key}: {got:?}");
    }
    let unrelated = r#"{"title":"b","triggers":[{"name":"other","title":"t","description":"d"}]}"#;
    assert_eq!(addon_trigger_gaps("payments:charge.refunded", &single, "payments", unrelated).len(), 1);
}

#[test]
fn a_wire_trigger_in_an_addon_is_left_to_the_addon_ban() {
    let mut st = trigger_state(Some(r#"{"title":"t","triggers":[],"triggerSources":[]}"#));
    st.triggers.meta.set("ghost:ping", raw(r#"{"name":"ghost:ping"}"#));
    let mut log = Logger::new();
    let opts = Options { strict_meta: true, is_addon: true, ..Default::default() };
    trigger_setup::validate_trigger_sources(&mut log, &st, &opts);
    trigger_setup::validate_trigger_setup(&mut log, &st, &opts);
    let got: Vec<_> = log.entries().into_iter().filter(|d| matches!(d.code.as_deref(), Some(c) if c == codes::TRIGGER_SOURCE_MISSING || c == codes::TRIGGER_SETUP_MISSING)).collect();
    assert!(got.is_empty(), "{got:?}");
}

#[test]
fn addon_shipped_sources_are_not_reported_unused_or_unset() {
    let mut st = State::default();
    st.triggers.webhook_source_meta = Some(Default::default());
    let sources = st.triggers.webhook_source_meta.as_mut().unwrap();
    sources.set("pinger", raw(r#"{"name":"pinger","events":["ping"],"packageName":"@acme/pinger"}"#));
    sources.set("idle", raw(r#"{"name":"idle","events":[],"packageName":"@acme/pinger"}"#));
    st.triggers.meta.set("pinger:ping", raw(r#"{"name":"pinger:ping"}"#));
    st.triggers.meta.set("other:thing", raw(r#"{"name":"other:thing"}"#));
    st.addon_functions.set("other", Default::default());
    st.addon_studio = raw(
        r#"{"pinger":{"title":"p","triggers":[{"name":"pinger:ping","title":"t","description":"d"}],"triggerSources":[{"source":"pinger","title":"t","setup":[{"kind":"manual","text":"x"}]}]}}"#,
    );
    let got = trigger_diagnostics(&st, true);
    assert!(got.len() == 1 && got[0].code.as_deref() == Some(codes::TRIGGER_SETUP_MISSING) && got[0].message.contains("'other:thing'"), "{got:?}");
}
