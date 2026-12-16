//! Port of Go `visit/group_workflow.go`: add/add-workflow.ts.

use tsrs_ast::{self as ast, Kind, Node};
use tsrs_core::P;

use super::workflow_dsl::DslResult;
use super::workflow_dsl_patterns::{extract_virtual_user_from_options, get_source_text, is_workflow_approval_call};
use super::workflow_jsobj::{Js, JsObj, jo, js_number};
use super::{Context, Phase, Registry, Visitor, order};
use crate::diag::codes;
use crate::state::{FileExport, Set};
use crate::tsutil::{self, PropValue, file_name_of};

/// PKU643 for a call to pikkuWorkflowComplexFunc, which no longer exists: a
/// workflow runs only from its compiled graph.
fn removed_complex_workflow_message(callee: &str) -> String {
    format!(
        "'{callee}' has been removed: a workflow runs only from its compiled graph, so its body can no longer run as arbitrary code. \
         Write it with pikkuWorkflowFunc and the step DSL, moving each inline workflow.do closure into a pikku function that the step calls by name, \
         or declare it with pikkuWorkflowGraph. See docs/MIGRATION.md (pikkuWorkflowComplexFunc removed)."
    )
}

/// Declares a workflow that runs a harness: its graph is one wireCall to
/// `runHarness`, a wire method the harness package's run extension provides. It
/// has no body, so nothing else compiles.
pub const HARNESS_WORKFLOW_WRAPPER: &str = "pikkuHarnessWorkflowFunc";

pub fn register(r: &mut Registry) {
    r.register(Visitor {
        name: "addWorkflow",
        phase: Phase::Setup,
        order: order::ADD_WORKFLOW,
        visit: |c, n| c.add_workflow(n),
    });
}

/// extract-node-value.ts isStringLike.
fn is_string_like(mut n: P<Node>) -> bool {
    while tsutil::is_as_expression(n) || n.kind() == Kind::TypeAssertionExpression {
        n = n.expression().unwrap();
    }
    ast::is_string_literal(n) || ast::is_no_substitution_template_literal(n) || ast::is_template_expression(n)
}

fn contains_expect_eventually_call(n: P<Node>) -> bool {
    if ast::is_call_expression(n) {
        let callee = n.expression().unwrap();
        if ast::is_property_access_expression(callee) && callee.name().unwrap().text() == "expectEventually" {
            return true;
        }
    }
    let mut found = false;
    n.for_each_child(&mut |c| {
        if !found && !ast::is_function_declaration(c) {
            found = contains_expect_eventually_call(c);
        }
        false
    });
    found
}

/// The nested step lists of a branch, switch, fanout or parallel step, in the
/// order the TS walkers visit them.
/// Each wire method the steps call, once.
fn collect_wire_methods(steps: &[&JsObj], methods: &mut std::collections::BTreeSet<String>) {
    for st in steps {
        if let Js::Obj(wc) = st.get("wireCall") {
            if let Some(m) = wc.str("method") {
                methods.insert(m.to_string());
            }
        }
        for l in child_step_lists(st) {
            collect_wire_methods(&l, methods);
        }
    }
}

fn child_step_lists(step: &JsObj) -> Vec<Vec<&JsObj>> {
    let mut out = vec![];
    match step.str("type").unwrap_or("") {
        "branch" => {
            for b in step.steps("branches") {
                out.push(b.steps("steps"));
            }
            out.push(step.steps("elseSteps"));
        }
        "switch" => {
            for c in step.steps("cases") {
                out.push(c.steps("steps"));
            }
            out.push(step.steps("defaultSteps"));
        }
        "try" => {
            out.push(step.steps("trySteps"));
            out.push(step.steps("catchSteps"));
        }
        "fanout" => out.push(step.steps("body")),
        "parallel" => out.push(step.steps("children")),
        _ => {}
    }
    out
}

