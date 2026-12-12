//! Port of Go `visit/workflow_dsl_spec.go`: the closed whitelist a
//! pikkuWorkflowFunc body is checked against.

use std::collections::{HashMap, HashSet};

use tsrs_ast::{self as ast, Kind, Node};
use tsrs_core::P;

use super::workflow_dsl::{extract_literal_value, awaited_non_workflow_message, contains_workflow_call, literal_scalar, nondeterministic_message, strict_call_message};
use super::workflow_dsl_patterns::*;
use super::workflow_jsobj::utf16_prefix;
use crate::tsutil::{self, node_text};

/// Checks a pikkuWorkflowFunc body. It reports what the other validators and
/// the extractor do not already refuse: an unknown name, a call outside the
/// allowed set, an operator, statement or object member the graph cannot hold.
pub fn validate_dsl_spec(func: P<Node>, scenario: bool) -> Vec<String> {
    let (names, literals) = ast::get_source_file_of_node(Some(func)).map(module_names).unwrap_or_default();
    let mut sc = Checker { errs: vec![], scopes: vec![], module_names: names, literal_consts: literals, scenario, defaults: HashMap::new() };
    sc.push();
    for (i, p) in func.parameters().iter().enumerate() {
        let name = p.name().unwrap();
        if i == 0 {
            if scenario && ast::is_object_binding_pattern(name) && !name.elements().is_empty() {
                sc.add(format!("The services parameter '{}' cannot be used in a scenario body: a scenario takes no services. Logging and any other effect belong in a pikkuScenarioStep, or the scenario reads a step's result instead.", text(name)));
            } else if ast::is_object_binding_pattern(name) && !name.elements().is_empty() {
                sc.add(format!("The services parameter '{}' cannot be used in a DSL workflow body. Call the service from a step function instead.", text(name)));
            }
        } else {
            sc.declare(Some(name));
        }
    }
    let body = func.body().unwrap();
    if ast::is_block(body) {
        sc.block(body.statements());
    } else {
        sc.expr(body);
    }
    sc.errs
}

fn text(n: P<Node>) -> String {
    utf16_prefix(&node_text(n), 60)
}

pub(super) fn strip(mut e: P<Node>) -> P<Node> {
    while ast::is_parenthesized_expression(e)
        || e.kind() == Kind::AsExpression
        || ast::is_non_null_expression(e)
        || ast::is_satisfies_expression(e)
        || e.kind() == Kind::TypeAssertionExpression
    {
        e = e.expression().unwrap();
    }
    e
}

fn is_literal_value(x: P<Node>) -> bool {
    let x = strip(x);
    if ast::is_string_literal(x)
        || ast::is_numeric_literal(x)
        || ast::is_no_substitution_template_literal(x)
        || matches!(x.kind(), Kind::TrueKeyword | Kind::FalseKeyword | Kind::NullKeyword)
    {
        return true;
    }
    if ast::is_prefix_unary_expression(x) {
        return is_literal_value(x.as_prefix_unary_expression().operand());
    }
    if ast::is_array_literal_expression(x) {
        return x.elements().iter().all(|el| is_literal_value(*el));
    }
    if ast::is_object_literal_expression(x) {
        return x.properties().iter().all(|p| ast::is_property_assignment(*p) && is_literal_value(p.initializer().unwrap()));
    }
    false
}

/// The names a module declares or imports, and which of them are consts with a
/// literal value.
fn module_names(sf: P<ast::SourceFile>) -> (HashSet<String>, HashSet<String>) {
    let mut names = HashSet::new();
    let mut literals = HashSet::new();
    for s in sf.statements().nodes() {
        let s = *s;
        if ast::is_import_declaration(s) {
            let Some(clause) = s.as_import_declaration().import_clause() else { continue };
            if let Some(n) = clause.name() {
                names.insert(n.text().to_string());
            }
            if let Some(nb) = clause.as_import_clause().named_bindings() {
                if ast::is_named_imports(nb) {
                    for el in nb.elements() {
                        names.insert(el.name().unwrap().text().to_string());
                    }
                } else if ast::is_namespace_import(nb) {
                    names.insert(nb.name().unwrap().text().to_string());
                }
            }
        } else if ast::is_variable_statement(s) {
            let list = s.as_variable_statement().declaration_list();
            for d in list.as_variable_declaration_list().declarations().nodes() {
                let name = d.name().unwrap();
                if !ast::is_identifier(name) {
                    continue;
                }
                names.insert(name.text().to_string());
                if d.initializer().is_some_and(is_literal_value) && list.flags().intersects(ast::NodeFlags::Const) {
                    literals.insert(name.text().to_string());
                }
            }
        } else if ast::is_function_declaration(s) {
            if let Some(n) = s.name() {
                names.insert(n.text().to_string());
            }
        }
    }
    (names, literals)
}

