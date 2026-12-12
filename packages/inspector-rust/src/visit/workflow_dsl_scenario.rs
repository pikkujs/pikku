//! Port of Go `visit/workflow_dsl_scenario.go`: the scenario calls a compiled
//! scenario body adds to the workflow DSL (expectError, expectService,
//! expectScore, runScheduledTask, `scenario.context` writes) and the options
//! `{ virtualUser }` every scenario call takes.

use tsrs_ast::{self as ast, Kind, Node};
use tsrs_core::P;

use super::workflow_dsl::Dsl;
use super::workflow_dsl_expr::assign_target;
use super::workflow_dsl_patterns::*;
use super::workflow_dsl_spec::strip;
use super::workflow_jsobj::{Js, JsObj, jo};
use crate::tsutil::node_text;

fn option_keys(method: &str) -> &'static [&'static str] {
    match method {
        "do" | "given" | "when" | "then" => &["virtualUser", "description", "retries", "retryDelay"],
        "expectEventually" => &["virtualUser", "within", "interval", "retries", "retryDelay"],
        "expectError" => &["virtualUser", "matches", "retries", "retryDelay"],
        "expectService" => &["virtualUser", "calledWith", "times", "retries", "retryDelay"],
        "expectScore" => &["virtualUser", "atLeast", "atMost", "reference", "retries", "retryDelay"],
        _ => &[],
    }
}

/// Where each scenario call takes its options.
fn options_index(method: &str) -> usize {
    match method {
        "do" | "given" | "when" | "then" => 3,
        "expectEventually" => 4,
        "expectError" => 3,
        "expectService" => 2,
        "expectScore" => 3,
        _ => 0,
    }
}

pub(super) fn is_scenario_expect_step(call: P<Node>) -> &'static str {
    match wire_method(call) {
        m @ ("expectError" | "expectService" | "expectScore") => m,
        _ => "",
    }
}

pub(super) fn is_scenario_run_scheduled_task(call: P<Node>) -> bool {
    wire_method(call) == "runScheduledTask"
}

fn spec_text(n: P<Node>) -> String {
    super::workflow_jsobj::utf16_prefix(&node_text(n), 60)
}

fn join_keys(keys: &[&str]) -> String {
    let mut out = String::new();
    for (i, k) in keys.iter().enumerate() {
        if i == 0 {
            out = k.to_string();
        } else if i == keys.len() - 1 {
            out.push_str(&format!(" or {k}"));
        } else {
            out.push_str(&format!(", {k}"));
        }
    }
    out
}

impl Dsl<'_, '_> {
    /// The options object literal of a scenario call, or `None` when there is
    /// none. A scenario compiles under the DSL rules, so options that are not a
    /// literal object, or carry a key the call does not take, are errors.
    pub(super) fn scenario_options(&mut self, call: P<Node>, method: &str) -> Option<P<Node>> {
        if !self.scenario {
            return None;
        }
        let args = call.arguments();
        let idx = options_index(method);
        if args.len() <= idx {
            return None;
        }
        let opt = strip(args[idx]);
        if !ast::is_object_literal_expression(opt) {
            self.add_error(format!("The options of '{method}' must be an object literal, so the graph can read them."));
            return None;
        }
        let allowed = option_keys(method);
        for p in opt.properties() {
            let p = *p;
            let ok = ast::is_property_assignment(p)
                && p.name().is_some_and(|n| ast::is_identifier(n) || ast::is_string_literal(n))
                && allowed.contains(&p.name().unwrap().text());
            if !ok {
                self.add_error(format!(
                    "The option '{}' of '{method}' is not part of the scenario DSL. Use {}.",
                    spec_text(p),
                    join_keys(allowed)
                ));
            }
        }
        Some(opt)
    }

    /// The expression tree of one option of a scenario call.
    pub(super) fn option_expr(&mut self, opt: Option<P<Node>>, key: &str) -> Js {
        let Some(opt) = opt else { return Js::Undef };
        for p in opt.properties() {
            let p = *p;
            if ast::is_property_assignment(p) && p.name().unwrap().text() == key {
                return self.expr_tree(p.initializer().unwrap());
            }
        }
        Js::Undef
    }

