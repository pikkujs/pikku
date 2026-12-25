//! Port of Go `visit/group_functions.go`: add/add-functions.ts (addFunctions).

use std::collections::BTreeSet;

use sha2::{Digest, Sha256};
use tsrs_ast::{self as ast, Kind, Node, SymbolFlags};
use tsrs_checker::{Type, TypeFlags};
use tsrs_core::P;

use super::group_functions_node::NodeConfig;
use super::group_harness::HARNESS_GATE_WRAPPER;
use super::group_workflow::HARNESS_WORKFLOW_WRAPPER;
use super::util_callee::is_sessioned_list;
use super::util_props::extract_used_wires;
use super::{Context, Phase, Registry, Visitor, order};
use crate::diag::{Level, codes};
use crate::state::{
    AuditMeta, DisabledFunctionMeta, FileExport, FunctionMeta, ServicesMeta, SubscribeMeta, TelemetryMeta, WireRef, WiresMeta,
};
use crate::tsutil::{self, file_name_of, first_decl, is_function_like, param_at};

pub fn register(r: &mut Registry) {
    r.register(Visitor {
        name: "addFunctions",
        phase: Phase::Functions,
        order: order::ADD_FUNCTIONS,
        visit: |c, n| c.add_functions(n),
    });
}

/// Go `pikkuFuncPattern`: `(?i)pikku.*func`.
fn matches_pikku_func_pattern(name: &str) -> bool {
    let l = name.to_ascii_lowercase();
    match l.find("pikku") {
        Some(i) => l[i + 5..].contains("func"),
        None => false,
    }
}

/// Go `scenarioStepKinds`.
fn scenario_step_kind(name: &str) -> Option<&'static str> {
    match name {
        "pikkuScenarioStep" => Some("virtualUser"),
        "pikkuPlatformScenarioStep" => Some("platform"),
        "pikkuAddonScenarioStep" => Some("addon"),
        _ => None,
    }
}

/// Go `isFunctionHelper`.
pub fn is_function_helper(name: &str) -> bool {
    matches_pikku_func_pattern(name)
        || name == "pikkuScenario"
        || name == "pikkuWebhookReceive"
        || name == "pikkuSubscribeFunc"
        || name == HARNESS_GATE_WRAPPER
        || scenario_step_kind(name).is_some()
}

fn is_workflow_wrapper(name: &str) -> bool {
    name == "pikkuWorkflowFunc" || name == HARNESS_WORKFLOW_WRAPPER
}

/// Go `channelConnRe`: `(?i)ChannelConnection`.
fn is_channel_connection(wrapper: &str) -> bool {
    wrapper.to_ascii_lowercase().contains("channelconnection")
}

/// Go `nonRPCPattern`: `(?i)Trigger|ChannelConnection|ChannelDisconnection`.
fn is_non_rpc_wrapper(wrapper: &str) -> bool {
    let l = wrapper.to_ascii_lowercase();
    l.contains("trigger") || l.contains("channelconnection") || l.contains("channeldisconnection")
}

/// Go `generatedFileRe`: `\.gen\.[cm]?[jt]s$`.
pub fn is_generated_file(name: &str) -> bool {
    for ext in ["js", "ts", "mjs", "mts", "cjs", "cts"] {
        if name.ends_with(&format!(".gen.{ext}")) {
            return true;
        }
    }
    false
}

const SCENARIO_SURFACE_KEYS: [&str; 3] = ["browser", "cli", "default"];

fn is_scenario_instrumentation(name: &str) -> bool {
    let base = name.split('@').next().unwrap_or("");
    matches!(
        base,
        "pikkuScenarioTakeLiveCoverage"
            | "pikkuScenarioResetLiveCoverage"
            | "pikkuScenarioResetStubs"
            | "pikkuScenarioGetStubCalls"
            | "pikkuScenarioGradeRun"
    )
}