const WORKFLOW_METHODS: [&str; 6] = ["do", "sleep", "suspend", "milestone", "approval", "waitFor"];
const SCENARIO_METHODS: [&str; 9] = ["do", "runScheduledTask", "given", "when", "then", "expectService", "expectError", "expectEventually", "expectScore"];
const ARRAY_HELPERS: [&str; 6] = ["map", "filter", "some", "every", "find", "reduce"];
const PURE_METHODS: [&str; 10] = ["includes", "startsWith", "endsWith", "join", "slice", "split", "trim", "toLowerCase", "toUpperCase", "toFixed"];
const MATH_FNS: [&str; 6] = ["min", "max", "round", "floor", "ceil", "abs"];

/// The workflow or scenario method of a step call (through await and
/// parentheses), `unknown:<m>` for a method outside the DSL, or "".
fn step_call(e: P<Node>) -> String {
    let e = unwrap_call(e);
    if !ast::is_call_expression(e) {
        return String::new();
    }
    let c = e.expression().unwrap();
    if !ast::is_property_access_expression(c) || !c.expression().is_some_and(ast::is_identifier) {
        return String::new();
    }
    let obj = c.expression().unwrap().text();
    let m = c.name().unwrap().text();
    if obj == "workflow" {
        return if WORKFLOW_METHODS.contains(&m) { m.to_string() } else { format!("unknown:{m}") };
    }
    if obj == "scenario" && SCENARIO_METHODS.contains(&m) {
        return m.to_string();
    }
    String::new()
}

fn unwrap_call(e: P<Node>) -> P<Node> {
    let e = strip(e);
    if ast::is_await_expression(e) { strip(e.expression().unwrap()) } else { e }
}

fn is_promise_all_shape(e: P<Node>) -> bool {
    let e = unwrap_call(e);
    ast::is_call_expression(e) && is_promise_all(e)
}

const WAIT_FOR_OPTION_KEYS: [&str; 5] = ["check", "input", "until", "every", "timeout"];

fn is_assignment_operator(k: Kind) -> bool {
    ast::is_assignment_operator(k)
}

fn is_inc_dec(k: Kind) -> bool {
    matches!(k, Kind::PlusPlusToken | Kind::MinusMinusToken)
}

fn allowed_binary(k: Kind) -> bool {
    matches!(
        k,
        Kind::PlusToken
            | Kind::MinusToken
            | Kind::AsteriskToken
            | Kind::SlashToken
            | Kind::PercentToken
            | Kind::EqualsEqualsEqualsToken
            | Kind::ExclamationEqualsEqualsToken
            | Kind::EqualsEqualsToken
            | Kind::ExclamationEqualsToken
            | Kind::LessThanToken
            | Kind::LessThanEqualsToken
            | Kind::GreaterThanToken
            | Kind::GreaterThanEqualsToken
            | Kind::AmpersandAmpersandToken
            | Kind::BarBarToken
            | Kind::QuestionQuestionToken
    )
}

/// A statement kind validate_no_disallowed_patterns already refuses, which it
/// does for the statements of a block.
fn covered(s: P<Node>) -> bool {
    s.parent().is_some_and(ast::is_block) && !is_dsl_allowed_statement(s)
}

struct Checker {
    errs: Vec<String>,
    scopes: Vec<HashSet<String>>,
    module_names: HashSet<String>,
    literal_consts: HashSet<String>,
    scenario: bool,
    /// Port of Go `defaults`: workflow variables declared with a literal default
    /// at the top of the body, with their line.
    defaults: HashMap<String, u32>,
}

impl Checker {
    fn add(&mut self, msg: String) {
        self.errs.push(msg);
    }
    fn push(&mut self) {
        self.scopes.push(HashSet::new());
    }
    fn pop(&mut self) {
        self.scopes.pop();
    }
    fn known(&self, name: &str) -> bool {
        self.scopes.iter().any(|s| s.contains(name))
    }

    fn declare(&mut self, name: Option<P<Node>>) {
        let Some(name) = name else { return };
        if ast::is_identifier(name) {
            if let Some(line) = self.defaults.get(name.text()).copied().filter(|_| self.scopes.len() > 2) {
                let n = name.text();
                self.add(format!("'{n}' shadows the workflow variable '{n}' declared at line {line}; use a different name"));
            }
            self.scopes.last_mut().unwrap().insert(name.text().to_string());
        } else if ast::is_object_binding_pattern(name) || ast::is_array_binding_pattern(name) {
            for el in name.elements() {
                if ast::is_binding_element(*el) {
                    self.declare(el.name());
                }
            }
        }
    }