fn collect_invoked_rpcs(steps: &[&JsObj], rpcs: &mut Set) {
    for st in steps {
        let t = st.str("type").unwrap_or("");
        if t == "rpc" {
            if let Some(n) = st.str("rpcName").filter(|n| !n.is_empty()) {
                rpcs.add(n);
            }
            continue;
        }
        if t == "waitFor" {
            if let Some(n) = st.str("checkRpc").filter(|n| !n.is_empty()) {
                rpcs.add(n);
            }
            continue;
        }
        if t == "expectError" {
            if let Some(n) = st.str("rpcName").filter(|n| !n.is_empty()) {
                rpcs.add(n);
            }
            continue;
        }
        if t == "scenarioStep" {
            if let Some(n) = st.str("stepFunc").filter(|n| !n.is_empty()) {
                rpcs.add(n);
            }
            continue;
        }
        for l in child_step_lists(st) {
            collect_invoked_rpcs(&l, rpcs);
        }
    }
}

/// getPropertyValue's result as a JS value: null for none.
/// The numeric settings of a workflow's `queue: { batchSize: 2 }` option, in
/// source order. `None` when there is none, or it holds no number.
fn workflow_queue_config(config: P<Node>) -> Option<Js> {
    let prop = tsutil::find_property_assignment(config, "queue")?;
    let obj = tsutil::unwrap_as(tsutil::initializer_of(prop));
    if !ast::is_object_literal_expression(obj) {
        return None;
    }
    let mut out = JsObj::new();
    for p in obj.properties().iter().copied() {
        if !ast::is_property_assignment(p) {
            continue;
        }
        let Some(name) = p.name().filter(|n| ast::is_identifier(*n)) else { continue };
        if let Some(n) = tsutil::get_property_value(obj, &name.text()).num {
            out.set(&name.text(), n);
        }
    }
    if out.is_empty() { None } else { Some(Js::from(out)) }
}

pub(super) fn prop_value_to_js(v: &PropValue) -> Js {
    if !v.present {
        return Js::Null;
    }
    if let Some(b) = v.bool {
        return Js::Bool(b);
    }
    if let Some(n) = v.num {
        return Js::Num(n);
    }
    if let Some(s) = &v.strs {
        return Js::from(s.clone());
    }
    if let Some(s) = &v.str {
        return Js::from(s.as_str());
    }
    Js::Null
}