impl Context<'_> {
    fn incident_policies(&mut self, node: P<Node>) -> Option<std::collections::BTreeMap<String, serde_json::Value>> {
        let list = self.const_array_literal(node)?;
        let mut policies = std::collections::BTreeMap::new();
        for entry in list.elements() {
            let init = self.const_initializer(*entry)?;
            let decl = init.parent()?;
            if !self.is_named_export(decl)
                || self.resolve_callee_name(init, &|name| name == "defineIncidentPolicy").is_empty()
                || init.arguments().len() != 1
            {
                return None;
            }
            let name = decl.name()?.text().to_string();
            let config = *init.arguments().first()?;
            let value = super::group_agent::read_json_literal(config)?;
            if !value.is_object() || policies.get(&name).is_some_and(|prior| prior != &value) {
                return None;
            }
            policies.insert(name, value);
        }
        Some(policies)
    }

    pub fn add_functions(&mut self, node: P<Node>) {
        if !ast::is_call_expression(node) {
            return;
        }
        let expression = node.expression().unwrap();
        let wrapper = self.resolve_callee_name(node, &is_function_helper);
        if wrapper == "pikkuAtomicFunc" {
            self.visit_atomic(node);
            return;
        }
        // Refused by add_workflow (PKU643); it is not a function to register.
        if wrapper.is_empty() || wrapper == "pikkuWorkflowComplexFunc" {
            return;
        }
        let scenario_step_kind_v = scenario_step_kind(&wrapper);
        let is_scenario_step = scenario_step_kind_v.is_some();
        let is_scenario = wrapper == "pikkuScenario";
        let is_webhook_receive = wrapper == "pikkuWebhookReceive";
        let is_subscribe = wrapper == "pikkuSubscribeFunc";
        // Its contract is fixed, and its types live in @pikku/core where no schema
        // would be generated for them, so it is declared here.
        let is_attention = wrapper == "pikkuAttentionFunc";
        if !wrapper.starts_with("pikku") {
            return;
        }
        let args = node.arguments();
        if args.is_empty() {
            return;
        }

        let fn_name = self.extract_function_name(node);
        let mut pikku_func_id = fn_name.pikku_func_id.clone();
        let name = fn_name.name.clone();
        let mut gate = None;
        if wrapper == HARNESS_GATE_WRAPPER {
            gate = self.read_harness_gate(args[0], &fn_name.explicit_name);
            if gate.is_none() {
                return;
            }
        }
        if pikku_func_id.is_empty() {
            return;
        }
        // Before the inline (`__temp_`) bail-out: a disabled function defined
        // inline in a wiring is still used by it, and is refused rather than skipped.
        if ast::is_object_literal_expression(args[0]) {
            if let Some(reason) = self.read_function_disabled(args[0], &name) {
                self.record_disabled_function(
                    node,
                    &pikku_func_id,
                    DisabledFunctionMeta {
                        name: name.clone(),
                        source_file: file_name_of(node).to_string(),
                        exported_name: fn_name.exported_name.clone(),
                        reason,
                    },
                );
                return;
            }
        }
        if pikku_func_id.starts_with("__temp_") {
            return;
        }
        if is_scenario_instrumentation(&pikku_func_id) || is_scenario_instrumentation(&name) {
            return;
        }

        let mut m = FunctionMeta::default();
        m.function_type = "user".into();
        m.func_wrapper = wrapper.clone();
        let mut object_node: Option<P<Node>> = None;
        let mut node_cfg: Option<NodeConfig> = None;
        let mut tags: Option<Vec<String>> = None;
        let mut expose = false;
        let mut mcp = false;
        let mut version: i64 = 0;
        let mut mock = false;
        let mut input_schema_ref = None;
        let mut output_schema_ref = None;

        let first_arg = args[0];
        let (handler_node, resolved_func, is_direct) = self.extract_function_node(first_arg);

        if ast::is_object_literal_expression(first_arg) {
            object_node = Some(first_arg);
            let cm = self.get_common_wire_meta_data(first_arg);
            if cm.disabled {
                return;
            }
            m.title = cm.title.clone();
            m.summary = cm.summary.clone();
            m.description = cm.description.clone();
            if cm.has_tags {
                tags = Some(cm.tags.clone());
            }
            if cm.has_errors {
                m.errors = cm.errors.clone();
            }
            expose = tsutil::get_property_value(first_arg, "expose").truthy();
            // An app's attention func is invoked by name from the timer, which a
            // split deploy builds as another unit. An addon's is bundled with its caller.
            m.remote = or_nil(
                tsutil::get_property_value(first_arg, "remote").truthy() || (is_attention && !self.options.is_addon),
            );
            mcp = tsutil::get_property_value(first_arg, "mcp").truthy();
            let v = tsutil::get_property_value(first_arg, "auth");
            if v.bool.is_some() {
                m.auth = v.bool;
            }
            m.permissions_in_body = or_nil(tsutil::get_property_value(first_arg, "permissionsInBody").truthy());
            if m.permissions_in_body.is_some() && !self.options.allow_permissions_in_body {
                self.log.critical(
                    codes::PERMISSIONS_IN_BODY_NOT_ALLOWED,
                    format!(
                        "'{name}' declares `permissionsInBody: true`, which this project has not enabled. It silences the exposed-and-ungated audit without gating anything, so it is opt-in: set `allow: {{ permissionsInBody: true }}` in pikku.config.json if the project accepts permission checks that only a reader can verify. Otherwise express the check as a `permissions` entry, or drop `expose: true` if the function was not meant to be callable from outside."
                    ),
                );
                return;
            }
            m.audit = self.read_audit(first_arg);
            m.telemetry = read_telemetry(first_arg);
            m.readonly = or_nil(tsutil::get_property_value(first_arg, "readonly").truthy());
            mock = self.read_function_mock(first_arg, &name);
            m.mock = or_nil(mock);
            m.deploy = tsutil::get_property_value(first_arg, "deploy").as_string();
            if let Some(prop) = tsutil::find_property_assignment(first_arg, "incidentPolicy") {
                let Some(policies) = self.incident_policies(tsutil::initializer_of(prop)) else {
                    self.log.critical(codes::INVALID_VALUE, format!("Function '{name}' requires incidentPolicy to be an array of exported defineIncidentPolicy constants with literal rules and unique export names."));
                    return;
                };
                m.incident_policy = (!policies.is_empty()).then_some(policies);
            }
            m.approval_required = or_nil(tsutil::get_property_value(first_arg, "approvalRequired").truthy());
            let v = tsutil::get_property_value(first_arg, "workflowQueued");
            if v.bool == Some(true) {
                m.workflow_queued = Some(true);
            }
            let v = tsutil::get_property_value(first_arg, "workflowRetries");
            if v.num.is_some() {
                m.workflow_retries = v.num;
            }
            m.workflow_timeout = tsutil::get_property_value(first_arg, "workflowTimeout").as_string();

            let mut declared: Vec<String> = Vec::new();
            for surface in SCENARIO_SURFACE_KEYS {
                for p in first_arg.properties() {
                    if (ast::is_property_assignment(*p) || ast::is_method_declaration(*p) || ast::is_shorthand_property_assignment(*p))
                        && p.name().is_some_and(|n| ast::is_identifier(n) && n.text() == surface)
                    {
                        declared.push(surface.to_string());
                        break;
                    }
                }
            }
            match scenario_step_kind_v {
                Some("platform") | Some("addon") => {
                    if !declared.is_empty() {
                        return;
                    }
                    m.scenario_step_surfaces = vec!["default".into()];
                    if scenario_step_kind_v == Some("addon") {
                        m.scenario_step_addon = tsutil::get_property_value(first_arg, "addon").as_string();
                        if m.scenario_step_addon.is_empty() {
                            return;
                        }
                    }
                }
                _ => {
                    if !declared.is_empty() {
                        m.scenario_step_surfaces = declared.clone();
                    }
                    let vu = tsutil::get_property_value(first_arg, "virtualUser");
                    let browser = declared.iter().any(|d| d == "browser");
                    if vu.bool == Some(true) || browser {
                        m.scenario_step_requires_virtual_user = Some(true);
                    }
                }
            }
            m.scenario_step_template = tsutil::get_property_value(first_arg, "template").as_string();
            if let Some(sc) = tsutil::get_array_property_value(first_arg, "scopes") {
                m.scopes = sc;
            }
            for p in first_arg.properties() {
                if ast::is_property_assignment(*p)
                    && p.name().is_some_and(|n| ast::is_identifier(n) && n.text() == "approvalDescription")
                    && ast::is_identifier(p.initializer().unwrap())
                {
                    let init = p.initializer().unwrap();
                    let id = self.extract_function_name(init).pikku_func_id;
                    if !id.is_empty() && !id.starts_with("__temp_") {
                        m.approval_description = id;
                    } else {
                        m.approval_description = init.text().to_string();
                    }
                    break;
                }
            }
            let v = tsutil::get_property_value(first_arg, "version");
            if v.present {
                let mut f = 0.0;
                let mut ok = true;
                if let Some(n) = v.num {
                    f = n;
                } else if let Some(s) = &v.str {
                    match s.parse::<f64>() {
                        Ok(x) => f = x,
                        Err(_) => ok = false,
                    }
                } else if v.bool == Some(true) {
                    f = 1.0;
                }
                if ok && f >= 1.0 && f == f.trunc() {
                    version = f as i64;
                }
            }
            node_cfg = self.read_node_config(first_arg, &name);
            for p in first_arg.properties() {
                if ast::is_property_assignment(*p) && p.name().is_some_and(ast::is_identifier) {
                    let pn = p.name().unwrap().text();
                    if pn != "input" && pn != "output" {
                        continue;
                    }
                    let init = p.initializer().unwrap();
                    if ast::is_identifier(init) {
                        let ctx = format!("Function '{name}' {pn}");
                        let Some(r) = self.resolve_schema_ref(init, &ctx) else { continue };
                        if pn == "input" {
                            input_schema_ref = Some(r);
                        } else {
                            output_schema_ref = Some(r);
                        }
                    } else if ast::is_call_expression(init) {
                        let schema_name = format!("{}{}{}", tsutil::func_id_to_type_name(&name), pn[..1].to_ascii_uppercase(), &pn[1..]);
                        self.log.diagnostic(
                            Level::Error,
                            codes::INLINE_SCHEMA,
                            format!(
                                "Inline schemas are not supported for '{pn}' in '{name}'; it is validated against its TypeScript type only, so refinements are not enforced.\n  Extract to an exported variable:\n    export const {schema_name} = {}\n  Then use: {pn}: {schema_name}",
                                tsutil::node_text(init)
                            ),
                        );
                    }
                }
            }
        }

        if version != 0 {
            let mut base = fn_name.explicit_name.clone();
            if base.is_empty() {
                base = fn_name.exported_name.clone();
            }
            if base.is_empty() {
                base = pikku_func_id.clone();
            }
            let suffix = format!("V{version}");
            if base.ends_with(&suffix) && base.len() > suffix.len() {
                base.truncate(base.len() - suffix.len());
            }
            pikku_func_id = tsutil::format_versioned_id(&base, version);
            m.version = Some(version);
        }
        m.pikku_func_id = pikku_func_id.clone();
        m.name = name.clone();

        let remote_channel = wrapper == "pikkuRemoteChannelFunc";
        if remote_channel && fn_name.exported_name.is_empty() {
            self.log.error(format!("• Remote channel function '{name}' is not exported, this is not allowed."));
            return;
        }

        let is_mcp_tool_func = wrapper == "pikkuMCPToolFunc";
        let is_list_func = wrapper == "pikkuListFunc";
        let mcp_enabled = mcp || is_mcp_tool_func;

        let mut handler_or_object = handler_node;
        if let Some(r) = resolved_func {
            if is_function_like(r) {
                handler_or_object = r;
            }
        }
        // A mock or client capability has no body: its types come from `input`/`output`
        // or the generics, and everything read off the handler is left empty.
        if gate.is_some() && (mock || !is_function_like(handler_or_object)) {
            self.log.critical(
                codes::MISSING_FUNC,
                format!("Harness gate '{name}' has no body the inspector can read. A gate is decided by code, so its `func` has to be an arrow function or function expression, inline or in a const, that returns its findings."),
            );
            return;
        }
        let handler = if mock || remote_channel { None } else { Some(handler_or_object) };
        if handler.is_some() && !is_function_like(handler_or_object) {
            let mut stub = FunctionMeta::default();
            stub.pikku_func_id = pikku_func_id.clone();
            stub.function_type = "user".into();
            stub.name = name.clone();
            stub.services = ServicesMeta { optimized: false, services: vec![] };
            stub.inputs = vec![];
            stub.outputs = vec![];
            // A harness workflow has no body: like any workflow, only an
            // explicit `auth: false` opens it. So is a list function whose
            // handler cannot be read.
            if wrapper == HARNESS_WORKFLOW_WRAPPER || is_list_func {
                stub.auth = m.auth;
                stub.sessionless = Some(m.auth == Some(false));
            }
            self.state.functions.meta.set(pikku_func_id, stub);
            return;
        }

        let mut services = ServicesMeta { optimized: true, services: vec![] };
        fn add_services(services: &mut ServicesMeta, fn_node: P<Node>, dedupe: bool) {
            let Some(p) = param_at(fn_node, 0) else { return };
            let pname = p.name().unwrap();
            if ast::is_object_binding_pattern(pname) {
                for n in tsutil::binding_names(p) {
                    if dedupe && services.services.contains(&n) {
                        continue;
                    }
                    services.services.push(n);
                }
            } else if ast::is_identifier(pname) && !pname.text().starts_with('_') {
                services.optimized = false;
            }
        }
        let mut wires = WiresMeta { optimized: true, wires: vec![] };
        if let Some(h) = handler {
            add_services(&mut services, h, false);
            self.collect_named_services(&pikku_func_id, h, object_node, &mut services);
            wires = extract_used_wires(h, 2);
        }

        let compensate_init = match object_node {
            Some(o) => self.get_property_assignment_initializer(o, "compensate", true),
            None => None,
        };
        if let Some(ci) = compensate_init {
            if is_function_like(ci) {
                add_services(&mut services, ci, true);
                self.collect_named_services(&pikku_func_id, ci, object_node, &mut services);
                let cw = extract_used_wires(ci, 2);
                let mut seen = std::collections::HashSet::new();
                let mut merged = Vec::new();
                for w in wires.wires.iter().chain(cw.wires.iter()) {
                    if seen.insert(w.clone()) {
                        merged.push(w.clone());
                    }
                }
                wires = WiresMeta { optimized: wires.optimized && cw.optimized, wires: merged };
            }
            m.compensate = Some(true);
        }

        let body = handler.map(|h| h.body().expect("function with a body"));
        if let Some(body) = body {
            let invoked = tsutil::collect_invoked_rpc_names(body);
            if !invoked.names.is_empty() {
                m.invokes = invoked.names.clone();
            }
            let mut resolved: BTreeSet<String> = invoked.names.iter().cloned().collect();
            for (call, arg) in invoked.dynamic.iter().zip(&invoked.dynamic_args) {
                if let Some(v) = self.const_string_name(*arg) {
                    resolved.insert(v);
                    continue;
                }
                self.log.critical(codes::RPC_NAME_NOT_LITERAL, format!(
                    "• {pikku_func_id} calls {call} with a computed name — the deploy planner cannot bind its unit to the callee's, so the call fails with \"No service binding\" if the two are deployed apart. Use a literal RPC name."
                ));
            }
            if resolved.len() > invoked.names.len() {
                m.invokes = resolved.into_iter().collect();
            }
        }

        // --- Generics → types, unwrapped from Promise ---
        let mut generics: Vec<P<Type>> = Vec::new();
        for tn in node.type_arguments() {
            let t = self.checker.get_type_from_type_node_exported(*tn);
            generics.push(self.unwrap_promise(t));
        }
        let is_channel_conn = is_channel_connection(&wrapper);
        let capitalized = tsutil::func_id_to_type_name(&name);

        let mut input_names: Vec<String> = Vec::new();
        let mut output_names: Vec<String> = Vec::new();
        let mut input_types: Vec<P<Type>> = Vec::new();
        let list_config = if is_list_func { self.resolve_list_config(node) } else { None };
        if is_attention {
            input_names = vec![format!("{capitalized}Input")];
            self.types_map().add_custom_type(&input_names[0], "{ projectKey: string }", vec![]);
        } else if input_schema_ref.is_some() {
            input_names = vec![format!("{capitalized}Input")];
            self.state.schema_lookup.set(input_names[0].clone(), input_schema_ref.clone().unwrap());
            self.types_map().add_custom_type(&input_names[0], "unknown", vec![]);
        } else if let (true, Some(lc)) = (is_list_func, list_config.as_ref()) {
            let (n, list_input) = self.register_list_input(&capitalized, lc);
            input_names = vec![n];
            if let Some(p) = handler.and_then(|h| param_at(h, 1)) {
                input_types = vec![self.checker.get_type_at_location(p)];
            } else {
                input_types = vec![list_input];
            }
        } else if !is_channel_conn && !is_list_func && !generics.is_empty() {
            let (n, t) = self.get_names_and_types("Input", &name, Some(generics[0]));
            input_names = n;
            input_types = t;
        } else if let Some(p) = handler.and_then(|h| param_at(h, 1)) {
            let t = self.checker.get_type_at_location(p);
            let (n, ty) = self.get_names_and_types("Input", &pikku_func_id, Some(t));
            input_names = n;
            input_types = ty;
        }
        if is_webhook_receive {
            input_names = vec![];
        }

        if is_attention {
            output_names = vec![format!("{capitalized}Output")];
            self.types_map().add_custom_type(
                &output_names[0],
                "{ score: number; verdict?: unknown; reason?: string; impact?: number; since?: string } | null",
                vec![],
            );
            // `verdict` is `unknown` by contract, not a type left unfollowed.
            self.declared_unknowns.entry(output_names[0].clone()).or_default().insert(".verdict".to_string());
        } else if output_schema_ref.is_some() {
            output_names = vec![format!("{capitalized}Output")];
            let mut output_ref = output_schema_ref.clone().unwrap();
            output_ref.role = "output".into();
            self.state.schema_lookup.set(output_names[0].clone(), output_ref);
            self.types_map().add_custom_type(&output_names[0], "unknown", vec![]);
        } else if let (true, Some(Some(out))) = (is_list_func, list_config.as_ref().map(|l| l.output)) {
            output_names = vec![format!("{capitalized}Output")];
            let row = self.list_row(out);
            let ts = self.type_to_string(row);
            let refs = self.resolve_type_imports(row, true);
            self.types_map().add_custom_type(
                &output_names[0],
                &format!("{{ rows: Array<{ts}>; nextCursor: string | null; totalCount?: number; }}"),
                tsutil::dedupe(&refs),
            );
        } else if !is_list_func && generics.len() >= 2 {
            output_names = self.get_names_and_types("Output", &name, Some(generics[1])).0;
        } else if let Some(h) = handler {
            let sig = self.checker.get_signature_from_declaration_exported(h);
            let ret = self.checker.get_return_type_of_signature_exported(sig);
            let ret = self.unwrap_promise(ret);
            output_names = self.get_names_and_types("Output", &pikku_func_id, Some(ret)).0;
        }
        self.record_declared_unknowns(&format!("The input of '{pikku_func_id}'"), &input_names, &input_types, input_schema_ref.is_some());
        if let Some(output_type) = self.declared_output_type(is_list_func, list_config.as_ref(), &generics, handler) {
            self.record_declared_unknowns(&format!("The output of '{pikku_func_id}'"), &output_names, &[output_type], output_schema_ref.is_some());
        }

        let mcp_output_type = match wrapper.as_str() {
            "pikkuMCPResourceFunc" => Some("MCPResourceResponse"),
            "pikkuMCPToolFunc" => Some("MCPToolResponse"),
            "pikkuMCPPromptFunc" => Some("MCPPromptResponse"),
            _ => None,
        };
        if let Some(t) = mcp_output_type {
            if output_names.is_empty() || output_names[0] != t {
                if !self.register_mcp_output_type(expression, t) {
                    self.types_map().add_custom_type(t, t, vec![]);
                }
                output_names = vec![t.to_string()];
            }
        }

        if input_names.len() > 1 {
            self.log.warn("More than one input type detected, only the first one will be used as a schema.");
        }
        if self.options.is_addon && m.remote == Some(true) && !is_scenario_step && !is_webhook_receive {
            let violation = super::boundary::addon_zod_contract_violation(
                self.types_map(),
                &super::boundary::AddonContractTypeSource {
                    name: name.clone(),
                    uses_generics: !node.type_arguments().is_empty(),
                    has_input_schema: input_schema_ref.is_some(),
                    has_output_schema: output_schema_ref.is_some(),
                    input_names: input_names.clone(),
                    output_names: output_names.clone(),
                },
            );
            if !violation.is_empty() {
                self.log.critical(codes::ADDON_REMOTE_CONTRACT_NOT_ZOD, violation);
            }
        }
        if !input_types.is_empty() {
            self.types_lookup.insert(pikku_func_id.clone(), input_types);
        }

        let source_file = file_name_of(node).to_string();
        if let Some(existing) = self.state.functions.meta.get(&pikku_func_id) {
            if !existing.source_file.is_empty() && existing.source_file != source_file {
                let msg = format!(
                    "Function name '{name}' is not unique. '{pikku_func_id}' is already defined in '{}' and cannot be redefined in '{source_file}'.",
                    existing.source_file
                );
                self.log.critical(codes::DUPLICATE_FUNCTION_NAME, msg);
                return;
            }
        }
        if !fn_name.exported_name.is_empty() || !fn_name.explicit_name.is_empty() {
            let existing = self.state.rpc.internal_meta.get(&name).cloned().unwrap_or_default();
            if !existing.is_empty() && !super::resolve_versions::are_compatible_function_ids(&existing, &pikku_func_id) {
                let src = self.existing_function_source(&existing);
                self.log.critical(
                    codes::DUPLICATE_FUNCTION_NAME,
                    format!(
                        "Function name '{name}' is not unique. It already points to '{existing}' in '{src}', but '{pikku_func_id}' in '{source_file}' tried to use the same name."
                    ),
                );
                return;
            }
            if expose {
                let existing = self.state.rpc.exposed_meta.get(&name).cloned().unwrap_or_default();
                if !existing.is_empty() && !super::resolve_versions::are_compatible_function_ids(&existing, &pikku_func_id) {
                    let src = self.existing_function_source(&existing);
                    self.log.critical(
                        codes::DUPLICATE_FUNCTION_NAME,
                        format!(
                            "Exposed function name '{name}' is not unique. It already points to '{existing}' in '{src}', but '{pikku_func_id}' in '{source_file}' tried to use the same name."
                        ),
                    );
                    return;
                }
            }
        }

        if let (true, Some(h)) = (self.options.classification_check, handler) {
            self.check_classification(&name, h, wrapper != "pikkuFunc" && !is_sessioned_list(&wrapper, m.auth));
        }

        // A subscribe function authorises like pikkuFunc: it wants a session until a
        // route wires it auth: false (a public topic).
        let mut sessionless = wrapper != "pikkuFunc" && !is_subscribe && !is_sessioned_list(&wrapper, m.auth);
        if is_workflow_wrapper(&wrapper) {
            // A workflow is a function, so unset auth wants a session. Only an
            // explicit `auth: false` opens it.
            sessionless = m.auth == Some(false);
        }
        m.sessionless = Some(sessionless);
        m.services = services;
        if !wires.wires.is_empty() || !wires.optimized {
            m.wires = Some(wires);
        }
        m.input_schema_name = input_names.first().cloned();
        m.output_schema_name = output_names.first().cloned();
        m.inputs = filter_void(&input_names);
        m.outputs = filter_void(&output_names);
        if remote_channel {
            // The peer supplies the implementation. Only channel.remote needs
            // the internal RPC contract and its validators.
            m.function_type = "remote".into();
            m.source_file = source_file.clone();
            m.exported_name = fn_name.exported_name.clone();
            m.tags = tags;
            m.remote = None;
            let file = FileExport { path: source_file, exported_name: fn_name.exported_name };
            self.state.functions.meta.set(pikku_func_id.clone(), m);
            self.state.functions.files.set(pikku_func_id.clone(), file.clone());
            self.state.rpc.internal_meta.set(name, pikku_func_id.clone());
            self.state.rpc.internal_files.set(pikku_func_id, file);
            return;
        }
        m.expose = or_nil(expose);
        if is_webhook_receive {
            m.auth = Some(false);
        }
        m.scenario_step = or_nil(is_scenario_step);
        m.webhook_receive = or_nil(is_webhook_receive);
        if is_subscribe {
            let Some(pattern) = self.subscribe_topic_pattern(node, &pikku_func_id) else { return };
            m.subscribe = Some(SubscribeMeta { topic_pattern: pattern });
        }
        m.scenario = or_nil(is_scenario);
        if let Some(g) = &gate {
            m.harness = Some(true);
            m.fail_on = g.fail_on.clone();
            m.writes = Some(g.writes.clone());
        }
        m.mcp = or_nil(mcp_enabled);
        if let Some(k) = scenario_step_kind_v {
            if k != "virtualUser" {
                m.scenario_step_kind = k.to_string();
            }
        }
        m.tags = tags.clone();
        if let Some(o) = object_node {
            let mw = self.resolve_middleware(o, tags.as_deref());
            if !mw.is_empty() {
                m.middleware = mw;
            }
            let pm = self.resolve_permissions(o);
            if !pm.is_empty() {
                m.permissions = pm;
            }
        }
        if let Some(handler) = handler {
            m.throws = self.thrown_errors(handler);
        }
        m.implementation_hash = implementation_hash(&wrapper, handler, object_node, is_direct);
        m.is_direct_function = Some(is_direct);
        m.source_file = source_file.clone();
        m.exported_name = fn_name.exported_name.clone();
        if let (Some(handler), Some(body)) = (handler, body) {
            let handler_sf = tsutil::source_file_of(handler);
            if handler_sf.file_name() != source_file {
                m.body_source_file = handler_sf.file_name().to_string();
            }
            let line_of = |pos: usize| tsrs_scanner::get_ecma_line_of_position(handler_sf.get(), pos as u32) as i64 + 1;
            let (bs, be);
            if ast::is_block(body) && !body.statements().is_empty() {
                let stmts = body.statements();
                bs = line_of(tsutil::node_start(stmts[0]));
                be = line_of(tsutil::node_end(stmts[stmts.len() - 1]));
            } else {
                bs = line_of(tsutil::node_start(body));
                be = line_of(tsutil::node_end(body));
            }
            m.body_start = Some(bs);
            m.body_end = Some(be);
            let started = tsutil::collect_started_workflows(body);
            if !started.names.is_empty() {
                m.starts_workflows = started.names.clone();
            }
            // Generated scaffolds (the workflow start/run routes) take the name from the
            // request by design, and are served by units that have every workflow.
            if !is_generated_file(file_name_of(handler)) {
                let mut started_names: BTreeSet<String> = started.names.iter().cloned().collect();
                for (call, arg) in started.dynamic.iter().zip(&started.dynamic_args) {
                    if let Some(v) = self.const_string_name(*arg) {
                        started_names.insert(v);
                        continue;
                    }
                    self.log.critical(codes::RPC_NAME_NOT_LITERAL, format!(
                        "• {pikku_func_id} calls {call} with a computed name — the deploy planner cannot bundle that workflow's meta into {pikku_func_id}'s unit, so the deployed call fails with \"Workflow not found\" unless the unit has it for another reason. Use a literal workflow name."
                    ));
                }
                if started_names.len() > started.names.len() {
                    m.starts_workflows = started_names.into_iter().collect();
                }
                let mut resolver = HandlerResolver { cx: &mut *self, handler };
                let args = tsutil::collect_wire_args(handler, &mut resolver);
                for c in args {
                    if self.is_framework_callee(c.expr) {
                        continue;
                    }
                    self.log.critical(codes::WIRE_PASSED_TO_HELPER, format!(
                        "• {pikku_func_id} passes {} to {}() — a wire stays bound to the function. What the callee does with it is invisible to the inspector (gates, wiring, rpc and workflow edges), so nothing can check it. Make the call in the handler itself, or pass plain data.",
                        wire_label(&c.wire),
                        c.callee
                    ));
                }
            }
        }

        let remote = m.remote == Some(true);
        self.state.functions.meta.set(pikku_func_id.clone(), m.clone());
        if let Some(cfg) = &node_cfg {
            self.add_node_meta(cfg, file_name_of(node), &pikku_func_id, &m);
        }
        if mcp_enabled {
            self.add_mcp_tool(object_node, &source_file, &name, &m);
            self.state.service_aggregation.used_functions.add(pikku_func_id.clone());
            self.add_used_wires(&m.middleware, &m.permissions);
        }
        self.register_rpc(RpcRegistration {
            wrapper: wrapper.clone(),
            pikku_func_id,
            name,
            exported_name: fn_name.exported_name.clone(),
            explicit_name: fn_name.explicit_name.clone(),
            source_file,
            expose,
            remote,
            mcp_enabled,
            not_rpc: is_scenario_step || is_webhook_receive || is_subscribe || gate.is_some(),
            versioned: version != 0,
        });
    }

    pub fn existing_function_source(&self, id: &str) -> String {
        if let Some(m) = self.state.functions.meta.get(id) {
            if !m.source_file.is_empty() {
                return m.source_file.clone();
            }
        }
        if let Some(f) = self.state.rpc.internal_files.get(id) {
            if !f.path.is_empty() {
                return f.path.clone();
            }
        }
        "unknown file".into()
    }

    /// `addUsedWires`.
    pub fn add_used_wires(&mut self, middleware: &[WireRef], permissions: &[WireRef]) {
        for w in middleware {
            if w.ty == "wire" {
                self.state.service_aggregation.used_middleware.add(w.name.clone());
            }
        }
        for w in permissions {
            if w.ty == "wire" {
                self.state.service_aggregation.used_permissions.add(w.name.clone());
            }
        }
    }

    /// `registerRPC` is the tail of addFunctions: the function's file and its
    /// RPC entries.
    fn register_rpc(&mut self, r: RpcRegistration) {
        if r.wrapper.contains("Workflow") || is_non_rpc_wrapper(&r.wrapper) {
            return;
        }
        let file = FileExport { path: r.source_file.clone(), exported_name: r.exported_name.clone() };
        if !r.exported_name.is_empty() {
            self.state.functions.files.set(r.pikku_func_id.clone(), file.clone());
        }
        if r.exported_name.is_empty() && r.explicit_name.is_empty() {
            return;
        }
        if r.exported_name.is_empty() {
            self.log.error(format!("• Function with explicit name '{}' is not exported, this is not allowed.", r.name));
            return;
        }
        let st = &mut *self.state;
        if r.remote && !r.not_rpc {
            st.rpc.invoked_functions.add(r.pikku_func_id.clone());
            st.rpc.remote_meta.set(r.name.clone(), r.pikku_func_id.clone());
            st.rpc.remote_files.set(r.name.clone(), file.clone());
        }
        if r.expose && !r.not_rpc {
            st.rpc.exposed_meta.set(r.name.clone(), r.pikku_func_id.clone());
            st.rpc.exposed_files.set(r.name.clone(), file.clone());
            st.service_aggregation.used_functions.add(r.pikku_func_id.clone());
        }
        if !r.not_rpc {
            st.rpc.internal_meta.set(r.name.clone(), r.pikku_func_id.clone());
            if r.versioned {
                st.rpc.internal_meta.set(r.pikku_func_id.clone(), r.pikku_func_id.clone());
                st.rpc.invoked_functions.add(r.pikku_func_id.clone());
            }
        }
        if st.rpc.invoked_functions.has(&r.pikku_func_id) || r.expose || r.remote || r.mcp_enabled {
            st.rpc.internal_files.set(r.pikku_func_id.clone(), file);
        }
    }

    /// `registerMCPOutputType` records where the wrapper's MCP response type is
    /// declared, resolved from the wrapper's own declaration.
    pub(super) fn register_mcp_output_type(&mut self, wrapper_ident: P<Node>, type_name: &str) -> bool {
        let sym = self.symbol_at(wrapper_ident);
        let Some(sym) = self.resolve_alias(sym) else { return false };
        for d in sym.declarations() {
            let Some(ts) = self.checker.resolve_name_exported(type_name, Some(*d), SymbolFlags::Type, false) else { continue };
            let resolved = self.resolve_alias(Some(ts));
            if let Some(decl) = first_decl(resolved) {
                let path = file_name_of(decl);
                let tm = self.types_map();
                if tm.exists(type_name, path).is_none() {
                    tm.add_type(type_name, path);
                }
                return true;
            }
        }
        false
    }
}