    fn block(&mut self, stmts: &[P<Node>]) {
        self.push();
        for s in stmts {
            self.stmt(*s);
        }
        self.pop();
    }

    fn step_call(&mut self, e: P<Node>) {
        let call = unwrap_call(e);
        let m = step_call(e);
        if let Some(unknown) = m.strip_prefix("unknown:") {
            self.add(format!(
                "The call '{}' is not a workflow step: workflow.{unknown} is not part of the DSL (do, sleep, suspend, milestone, approval, waitFor).",
                text(call)
            ));
        }
        if m == "waitFor" {
            return self.wait_for(call);
        }
        if m == "expectEventually" && call.arguments().len() > 3 {
            self.predicate("expectEventually", call.arguments()[3]);
        }
        for a in call.arguments() {
            let a = *a;
            if tsutil::is_function_like(a) {
                continue;
            }
            if m == "approval" && ast::is_object_literal_expression(a) {
                for p in a.properties() {
                    let p = *p;
                    if ast::is_property_assignment(p) && !(ast::is_identifier(p.name().unwrap()) && p.name().unwrap().text() == "schema") {
                        self.expr(p.initializer().unwrap());
                    } else if ast::is_shorthand_property_assignment(p) && p.name().unwrap().text() != "schema" {
                        self.name(p.name().unwrap());
                    }
                }
                continue;
            }
            self.expr(a);
        }
    }

    /// workflow.waitFor(name, { check, input, until, every, timeout }). The
    /// until arrow is allowed here and nowhere else outside an array helper.
    fn wait_for(&mut self, call: P<Node>) {
        let args = call.arguments();
        if args.len() != 2 || !ast::is_object_literal_expression(strip(args[1])) {
            self.add(format!(
                "The call '{}' is not a valid waitFor: it takes a step name and an options object, as in workflow.waitFor('Wait for host', {{ check: 'checkHost', until: (r) => r.ready, every: '15s', timeout: '20m' }}).",
                text(call)
            ));
            for a in args {
                if !tsutil::is_function_like(*a) {
                    self.expr(*a);
                }
            }
            return;
        }
        self.expr(args[0]);
        let mut seen: HashSet<String> = HashSet::new();
        for p in strip(args[1]).properties() {
            let p = *p;
            if !ast::is_property_assignment(p) && !ast::is_shorthand_property_assignment(p) {
                self.add(format!("The waitFor option '{}' is not part of the DSL. Use check, input, until, every or timeout.", text(p)));
                continue;
            }
            let name_node = p.name().unwrap();
            let key = if ast::is_identifier(name_node) || ast::is_string_literal(name_node) {
                name_node.text().to_string()
            } else {
                node_text(name_node).to_string()
            };
            if !WAIT_FOR_OPTION_KEYS.contains(&key.as_str()) {
                self.add(format!("The waitFor option '{key}' is not part of the DSL. Use check, input, until, every or timeout."));
                continue;
            }
            seen.insert(key.clone());
            if ast::is_shorthand_property_assignment(p) {
                self.name(name_node);
                continue;
            }
            let init = p.initializer().unwrap();
            match key.as_str() {
                "check" => {
                    if !ast::is_string_literal(strip(init)) {
                        self.add(format!(
                            "The waitFor check '{}' is not a string literal. Name the RPC to poll as a literal, for example check: 'checkHost'.",
                            text(init)
                        ));
                    }
                }
                "until" => self.wait_for_until(init),
                _ => self.expr(init),
            }
        }
        for key in ["check", "until", "every", "timeout"] {
            if !seen.contains(key) {
                self.add(format!("The waitFor option '{key}' is missing. waitFor needs check, until, every and timeout."));
            }
        }
    }

    /// The arrow an expectEventually polls with: a single expression over the
    /// call's result, like a waitFor until.
    fn predicate(&mut self, what: &str, init: P<Node>) {
        let f = strip(init);
        if !ast::is_arrow_function(f) || ast::is_block(f.body().unwrap()) {
            self.add(format!(
                "The {what} predicate '{}' must be an inline arrow function with a single expression body, such as (out) => out.ready.",
                text(init)
            ));
            return;
        }
        if f.parameters().len() > 1 {
            self.add(format!(
                "The {what} predicate '{}' takes the call's result as its one parameter, such as (out) => out.ready.",
                text(init)
            ));
            return;
        }
        self.push();
        for p in f.parameters() {
            self.declare(p.name());
        }
        self.expr(f.body().unwrap());
        self.pop();
    }