impl Context<'_> {
    fn extract_step_name(&mut self, n: P<Node>) -> String {
        self.extract_string_literal(n).unwrap_or_else(|| get_source_text(n))
    }

    /// The basic AST walk used when a workflow is not (or not only) a DSL
    /// workflow.
    fn get_workflow_invocations(&mut self, n: P<Node>, steps: &mut Vec<JsObj>) {
        if ast::is_property_access_expression(n) {
            let name = n.name().unwrap().text();
            let parent = n.parent();
            if matches!(name, "do" | "sleep" | "cancel" | "expectEventually") {
                if let Some(parent) = parent.filter(|p| ast::is_call_expression(*p) && p.expression() == Some(n)) {
                    let args = parent.arguments();
                    if name == "do" && args.len() >= 2 {
                        let options_arg = if args.len() >= 4 { Some(args[args.len() - 1]) } else { None };
                        let mut step_name = self.extract_step_name(args[0]);
                        if is_string_like(args[1]) {
                            if let Some(rpc_name) = self.extract_string_literal(args[1]) {
                                steps.push(jo!(
                                    "type" => "rpc",
                                    "stepName" => step_name,
                                    "rpcName" => rpc_name.as_str(),
                                    "virtualUser" => extract_virtual_user_from_options(options_arg),
                                ));
                                self.state.rpc.invoked_functions.add(rpc_name);
                            }
                        }
                    } else if name == "expectEventually" && args.len() >= 4 {
                        let step_name = self.extract_step_name(args[0]);
                        if is_string_like(args[1]) {
                            if let Some(rpc_name) = self.extract_string_literal(args[1]) {
                                let opt = if args.len() >= 5 { Some(args[4]) } else { None };
                                steps.push(jo!(
                                    "type" => "rpc",
                                    "stepName" => step_name,
                                    "rpcName" => rpc_name.as_str(),
                                    "expectEventually" => true,
                                    "virtualUser" => extract_virtual_user_from_options(opt),
                                ));
                                self.state.rpc.invoked_functions.add(rpc_name);
                            }
                        }
                    } else if name == "sleep" && args.len() >= 2 {
                        let mut step_name = self.extract_step_name(args[0]);
                        if step_name.is_empty() {
                            step_name = "<dynamic>".to_string();
                        }
                        let mut duration = Js::from("<dynamic>");
                        if ast::is_numeric_literal(args[1]) {
                            let v = js_number(args[1].text());
                            if v != 0.0 {
                                duration = Js::Num(v);
                            }
                        } else if let Some(v) = self.extract_string_literal(args[1]).filter(|v| !v.is_empty()) {
                            duration = Js::Str(v);
                        }
                        steps.push(jo!("type" => "sleep", "stepName" => step_name, "duration" => duration));
                    } else if name == "cancel" {
                        steps.push(jo!("type" => "cancel"));
                    }
                }
            }
        }
        n.for_each_child(&mut |c| {
            if !ast::is_function_declaration(c) {
                self.get_workflow_invocations(c, steps);
            }
            false
        });
    }

    /// The one step of a harness workflow: `runHarness(name, data)`, whose
    /// result is the run's output. The harness is named by a string or by the
    /// pikkuHarness constant it was declared with.
    fn harness_run_step(&mut self, config: P<Node>, workflow_name: &str) -> Option<JsObj> {
        let mut name = String::new();
        if ast::is_object_literal_expression(config) {
            if let Some(p) = tsutil::find_property_assignment(config, "harness") {
                let prop = tsutil::unwrap_as(p.initializer().unwrap());
                if ast::is_string_literal(prop) {
                    name = prop.text().to_string();
                } else if ast::is_identifier(prop) {
                    if let Some(decl) = self.pikku_call_declaration(prop, &["pikkuHarness"]) {
                        name = super::group_agent::string_property_of_first_arg(decl, "name").unwrap_or_default();
                    }
                }
            }
        }
        if name.is_empty() {
            self.log.critical(
                codes::INVALID_VALUE,
                format!(
                    "Harness workflow '{workflow_name}' does not say which harness it runs. Set `harness` to the pikkuHarness constant it runs, or to the harness's name as a string."
                ),
            );
            return None;
        }
        let wire_call = jo!("method" => "runHarness", "args" => Js::Arr(vec![Js::from(name.as_str()), Js::Arr(vec![Js::from("data")])]), "options" => Js::Undef);
        Some(jo!("type" => "harnessRun", "stepName" => "Run the harness", "returns" => true, "wireCall" => wire_call))
    }

    pub fn add_workflow(&mut self, node: P<Node>) {
        if !ast::is_call_expression(node) || !node.expression().is_some_and(ast::is_identifier) {
            return;
        }
        let callee = node.expression().unwrap().text();
        let wrapper = match callee {
            "pikkuWorkflowFunc" => "dsl",
            "pikkuWorkflowComplexFunc" => {
                self.log.critical(codes::COMPLEX_WORKFLOW_NOT_ALLOWED, removed_complex_workflow_message(callee));
                return;
            }
            "pikkuScenario" => "scenario",
            HARNESS_WORKFLOW_WRAPPER => "harness",
            _ => return,
        };
        let args = node.arguments();
        let Some(&first_arg) = args.first() else { return };

        let fn_name = self.extract_function_name(node);
        let mut workflow_name = fn_name.exported_name.clone();
        if workflow_name.is_empty() {
            workflow_name = fn_name.name.clone();
        }
        if workflow_name.is_empty() {
            self.log.critical(
                codes::MISSING_NAME,
                format!(
                    "Could not determine workflow name from export at {}. Assign the `{callee}(...)` call to an exported const; that name is how it is registered.",
                    self.node_position(node)
                ),
            );
            return;
        }

        let (func_node, resolved_func, _) = self.extract_function_node(first_arg);

        let (mut tags, mut errors_list, mut title, mut summary, mut description, mut expose, mut auth, mut skip, mut queue) =
            (Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef);
        if ast::is_object_literal_expression(first_arg) {
            let m = self.get_common_wire_meta_data(first_arg);
            if m.disabled {
                return;
            }
            if m.has_tags {
                tags = Js::from(m.tags.clone());
            }
            if m.has_errors {
                errors_list = Js::from(m.errors.clone());
            }
            title = Js::from(m.title.clone());
            summary = Js::from(m.summary.clone());
            description = Js::from(m.description.clone());
            expose = prop_value_to_js(&tsutil::get_property_value(first_arg, "expose"));
            auth = prop_value_to_js(&tsutil::get_property_value(first_arg, "auth"));
            let s = prop_value_to_js(&tsutil::get_property_value(first_arg, "skip"));
            if s != Js::Null {
                skip = s;
            }
            if let Some(q) = workflow_queue_config(first_arg) {
                queue = q;
            }
        }

        let is_harness = wrapper == "harness";
        if !is_harness && ast::is_object_literal_expression(first_arg) && func_node == first_arg {
            self.log.critical(codes::MISSING_FUNC, format!("No valid 'func' property for workflow '{workflow_name}'."));
            return;
        }
        let resolved_func = match (resolved_func, is_harness) {
            (Some(f), _) => Some(f),
            (None, true) => None,
            (None, false) => {
                self.log.critical(codes::MISSING_FUNC, format!("Could not resolve workflow function for '{workflow_name}'."));
                return;
            }
        };
        if let Some(resolved_func) = resolved_func.filter(|_| wrapper != "scenario" && !is_harness) {
            if contains_expect_eventually_call(resolved_func) {
                self.log.critical(
                    codes::EXPECT_EVENTUALLY_SCENARIO_ONLY,
                    format!(
                        "Workflow '{workflow_name}' calls workflow.expectEventually(), which is only available in scenarios (pikkuScenario). Move it into a scenario, or drive the assertion outside the workflow."
                    ),
                );
                return;
            }
        }

        if !fn_name.exported_name.is_empty() {
            self.state.workflows.files.set(
                fn_name.pikku_func_id.clone(),
                FileExport { path: file_name_of(node).to_string(), exported_name: fn_name.exported_name.clone() },
            );
        }

        let mut steps: Vec<JsObj> = vec![];
        let (mut context, mut asserts) = (Js::Undef, Js::Undef);

        if is_harness {
            let Some(step) = self.harness_run_step(first_arg, &workflow_name) else { return };
            steps.push(step);
        } else {
            let resolved_func = resolved_func.expect("a workflow other than a harness one has a function");
            if wrapper != "scenario" {
                self.check_approvals_declare_approvers(resolved_func, &workflow_name);
            }

            let result: DslResult = self.extract_dsl_workflow(node, wrapper == "scenario");
            // A DSL workflow that failed to extract is already refused (PKU641) for
            // the same reason; a scenario that failed is refused below.
            if wrapper != "dsl" || result.ok {
                self.check_step_rpc_names(resolved_func, &workflow_name);
            }
            let mut reason = if result.reason.is_empty() { "Unknown error".to_string() } else { result.reason.clone() };
            if wrapper == "scenario" {
                reason = super::workflow_dsl_spec::scenario_reason(&reason);
            }
            if result.ok {
                steps = result.steps;
                context = result.context;
                asserts = result.asserts;
                let refs: Vec<&JsObj> = steps.iter().collect();
                let mut rpcs = Set::new();
                collect_invoked_rpcs(&refs, &mut rpcs);
                for r in rpcs.values() {
                    self.state.rpc.invoked_functions.add(r);
                }
            } else {
                match wrapper {
                    "dsl" => {
                        self.get_workflow_invocations(resolved_func, &mut steps);
                        self.log.critical(
                            codes::INVALID_DSL_WORKFLOW,
                            format!("Workflow '{workflow_name}' does not conform to DSL workflow rules:\n{reason}"),
                        );
                        return;
                    }
                    "scenario" => {
                        self.log.critical(
                            codes::SCENARIO_NOT_EXTRACTABLE,
                            format!(
                                "Scenario '{workflow_name}' could not be compiled to a graph, so it cannot run:\n{reason}"
                            ),
                        );
                        return;
                    }
                    _ => unreachable!("a workflow wrapper is dsl or scenario"),
                }
            }

            if wrapper != "dsl" {
                if !steps.is_empty() {
                    let mut sink = vec![];
                    self.get_workflow_invocations(resolved_func, &mut sink);
                } else {
                    self.get_workflow_invocations(resolved_func, &mut steps);
                }
            }
        }

        let mut virtual_users: Vec<String> = vec![];
        for st in &steps {
            if let Some(v) = st.str("virtualUser") {
                if !virtual_users.iter().any(|u| u == v) {
                    virtual_users.push(v.to_string());
                }
            }
        }

        let mut wire_methods = std::collections::BTreeSet::new();
        if wrapper == "scenario" || is_harness {
            let refs: Vec<&JsObj> = steps.iter().collect();
            collect_wire_methods(&refs, &mut wire_methods);
        }
        let wire_methods: Js = if wire_methods.is_empty() { Js::Undef } else { Js::from(wire_methods.into_iter().collect::<Vec<String>>()) };

        let meta = jo!(
            "pikkuFuncId" => fn_name.pikku_func_id.as_str(),
            "name" => workflow_name.as_str(),
            "steps" => steps,
            "context" => context,
            "title" => title,
            "summary" => summary,
            "description" => description,
            "errors" => errors_list,
            "tags" => tags,
            "expose" => expose,
            "auth" => auth,
            "skip" => skip,
            "queue" => queue,
            "scenario" => if wrapper == "scenario" { Js::Bool(true) } else { Js::Undef },
            "asserts" => asserts,
            "virtualUsers" => if virtual_users.is_empty() { Js::Undef } else { Js::from(virtual_users) },
            "wireMethods" => wire_methods,
        );
        self.state.workflows.meta.set(workflow_name, meta.raw());
    }

    /// Refuses a `workflow.approval()` that does not say who answers it. Walked
    /// over the source rather than the extracted steps, so a body the
    /// DSL cannot model is held to the same rule. A spread or a variable as the
    /// options cannot be read, and is refused rather than assumed.
    fn check_approvals_declare_approvers(&mut self, func: P<Node>, workflow_name: &str) {
        let mut missing = 0usize;
        count_undeclared_approvals(func, &mut missing);
        for _ in 0..missing {
            self.log.critical(
                codes::WORKFLOW_APPROVAL_MISSING_APPROVERS,
                format!(
                    "Workflow '{workflow_name}' has a workflow.approval() with no 'approvers', so nothing says who may answer it. Add approvers: 'owner', 'not-initiator', or 'any' (any signed-in user) to its options."
                ),
            );
        }
    }
}