struct RpcRegistration {
    wrapper: String,
    pikku_func_id: String,
    name: String,
    exported_name: String,
    explicit_name: String,
    source_file: String,
    expose: bool,
    remote: bool,
    mcp_enabled: bool,
    not_rpc: bool,
    versioned: bool,
}

/// `OrNil`: `x || undefined`.
fn or_nil(b: bool) -> Option<bool> {
    if b { Some(true) } else { None }
}

fn filter_void(names: &[String]) -> Vec<String> {
    names.iter().filter(|n| *n != "void").cloned().collect()
}

// --- implementationHash -----------------------------------------------------

/// Go's `encoding/json` string encoding with HTML escaping off: `\n \r \t \b \f`,
/// other control characters as `\u00xx`, U+2028 / U+2029 as ` ` / ` `.
fn go_json_string(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            '\u{2028}' => out.push_str("\\u2028"),
            '\u{2029}' => out.push_str("\\u2029"),
            c => out.push(c),
        }
    }
    out.push('"');
}

/// `implementationHash`.
pub fn implementation_hash(wrapper: &str, handler: Option<P<Node>>, object_node: Option<P<Node>>, is_direct: bool) -> String {
    let mut buf = String::from("{");
    buf.push_str("\"config\":");
    match object_node {
        Some(o) => go_json_string(&tsutil::print::print_node(o), &mut buf),
        None => buf.push_str("null"),
    }
    buf.push_str(",\"handler\":");
    match handler {
        Some(h) => go_json_string(&tsutil::print::print_node(h), &mut buf),
        None => buf.push_str("null"),
    }
    buf.push_str(",\"isDirectFunction\":");
    buf.push_str(if is_direct { "true" } else { "false" });
    buf.push_str(",\"wrapper\":");
    go_json_string(wrapper, &mut buf);
    buf.push('}');
    let sum = Sha256::digest(buf.as_bytes());
    let hex: String = sum.iter().map(|b| format!("{b:02x}")).collect();
    hex[..16].to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn helper_patterns() {
        assert!(is_function_helper("pikkuFunc"));
        assert!(is_function_helper("pikkuSessionlessFunc"));
        assert!(is_function_helper("PIKKUXFUNC"));
        assert!(is_function_helper("pikkuScenario"));
        assert!(is_function_helper("pikkuWebhookReceive"));
        assert!(is_function_helper("pikkuAddonScenarioStep"));
        assert!(!is_function_helper("funcPikku"));
        assert!(!is_function_helper("pikku"));
    }

    #[test]
    fn generated_and_rpc_patterns() {
        assert!(is_generated_file("/a/b.gen.ts"));
        assert!(is_generated_file("/a/b.gen.mjs"));
        assert!(!is_generated_file("/a/b.gen.tsx"));
        assert!(is_non_rpc_wrapper("pikkuTriggerFunc"));
        assert!(is_non_rpc_wrapper("pikkuChannelDisconnectionFunc"));
        assert!(!is_non_rpc_wrapper("pikkuFunc"));
        assert!(is_channel_connection("pikkuChannelConnectionFunc"));
    }

    #[test]
    fn json_strings_follow_go() {
        let mut s = String::new();
        go_json_string("a\"b\\c\n\u{2028}<&>\u{1}é", &mut s);
        assert_eq!(s, "\"a\\\"b\\\\c\\n\\u2028<&>\\u0001é\"");
    }

    #[test]
    fn scenario_kinds() {
        assert_eq!(scenario_step_kind("pikkuPlatformScenarioStep"), Some("platform"));
        assert!(is_scenario_instrumentation("pikkuScenarioGradeRun@v2"));
    }
}