    fn wait_for_until(&mut self, init: P<Node>) {
        let f = strip(init);
        if !ast::is_arrow_function(f) {
            self.add(format!(
                "The waitFor until '{}' must be an inline arrow function over the check result, such as (r) => r.ready.",
                text(init)
            ));
            return;
        }
        let body = f.body().unwrap();
        if ast::is_block(body) {
            self.add(format!(
                "The waitFor until '{}' needs a body that is a single expression, such as (r) => r.ready, not a block.",
                text(f)
            ));
            return;
        }
        if f.parameters().len() > 1 {
            self.add(format!(
                "The waitFor until '{}' takes the check result as its one parameter, such as (r) => r.ready.",
                text(f)
            ));
            return;
        }
        self.push();
        for p in f.parameters() {
            self.declare(p.name());
        }
        self.expr(body);
        self.pop();
    }

    fn stmt(&mut self, s: P<Node>) {
        if covered(s) {
            return;
        }
        match s.kind() {
            Kind::Block => self.block(s.statements()),
            Kind::VariableStatement => {
                for d in s.as_variable_statement().declaration_list().as_variable_declaration_list().declarations().nodes() {
                    if let Some(init) = d.initializer() {
                        if !step_call(init).is_empty() {
                            self.step_call(init);
                        } else if is_promise_all_shape(init) {
                            self.promise_all(init);
                        } else {
                            self.expr(init);
                        }
                    }
                    if self.scopes.len() == 2 && d.name().is_some_and(ast::is_identifier) && d.initializer().is_some_and(|i| extract_literal_value(i).is_some()) {
                        let nm = d.name().unwrap();
                        if let Some(sf) = ast::get_source_file_of_node(nm) {
                            let line = tsrs_scanner::get_ecma_line_of_position(sf.get(), tsutil::node_start(nm) as u32) + 1;
                            self.defaults.insert(nm.text().to_string(), line as u32);
                        }
                    }
                    self.declare(d.name());
                }
            }
            Kind::ExpressionStatement => self.expression_statement(s),
            Kind::IfStatement => {
                let is = s.as_if_statement();
                self.expr(is.expression());
                self.stmt(is.then_statement());
                if let Some(e) = is.else_statement() {
                    self.stmt(e);
                }
            }
            Kind::SwitchStatement => {
                let ss = s.as_switch_statement();
                self.expr(ss.expression());
                let clauses = ss.case_block().as_case_block().clauses().nodes();
                for (i, clause) in clauses.iter().enumerate() {
                    let cl = clause.as_case_or_default_clause();
                    if clause.kind() == Kind::DefaultClause && i + 1 < clauses.len() {
                        self.add(format!("The switch default clause must be the last clause of '{}'. Move it to the end.", text(s)));
                    }
                    let clause_stmts = cl.statements().nodes();
                    if let Some(last) = clause_stmts.last() {
                        if i + 1 < clauses.len() && !matches!(last.kind(), Kind::BreakStatement | Kind::ReturnStatement | Kind::ThrowStatement) {
                            let label = if clause.kind() == Kind::CaseClause { format!("case {}", text(cl.expression().unwrap())) } else { "default".to_string() };
                            self.add(format!(
                                "The switch clause '{label}' falls through into the next clause, which DSL workflows do not run. End it with break, return or throw, or stack the labels with no statements between them."
                            ));
                        }
                    }
                    if clause.kind() == Kind::CaseClause {
                        let ce = strip(cl.expression().unwrap());
                        if literal_scalar(ce).is_none() && !ast::is_no_substitution_template_literal(ce) {
                            self.add(format!(
                                "The switch case '{}' is not a literal: DSL switch cases must be string, number or boolean literals. Compare against a literal, or use if/else.",
                                text(cl.expression().unwrap())
                            ));
                        }
                    }
                    let mut stmts = cl.statements().nodes();
                    if let Some(last) = stmts.last() {
                        if last.kind() == Kind::BreakStatement {
                            stmts = &stmts[..stmts.len() - 1];
                        }
                    }
                    self.block(stmts);
                }
            }
            Kind::TryStatement => {
                let ts = s.as_try_statement();
                if ts.finally_block().is_some() {
                    self.add("try/finally is not supported in DSL workflows. Put the cleanup in both the try and the catch, or in a step function.".to_string());
                }
                self.block(ts.try_block().statements());
                if let Some(cc) = ts.catch_clause() {
                    let cc = cc.as_catch_clause();
                    self.push();
                    if let Some(decl) = cc.variable_declaration() {
                        let name = decl.name().unwrap();
                        if !ast::is_identifier(name) {
                            self.add(format!(
                                "The catch binding '{}' is not allowed in DSL workflows. Bind the error to one name, as in 'catch (e)', and read its fields from that.",
                                text(name)
                            ));
                        }
                        self.declare(Some(name));
                    }
                    self.block(cc.block().statements());
                    self.pop();
                }
            }
            Kind::ForOfStatement => {
                let fs = s.as_for_in_or_of_statement();
                if fs.await_modifier().is_some() {
                    self.add(format!(
                        "The for await loop '{}' is not allowed in DSL workflows. Loop over a data array with for..of, or move the stream into a step function.",
                        text(s)
                    ));
                }
                self.expr(fs.expression());
                self.push();
                let init = fs.initializer();
                if ast::is_variable_declaration_list(init) {
                    for d in init.as_variable_declaration_list().declarations().nodes() {
                        self.declare(d.name());
                    }
                } else if !contains_workflow_call(fs.statement()) {
                    self.add(format!("The for-of loop '{}' must declare its item, as in 'for (const item of items)'.", text(s)));
                }
                self.stmt(fs.statement());
                self.pop();
            }
            Kind::ReturnStatement => {
                if let Some(e) = s.expression() {
                    if !step_call(e).is_empty() {
                        self.step_call(e);
                    } else {
                        self.expr(e);
                    }
                }
            }
            Kind::ThrowStatement => self.throw_expr(s),
            Kind::BreakStatement | Kind::ContinueStatement => self.add(format!(
                "The statement '{}' is not allowed in DSL workflows: break and continue are only allowed at the end of a switch case. Filter the array first, or use if/else.",
                text(s)
            )),
            Kind::WhileStatement | Kind::DoStatement | Kind::ForStatement | Kind::ForInStatement | Kind::EmptyStatement => {}
            _ => self.add(format!("The statement '{}' is not allowed in DSL workflows. Move it into a step function.", text(s))),
        }
    }