    /// The name of the virtual user a call runs as. In a scenario a
    /// `virtualUser` that is not `virtualUsers.x` or a name taken from it is an
    /// error: the call would otherwise run as nobody.
    pub(super) fn virtual_user_option(&mut self, opt: Option<P<Node>>) -> Js {
        let vu = extract_virtual_user_from_options(opt);
        if self.scenario && vu.is_undef() {
            if let Some(opt) = opt {
                for p in opt.properties() {
                    let p = *p;
                    if ast::is_property_assignment(p) && p.name().unwrap().text() == "virtualUser" {
                        self.add_error(format!(
                            "The virtualUser '{}' is not a virtual user the graph can name. Write virtualUsers.<name>, or a name destructured from virtualUsers.",
                            spec_text(p.initializer().unwrap())
                        ));
                    }
                }
            }
        }
        vu
    }

    fn scenario_string_arg(&mut self, call: P<Node>, i: usize, what: &str) -> Option<String> {
        let args = call.arguments();
        if args.len() <= i {
            return None;
        }
        match self.string_literal(args[i]) {
            Ok(v) => Some(v),
            Err(_) => {
                self.add_error(format!("The {what} of '{}' must be a string literal.", spec_text(call)));
                None
            }
        }
    }

    /// Compiles expectError, expectService and expectScore.
    pub(super) fn extract_scenario_expect(&mut self, call: P<Node>, output_var: Js) -> Option<JsObj> {
        let method = is_scenario_expect_step(call);
        let args = call.arguments();
        let opt = self.scenario_options(call, method);
        let vu = self.virtual_user_option(opt);
        let min = match method {
            "expectError" => 3,
            "expectService" => 2,
            _ => 3,
        };
        if args.len() < min {
            self.add_error(format!("The call '{}' is missing arguments.", spec_text(call)));
            return None;
        }
        let step_name = match self.string_literal(args[0]) {
            Ok(v) => v,
            Err(e) => {
                self.add_error(format!("Failed to extract {method} step: {e}"));
                return None;
            }
        };
        let name_expr = self.expr_tree(args[0]);
        let mut step = jo!("type" => method, "stepName" => step_name, "stepNameExpr" => name_expr, "virtualUser" => vu);
        match method {
            "expectError" => {
                let rpc = self.scenario_string_arg(call, 1, "RPC name")?;
                step.set("rpcName", Js::from(rpc));
                if args.len() >= 3 {
                    let inputs = self.extract_input_sources(args[2]);
                    step.set("inputs", inputs);
                    let input_expr = self.expr_tree(args[2]);
                    step.set("inputExpr", input_expr);
                }
                let matches = self.option_expr(opt, "matches");
                step.set("matchesExpr", matches);
            }
            "expectService" => {
                let sm = self.scenario_string_arg(call, 1, "service method")?;
                step.set("serviceMethod", Js::from(sm));
                let called_with = self.option_expr(opt, "calledWith");
                step.set("calledWithExpr", called_with);
                let times = self.option_expr(opt, "times");
                step.set("timesExpr", times);
            }
            _ => {
                let scorer = self.scenario_string_arg(call, 2, "scorer name")?;
                let run_id = self.expr_tree(args[1]);
                step.set("runIdExpr", run_id);
                step.set("scorer", Js::from(scorer));
                let at_least = self.option_expr(opt, "atLeast");
                step.set("atLeastExpr", at_least);
                let at_most = self.option_expr(opt, "atMost");
                step.set("atMostExpr", at_most);
                let reference = self.option_expr(opt, "reference");
                step.set("referenceExpr", reference);
                step.set("outputVar", output_var.clone());
            }
        }
        if method == "expectError" {
            step.set("outputVar", output_var);
        }
        Some(step)
    }

    pub(super) fn extract_run_scheduled_task(&mut self, call: P<Node>) -> Option<JsObj> {
        let args = call.arguments();
        if args.len() != 1 {
            self.add_error("scenario.runScheduledTask takes the name of the scheduled task.");
            return None;
        }
        let task = self.expr_tree(args[0]);
        Some(jo!("type" => "runScheduledTask", "taskExpr" => task))
    }

    /// Compiles `scenario.context.<path> = <expr>`.
    pub(super) fn extract_scenario_context_write(&mut self, expr: P<Node>) -> Option<JsObj> {
        if !self.scenario {
            return None;
        }
        let expr = strip(expr);
        if !ast::is_binary_expression(expr) || expr.as_binary_expression().operator_token().kind() != Kind::EqualsToken {
            return None;
        }
        let be = expr.as_binary_expression();
        let (root, path) = assign_target(be.left())?;
        if root != "scenario" || path.len() < 2 || path[0] != "context" {
            return None;
        }
        let value = self.expr_tree(be.right());
        let rest: Vec<String> = path[1..].to_vec();
        Some(jo!("type" => "scenarioContext", "path" => rest, "expr" => value))
    }
}