impl Context<'_> {
    /// The name a computed rpc/workflow argument stands for when the checker
    /// resolves it to one string literal type (a `const NAME = 'x'`).
    pub(super) fn const_string_name(&mut self, arg: P<Node>) -> Option<String> {
        let inner = tsutil::unwrap_non_null_parens(arg);
        if !ast::is_identifier(inner) && !ast::is_property_access_expression(inner) {
            return None;
        }
        let t = self.checker.get_type_at_location(inner);
        if t.flags().intersects(tsrs_checker::TypeFlags::StringLiteral)
            && let Some(tsrs_checker::LiteralValue::String(v)) = t.as_literal_type().value()
        {
            return Some(v.to_string());
        }
        None
    }
}

fn wire_label(w: &str) -> String {
    if w == "wire" { "the wire".to_string() } else { format!("wire.{w}") }
}

/// Answers the checker questions `collect_wire_args` asks for one handler.
struct HandlerResolver<'a, 'b> {
    cx: &'a mut Context<'b>,
    handler: P<Node>,
}

impl tsutil::WireResolver for HandlerResolver<'_, '_> {
    fn decls_of(&mut self, n: P<Node>) -> Vec<P<Node>> {
        let sym = match n.parent() {
            Some(p) if ast::is_shorthand_property_assignment(p) && p.name() == Some(n) => {
                self.cx.checker.get_shorthand_assignment_value_symbol(Some(p))
            }
            _ => self.cx.symbol_at(n),
        };
        match self.cx.resolve_alias(sym) {
            Some(s) => s.declarations().to_vec(),
            None => Vec::new(),
        }
    }