    fn throw_expr(&mut self, s: P<Node>) {
        let Some(e) = s.expression().map(strip) else { return };
        if ast::is_new_expression(e) {
            let name = e.expression().filter(|x| ast::is_identifier(*x)).map(|x| x.text().to_string()).unwrap_or_default();
            if !name.contains("Error") && !name.contains("Exception") {
                self.add(format!(
                    "The throw '{}' is not allowed in DSL workflows: throw an error such as 'new Error(...)' or 'new WorkflowCancelledException(...)'.",
                    text(s)
                ));
            }
            for a in e.arguments() {
                self.expr(*a);
            }
            return;
        }
        self.expr(e);
    }

    fn expression_statement(&mut self, s: P<Node>) {
        let e = strip(s.expression().unwrap());
        if self.scenario && is_logger_call(e) {
            self.add(format!(
                "The statement '{}' logs from a scenario body, which is not part of the graph. Logging belongs in a pikkuScenarioStep, or the scenario reads a step's result instead.",
                text(s)
            ));
            return;
        }
        if !step_call(e).is_empty() {
            return self.step_call(e);
        }
        if is_promise_all_shape(e) {
            return self.promise_all(e);
        }
        if ast::is_binary_expression(e) && is_assignment_operator(e.as_binary_expression().operator_token().kind()) {
            let be = e.as_binary_expression();
            let k = be.operator_token().kind();
            if !matches!(k, Kind::EqualsToken | Kind::PlusEqualsToken | Kind::MinusEqualsToken) {
                self.add(format!(
                    "The assignment '{}' uses '{}': only =, += and -= are allowed in DSL workflows. Write it out, for example 'n = n * 2'.",
                    text(e),
                    text(be.operator_token())
                ));
            }
            let mut root = strip(be.left());
            while ast::is_property_access_expression(root) {
                root = strip(root.expression().unwrap());
            }
            if !ast::is_identifier(root) {
                self.add(format!(
                    "The assignment '{}' writes to an element or computed target, which is not allowed in DSL workflows. Assign to a variable or a property path ('obj.a.b = ...') instead.",
                    text(e)
                ));
            } else if !self.known(root.text()) {
                self.add(format!(
                    "The assignment '{}' writes to a name that is not declared in this workflow. Declare it with let first.",
                    text(e)
                ));
            }
            if !step_call(be.right()).is_empty() {
                self.step_call(be.right());
            } else {
                self.expr(be.right());
            }
            return;
        }
        let operand = if ast::is_prefix_unary_expression(e) && is_inc_dec(e.as_prefix_unary_expression().operator()) {
            Some(e.as_prefix_unary_expression().operand())
        } else if ast::is_postfix_unary_expression(e) && is_inc_dec(e.as_postfix_unary_expression().operator()) {
            Some(e.as_postfix_unary_expression().operand())
        } else {
            None
        };
        if let Some(operand) = operand {
            if !ast::is_identifier(strip(operand)) {
                self.add(format!(
                    "The statement '{}' increments or decrements a property, which is not allowed in DSL workflows. Write 'obj.a = obj.a + 1' instead.",
                    text(e)
                ));
            }
            return;
        }
        if ast::is_call_expression(e) {
            let callee = e.expression().unwrap();
            if ast::is_property_access_expression(callee)
                && callee.name().unwrap().text() == "push"
                && ast::is_identifier(strip(callee.expression().unwrap()))
            {
                for a in e.arguments() {
                    self.expr(*a);
                }
                return;
            }
        }
        if ast::is_await_expression(e) {
            if awaited_non_workflow_message(e).is_some() {
                return;
            }
        } else if ast::is_call_expression(e) && (strict_call_message(e).is_some() || nondeterministic_message(e).is_some()) {
            return;
        }
        self.add(format!(
            "The statement '{}' is not a workflow step, an assignment, ++/--, push or Promise.all, so it is not part of the graph. Move it into a step function.",
            text(s)
        ));
    }

