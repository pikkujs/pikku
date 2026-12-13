//! The loop and parallel extractors of Go `visit/workflow_dsl.go`: fanout body
//! steps, `Promise.all(items.map(...))`, `Promise.all([...])` and for..of.

use tsrs_ast::{self as ast, Node};
use tsrs_core::P;

use super::workflow_dsl::{Dsl, awaited_call, call_of, contains_workflow_call, declarations, extract_case_value, extract_number_literal, parse_condition};
use super::workflow_dsl_expr::describe_statement;
use super::workflow_dsl_patterns::*;
use super::workflow_jsobj::{Js, JsObj, jo, utf16_prefix};
use crate::tsutil::node_text;

fn parallel_body_error(body: P<Node>) -> String {
    format!(
        "The parallel loop body '{}' has more than one step: a parallel body may run one step per item. Move the body into a child workflow and call it once per item.",
        utf16_prefix(&get_source_text(body), 60)
    )
}

/// Flattens the arms of a parallel body that picks its step with a branch or
/// switch.
fn fanout_body_steps(body: &[JsObj]) -> Vec<&JsObj> {
    let mut out = vec![];
    for st in body {
        match st.str("type").unwrap_or("") {
            "branch" => {
                for b in st.steps("branches") {
                    out.extend(b.steps("steps"));
                }
                out.extend(st.steps("elseSteps"));
            }
            "switch" => {
                for cs in st.steps("cases") {
                    out.extend(cs.steps("steps"));
                }
                out.extend(st.steps("defaultSteps"));
            }
            _ => out.push(st),
        }
    }
    out
}

/// The first variable declaration in `body` that destructures, outside nested
/// functions (Go `firstDestructuring`).
fn first_destructuring(body: P<Node>) -> Option<P<Node>> {
    fn visit(n: P<Node>, found: &mut Option<P<Node>>) {
        if found.is_some() || crate::tsutil::is_function_like(n) {
            return;
        }
        if ast::is_variable_declaration(n) && !n.name().is_some_and(ast::is_identifier) {
            *found = Some(n);
            return;
        }
        n.for_each_child(&mut |ch| {
            visit(ch, found);
            false
        });
    }
    let mut found = None;
    if ast::is_block(body) {
        for st in body.statements() {
            visit(*st, &mut found);
        }
    }
    found
}

impl Dsl<'_, '_> {
    /// Appends the step a workflow call statement makes and reports whether
    /// `stmt` was one.
    pub(super) fn extract_fanout_body_step(&mut self, stmt: P<Node>, body: &mut Vec<JsObj>) -> bool {
        self.consumed.insert(stmt);
        if ast::is_variable_statement(stmt) {
            let decls = declarations(stmt);
            if decls.len() != 1 {
                return false;
            }
            let decl = decls[0];
            let Some(call) = awaited_call(decl.initializer()) else { return false };
            if !is_workflow_do_call(call) && !is_scenario_step_call(call) && !is_workflow_wait_for_call(call) {
                return false;
            }
            if !decl.name().is_some_and(ast::is_identifier) {
                return false;
            }
            let name = decl.name().unwrap();
            let var_name = if ast::is_identifier(name) {
                let mut key = self.decl_key(decl);
                if let Some(arm_keys) = self.arm_keys.as_mut() {
                    // The arms of a parallel body bind one result: they share a key.
                    if let Some(shared) = arm_keys.get(name.text()) {
                        key = shared.clone();
                        self.bindings.alias(decl, &key);
                    } else {
                        arm_keys.insert(name.text().to_string(), key.clone());
                    }
                }
                Js::from(key.as_str())
            } else {
                Js::Undef
            };
            let step = if is_scenario_step_call(call) {
                self.extract_scenario_step(call, var_name.clone())
            } else if is_workflow_wait_for_call(call) {
                self.extract_wait_for_step(call, var_name.clone())
            } else {
                self.extract_rpc_step(call, var_name.clone())
            };
            let Some(step) = step else { return false };
            if let Js::Str(n) = var_name {
                self.touch_type(decl);
                self.mark_output(n);
            }
            body.push(step);
            return true;
        }
        if !ast::is_expression_statement(stmt) && !ast::is_return_statement(stmt) {
            return false;
        }
        let Some(expr) = stmt.expression() else { return false };
        let Some(call) = call_of(expr) else { return false };
        let st = if is_workflow_sleep_call(call) {
            self.extract_sleep_step(call)
        } else if is_workflow_suspend_call(call) {
            self.extract_suspend_step(call)
        } else if is_workflow_milestone_call(call) {
            self.extract_milestone_step(call)
        } else if is_scenario_step_call(call) {
            self.extract_scenario_step(call, Js::Undef)
        } else if is_workflow_do_call(call) {
            self.extract_rpc_step(call, Js::Undef)
        } else if is_workflow_wait_for_call(call) {
            self.extract_wait_for_step(call, Js::Undef)
        } else {
            None
        };
        let Some(st) = st else { return false };
        body.push(st);
        true
    }