    fn local_fn_of(&mut self, callee: P<Node>) -> Option<Option<P<Node>>> {
        let expr = tsutil::unwrap_non_null_parens(callee);
        if ast::is_arrow_function(expr) || ast::is_function_expression(expr) {
            return Some(Some(expr));
        }
        let target = if ast::is_property_access_expression(expr) { expr.name().unwrap() } else { expr };
        if !ast::is_identifier(target) {
            return None;
        }
        let sym = self.cx.symbol_at(target);
        let sym = self.cx.resolve_alias(sym)?;
        let body = self.handler.body()?;
        let decls = sym.declarations();
        if decls.len() != 1 {
            return None;
        }
        let d = decls[0];
        if file_name_of(d) != file_name_of(self.handler) || d.pos() < body.pos() || d.end() > body.end() {
            return None;
        }
        let as_fn = |n: Option<P<Node>>| {
            let f = tsutil::unwrap_non_null_parens(n?);
            (ast::is_arrow_function(f) || ast::is_function_expression(f)).then_some(Some(f))
        };
        if ast::is_function_declaration(d) || ast::is_method_declaration(d) {
            Some(Some(d))
        } else if ast::is_class_declaration(d) {
            Some(None)
        } else if ast::is_variable_declaration(d) || ast::is_property_assignment(d) {
            as_fn(d.initializer())
        } else {
            None
        }
    }
}