    fn promise_all(&mut self, e: P<Node>) {
        let call = unwrap_call(e);
        let args = call.arguments();
        if !is_parallel_fanout(call) && !is_parallel_group(call) {
            self.add(format!(
                "The Promise.all call '{}' is not allowed in DSL workflows: its argument must be a list of steps or array.map(...) over a data array.",
                text(call)
            ));
            return;
        }
        let arg = strip(args[0]);
        if ast::is_array_literal_expression(arg) {
            for el in arg.elements() {
                if !step_call(*el).is_empty() {
                    self.step_call(*el);
                } else {
                    self.add(format!("The Promise.all element '{}' is not a workflow step. Use only workflow.do(...) calls in the list.", text(*el)));
                }
            }
            return;
        }
        self.expr(arg.expression().unwrap().expression().unwrap());
        let margs = arg.arguments();
        if margs.is_empty() || !tsutil::is_function_like(margs[0]) {
            return;
        }
        let f = margs[0];
        self.push();
        for p in f.parameters() {
            self.declare(p.name());
        }
        let body = f.body().unwrap();
        if ast::is_block(body) {
            self.block(body.statements());
        } else if !step_call(body).is_empty() {
            self.step_call(body);
        } else {
            self.add(format!("The parallel fanout body '{}' is not a workflow step. Use workflow.do(...) as the body.", text(body)));
        }
        self.pop();
    }

    fn name(&mut self, id: P<Node>) {
        let n = id.text();
        if matches!(n, "undefined" | "NaN" | "Infinity" | "Object" | "workflow" | "scenario" | "virtualUsers") {
            return;
        }
        if self.known(n) || self.literal_consts.contains(n) {
            return;
        }
        if self.module_names.contains(n) {
            self.add(format!("The module-level value '{n}' is not a literal const, so the workflow graph cannot read it. Use a const with a literal value, or compute it inside a step function and pass the result on."));
            return;
        }
        self.add(format!("The name '{n}' is not defined in this DSL workflow: it would be read as an input field of the same name. Declare it in the workflow with const/let, or read it from the input or a step result."));
    }

    fn forbidden(&mut self, e: P<Node>, op: &str) {
        self.add(format!("The expression '{}' uses '{op}', which is not allowed in DSL workflows. Compute the value inside a step function.", text(e)));
    }

    fn incdec_in_expression(&mut self, e: P<Node>) {
        self.add(format!(
            "The expression '{}' increments or decrements inside another expression, which is not allowed in DSL workflows. Use a statement of its own ('n++' or 'n += 1').",
            text(e)
        ));
    }