/// Counts approvals without approvers under `n`, skipping a nested function
/// with its own `workflow` parameter (it shadows the wire).
fn count_undeclared_approvals(n: P<Node>, missing: &mut usize) {
    n.for_each_child(&mut |child| {
        if tsutil::is_function_like(child) && shadows_workflow_wire(child) {
            return false;
        }
        if ast::is_call_expression(child) && is_workflow_approval_call(child) && !approval_declares_approvers(child) {
            *missing += 1;
        }
        count_undeclared_approvals(child, missing);
        false
    });
}

fn shadows_workflow_wire(f: P<Node>) -> bool {
    f.parameters().iter().any(|p| p.name().is_some_and(|n| ast::is_identifier(n) && n.text() == "workflow"))
}

/// True only for an effective policy: `approvers` present, not literally
/// undefined or null, and not overridden by a later spread.
fn approval_declares_approvers(call: P<Node>) -> bool {
    let args = call.arguments();
    if args.len() < 2 || !ast::is_object_literal_expression(args[1]) {
        return false;
    }
    let mut declared = false;
    for p in args[1].properties() {
        if ast::is_spread_assignment(*p) {
            declared = false;
            continue;
        }
        let named = (ast::is_property_assignment(*p) || ast::is_shorthand_property_assignment(*p))
            && p.name().is_some_and(|name| (ast::is_identifier(name) || ast::is_string_literal(name)) && name.text() == "approvers");
        if !named {
            continue;
        }
        declared = true;
        if ast::is_property_assignment(*p) {
            let init = p.initializer().unwrap();
            if init.kind() == Kind::NullKeyword || (ast::is_identifier(init) && init.text() == "undefined") {
                declared = false;
            }
        }
    }
    declared
}