impl Context<'_> {
    /// Whether the callee is declared by the Pikku framework: a package named
    /// `@pikku/*` other than the project being inspected. It goes by where the
    /// callee is declared, not by its type. A callee the checker cannot resolve
    /// is not the framework's, so the call is refused.
    fn is_framework_callee(&mut self, expr: P<Node>) -> bool {
        let target = if ast::is_property_access_expression(expr) { expr.name().unwrap() } else { expr };
        let sym = self.symbol_at(target);
        let Some(sym) = self.resolve_alias(sym) else { return false };
        let decls: Vec<P<Node>> = sym.declarations().to_vec();
        if decls.is_empty() {
            return false;
        }
        let own = super::addon_resolve::nearest_package_dir(&format!("{}/x", self.root_dir));
        decls.iter().all(|d| {
            let file = file_name_of(*d);
            if !super::addon_resolve::find_package_name_for_file(&file).starts_with("@pikku/") {
                return false;
            }
            let dir = super::addon_resolve::nearest_package_dir(&file);
            !dir.is_empty() && dir != own
        })
    }
}

fn read_telemetry(config: P<Node>) -> Option<TelemetryMeta> {
    let p = tsutil::find_property_assignment(config, "telemetry")?;
    let telemetry = tsutil::unwrap_as(tsutil::initializer_of(p));
    if !ast::is_object_literal_expression(telemetry) {
        return None;
    }
    let sp = tsutil::find_property_assignment(telemetry, "spans")?;
    let spans = tsutil::unwrap_as(tsutil::initializer_of(sp));
    if ast::is_string_literal(spans) || ast::is_no_substitution_template_literal(spans) {
        return match spans.text() {
            "off" | "on" | "always" => Some(TelemetryMeta { spans: serde_json::Value::from(spans.text().to_string()) }),
            _ => None,
        };
    }
    if ast::is_object_literal_expression(spans) && spans.properties().len() == 1 {
        let sample = tsutil::get_property_value(spans, "sample").num?;
        if (0.0..=1.0).contains(&sample) {
            let mut value = serde_json::Map::new();
            value.insert("sample".to_string(), super::util_wire_meta::num_value(sample));
            return Some(TelemetryMeta { spans: serde_json::Value::Object(value) });
        }
    }
    None
}