    fn expr(&mut self, e: P<Node>) {
        let e = strip(e);
        match e.kind() {
            Kind::StringLiteral | Kind::NumericLiteral | Kind::NoSubstitutionTemplateLiteral | Kind::TrueKeyword | Kind::FalseKeyword | Kind::NullKeyword => return,
            Kind::RegularExpressionLiteral => {
                return self.add(format!("The regular expression '{}' is not allowed in DSL workflows. Move the matching into a step function.", text(e)));
            }
            Kind::BigIntLiteral => return self.add(format!("The bigint literal '{}' is not allowed in DSL workflows. Use a number.", text(e))),
            _ => {}
        }
        if ast::is_identifier(e) {
            self.name(e);
        } else if ast::is_template_expression(e) {
            for span in e.as_template_expression().template_spans().nodes() {
                self.expr(span.expression().unwrap());
            }
        } else if ast::is_array_literal_expression(e) {
            for el in e.elements() {
                self.expr(*el);
            }
        } else if ast::is_object_literal_expression(e) {
            self.object_literal(e);
        } else if ast::is_property_access_expression(e) {
            let obj = e.expression().unwrap();
            if ast::is_identifier(obj) && obj.text() == "Math" {
                return self.add(format!(
                    "The value '{}' is not allowed in DSL workflows: only Math.min, max, round, floor, ceil and abs can be used. Compute it inside a step function.",
                    text(e)
                ));
            }
            if matches!(e.name().unwrap().text(), "__proto__" | "constructor" | "prototype") {
                self.add(format!("The property access '{}' reaches the prototype, which is not allowed in DSL workflows.", text(e)));
            }
            self.expr(obj);
        } else if ast::is_element_access_expression(e) {
            self.expr(e.expression().unwrap());
            self.expr(e.as_element_access_expression().argument_expression());
        } else if ast::is_conditional_expression(e) {
            let ce = e.as_conditional_expression();
            self.expr(ce.condition());
            self.expr(ce.when_true());
            self.expr(ce.when_false());
        } else if ast::is_prefix_unary_expression(e) {
            let pu = e.as_prefix_unary_expression();
            match pu.operator() {
                Kind::ExclamationToken | Kind::MinusToken | Kind::PlusToken => {}
                Kind::PlusPlusToken | Kind::MinusMinusToken => self.incdec_in_expression(e),
                _ => self.forbidden(e, "~"),
            }
            self.expr(pu.operand());
        } else if ast::is_postfix_unary_expression(e) {
            self.incdec_in_expression(e);
        } else if ast::is_binary_expression(e) {
            let be = e.as_binary_expression();
            let k = be.operator_token().kind();
            if is_assignment_operator(k) {
                self.add(format!(
                    "The assignment '{}' is inside another expression, which is not allowed in DSL workflows. Make it a statement of its own.",
                    text(e)
                ));
            } else if !allowed_binary(k) {
                self.forbidden(e, &text(be.operator_token()));
            }
            self.expr(be.left());
            self.expr(be.right());
        } else if ast::is_type_of_expression(e) {
            self.forbidden(e, "typeof");
            self.expr(e.expression().unwrap());
        } else if e.kind() == Kind::DeleteExpression {
            self.forbidden(e, "delete");
            self.expr(e.expression().unwrap());
        } else if ast::is_void_expression(e) {
            self.forbidden(e, "void");
            self.expr(e.expression().unwrap());
        } else if ast::is_await_expression(e) {
            if awaited_non_workflow_message(e).is_some() {
                return;
            }
            self.add(format!("The await '{}' inside an expression is not allowed in DSL workflows. Await steps in a statement of their own.", text(e)));
        } else if ast::is_new_expression(e) {
            if nondeterministic_message(e).is_some() {
                return;
            }
            self.add(format!(
                "The expression '{}' is not allowed in DSL workflows: objects cannot be created in the workflow body. Create the value inside a step function.",
                text(e)
            ));
        } else if ast::is_arrow_function(e) || ast::is_function_expression(e) {
            self.add(format!("The function '{}' is not allowed in DSL workflows outside an array helper. Move it into a step function.", text(e)));
        } else if ast::is_call_expression(e) {
            self.call(e);
        } else if ast::is_spread_element(e) {
            self.expr(e.expression().unwrap());
        } else if ast::is_tagged_template_expression(e) {
            self.add(format!("The tagged template '{}' is not allowed in DSL workflows. Use a plain template string, or a step function.", text(e)));
        } else {
            self.add(format!("The expression '{}' ({}) is not allowed in DSL workflows. Move it into a step function.", text(e), syntax_kind_name(e.kind())));
        }
    }

    fn object_literal(&mut self, e: P<Node>) {
        for p in e.properties() {
            let p = *p;
            if ast::is_property_assignment(p) {
                if ast::is_computed_property_name(p.name().unwrap()) {
                    self.add(format!("The computed object key '{}' is not allowed in DSL workflows. Use a fixed key.", text(p.name().unwrap())));
                }
                self.expr(p.initializer().unwrap());
            } else if ast::is_shorthand_property_assignment(p) {
                self.name(p.name().unwrap());
            } else if ast::is_spread_assignment(p) {
                self.expr(p.expression().unwrap());
            } else {
                self.add(format!(
                    "The object member '{}' is not allowed in DSL workflows: only 'key: value', shorthand and spread members. Move the function into a step function.",
                    text(p)
                ));
            }
        }
    }