impl Context<'_> {
    /// Refuses a workflow.do / workflow.expectEventually step whose rpc name is
    /// not a string literal or a const of one: the step would be absent from
    /// the workflow graph, so it could not be replayed, migrated or found by
    /// `pikku graph`.
    fn check_step_rpc_names(&mut self, f: P<Node>, workflow_name: &str) {
        let mut calls: Vec<(P<Node>, P<Node>)> = vec![];
        tsutil::walk_self(f, &mut |n| {
            if !ast::is_call_expression(n) || !ast::is_property_access_expression(n.expression().unwrap()) {
                return;
            }
            let pa = n.expression().unwrap();
            let method = pa.name().unwrap().text();
            let args = n.arguments();
            if (method != "do" || args.len() < 2) && (method != "expectEventually" || args.len() < 4) {
                return;
            }
            let recv = tsutil::unwrap_non_null_parens(pa.expression().unwrap());
            let is_workflow = (ast::is_identifier(recv) && recv.text() == "workflow")
                || (ast::is_property_access_expression(recv) && recv.name().unwrap().text() == "workflow");
            if is_workflow {
                calls.push((n, args[1]));
            }
        });
        for (call, arg) in calls {
            let mut inner = arg;
            while tsutil::is_as_expression(inner) || inner.kind() == Kind::TypeAssertionExpression {
                inner = inner.expression().unwrap();
            }
            if ast::is_arrow_function(inner) || ast::is_function_expression(inner) || ast::is_function_declaration(inner) {
                continue;
            }
            if ast::is_identifier(inner) || ast::is_property_access_expression(inner) {
                let t = self.checker.get_type_at_location(inner);
                if !self.checker.get_signatures_of_type_exported(t, tsrs_checker::SignatureKind::Call).is_empty() {
                    continue; // a step function passed by reference
                }
            }
            if let Some(v) = self.extract_string_literal(inner)
                && !v.contains("${")
            {
                continue;
            }
            if self.const_string_name(inner).is_some_and(|v| !v.is_empty()) {
                continue;
            }
            self.log.critical(codes::WORKFLOW_STEP_NAME_NOT_LITERAL, format!(
                "• Workflow '{workflow_name}' calls {}({}) with an rpc name the inspector cannot read. The step would be missing from the workflow graph, so it cannot be replayed, migrated or found by `pikku graph`. Use a string literal or a const of one.",
                tsutil::node_text(call.expression().unwrap()), tsutil::node_text(arg)
            ));
        }
    }
}