impl Context<'_> {
    /// A function's `audit` config. A value that cannot be read here (a
    /// constant, shorthand, a ternary, a spread) counts as audited: the runtime
    /// resolves the real value, and treating it as off would skip the factory
    /// that records writes.
    fn read_audit(&mut self, obj: P<Node>) -> Option<AuditMeta> {
        let on = || AuditMeta { durability: "best-effort".into() };
        let mut audit = None;
        for p in obj.properties().iter().copied() {
            if ast::is_spread_assignment(p) {
                audit = self.spread_audit(p.expression().unwrap(), audit);
                continue;
            }
            if !p.name().is_some_and(|n| ast::is_identifier(n) && n.text() == "audit") {
                continue;
            }
            if ast::is_shorthand_property_assignment(p) {
                audit = Some(on());
                continue;
            }
            if !ast::is_property_assignment(p) {
                continue;
            }
            let init = tsutil::unwrap_as(tsutil::initializer_of(p));
            if init.kind() == Kind::FalseKeyword || (ast::is_identifier(init) && init.text() == "undefined") {
                audit = None;
                continue;
            }
            let mut config = on();
            if ast::is_object_literal_expression(init) {
                let d = tsutil::get_property_value(init, "durability").as_string();
                if !d.is_empty() {
                    config.durability = d;
                }
            }
            audit = Some(config);
        }
        audit
    }

    /// The `audit` config after spreading `expr` over `before`, read from the
    /// spread value's type: on if any shape of it can switch audit on, off if
    /// every shape sets it to off, otherwise unchanged.
    fn spread_audit(&mut self, expr: P<Node>, before: Option<AuditMeta>) -> Option<AuditMeta> {
        let on = |durability: &str| Some(AuditMeta { durability: durability.into() });
        let spread = self.checker.get_type_at_location(expr);
        if spread.flags().intersects(TypeFlags::Any) {
            return on("best-effort");
        }
        let mut always_set = true;
        let mut durabilities = Vec::new();
        let shapes = if spread.is_union() { spread.types().to_vec() } else { vec![spread] };
        for shape in shapes {
            let Some(prop) = self.checker.get_property_of_type_exported(shape, "audit") else {
                always_set = false;
                continue;
            };
            if prop.flags().intersects(SymbolFlags::Optional) {
                always_set = false;
            }
            let Some(t) = self.checker.get_type_of_symbol_at_location(prop, Some(expr)) else { continue };
            let values = if t.is_union() { t.types().to_vec() } else { vec![t] };
            for value in values {
                let name = self.type_to_string(value);
                if name != "false" && name != "undefined" {
                    durabilities.push(self.audit_durability(value, expr));
                }
            }
        }
        if durabilities.is_empty() {
            return if always_set { None } else { before };
        }
        let kept_best_effort = !always_set && before.is_some_and(|a| a.durability == "best-effort");
        if kept_best_effort || durabilities.contains(&"best-effort") { on("best-effort") } else { on("transactional") }
    }

    fn audit_durability(&mut self, config: P<Type>, expr: P<Node>) -> &'static str {
        let durability = self
            .checker
            .get_property_of_type_exported(config, "durability")
            .and_then(|prop| self.checker.get_type_of_symbol_at_location(prop, Some(expr)));
        match durability {
            Some(t) if self.type_to_string(t) == "\"transactional\"" => "transactional",
            _ => "best-effort",
        }
    }
}