    fn args(&mut self, e: P<Node>) {
        for a in e.arguments() {
            self.expr(*a);
        }
    }

    fn call(&mut self, e: P<Node>) {
        let c = strip(e.expression().unwrap());
        if !step_call(e).is_empty() {
            return self.add(format!(
                "The step call '{}' inside an expression is not allowed in DSL workflows. Assign it to a variable first ('const x = await workflow.do(...)') and use the variable.",
                text(e)
            ));
        }
        if strict_call_message(e).is_some() || nondeterministic_message(e).is_some() {
            return;
        }
        let call_message = |sc: &mut Checker| {
            sc.add(format!(
                "The call '{}' is not allowed in DSL workflows: only workflow steps, array helpers with an inline arrow and a fixed set of pure methods can be called. Move it into a step function.",
                text(e)
            ));
        };
        if ast::is_property_access_expression(c) {
            let m = c.name().unwrap().text();
            let obj = strip(c.expression().unwrap());
            if ast::is_identifier(obj) {
                match obj.text() {
                    "Math" => {
                        if !MATH_FNS.contains(&m) {
                            call_message(self);
                        }
                        return self.args(e);
                    }
                    "Object" => {
                        if !matches!(m, "keys" | "values" | "entries") {
                            call_message(self);
                        }
                        return self.args(e);
                    }
                    "JSON" => {
                        if m != "stringify" || e.arguments().len() != 1 {
                            call_message(self);
                        }
                        return self.args(e);
                    }
                    "Date" | "Array" | "Number" | "String" | "Boolean" | "Promise" | "console" => {
                        call_message(self);
                        return self.args(e);
                    }
                    _ => {}
                }
            }
            if ARRAY_HELPERS.contains(&m) {
                self.expr(obj);
                let args = e.arguments();
                let Some(f) = args.first().copied().filter(|a| tsutil::is_function_like(*a)) else {
                    call_message(self);
                    return self.args(e);
                };
                let fb = f.body().unwrap();
                let body = if ast::is_block(fb) {
                    let st = fb.statements();
                    if st.len() == 1 && st[0].kind() == Kind::ReturnStatement { st[0].expression() } else { None }
                } else {
                    Some(fb)
                };
                let Some(body) = body else {
                    self.add(format!(
                        "The array call '{}' is not allowed in DSL workflows: it needs an inline arrow function whose body is a single expression. Compute it inside a step function.",
                        text(e)
                    ));
                    return;
                };
                self.push();
                for p in f.parameters() {
                    self.declare(p.name());
                }
                self.expr(body);
                self.pop();
                for a in &args[1..] {
                    self.expr(*a);
                }
                return;
            }
            if !PURE_METHODS.contains(&m) {
                call_message(self);
            }
            self.expr(obj);
            return self.args(e);
        }
        if ast::is_identifier(c) {
            if !matches!(c.text(), "String" | "Number" | "Boolean") {
                call_message(self);
            }
            return self.args(e);
        }
        call_message(self);
    }
}

/// `logger.<m>(...)`, the one effect a scenario body used to be able to take
/// from its services.
fn is_logger_call(e: P<Node>) -> bool {
    if !ast::is_call_expression(e) {
        return false;
    }
    let c = strip(e.expression().unwrap());
    ast::is_property_access_expression(c) && {
        let recv = strip(c.expression().unwrap());
        ast::is_identifier(recv) && recv.text() == "logger"
    }
}

/// Words the refusals of a scenario body for a scenario author: the DSL
/// messages point a workflow author at pikkuWorkflowComplexFunc or a step
/// function, and a scenario's step function is a pikkuScenarioStep.
pub(super) fn scenario_reason(reason: &str) -> String {
    use super::workflow_dsl::REPLAY_HINT;
    [
        (
            "Inline workflow.do with function argument is not allowed in DSL workflows. Use pikkuWorkflowComplexFunc instead.",
            "An inline scenario.do closure is not allowed in a scenario. Move it into a pikkuScenarioStep and call it with scenario.given/when/then.",
        ),
        (
            "Use pikkuWorkflowComplexFunc for a control-flow/counting loop, or iterate over a real input array.",
            "Iterate over a real input array.",
        ),
        ("Use pikkuWorkflowComplexFunc for work that is not a flat list of steps.", "Move other work into a pikkuScenarioStep."),
        (REPLAY_HINT, " Move it into a pikkuScenarioStep and call it with scenario.given/when/then."),
    ]
    .iter()
    .fold(reason.to_string(), |acc, (from, to)| acc.replace(from, to))
}
