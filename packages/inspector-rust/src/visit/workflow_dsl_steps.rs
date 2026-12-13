//! The single-step extractors of Go `visit/workflow_dsl.go`: rpc, waitFor,
//! scenario and inline steps, sleep, suspend, milestone, approval, try and fail.

use tsrs_ast::{self as ast, Kind, Node};
use tsrs_core::P;

use super::workflow_dsl::{Dsl, extract_number_literal};
use super::workflow_dsl_patterns::*;
use super::workflow_dsl_scenario::{positional, wire_call};
use super::workflow_dsl_exact::{computed_key_message, member_key};
use super::workflow_dsl_spec::strip;
use super::workflow_jsobj::{Js, JsObj, jo, utf16_prefix};
use crate::tsutil::{self, node_text};

const APPROVAL_OPTION_KEYS: [&str; 4] = ["schema", "approvers", "expiry", "approverScope"];

impl Dsl<'_, '_> {
    /// `outputVar` is a string or undefined.
    pub(super) fn extract_rpc_step(&mut self, call: P<Node>, output_var: Js) -> Option<JsObj> {
        self.consumed.insert(call);
        let args = call.arguments();
        if args.len() < 2 {
            return None;
        }
        let r = (|| -> Result<Option<JsObj>, &'static str> {
            let step_name = self.string_literal(args[0])?;
            self.claim_step_name(call, &step_name);
            let rpc_name = match self.exact_string(args[1]) {
                Some(v) => v,
                None => {
                    self.string_literal(args[1])?;
                    if self.strict {
                        return Ok(None);
                    }
                    self.string_literal(args[1])?
                }
            };
            let (mut inputs, mut input_expr) = (Js::Undef, Js::Undef);
            if args.len() >= 3 {
                inputs = self.extract_input_sources(args[2]);
                input_expr = self.expr_tree(args[2]);
            }
            let expect_eventually = is_workflow_expect_eventually_call(call);
            let options_index = if expect_eventually { 4 } else { 3 };
            let options_arg = args.get(options_index).copied();
            let options = match options_arg {
                Some(o) if ast::is_object_literal_expression(o) => self.extract_step_options(o),
                Some(o) if self.strict && !self.scenario => {
                    self.add_error(format!(
                        "The step options '{}' of step '{step_name}' are not an object literal, so the graph would run the step without them. Write them inline, as in {{ retries: 3, retryDelay: '1s' }}.",
                        utf16_prefix(node_text(o), 60)
                    ));
                    Js::Undef
                }
                _ => Js::Undef,
            };
            let mut predicate_expr = Js::Undef;
            let mut options_arg = options_arg;
            let mut options_node = None;
            if self.scenario {
                options_node = self.scenario_options(call, wire_method(call));
                options_arg = options_node;
                if expect_eventually && args.len() > 3 {
                    predicate_expr = self.lambda_tree(args[3]);
                }
            }
            let name_expr = self.expr_tree(args[0]);
            let vu = self.virtual_user_option(options_arg);
            let mut step = jo!(
                "type" => "rpc",
                "stepName" => step_name,
                "stepNameExpr" => name_expr.clone(),
                "rpcName" => rpc_name.clone(),
                "outputVar" => output_var,
                "inputs" => inputs,
                "inputExpr" => input_expr.clone(),
                "options" => options,
                "virtualUser" => vu.clone(),
                "expectEventually" => if expect_eventually { Js::Bool(true) } else { Js::Undef },
            );
            if self.scenario {
                let method = wire_method(call);
                let mut wire_args = vec![name_expr, Js::from(rpc_name.as_str())];
                if args.len() >= 3 {
                    wire_args.push(positional(input_expr.clone()));
                }
                if expect_eventually {
                    wire_args = vec![wire_args[0].clone(), wire_args[1].clone(), positional(input_expr), predicate_expr];
                }
                let tree = self.scenario_options_tree(options_node, &vu);
                step.set("wireCall", wire_call(method, wire_args, tree));
            }
            Ok(Some(step))
        })();
        match r {
            Ok(Some(o)) => Some(o),
            Ok(None) => {
                let step_name = self.string_literal(args[0]).unwrap_or_default();
                self.add_error(format!(
                    "The function name '{}' of step '{step_name}' is not a string literal, so the graph would call the function named by its text rather than by its value. Name the function as a literal (workflow.do('{step_name}', 'myFunction', ...)), and branch with if/switch to call a different one.",
                    utf16_prefix(node_text(args[1]), 60)
                ));
                None
            }
            Err(e) => {
                self.add_error(format!("Failed to extract RPC step: {e}"));
                None
            }
        }
    }

    /// Reads a workflow.waitFor call. A malformed call is reported by
    /// validate_dsl_spec, so it yields no step and no error of its own.
    pub(super) fn extract_wait_for_step(&mut self, call: P<Node>, output_var: Js) -> Option<JsObj> {
        self.consumed.insert(call);
        let args = call.arguments();
        if args.len() != 2 || !ast::is_object_literal_expression(args[1]) {
            return None;
        }
        let step_name = match self.string_literal(args[0]) {
            Ok(v) => v,
            Err(e) => {
                self.add_error(format!("Failed to extract waitFor step: {e}"));
                return None;
            }
        };
        self.claim_step_name(call, &step_name);
        self.consumed.insert(args[1]);
        let mut check_rpc = String::new();
        let (mut input_expr, mut until_expr, mut every_expr, mut timeout_expr) = (Js::Undef, Js::Undef, Js::Undef, Js::Undef);
        let mut seen: Vec<String> = vec![];
        for p in args[1].properties() {
            let p = *p;
            let name = p.name();
            if !ast::is_property_assignment(p) || !name.is_some_and(|n| ast::is_identifier(n) || ast::is_string_literal(n)) {
                return None;
            }
            let key = name.unwrap().text();
            let init = p.initializer().unwrap();
            seen.push(key.to_string());
            match key {
                "check" => check_rpc = self.string_literal(init).ok()?,
                "input" => input_expr = self.expr_tree(init),
                "until" => {
                    if !ast::is_arrow_function(strip(init)) {
                        return None;
                    }
                    until_expr = self.lambda_tree(init);
                }
                "every" => every_expr = self.expr_tree(init),
                "timeout" => timeout_expr = self.expr_tree(init),
                _ => return None,
            }
        }
        for k in ["check", "until", "every", "timeout"] {
            if !seen.iter().any(|s| s == k) {
                return None;
            }
        }
        Some(jo!(
            "type" => "waitFor",
            "stepName" => step_name,
            "stepNameExpr" => self.expr_tree(args[0]),
            "checkRpc" => check_rpc,
            "inputExpr" => input_expr,
            "untilExpr" => until_expr,
            "everyExpr" => every_expr,
            "timeoutExpr" => timeout_expr,
            "outputVar" => output_var,
        ))
    }

    pub(super) fn extract_scenario_step(&mut self, call: P<Node>, output_var: Js) -> Option<JsObj> {
        self.consumed.insert(call);
        let phase = scenario_step_phase(call);
        if phase.is_empty() {
            return None;
        }
        let args = call.arguments();
        if args.len() < 2 {
            return None;
        }
        let step_name = match self.string_literal(args[0]) {
            Ok(v) => v,
            Err(e) => {
                self.add_error(format!("Failed to extract scenario step: {e}"));
                return None;
            }
        };
        self.claim_step_name(call, &step_name);
        let step_func = match self.exact_string(args[1]) {
            Some(v) => v,
            None => match self.string_literal(args[1]) {
                Ok(v) if self.strict => {
                    let _ = v;
                    self.add_error(format!(
                        "The step function name '{}' of step '{step_name}' is not a string literal, so the graph would call the step function named by its text rather than by its value. Name it as a literal, and branch with if/switch to call a different one.",
                        utf16_prefix(node_text(args[1]), 60)
                    ));
                    return None;
                }
                Ok(v) => v,
                Err(_) => DYNAMIC_SCENARIO_STEP_TARGET.to_string(),
            },
        };
        let (mut inputs, mut input_expr) = (Js::Undef, Js::Undef);
        if args.len() >= 3 {
            inputs = self.extract_input_sources(args[2]);
            input_expr = self.expr_tree(args[2]);
        }
        let options_arg = args.get(3).copied();
        let options = match options_arg {
            Some(o) if ast::is_object_literal_expression(o) => self.extract_step_options(o),
            _ => Js::Undef,
        };
        let mut options_arg = options_arg;
        let mut options_node = None;
        if self.scenario {
            options_node = self.scenario_options(call, phase);
            options_arg = options_node;
        }
        let name_expr = self.expr_tree(args[0]);
        let vu = self.virtual_user_option(options_arg);
        let mut step = jo!(
            "type" => "scenarioStep",
            "stepName" => step_name,
            "stepNameExpr" => name_expr.clone(),
            "stepFunc" => step_func.clone(),
            "phase" => phase,
            "outputVar" => output_var,
            "inputs" => inputs,
            "inputExpr" => input_expr.clone(),
            "options" => options,
            "virtualUser" => vu.clone(),
        );
        if self.scenario {
            let mut wire_args = vec![name_expr, Js::from(step_func.as_str())];
            if args.len() >= 3 {
                wire_args.push(positional(input_expr));
            }
            let tree = self.scenario_options_tree(options_node, &vu);
            step.set("wireCall", wire_call(phase, wire_args, tree));
        }
        Some(step)
    }

    /// Reads the options of a step. A workflow's graph holds them as fixed
    /// values, so in a workflow body each one must be fixed when it compiles; a
    /// scenario's wire call carries its options as an expression (Go
    /// `extractStepOptions`).
    fn extract_step_options(&mut self, obj: P<Node>) -> Js {
        self.consumed.insert(obj);
        let mut options = JsObj::new();
        let checked = self.strict && !self.scenario;
        let refuse = |d: &mut Self, p: P<Node>, why: &str| {
            if checked {
                d.add_error(format!("The step option '{}' {why}", utf16_prefix(node_text(p), 60)));
            }
        };
        for p in obj.properties() {
            let p = *p;
            let member = ast::is_property_assignment(p) || ast::is_shorthand_property_assignment(p);
            if member && p.name().is_some_and(ast::is_computed_property_name) {
                if checked {
                    self.add_error(computed_key_message("step option", p, "{ retries: 3 }"));
                }
                continue;
            }
            if !member {
                refuse(self, p, "is not a 'key: value' member, so the graph would run the step without it. Write each option as key: literal, as in { retries: 3 }.");
                continue;
            }
            let key = member_key(p.name()).unwrap_or_default();
            let init = if ast::is_property_assignment(p) { p.initializer().unwrap() } else { p.name().unwrap() };
            match key.as_str() {
                "retries" => {
                    let v = self.exact_number(init);
                    if v.is_some_and(|v| v < 0.0) {
                        refuse(self, p, "is negative. Retries are a count: write zero or more, as in retries: 3.");
                    } else if let Some(v) = v {
                        options.set("retries", v);
                    } else {
                        refuse(self, p, "is not a number literal, so the graph would run the step without it. Write the count as a literal, as in retries: 3.");
                    }
                }
                "retryDelay" => {
                    let n = if self.exact_string(init).is_some() { None } else { self.exact_number(init) };
                    if let Some(v) = self.exact_string(init) {
                        options.set("retryDelay", v);
                    } else if n.is_some_and(|v| v < 0.0) {
                        refuse(self, p, "is negative. Write a delay of zero or more, as in retryDelay: '5s'.");
                    } else if let Some(v) = n {
                        options.set("retryDelay", v);
                    } else {
                        refuse(self, p, "is not a string or number literal, so the graph would run the step without it. Write the delay as a literal, as in retryDelay: '5s'.");
                    }
                }
                "compensate" => {
                    if strip(init).kind() == Kind::FalseKeyword {
                        self.consumed.insert(strip(init));
                        options.set("compensate", false);
                    } else {
                        self.add_error("compensate on a call site can only be `false`: a step's compensation is declared on the function itself.");
                    }
                }
                "description" => {
                    if let Some(v) = self.exact_string(init) {
                        options.set("description", v);
                    } else if let (Ok(v), false) = (self.string_literal(init), checked) {
                        options.set("description", v);
                    } else {
                        refuse(self, p, "is not a string literal, so the graph would hold its text rather than its value. Write the description as a literal.");
                    }
                }
                "virtualUser" => {}
                _ => refuse(self, p, "is not a step option, so the graph would run the step without it. The options are retries, retryDelay, description and compensate."),
            }
        }
        if options.defined_len() == 0 { Js::Undef } else { Js::Obj(options) }
    }

    pub(super) fn extract_sleep_step(&mut self, call: P<Node>) -> Option<JsObj> {
        self.consumed.insert(call);
        let args = call.arguments();
        if args.len() < 2 {
            return None;
        }
        let step_name = match self.string_literal(args[0]) {
            Ok(v) => v,
            Err(e) => {
                self.add_error(format!("Failed to extract sleep step: {e}"));
                return None;
            }
        };
        self.claim_step_name(call, &step_name);
        let duration = if let Some(v) = extract_number_literal(args[1]) {
            self.consumed.insert(args[1]);
            Js::Num(v)
        } else if let Some(v) = self.exact_string(args[1]) {
            Js::Str(v)
        } else {
            return Some(jo!(
                "type" => "sleep",
                "stepName" => step_name,
                "duration" => "",
                "expression" => node_text(args[1]),
                "durationExpr" => self.expr_tree(args[1]),
                "stepNameExpr" => self.expr_tree(args[0])
            ));
        };
        Some(jo!("type" => "sleep", "stepName" => step_name, "duration" => duration, "stepNameExpr" => self.expr_tree(args[0])))
    }

    pub(super) fn extract_suspend_step(&mut self, call: P<Node>) -> Option<JsObj> {
        self.consumed.insert(call);
        let args = call.arguments();
        if args.is_empty() {
            return None;
        }
        match self.string_literal(args[0]) {
            Ok(reason) => Some(jo!("type" => "suspend", "reason" => reason, "stepNameExpr" => self.expr_tree(args[0]))),
            Err(e) => {
                self.add_error(format!("Failed to extract suspend step: {e}"));
                None
            }
        }
    }

    pub(super) fn extract_milestone_step(&mut self, call: P<Node>) -> Option<JsObj> {
        self.consumed.insert(call);
        let args = call.arguments();
        if args.is_empty() {
            return None;
        }
        match self.string_literal(args[0]) {
            Ok(name) => Some(jo!("type" => "milestone", "name" => name, "stepNameExpr" => self.expr_tree(args[0]))),
            Err(e) => {
                self.add_error(format!("Failed to extract milestone step: {e}"));
                None
            }
        }
    }

    /// The approval policy is read from the literal options. `schema` must be
    /// an exported module-level const, which the compiled workflow refers to by
    /// `schemaKey` and generated code imports as `schemaImport`.
    pub(super) fn extract_approval_step(&mut self, call: P<Node>, output_var: &str) -> Option<JsObj> {
        self.consumed.insert(call);
        let args = call.arguments();
        if args.is_empty() {
            return None;
        }
        let reason = match self.string_literal(args[0]) {
            Ok(v) => v,
            Err(e) => {
                self.add_error(format!("Failed to extract approval step: {e}"));
                return None;
            }
        };
        let mut step = jo!("type" => "approval", "reason" => reason.clone());
        let (mut expiry_expr, mut approvers_expr) = (Js::Undef, Js::Undef);
        let mut approver_scope_expr: Option<Js> = None;
        let mut has_schema = false;
        if !output_var.is_empty() {
            step.set("outputVar", output_var);
        }
        if args.len() > 1 && ast::is_object_literal_expression(args[1]) {
            self.consumed.insert(args[1]);
            for p in args[1].properties() {
                let p = *p;
                if ast::is_shorthand_property_assignment(p) && p.name().unwrap().text() == "schema" {
                    has_schema = true;
                    self.approval_schema(&mut step, p.name().unwrap());
                    continue;
                }
                if !ast::is_property_assignment(p) && !ast::is_shorthand_property_assignment(p) {
                    if self.strict {
                        self.add_error(format!(
                            "The approval option '{}' is not a 'key: value' or shorthand member, so the graph would ask for the approval without it. Write each option as key: value.",
                            utf16_prefix(node_text(p), 60)
                        ));
                    }
                    continue;
                }
                let name_node = p.name().unwrap();
                if ast::is_computed_property_name(name_node) {
                    if self.strict {
                        self.add_error(computed_key_message("approval option", p, "{ expiry: '48h' }"));
                    }
                    continue;
                }
                let key = member_key(Some(name_node)).unwrap_or_else(|| node_text(name_node).to_string());
                if !APPROVAL_OPTION_KEYS.contains(&key.as_str()) {
                    if self.strict {
                        self.add_error(format!("The approval option '{key}' is not part of the DSL. Use schema, approvers, expiry or approverScope."));
                    }
                    continue;
                }
                let init = if ast::is_property_assignment(p) { p.initializer().unwrap() } else { name_node };
                match key.as_str() {
                    "schema" => {
                        has_schema = true;
                        self.approval_schema(&mut step, init);
                    }
                    "expiry" => {
                        expiry_expr = self.expr_tree(init);
                        if ast::is_numeric_literal(init) {
                            step.set("expiry", super::workflow_jsobj::js_number(init.text()));
                        } else if ast::is_string_literal(init) {
                            step.set("expiry", init.text());
                        }
                    }
                    "approvers" => {
                        approvers_expr = self.expr_tree(init);
                        if ast::is_string_literal(init) {
                            step.set("approvers", init.text());
                        }
                    }
                    _ => {
                        approver_scope_expr = Some(self.expr_tree(init));
                        if ast::is_string_literal(init) {
                            step.set("approverScope", init.text());
                        }
                    }
                }
            }
        }
        let name_expr = self.expr_tree(args[0]);
        step.set("stepNameExpr", name_expr);
        step.set("approversExpr", approvers_expr);
        step.set("expiryExpr", expiry_expr);
        if let Some(e) = approver_scope_expr {
            step.set("approverScopeExpr", e);
        }
        if self.strict && !has_schema {
            self.add_error(format!(
                "The approval '{reason}' has no schema. Pass an exported module-level const, e.g. `schema: Decision` with `export const Decision = z.object({{...}})`."
            ));
        }
        Some(step)
    }

    /// Records where the schema value lives: the module-level const it names,
    /// exported, so generated code can import it.
    fn approval_schema(&mut self, step: &mut JsObj, expr: P<Node>) {
        self.consume_path(expr);
        match self.resolve_approval_schema(expr) {
            None => {
                if self.strict {
                    self.add_error(format!(
                        "The approval schema '{}' must be an exported module-level const so the compiled workflow can import it, e.g. `export const Decision = z.object({{...}})`.",
                        get_source_text(expr)
                    ));
                }
            }
            Some((key, file, name)) => {
                step.set("schemaKey", key);
                step.set("schemaImport", jo!("file" => file, "name" => name));
            }
        }
    }

    /// `(key, file, name)` of the exported module-level const `expr` names.
    fn resolve_approval_schema(&mut self, expr: P<Node>) -> Option<(String, String, String)> {
        let mut e = expr;
        while ast::is_parenthesized_expression(e)
            || e.kind() == Kind::AsExpression
            || ast::is_satisfies_expression(e)
            || ast::is_non_null_expression(e)
        {
            e = e.expression()?;
        }
        if !ast::is_identifier(e) {
            return None;
        }
        let sym = self.s.symbol_at(e);
        let sym = self.s.resolve_alias(sym);
        let decl = tsutil::first_decl(sym)?;
        if !ast::is_variable_declaration(decl) || !decl.name().is_some_and(ast::is_identifier) {
            return None;
        }
        let list = decl.parent()?;
        if !ast::is_variable_declaration_list(list) || !list.flags().intersects(ast::NodeFlags::Const) {
            return None;
        }
        let stmt = list.parent()?;
        if !ast::is_variable_statement(stmt) || !stmt.parent().is_some_and(ast::is_source_file) {
            return None;
        }
        let sf = tsutil::source_file_of(stmt);
        let mut mod_sym = self.s.checker.get_symbol_at_location_exported(sf.as_node());
        if mod_sym.is_none() {
            mod_sym = sf.as_node().symbol();
        }
        let mod_sym = mod_sym?;
        let decl_sym = self.s.checker.get_symbol_at_location_exported(decl.name().unwrap());
        let mut name = String::new();
        for exp in self.s.checker.get_exports_of_module_exported(mod_sym) {
            if self.s.resolve_alias(Some(exp)) == decl_sym {
                name = tsutil::symbol_name(exp);
                break;
            }
        }
        if name.is_empty() || name == "default" {
            return None;
        }
        let root = self.s.root_dir.trim_end_matches('/');
        let rel = sf.file_name().strip_prefix(root)?.strip_prefix('/')?.to_string();
        if rel.starts_with("..") || rel.contains("node_modules") {
            return None;
        }
        let last_elem = rel.rfind('/').map_or(0, |i| i + 1);
        let stem = match rel[last_elem..].rfind('.') {
            Some(i) => rel[..last_elem + i].to_string(),
            None => rel.clone(),
        };
        Some((format!("{stem}#{name}"), rel, name))
    }

    pub(super) fn extract_try(&mut self, stmt: P<Node>) -> Option<JsObj> {
        let ts = stmt.as_try_statement();
        let catch = ts.catch_clause();
        if ts.finally_block().is_some() || catch.is_none() {
            return None;
        }
        let try_steps = self.extract_steps(ts.try_block(), true);
        let cc = catch.unwrap().as_catch_clause();
        let mut error_var = Js::Undef;
        let mut added: Option<String> = None;
        if let Some(decl) = cc.variable_declaration() {
            let name = decl.name().unwrap();
            if !ast::is_identifier(name) {
                return None;
            }
            let name = name.text().to_string();
            error_var = Js::from(name.as_str());
            if !self.scope.loop_vars.contains(&name) {
                self.scope.loop_vars.insert(name.clone());
                added = Some(name);
            }
        }
        let catch_steps = self.extract_steps(cc.block(), true);
        if let Some(name) = added {
            self.scope.loop_vars.remove(&name);
        }
        Some(jo!("type" => "try", "trySteps" => try_steps, "catchSteps" => catch_steps, "errorVar" => error_var))
    }

    /// `throw new Name(message)`: the run fails with that error.
    pub(super) fn extract_fail(&mut self, stmt: P<Node>) -> Option<JsObj> {
        let expr = strip(stmt.expression()?);
        if !ast::is_new_expression(expr) || !expr.expression().is_some_and(ast::is_identifier) {
            return None;
        }
        let mut message_expr = Js::Undef;
        if let Some(l) = expr.as_new_expression().arguments() {
            if let Some(first) = l.nodes().first() {
                message_expr = self.expr_tree(*first);
            }
        }
        Some(jo!("type" => "fail", "errorName" => expr.expression().unwrap().text(), "messageExpr" => message_expr))
    }
}