    /// Extracts one statement of a sequential loop body: a workflow call, or
    /// anything a top-level statement may be.
    fn extract_loop_body_statement(&mut self, stmt: P<Node>, body: &mut Vec<JsObj>) {
        let errs_before = self.errors.len();
        if self.extract_fanout_body_step(stmt, body) {
            return;
        }
        if !self.strict || self.errors.len() != errs_before {
            return;
        }
        self.scope.depth += 1;
        let steps = self.extract_checked_all(stmt);
        body.extend(steps);
        self.scope.depth -= 1;
    }

    pub(super) fn extract_parallel_fanout(&mut self, call: P<Node>) -> Option<JsObj> {
        self.consumed.insert(call);
        match self.match_parallel_fanout(call) {
            Ok(step) => Some(step),
            Err(why) => {
                if self.strict && !why.is_empty() {
                    self.add_error(format!(
                        "The parallel fanout '{}' could not be expressed in a DSL workflow, so it would be silently dropped from the graph: {why}",
                        utf16_prefix(&node_text(call), 60)
                    ));
                }
                None
            }
        }
    }

    /// `Err("")` is a failure whose error was already added.
    fn match_parallel_fanout(&mut self, call: P<Node>) -> Result<JsObj, &'static str> {
        let map_call = call.arguments()[0];
        if !ast::is_call_expression(map_call) || !ast::is_property_access_expression(map_call.expression().unwrap()) {
            return Err("Promise.all needs 'items.map(...)' as its argument.");
        }
        let Some(source_var) = extract_source_path(map_call.expression().unwrap().expression().unwrap()) else {
            return Err("the array being mapped must be a data array (an identifier or field like 'data.items'), not a computed expression or a call such as 'items.filter(...).map(...)'. Compute it in a step first.");
        };
        let margs = map_call.arguments();
        if margs.is_empty() || !ast::is_arrow_function(margs[0]) {
            return Err("the map callback must be an inline arrow function.");
        }
        let map_fn = margs[0];
        self.consumed.extend([map_call, map_fn]);
        map_fn.for_each_child(&mut |n| {
            if n.kind() == ast::Kind::AsyncKeyword { self.consumed.insert(n); }
            false
        });
        let params = map_fn.parameters();
        if params.len() > 2 {
            return Err("the map callback can only bind the item and its index.");
        }
        if params.is_empty() || !params[0].name().is_some_and(ast::is_identifier) {
            return Err("the map callback must take the item as a plain identifier parameter (no destructuring).");
        }
        let item_var = params[0].name().unwrap().text().to_string();
        let mut index_var = Js::Undef;
        if params.len() > 1 {
            let n = params[1].name().unwrap();
            if !ast::is_identifier(n) {
                return Err("the map callback must take the index as a plain identifier parameter (no destructuring).");
            }
            index_var = Js::from(n.text());
        }
        let errs_before = self.errors.len();
        let fb = map_fn.body().unwrap();
        if self.strict {
            if let Some(d) = first_destructuring(fb) {
                self.add_error(format!(
                    "The parallel loop body '{}' destructures '{}'. A parallel body binds its one step result to a name: write `const result = await workflow.do(...)` and read `result.x`.",
                    utf16_prefix(&get_source_text(fb), 60),
                    utf16_prefix(&node_text(d), 60)
                ));
                return Err("");
            }
        }
        let (body, after, result_var, item_result) = self.in_child(&item_var, |c| {
            if let Js::Str(iv) = &index_var {
                c.scope.loop_vars.insert(iv.clone());
            }
            let mut body: Vec<JsObj> = vec![];
            let mut after: Vec<JsObj> = vec![];
            let mut result_var = Js::Undef;
            let mut item_result = Js::Undef;
            if ast::is_block(fb) {
                let mut bad = false;
                let mut returned = false;
                for stmt in fb.statements() {
                    c.consumed.insert(*stmt);
                    let stmt = *stmt;
                    if !c.strict {
                        c.extract_fanout_body_step(stmt, &mut body);
                        continue;
                    }
                    if returned {
                        bad = true;
                        continue;
                    }
                    if body.is_empty() {
                        if c.extract_fanout_body_step(stmt, &mut body) {
                            if ast::is_variable_statement(stmt) {
                                let decl = declarations(stmt)[0];
                                result_var = Js::from(if ast::is_identifier(decl.name().unwrap()) { c.decl_key(decl) } else { String::new() }.as_str());
                            }
                            continue;
                        }
                        if ast::is_if_statement(stmt) || ast::is_switch_statement(stmt) {
                            if let Some((picked, name)) = c.extract_fanout_arms(stmt) {
                                body.push(picked);
                                result_var = name;
                                continue;
                            }
                            if c.errors.len() == errs_before {
                                c.add_error(parallel_body_error(fb));
                            }
                        }
                        bad = true;
                        continue;
                    }
                    if ast::is_return_statement(stmt) && stmt.expression().is_none_or(|e| !contains_workflow_call(e)) {
                        returned = true;
                        if let Some(e) = stmt.expression() {
                            item_result = c.expr_tree(e);
                        }
                        continue;
                    }
                    if ast::is_expression_statement(stmt) {
                        if let Some(st) = c.extract_state_update(stmt.expression().unwrap()) {
                            after.push(st);
                            continue;
                        }
                    }
                    bad = true;
                }
                if c.strict && (bad || body.len() > 1) && !body.is_empty() && c.errors.len() == errs_before {
                    c.add_error(parallel_body_error(fb));
                }
            } else if let Some(do_call) = call_of(fb) {
                if is_scenario_step_call(do_call) {
                    if let Some(st) = c.extract_scenario_step(do_call, Js::Undef) {
                        body.push(st);
                    }
                } else if is_workflow_do_call(do_call) {
                    if let Some(st) = c.extract_rpc_step(do_call, Js::Undef) {
                        body.push(st);
                    }
                } else if is_workflow_wait_for_call(do_call) {
                    if let Some(st) = c.extract_wait_for_step(do_call, Js::Undef) {
                        body.push(st);
                    }
                }
            }
            (body, after, result_var, item_result)
        });
        if fanout_body_steps(&body).iter().any(|st| st.str("type") == Some("waitFor")) {
            self.add_error(format!(
                "The parallel loop body '{}' calls workflow.waitFor, which is not supported inside a parallel loop. Use a sequential for..of loop, or move the wait into a child workflow and call it once per item.",
                utf16_prefix(&get_source_text(fb), 60)
            ));
            return Err("");
        }
        if self.errors.len() != errs_before {
            return Err("");
        }
        if body.is_empty() {
            return Err("the map callback contains no 'workflow.do' call the DSL can model. Move work that is not a flat list of steps into a pikku function.");
        }
        let source_expr = self.expr_tree(map_call.expression().unwrap().expression().unwrap());
        let after = if after.is_empty() { Js::Undef } else { Js::from(after) };
        Ok(jo!(
            "type" => "fanout",
            "sourceVar" => source_var,
            "itemVar" => item_var,
            "mode" => "parallel",
            "body" => body,
            "sourceExpr" => source_expr,
            "indexVar" => index_var,
            "resultVar" => result_var,
            "after" => after,
            "itemResultExpr" => item_result,
        ))
    }

    /// One arm of a parallel body's if/switch: nothing, or one step optionally
    /// bound to a const. The string is the name the step result binds.
    fn fanout_arm(&mut self, stmts: &[P<Node>], is_switch: bool) -> Option<(Vec<JsObj>, String)> {
        let mut steps: Vec<JsObj> = vec![];
        let mut bound = String::new();
        for stmt in stmts {
            let stmt = *stmt;
            if ast::is_block(stmt) {
                let (inner, name) = self.fanout_arm(stmt.statements(), is_switch)?;
                if steps.len() + inner.len() > 1 {
                    return None;
                }
                steps.extend(inner);
                bound = name;
                continue;
            }
            if is_switch && stmt.kind() == ast::Kind::BreakStatement {
                break;
            }
            if !steps.is_empty() || !self.extract_fanout_body_step(stmt, &mut steps) {
                return None;
            }
            if ast::is_variable_statement(stmt) {
                let decl = declarations(stmt)[0];
                if ast::is_identifier(decl.name().unwrap()) {
                    bound = self.decl_key(decl);
                }
            }
        }
        Some((steps, bound))
    }

    /// An arm of a fanout if/switch through `fanout_arm`, checking that every
    /// arm that binds the result binds the same name.
    fn fanout_arm_checked(&mut self, stmt: P<Node>, stmts: &[P<Node>], is_switch: bool, bound: &mut Js) -> Option<Vec<JsObj>> {
        let (steps, name) = self.fanout_arm(stmts, is_switch)?;
        if !name.is_empty() {
            if let Js::Str(prev) = bound {
                if *prev != name {
                    let prev = prev.clone();
                    self.add_error(format!(
                        "The parallel loop body '{}' binds the step result to '{prev}' in one arm and '{name}' in another: a parallel body has one result, so every arm that binds it must use the same name.",
                        utf16_prefix(&get_source_text(stmt), 60)
                    ));
                    return None;
                }
            }
            *bound = Js::from(name);
        }
        Some(steps)
    }

    /// A parallel body whose one step is picked by an if/else or a switch:
    /// every arm holds one step or nothing. Returns the picked step and the
    /// bound result name (or undefined).
    fn extract_fanout_arms(&mut self, stmt: P<Node>) -> Option<(JsObj, Js)> {
        self.arm_keys = Some(Default::default());
        let out = self.extract_fanout_arms_inner(stmt);
        self.arm_keys = None;
        out
    }

    fn extract_fanout_arms_inner(&mut self, stmt: P<Node>) -> Option<(JsObj, Js)> {
        let mut bound = Js::Undef;
        let errs_before = self.errors.len();
        if ast::is_switch_statement(stmt) {
            let ss = stmt.as_switch_statement();
            let mut cases: Vec<JsObj> = vec![];
            let mut default_steps = Js::Undef;
            for clause in ss.case_block().as_case_block().clauses().nodes() {
                let cl = clause.as_case_or_default_clause();
                let steps = self.fanout_arm_checked(stmt, cl.statements().nodes(), true, &mut bound)?;
                if clause.kind() == ast::Kind::CaseClause {
                    let (value, expr) = extract_case_value(cl.expression().unwrap());
                    cases.push(jo!("value" => value, "expression" => expr, "steps" => steps));
                } else {
                    default_steps = Js::from(steps);
                }
            }
            let expr_tree = self.expr_tree(ss.expression());
            let node = jo!(
                "type" => "switch",
                "expression" => get_source_text(ss.expression()),
                "expr" => expr_tree,
                "cases" => cases,
                "defaultSteps" => default_steps
            );
            return (self.errors.len() == errs_before).then_some((node, bound));
        }
        let mut branches: Vec<JsObj> = vec![];
        let mut else_steps = Js::Undef;
        let mut current = Some(stmt);
        while let Some(cur) = current {
            self.consumed.insert(cur);
            let is = cur.as_if_statement();
            let steps = self.fanout_arm_checked(stmt, &[is.then_statement()], false, &mut bound)?;
            if steps.is_empty() {
                return None;
            }
            let cond_expr = self.expr_tree(is.expression());
            branches.push(jo!("condition" => parse_condition(is.expression()), "conditionExpr" => cond_expr, "steps" => steps));
            match is.else_statement() {
                None => current = None,
                Some(e) if ast::is_if_statement(e) => current = Some(e),
                Some(e) => {
                    let steps = self.fanout_arm_checked(stmt, &[e], false, &mut bound)?;
                    else_steps = Js::from(steps);
                    current = None;
                }
            }
        }
        let node = jo!("type" => "branch", "branches" => branches, "elseSteps" => else_steps);
        (self.errors.len() == errs_before).then_some((node, bound))
    }

    pub(super) fn extract_parallel_group(&mut self, call: P<Node>) -> Option<JsObj> {
        self.consumed.insert(call);
        let args = call.arguments();
        if args.is_empty() || !ast::is_array_literal_expression(args[0]) {
            return None;
        }
        self.consumed.insert(args[0]);
        let mut children = vec![];
        for el in args[0].elements() {
            let el = *el;
            let errs_before = self.errors.len();
            let mut st = None;
            if ast::is_call_expression(el) {
                if is_scenario_step_call(el) {
                    st = self.extract_scenario_step(el, Js::Undef);
                } else if is_workflow_do_call(el) {
                    st = self.extract_rpc_step(el, Js::Undef);
                }
            }
            if let Some(st) = st {
                children.push(st);
            } else if self.strict && self.errors.len() == errs_before {
                self.add_error(format!(
                    "The Promise.all member '{}' is not represented in the workflow graph, so it would be silently dropped. A Promise.all list may only hold workflow.do steps.",
                    describe_statement(el)
                ));
            }
        }
        if children.is_empty() {
            return None;
        }
        Some(jo!("type" => "parallel", "children" => children))
    }

    /// Reads a `timeBetween` from an `await workflow.sleep(...)` expression
    /// statement; `None` when the statement is not one or its duration does not
    /// resolve.
    fn sleep_time_between(&mut self, stmt: P<Node>) -> Option<String> {
        if !ast::is_expression_statement(stmt) {
            return None;
        }
        let call = awaited_call(stmt.expression())?;
        if !is_workflow_sleep_call(call) {
            return None;
        }
        let args = call.arguments();
        if args.len() < 2 {
            return None;
        }
        if let Some(v) = extract_number_literal(args[1]) {
            self.consumed.insert(args[1]);
            return Some(format!("{}ms", crate::jsjson::format_number(v)));
        }
        self.exact_string(args[1])
    }

    pub(super) fn extract_sequential_fanout(&mut self, stmt: P<Node>, reason: &mut String) -> Option<JsObj> {
        if !is_sequential_fanout(stmt) {
            return None;
        }
        let (item_var, source_var) = extract_for_of_variable(stmt)?;
        let loop_body = stmt.as_for_in_or_of_statement().statement();
        let body_statements: Vec<P<Node>> =
            if ast::is_block(loop_body) { loop_body.statements().to_vec() } else { vec![loop_body] };
        let (body, time_between) = self.in_child(&item_var, |c| {
            let mut body = vec![];
            let mut time_between = Js::Undef;
            for st in &body_statements {
                c.extract_loop_body_statement(*st, &mut body);
                if let Some(v) = c.sleep_time_between(*st) {
                    time_between = Js::Str(v);
                }
                if ast::is_if_statement(*st) {
                    let then = st.as_if_statement().then_statement();
                    if ast::is_block(then) {
                        for ts in then.statements() {
                            if let Some(v) = c.sleep_time_between(*ts) {
                                time_between = Js::Str(v);
                            }
                        }
                    }
                }
            }
            (body, time_between)
        });
        if body.is_empty() && self.strict {
            *reason = "its body contains no statement the DSL can model.".to_string();
            return None;
        }
        if body.is_empty() {
            let branching = body_statements.iter().any(|s| ast::is_if_statement(*s) || ast::is_switch_statement(*s));
            *reason = if branching {
                "its body only calls 'workflow.do' inside an if/switch, and a DSL fanout body is a flat list of steps with no branch member — the DSL cannot express a per-item condition. Lift the condition out of the loop, or move it into a pikku function.".to_string()
            } else {
                "its body contains no 'workflow.do' call the DSL can model. Move a loop that does other work into a pikku function.".to_string()
            };
            return None;
        }
        let source_expr = self.expr_tree(stmt.as_for_in_or_of_statement().expression());
        Some(jo!(
            "type" => "fanout",
            "sourceVar" => source_var,
            "itemVar" => item_var,
            "mode" => "sequential",
            "body" => body,
            "timeBetween" => time_between,
            "sourceExpr" => source_expr
        ))
    }
}
