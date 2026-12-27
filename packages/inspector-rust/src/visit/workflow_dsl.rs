//! Port of Go `visit/workflow_dsl.go`: utils/workflow/dsl/extract-dsl-workflow.ts.
//! Steps are built as [`JsObj`] values whose key order is the TS object
//! literals' order, so the meta serializes exactly as the TS extractor's does.

use std::collections::HashSet;

use tsrs_ast::{self as ast, Kind, Node, NodeFlags};
use tsrs_core::P;
use tsrs_checker::TypeFlags;

use super::Context;
use super::workflow_dsl_expr::describe_statement;
use super::workflow_dsl_patterns::*;
use super::workflow_dsl_scenario::{is_const_list, is_scenario_expect_step, is_scenario_run_scheduled_task};
use super::workflow_dsl_spec::{spec_is_promise_all_shape, spec_step_call, strip, validate_dsl_spec};
use super::workflow_jsobj::{Js, JsObj, jo, js_number, utf16_prefix};
use crate::state::Map;
use crate::tsutil::{self, node_text};

/// extract-node-value.ts's extractStringLiteral throws this; it ends up inside
/// DSL failure reasons.
const ERR_STRING_LITERAL_MESSAGE: &str = "Unable to extract string literal from node";

pub(super) struct ContextVar {
    typ: String,
    def: Js,
}

/// Gives every variable declaration of the body its own key, so no two
/// declarations share a slot, however their scopes relate. The first
/// declaration of a name keeps it; another is `name_2`, `name_3`, ..., skipping
/// any identifier the source already uses (Go `dslBindings`).
#[derive(Default)]
pub(super) struct Bindings {
    keys: std::collections::HashMap<P<Node>, String>,
    taken: HashSet<String>,
    used: HashSet<String>,
}

impl Bindings {
    /// Makes `decl` share an existing key.
    pub(super) fn alias(&mut self, decl: P<Node>, key: &str) {
        self.keys.insert(decl, key.to_string());
    }
}

/// Every identifier written in the file.
fn source_identifiers(n: P<Node>) -> HashSet<String> {
    fn visit(x: P<Node>, out: &mut HashSet<String>) {
        if ast::is_identifier(x) {
            out.insert(x.text().to_string());
        }
        x.for_each_child(&mut |ch| {
            visit(ch, out);
            false
        });
    }
    let mut out = HashSet::new();
    if let Some(sf) = ast::get_source_file_of_node(n) {
        visit(sf.as_node(), &mut out);
    }
    out
}

/// A name a destructuring declared: every read of it is a read of the path it
/// names in the input (root "data") or in a step result (root "step", under
/// `key`) (Go `dslAlias`).
#[derive(Clone)]
pub(super) struct Alias {
    pub(super) root: &'static str,
    pub(super) key: String,
    pub(super) path: Vec<Js>,
}

impl Alias {
    /// The expression a read of the alias compiles to.
    pub(super) fn tree(&self) -> Js {
        let mut out = vec![Js::from(self.root)];
        if self.root == "step" {
            out.push(Js::from(self.key.as_str()));
        }
        out.extend(self.path.iter().cloned());
        Js::Arr(out)
    }

    /// The legacy input source of the alias, as `extract_input_source` reads
    /// the path it stands for: one field of the input or of a step result, and
    /// nothing for a deeper path.
    fn input_source(&self) -> Option<JsObj> {
        if self.path.len() != 1 {
            return None;
        }
        if self.root == "step" {
            return Some(jo!("from" => "outputVar", "name" => self.key.as_str(), "path" => self.path[0].clone()));
        }
        Some(jo!("from" => "input", "path" => self.path[0].clone()))
    }
}

/// Marks the key of a destructured name, which is no variable: no lookup of a
/// workflow variable or step result can match it.
const ALIAS_KEY_PREFIX: &str = "\0alias:";

fn is_identifier_name(k: &str) -> bool {
    !k.is_empty()
        && k.chars().enumerate().all(|(i, ch)| ch.is_ascii_alphabetic() || ch == '_' || ch == '$' || (i > 0 && ch.is_ascii_digit()))
}

/// The property a binding element reads, or "" for a computed key (Go
/// `patternKey`).
pub(super) fn pattern_key(el: P<Node>) -> String {
    let key = el.as_binding_element().property_name().unwrap_or_else(|| el.name().unwrap());
    if ast::is_identifier(key) || ast::is_string_literal(key) { key.text().to_string() } else { String::new() }
}

/// `s` escaped for a single-quoted JavaScript string (Go `escapeSingleQuoted`).
fn escape_single_quoted(s: &str) -> String {
    let mut out = String::new();
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '\'' => out.push_str("\\'"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\u{2028}' => out.push_str("\\u2028"),
            '\u{2029}' => out.push_str("\\u2029"),
            c => out.push(c),
        }
    }
    out
}

fn first_pattern_prop(pattern: P<Node>) -> Option<String> {
    let first = *pattern.elements().first()?;
    let prop = first.as_binding_element().property_name().unwrap_or_else(|| first.name().unwrap());
    Some(prop.text().to_string())
}

/// The legacy source text of an alias path: the input's label or the step
/// result's key, and the path it reads (Go `getSourceTextOfTree`).
fn source_text_of_tree(obj: &Alias, label: &str) -> String {
    let mut text = if obj.root == "step" {
        obj.key.clone()
    } else if label.is_empty() {
        "data".to_string()
    } else {
        label.to_string()
    };
    for p in &obj.path {
        let Js::Str(k) = p else { continue };
        if is_identifier_name(k) {
            text.push('.');
            text.push_str(k);
        } else {
            text.push_str(&format!("['{}']", escape_single_quoted(k)));
        }
    }
    text
}

/// `if (obj == null) throw new TypeError(...)`: a destructuring throws on a
/// null or undefined object, at the statement, before anything after it runs,
/// and a read of an alias would only throw later. The message is the one V8
/// gives; `prop` is the key obj was read by, "" at the top (Go
/// `destructureGuardArm`).
fn destructure_guard_arm(pattern: P<Node>, obj: &Alias, label: &str, prop: &str) -> JsObj {
    let first = first_pattern_prop(pattern);
    let s = |t: String| Js::from(t.as_str());
    // `of` names the object: the source's name for it, or, for the input
    // parameter's own pattern (label ""), V8's description of the value.
    let of = |head: String| -> Vec<Js> {
        if !label.is_empty() {
            return vec![Js::from(format!("{head}{label}' as it is ").as_str()), obj.tree(), Js::from(".")];
        }
        let describe = Js::Arr(vec![
            Js::from("?:"),
            Js::Arr(vec![Js::from("==="), obj.tree(), Js::Null]),
            Js::from("object null"),
            Js::from("undefined"),
        ]);
        vec![Js::from(head.as_str()), describe, Js::from("' as it is "), obj.tree(), Js::from(".")]
    };
    let mut parts = vec![Js::from("tpl")];
    match (prop.is_empty(), first) {
        (true, Some(first)) => parts.extend(of(format!("Cannot destructure property '{first}' of '"))),
        (true, None) => parts.extend(of("Cannot destructure '".to_string())),
        (false, Some(first)) => parts.extend([Js::from("Cannot read properties of "), obj.tree(), s(format!(" (reading '{first}')"))]),
        (false, None) if obj.path.len() == 1 => parts.extend(of(format!("Cannot destructure property '{prop}' of '"))),
        (false, None) => parts.extend([Js::from("Cannot read properties of "), obj.tree(), Js::from("")]),
    }
    let fail = jo!("type" => "fail", "errorName" => "TypeError", "messageExpr" => Js::Arr(parts));
    jo!(
        "condition" => jo!("type" => "simple", "expression" => format!("{} == null", source_text_of_tree(obj, label))),
        "conditionExpr" => Js::Arr(vec![Js::from("=="), obj.tree(), Js::Null]),
        "steps" => vec![fail],
    )
}

fn is_let_declaration(decl: P<Node>) -> bool {
    decl.parent().is_some_and(|l| l.flags().intersects(ast::NodeFlags::Let))
}

/// What a fanout body copies: `{ ...context, outputVars: new Map(...), loopVars: ... }`.
#[derive(Clone)]
pub(super) struct Scope {
    pub(super) output_vars: HashSet<String>,
    /// `None`: no input parameter is declared.
    pub(super) input_param_name: Option<String>,
    pub(super) loop_vars: HashSet<String>,
    pub(super) depth: usize,
}

pub(super) struct Dsl<'c, 'a> {
    pub(super) consumed: HashSet<P<Node>>,
    pub(super) s: &'c mut Context<'a>,
    /// Shared with every fanout body: the message, and whether it is `derived`
    /// (about something the validators already refuse).
    pub(super) errors: Vec<(String, bool)>,
    pub(super) context_vars: Map<ContextVar>,
    /// The workflow variables; shared with every fanout body.
    pub(super) state_vars: HashSet<String>,
    /// How many declarations were taken as workflow variables.
    pub(super) declared: usize,
    pub(super) scope: Scope,
    /// pikkuWorkflowFunc: unrecognized constructs are errors, not dropped.
    pub(super) strict: bool,
    /// Where each step name was first used: a name is its graph node id.
    pub(super) step_sites: std::collections::HashMap<String, (u32, usize)>,
    /// Where each variable declaration lives.
    pub(super) bindings: Bindings,
    /// While a parallel body's arms extract: the key each bound name shares.
    pub(super) arm_keys: Option<std::collections::HashMap<String, String>>,
    /// Each destructured name, by its binding element.
    pub(super) aliases: std::collections::HashMap<P<Node>, Alias>,
    /// Steps the statement being extracted adds after its own.
    pub(super) trailing: Vec<JsObj>,

    /// pikkuScenario: the body is compiled under the DSL rules, plus the scenario calls.
    pub(super) scenario: bool,
    /// The workflow function itself.
    pub(super) arrow: P<Node>,
}

/// Go `dslResult`.
pub struct DslResult {
    pub ok: bool,
    pub steps: Vec<JsObj>,
    /// An object or undefined.
    pub context: Js,
    /// `true` or undefined.
    pub asserts: Js,
    pub reason: String,
}

impl DslResult {
    fn failed(reason: impl Into<String>) -> DslResult {
        DslResult { ok: false, steps: vec![], context: Js::Undef, asserts: Js::Undef, reason: reason.into() }
    }
}

/// A function the walk must not step into because nothing says it runs
/// (declared, or assigned to a name).
fn is_uncalled_function(n: P<Node>) -> bool {
    if ast::is_function_declaration(n) {
        return true;
    }
    if !ast::is_function_expression(n) && !ast::is_arrow_function(n) {
        return false;
    }
    match n.parent() {
        Some(p) if ast::is_call_expression(p) => !p.arguments().iter().any(|a| *a == n),
        _ => true,
    }
}

fn has_scenario_expectation(body: P<Node>) -> bool {
    fn visit(n: P<Node>, body: P<Node>, found: &mut bool) {
        if *found {
            return;
        }
        if ast::is_call_expression(n) && is_scenario_expectation_call(n) {
            *found = true;
            return;
        }
        if n != body && is_uncalled_function(n) {
            return;
        }
        n.for_each_child(&mut |c| {
            visit(c, body, found);
            false
        });
    }
    let mut found = false;
    visit(body, body, &mut found);
    found
}

fn find_workflow_function(n: P<Node>) -> Option<P<Node>> {
    let func_prop = |obj: P<Node>| -> Option<P<Node>> {
        for p in obj.properties() {
            if ast::is_property_assignment(*p)
                && p.name().is_some_and(ast::is_identifier)
                && p.name().unwrap().text() == "func"
                && ast::is_arrow_function(p.initializer().unwrap())
            {
                return Some(p.initializer().unwrap());
            }
        }
        None
    };
    if ast::is_call_expression(n) {
        let args = n.arguments();
        if let Some(a) = args.first() {
            if ast::is_arrow_function(*a) {
                return Some(*a);
            }
            if ast::is_object_literal_expression(*a) {
                if let Some(f) = func_prop(*a) {
                    return Some(f);
                }
            }
        }
    }
    if ast::is_object_literal_expression(n) {
        return func_prop(n);
    }
    None
}

impl Context<'_> {
    /// `extractDSLWorkflow`.
    pub fn extract_dsl_workflow(&mut self, func_node: P<Node>, scenario: bool) -> DslResult {
        let Some(arrow) = find_workflow_function(func_node) else {
            return DslResult::failed("Could not find async arrow function in workflow definition");
        };
        let mut input_param_name = None;
        let mut input_pattern = None;
        let params = arrow.parameters();
        if params.len() >= 2 {
            let name = params[1].name().unwrap();
            if params[1].initializer().is_some() {
                return DslResult::failed(format_validation_errors(&[super::workflow_dsl_exact::input_default_message(params[1])]));
            }
            if ast::is_identifier(name) {
                input_param_name = Some(name.text().to_string());
            } else if ast::is_object_binding_pattern(name) && params[1].initializer().is_none() {
                input_pattern = Some(name);
            } else {
                return DslResult::failed("Could not determine input parameter name");
            }
        }
        let body = arrow.body().unwrap();
        let mut ctx = Dsl {
            consumed: HashSet::new(),
            s: self,
            errors: vec![],
            context_vars: Map::new(),
            state_vars: HashSet::new(),
            declared: 0,
            scope: Scope {
                output_vars: HashSet::new(),
                input_param_name,
                loop_vars: HashSet::new(),
                depth: 0,
            },
            strict: true,
            step_sites: Default::default(),
            bindings: Bindings { used: source_identifiers(arrow), ..Default::default() },
            arm_keys: None,
            aliases: Default::default(),
            trailing: vec![],

            scenario,
            arrow,
        };
        let input_guard = input_pattern.and_then(|pattern| {
            ctx.bind_pattern(params[1], pattern, Alias { root: "data", key: String::new(), path: vec![] }, "")
        });
        let mut pe = validate_no_disallowed_patterns(body);
        pe.extend(validate_strict_constructs(body));
        let spec = validate_dsl_spec(arrow, scenario);
        if !pe.is_empty() {
            pe.extend(spec);
            return DslResult::failed(format_validation_errors(&pe));
        }
        let mut ae = validate_awaited_calls(body);
        if !ae.is_empty() {
            ae.extend(spec);
            return DslResult::failed(format_validation_errors(&ae));
        }
        let mut steps = ctx.extract_steps(body, false);
        ctx.validate_input_assignments(body);
        ctx.validate_builtin_member_reads(body);
        if let Some(guard) = input_guard {
            steps.insert(0, guard);
        }
        if !spec.is_empty() {
            ctx.errors.retain(|(_, derived)| !derived);
        }
        let mut errs: Vec<String> = ctx.errors.iter().map(|(m, _)| m.clone()).collect();
        errs.extend(spec);
        if !errs.is_empty() {
            return DslResult::failed(format_validation_errors(&errs));
        }
        if let Some(n) = ctx.unconsumed_source() {
            let text = utf16_prefix(node_text(n), 60);
            let (line, column) = super::util_channel_cli::line_and_character(n);
            let message = format!(
                "The graph has no translation for `{text}` at line {}, column {}. Remove the unsupported syntax or move it into a step function.",
                line + 1, column + 1
            );
            return DslResult::failed(format_validation_errors(&[message]));
        }
        let mut res = DslResult { ok: true, steps, context: Js::Undef, asserts: Js::Undef, reason: String::new() };
        if ctx.context_vars.len() > 0 {
            let mut wc = JsObj::new();
            for (name, v) in ctx.context_vars.iter() {
                wc.set(name, jo!("type" => v.typ.clone(), "default" => v.def.clone()));
            }
            res.context = Js::Obj(wc);
        }
        if has_scenario_expectation(body) {
            res.asserts = Js::Bool(true);
        }
        res
    }
}

pub(super) fn awaited_call(n: Option<P<Node>>) -> Option<P<Node>> {
    let n = n?;
    if ast::is_await_expression(n) && ast::is_call_expression(n.expression().unwrap()) {
        return n.expression();
    }
    None
}

pub(super) fn declarations(stmt: P<Node>) -> &'static [P<Node>] {
    stmt.as_variable_statement().declaration_list().as_variable_declaration_list().declarations().nodes()
}

pub(super) fn extract_number_literal(n: P<Node>) -> Option<f64> {
    if ast::is_numeric_literal(n) { Some(js_number(n.text())) } else { None }
}

fn extract_throw_cancel(d: &mut Dsl<'_, '_>, stmt: P<Node>) -> Option<JsObj> {
    if !is_throw_cancel_exception(stmt) {
        return None;
    }
    let expr = stmt.expression()?;
    let args = if ast::is_new_expression(expr) {
        expr.as_new_expression().arguments().map_or(&[][..], |l| l.nodes())
    } else {
        expr.arguments()
    };
    let args = Js::Arr(args.iter().take(2).map(|arg| d.expr_tree(*arg)).collect());
    Some(jo!("type" => "cancel", "cancelArgs" => args))
}

pub(super) fn parse_condition(expr: P<Node>) -> JsObj {
    if ast::is_binary_expression(expr) {
        let be = expr.as_binary_expression();
        match be.operator_token().kind() {
            Kind::AmpersandAmpersandToken => {
                return jo!("type" => "and", "conditions" => vec![parse_condition(be.left()), parse_condition(be.right())]);
            }
            Kind::BarBarToken => {
                return jo!("type" => "or", "conditions" => vec![parse_condition(be.left()), parse_condition(be.right())]);
            }
            _ => {}
        }
    }
    if ast::is_parenthesized_expression(expr) {
        return parse_condition(expr.expression().unwrap());
    }
    jo!("type" => "simple", "expression" => get_source_text(expr))
}

/// A string, numeric, true/false or null literal.
pub fn literal_scalar(expr: P<Node>) -> Option<Js> {
    if ast::is_string_literal(expr) {
        return Some(Js::from(expr.text()));
    }
    if ast::is_numeric_literal(expr) {
        return Some(Js::Num(js_number(expr.text())));
    }
    match expr.kind() {
        Kind::TrueKeyword => Some(Js::Bool(true)),
        Kind::FalseKeyword => Some(Js::Bool(false)),
        Kind::NullKeyword => Some(Js::Null),
        _ => None,
    }
}

/// `(value, expression)`, each possibly undefined.
pub(super) fn extract_case_value(expr: P<Node>) -> (Js, Js) {
    match literal_scalar(expr) {
        Some(v) => (v, Js::Undef),
        None => (Js::Undef, Js::from(get_source_text(expr))),
    }
}

/// The shared shape of filter/some/every: a property call on a source path
/// whose first argument is an arrow with an identifier first parameter and an
/// expression body. `(sourceVar, itemVar, condition)`.
fn arrow_item_predicate(call: P<Node>) -> Option<(String, String, JsObj)> {
    let callee = call.expression().unwrap();
    if !ast::is_property_access_expression(callee) {
        return None;
    }
    let source_var = extract_source_path(callee.expression().unwrap())?;
    let args = call.arguments();
    if args.is_empty() || !ast::is_arrow_function(args[0]) {
        return None;
    }
    let f = args[0];
    let params = f.parameters();
    if params.is_empty() || !params[0].name().is_some_and(ast::is_identifier) {
        return None;
    }
    let body = f.body().unwrap();
    if ast::is_block(body) {
        return None;
    }
    Some((source_var, params[0].name().unwrap().text().to_string(), parse_condition(body)))
}

/// `await call` or `call`.
pub(super) fn call_of(expr: P<Node>) -> Option<P<Node>> {
    if ast::is_await_expression(expr) {
        let e = expr.expression().unwrap();
        return if ast::is_call_expression(e) { Some(e) } else { None };
    }
    if ast::is_call_expression(expr) { Some(expr) } else { None }
}

/// Rejects constructs the DSL graph cannot express but which would still run
/// when the workflow body replays. Only the pikkuWorkflowFunc (DSL) wrapper is
/// checked: a scenario's body is held to its own rules.
fn validate_strict_constructs(root: P<Node>) -> Vec<String> {
    fn visit(n: P<Node>, errs: &mut Vec<String>) {
        if ast::is_call_expression(n) {
            if let Some(msg) = strict_call_message(n) {
                errs.push(msg);
            }
            if let Some(msg) = nondeterministic_message(n) {
                errs.push(msg);
            }
        } else if ast::is_new_expression(n) {
            if let Some(msg) = nondeterministic_message(n) {
                errs.push(msg);
            }
        } else if ast::is_await_expression(n) {
            if let Some(msg) = awaited_non_workflow_message(n) {
                errs.push(msg);
            }
        }
        n.for_each_child(&mut |c| {
            visit(c, errs);
            false
        });
    }
    let mut errs = Vec::new();
    visit(root, &mut errs);
    errs
}

/// forEach, reduce and a bare map. A map that is the direct argument of
/// Promise.all is the parallel fanout and is checked where it is extracted.
/// Outside that, the call is rejected when it contains workflow calls or stands
/// alone as a statement.
pub(super) fn strict_call_message(call: P<Node>) -> Option<String> {
    let name = property_call_name(call);
    if !matches!(name, "forEach" | "reduce" | "reduceRight" | "map") {
        return None;
    }
    if name == "map" {
        if let Some(p) = call.parent() {
            if ast::is_call_expression(p) && is_promise_all(p) && p.arguments().first() == Some(&call) {
                return None;
            }
        }
    }
    if !contains_workflow_call(call) && !is_statement_expression(call) {
        return None;
    }
    let text = format!("'{}'", utf16_prefix(&node_text(call), 60));
    Some(match name {
        "forEach" => format!("The forEach call {text} is not allowed in DSL workflows: it is dropped from the workflow graph but still runs when the body replays. Use a for..of loop (sequential fanout) or Promise.all(items.map(...)) (parallel fanout)."),
        "map" => format!("The map call {text} is not allowed in DSL workflows unless it is the direct argument of Promise.all. Use Promise.all(items.map(...)) for a parallel fanout or a for..of loop for a sequential one."),
        _ => format!("The {name} call {text} is not allowed in DSL workflows: it is not part of the workflow graph. Compute the value inside a step function, or use a for..of loop."),
    })
}

pub(super) const REPLAY_HINT: &str = " The body runs again on every replay, so the value would differ each time. Do it inside a step function and pass the result on.";

/// Date.now(), new Date(), Math.random() and crypto.randomUUID() (also a bare
/// randomUUID()) return a different value each time the body replays.
pub(super) fn nondeterministic_message(n: P<Node>) -> Option<String> {
    let what = if ast::is_new_expression(n) {
        let e = n.expression()?;
        if ast::is_identifier(e) && e.text() == "Date" && n.arguments().is_empty() {
            "new Date()".to_string()
        } else {
            return None;
        }
    } else {
        let callee = n.expression()?;
        if ast::is_identifier(callee) && callee.text() == "randomUUID" {
            "randomUUID()".to_string()
        } else if ast::is_property_access_expression(callee) && callee.expression().is_some_and(ast::is_identifier) {
            let obj = callee.expression().unwrap().text().to_string();
            let name = callee.name().unwrap().text().to_string();
            if (obj == "Date" && name == "now") || (obj == "Math" && name == "random") || (obj == "crypto" && name == "randomUUID") {
                format!("{obj}.{name}()")
            } else {
                return None;
            }
        } else {
            return None;
        }
    };
    Some(format!("{what} is not allowed in the body of a DSL workflow.{REPLAY_HINT}"))
}

/// `await f()` where f is not a workflow call or Promise.all: not a step, so
/// not in the graph, but it still runs on every replay.
pub(super) fn awaited_non_workflow_message(n: P<Node>) -> Option<String> {
    let mut e = n.expression()?;
    while ast::is_parenthesized_expression(e) {
        e = e.expression()?;
    }
    if !ast::is_call_expression(e) || !wire_method(e).is_empty() || is_promise_all(e) || strict_call_message(e).is_some() {
        return None;
    }
    Some(format!(
        "The awaited call '{}' is not a workflow step, so it is not part of the graph.{REPLAY_HINT}",
        utf16_prefix(&node_text(e), 60)
    ))
}

/// The call (through await and parentheses) is the whole expression of an
/// expression statement.
fn is_statement_expression(n: P<Node>) -> bool {
    let mut p = n.parent();
    while let Some(x) = p {
        if ast::is_await_expression(x) || ast::is_parenthesized_expression(x) {
            p = x.parent();
        } else {
            break;
        }
    }
    p.is_some_and(ast::is_expression_statement)
}

pub(super) fn contains_workflow_call(n: P<Node>) -> bool {
    fn visit(x: P<Node>, found: &mut bool) {
        if *found {
            return;
        }
        if ast::is_call_expression(x)
            && (is_workflow_do_call(x)
                || is_scenario_step_call(x)
                || is_workflow_sleep_call(x)
                || is_workflow_suspend_call(x)
                || is_workflow_approval_call(x)
                || is_workflow_expect_eventually_call(x))
        {
            *found = true;
            return;
        }
        x.for_each_child(&mut |c| {
            visit(c, found);
            false
        });
    }
    let mut found = false;
    visit(n, &mut found);
    found
}

fn input_source_to_inline_value(src: &JsObj) -> Js {
    match src.str("from").unwrap_or("") {
        "literal" => src.get("value").clone(),
        "input" => Js::Obj(jo!("$ref" => "trigger", "path" => src.get("path").clone())),
        "outputVar" => Js::Obj(jo!("$ref" => src.get("name").clone(), "path" => src.get("path").clone())),
        "item" => Js::Obj(jo!("$ref" => "$item", "path" => src.get("path").clone())),
        "template" => {
            let vals: Vec<Js> = src.steps("expressions").into_iter().map(input_source_to_inline_value).collect();
            Js::Obj(jo!("$template" => jo!("parts" => src.get("parts").clone(), "expressions" => Js::Arr(vals))))
        }
        _ => Js::Undef,
    }
}

/// The JS value of a literal expression (null is [`Js::Null`]), or `None` for
/// undefined.
pub fn extract_literal_value(expr: P<Node>) -> Option<Js> {
    if let Some(v) = literal_scalar(expr) {
        return Some(v);
    }
    if ast::is_array_literal_expression(expr) {
        let mut vals = vec![];
        for el in expr.elements() {
            vals.push(extract_literal_value(*el)?);
        }
        return Some(Js::Arr(vals));
    }
    if ast::is_object_literal_expression(expr) {
        let mut obj = JsObj::new();
        for p in expr.properties() {
            if !ast::is_property_assignment(*p) || !p.name().is_some_and(ast::is_identifier) {
                return None;
            }
            let v = extract_literal_value(p.initializer().unwrap())?;
            obj.set(p.name().unwrap().text(), v);
        }
        return Some(Js::Obj(obj));
    }
    None
}

/// Every id shape convertStepToNode makes for a step with no name: step_<n>,
/// then a nested prefix and index per level, and the after-sets of a loop body.
fn generated_node_id() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r"^step_[0-9]+(_(branch[0-9]+|else|try|catch|case[0-9]+|default|child|item|after[0-9]+|[0-9]+))*$").unwrap())
}

impl Dsl<'_, '_> {
    /// Refuses a second call site using a step name the graph already holds a
    /// node for. The same call site extracted again, or run once per item of a
    /// loop, keeps its one node.
    pub(super) fn claim_step_name(&mut self, call: P<Node>, step_name: &str) {
        if !self.strict || step_name.is_empty() {
            return;
        }
        let start = tsutil::node_start(call) as u32;
        let Some(sf) = ast::get_source_file_of_node(call) else { return };
        let line = tsrs_scanner::get_ecma_line_of_position(sf.get(), start) + 1;
        if generated_node_id().is_match(step_name) {
            self.add_error(format!(
                "step name '{step_name}' looks like a node id the compiler generates (step_<n>, step_<n>_branch<n>_<n>, ...); choose another name"
            ));
            return;
        }
        match self.step_sites.get(step_name) {
            None => {
                self.step_sites.insert(step_name.to_string(), (start, line));
            }
            Some(&(first_start, first_line)) if first_start != start => {
                self.add_error(format!(
                    "step name '{step_name}' is used by more than one step (line {first_line} and line {line}); step names must be unique"
                ));
            }
            Some(_) => {}
        }
    }

    pub(super) fn mark_output(&mut self, name: String) {
        self.scope.output_vars.insert(name);
    }

    /// Port of Go `declKey`: the key of the variable a declaration creates.
    pub(super) fn decl_key(&mut self, decl: P<Node>) -> String {
        if let Some(k) = self.bindings.keys.get(&decl) {
            return k.clone();
        }
        let name = decl.name().unwrap().text().to_string();
        let mut key = name.clone();
        let mut n = 2;
        while self.bindings.taken.contains(&key) {
            key = format!("{name}_{n}");
            while self.bindings.used.contains(&key) && !self.bindings.taken.contains(&key) {
                n += 1;
                key = format!("{name}_{n}");
            }
            n += 1;
        }
        self.bindings.taken.insert(key.clone());
        self.bindings.keys.insert(decl, key.clone());
        key
    }

    /// Port of Go `keyOf`: the key of the variable an identifier names.
    pub(super) fn key_of(&mut self, id: P<Node>) -> String {
        if let Some(vd) = self.decl_of(id) {
            if let Some(k) = self.bindings.keys.get(&vd) {
                return k.clone();
            }
            if self.aliases.contains_key(&vd) {
                return format!("{ALIAS_KEY_PREFIX}{}", id.text());
            }
        }
        id.text().to_string()
    }

    /// The declaration an identifier resolves to (Go `declOf`).
    pub(super) fn decl_of(&mut self, id: P<Node>) -> Option<P<Node>> {
        let parent = id.parent();
        let sym = if parent.is_some_and(|p| ast::is_shorthand_property_assignment(p) && p.name() == Some(id)) {
            self.s.checker.get_shorthand_assignment_value_symbol(parent)
        } else {
            self.s.checker.get_symbol_at_location_exported(id)
        };
        sym.and_then(|s| s.value_declaration())
    }

    /// The destructured name an identifier reads, if it is one (Go `aliasOf`).
    pub(super) fn alias_of(&mut self, id: P<Node>) -> Option<Alias> {
        if !ast::is_identifier(id) {
            return None;
        }
        let decl = self.decl_of(id)?;
        self.aliases.get(&decl).cloned()
    }

    /// A key for a variable the source does not name: base, or base_2,
    /// base_3, ..., never an identifier the source uses or a taken key.
    fn fresh_key(&mut self, base: &str) -> String {
        let mut key = base.to_string();
        let mut n = 2;
        while self.bindings.taken.contains(&key) || self.bindings.used.contains(&key) {
            key = format!("{base}_{n}");
            n += 1;
        }
        self.bindings.taken.insert(key.clone());
        key
    }

    /// A variable that lives in the workflow's state.
    pub(super) fn is_state_bound(&self, key: &str) -> bool {
        self.state_vars.contains(key) && !self.scope.output_vars.contains(key)
    }

    /// Port of Go `bindStepOutput`: `outputState` for a variable in state,
    /// otherwise the step map under `key`.
    pub(super) fn bind_step_output(&mut self, step: &mut JsObj, key: &str, state_bound: bool) {
        if state_bound {
            self.state_vars.insert(key.to_string());
            step.set("outputState", key);
        } else {
            self.mark_output(key.to_string());
        }
    }

    pub(super) fn add_error(&mut self, msg: impl Into<String>) {
        self.errors.push((msg.into(), false));
    }

    pub(super) fn add_derived_error(&mut self, msg: impl Into<String>) {
        self.errors.push((msg.into(), true));
    }

    pub(super) fn is_input_param(&self, name: &str) -> bool {
        self.scope.input_param_name.as_deref() == Some(name)
    }

    pub(super) fn string_literal(&mut self, n: P<Node>) -> Result<String, &'static str> {
        self.consumed.insert(strip(n));
        self.s.extract_string_literal(n).ok_or(ERR_STRING_LITERAL_MESSAGE)
    }

    /// A string fixed when the workflow compiles: a string literal, or a const
    /// whose initializer is one (Go `exactString`). `string_literal` also reads
    /// a template, a concatenation or a let as text.
    pub(super) fn exact_string(&mut self, n: P<Node>) -> Option<String> {
        let v = self.resolve_string(n)?;
        self.consumed.insert(strip(n));
        Some(v)
    }

    pub(super) fn resolve_string(&mut self, n: P<Node>) -> Option<String> {
        let n = strip(n);
        if ast::is_string_literal(n) || ast::is_no_substitution_template_literal(n) {
            return Some(n.text().to_string());
        }
        if ast::is_identifier(n) {
            let decl = self.decl_of(n)?;
            if ast::is_variable_declaration(decl) && is_const_list(decl.parent()) {
                return self.resolve_string(decl.initializer()?);
            }
        }
        None
    }

    /// A number fixed when the workflow compiles: a numeric literal, or a const
    /// whose initializer is one (Go `exactNumber`).
    pub(super) fn exact_number(&mut self, n: P<Node>) -> Option<f64> {
        self.consumed.insert(strip(n));
        let n = strip(n);
        if ast::is_numeric_literal(n) {
            return Some(js_number(n.text()));
        }
        if ast::is_prefix_unary_expression(n) {
            let pu = n.as_prefix_unary_expression();
            let operand = strip(pu.operand());
            if pu.operator() == Kind::MinusToken && ast::is_numeric_literal(operand) {
                self.consumed.insert(operand);
                return Some(-js_number(operand.text()));
            }
        }
        if ast::is_identifier(n) {
            let decl = self.decl_of(n)?;
            if ast::is_variable_declaration(decl) && is_const_list(decl.parent()) {
                return self.exact_number(decl.initializer()?);
            }
        }
        None
    }

    /// Runs `f` with the copy of the scope a fanout body extracts with.
    pub(super) fn in_child<R>(&mut self, item_var: &str, f: impl FnOnce(&mut Self) -> R) -> R {
        let mut child = self.scope.clone();
        child.loop_vars.insert(item_var.to_string());
        let saved = std::mem::replace(&mut self.scope, child);
        let r = f(self);
        self.scope = saved;
        r
    }

    /// Asks the checker for a node's type and drops the answer. The TS
    /// extractor records every step output's type and never reads it back, but
    /// the lookup decides when the checker first creates the literal types in
    /// it, and union members print, and so become schema enums, in that
    /// creation order.
    pub(super) fn touch_type(&mut self, n: P<Node>) {
        self.s.checker.get_type_at_location(n);
    }

    pub(super) fn infer_simple_type(&mut self, n: P<Node>) -> String {
        let t = self.s.checker.get_type_at_location(n);
        if t.flags().intersects(TypeFlags::StringLiteral) {
            return "string".to_string();
        }
        if t.flags().intersects(TypeFlags::NumberLiteral) {
            return "number".to_string();
        }
        if t.flags().intersects(TypeFlags::BooleanLiteral) {
            return "boolean".to_string();
        }
        let type_str = self.s.type_to_string(t);
        if type_str == "string" || type_str == "number" || type_str == "boolean" {
            return type_str;
        }
        if type_str.ends_with("[]") || type_str.starts_with("Array<") {
            return "array".to_string();
        }
        "object".to_string()
    }

    pub(super) fn extract_steps(&mut self, body: P<Node>, increment_depth: bool) -> Vec<JsObj> {
        let mut steps = vec![];
        if !ast::is_block(body) {
            return steps;
        }
        if increment_depth {
            self.scope.depth += 1;
        }
        for stmt in body.statements() {
            let all = self.extract_checked_all(*stmt);
            steps.extend(all);
        }
        if increment_depth {
            self.scope.depth -= 1;
        }
        steps
    }

    /// `extract_checked` plus the steps the statement left to run after its
    /// own: the guard of a destructured step result (Go `extractCheckedAll`).
    pub(super) fn extract_checked_all(&mut self, stmt: P<Node>) -> Vec<JsObj> {
        let mut steps: Vec<JsObj> = self.extract_checked(stmt).into_iter().collect();
        steps.append(&mut self.trailing);
        steps
    }

    /// `extractChecked` is `extract_step` for a DSL workflow, where a statement
    /// that is neither a step nor a literal declaration is an error rather than
    /// dropped.
    pub(super) fn extract_checked(&mut self, stmt: P<Node>) -> Option<JsObj> {
        let (errs_before, declared_before) = (self.errors.len(), self.declared);
        let st = self.extract_step(stmt);
        if st.is_none()
            && self.strict
            && self.errors.len() == errs_before
            && self.declared == declared_before
        {
            self.add_derived_error(format!(
                "The statement '{}' is not represented in the workflow graph, so it would be silently dropped. Move it into a step function, or express it as a step, an assignment, a loop or a branch.",
                describe_statement(stmt)
            ));
        }
        st
    }

    fn extract_step(&mut self, stmt: P<Node>) -> Option<JsObj> {
        self.consumed.insert(stmt);
        if ast::is_variable_statement(stmt) {
            return self.extract_variable_declaration(stmt);
        }
        if ast::is_expression_statement(stmt) {
            return self.extract_expression_statement(stmt);
        }
        if ast::is_if_statement(stmt) {
            return Some(self.extract_branch(stmt));
        }
        if ast::is_switch_statement(stmt) {
            return Some(self.extract_switch(stmt));
        }
        if ast::is_try_statement(stmt) {
            return self.extract_try(stmt);
        }
        if ast::is_for_of_statement(stmt) {
            let mut reason = String::new();
            let fanout = self.extract_sequential_fanout(stmt, &mut reason);
            if fanout.is_none() && contains_workflow_call(stmt.as_for_in_or_of_statement().statement()) {
                let msg = if reason.is_empty() {
                    "its iterable must be a data array (an identifier or field like 'data.items'), not a computed/inline \
                     iterable such as '[...Array(n).keys()]'. Iterate over a real input array, or compute the list in \
                     a pikku function and iterate over its result."
                        .to_string()
                } else {
                    reason
                };
                self.add_error(format!(
                    "The for-of loop '{}' can't be expressed in a DSL workflow — {msg}",
                    utf16_prefix(node_text(stmt), 60)
                ));
            }
            return fanout;
        }
        if ast::is_return_statement(stmt) {
            return self.extract_return(stmt);
        }
        if ast::is_throw_statement(stmt) {
            let expr = strip(stmt.expression()?);
            self.consumed.insert(expr);
            let st = extract_throw_cancel(self, stmt);
            if st.is_some() || !self.strict {
                return st;
            }
            return self.extract_fail(stmt);
        }
        None
    }

    fn extract_variable_declaration(&mut self, stmt: P<Node>) -> Option<JsObj> {
        let decls = declarations(stmt);
        if decls.len() != 1 {
            self.add_error(format!(
                "A single declaration statement may only declare one variable in DSL workflows. Split '{}' into separate statements.",
                utf16_prefix(node_text(stmt), 60)
            ));
            return None;
        }
        let decl = decls[0];
        if self.scenario && self.is_virtual_user_name(decl) {
            if let Some(init) = decl.initializer() { self.consume_path(init); }
            // A name for a virtual user: `{ virtualUser: x }` resolves it to its id.
            self.declared += 1;
            return None;
        }
        if !ast::is_identifier(decl.name().unwrap()) {
            return self.extract_destructured_declaration(decl);
        }
        let var_name = self.decl_key(decl);
        let Some(init) = decl.initializer() else {
            self.state_vars.insert(var_name.clone());
            if self.scope.depth > 0 {
                // A fresh `let x` in a body that runs again starts from undefined.
                return Some(jo!("type" => "set", "variable" => var_name));
            }
            self.declared += 1;
            return None;
        };
        if let Some(lit) = extract_literal_value(init) {
            if self.scope.depth > 0 {
                self.state_vars.insert(var_name.clone());
                let expr = self.expr_tree(init);
                return Some(jo!("type" => "set", "variable" => var_name, "value" => lit, "expr" => expr));
            }
            self.consume_literal(init);
            let typ = self.infer_simple_type(decl);
            self.context_vars.set(var_name.clone(), ContextVar { typ, def: lit });
            self.state_vars.insert(var_name);
            self.declared += 1;
            return None;
        }
        if let Some(call) = awaited_call(Some(init)) {
            // A `let` holding a step result is a variable in state, so it can be
            // reassigned; a `const` stays a step output.
            let state_bound = is_let_declaration(decl);
            let ov = if state_bound { Js::Undef } else { Js::from(var_name.as_str()) };
            let approval_var = if state_bound { "" } else { var_name.as_str() };
            if self.scenario && !is_scenario_expect_step(call).is_empty() {
                let step = self.extract_scenario_expect(call, ov.clone());
                if let Some(mut step) = step {
                    self.touch_type(decl);
                    self.bind_step_output(&mut step, &var_name, state_bound);
                    return Some(step);
                }
            }
            if is_workflow_do_call(call) || is_scenario_step_call(call) {
                let step = if is_scenario_step_call(call) {
                    self.extract_scenario_step(call, ov.clone())
                } else {
                    self.extract_rpc_step(call, ov.clone())
                };
                if let Some(mut step) = step {
                    self.touch_type(decl);
                    self.bind_step_output(&mut step, &var_name, state_bound);
                    return Some(step);
                }
            }
            if is_workflow_approval_call(call) {
                let step = self.extract_approval_step(call, approval_var);
                if let Some(mut step) = step {
                    self.touch_type(decl);
                    self.bind_step_output(&mut step, &var_name, state_bound);
                    return Some(step);
                }
            }
            if is_workflow_wait_for_call(call) {
                let step = self.extract_wait_for_step(call, ov.clone());
                if let Some(mut step) = step {
                    self.touch_type(decl);
                    self.bind_step_output(&mut step, &var_name, state_bound);
                    return Some(step);
                }
            }
            if is_parallel_fanout(call) || is_parallel_group(call) {
                let step = if is_parallel_fanout(call) {
                    self.extract_parallel_fanout(call)
                } else {
                    self.extract_parallel_group(call)
                };
                if let Some(mut step) = step {
                    self.touch_type(decl);
                    self.bind_step_output(&mut step, &var_name, state_bound);
                    if !state_bound {
                        step.set("outputVar", var_name.as_str());
                    }
                    return Some(step);
                }
            }
        }
        if ast::is_call_expression(init) {
            let m = property_call_name(init);
            if m == "filter" {
                if let Some(st) = self.extract_array_filter(init, &var_name) {
                    self.touch_type(decl);
                    self.mark_output(var_name);
                    return Some(st);
                }
            }
            if m == "some" || m == "every" {
                if let Some(st) = self.extract_array_predicate(init, &var_name) {
                    self.touch_type(decl);
                    self.mark_output(var_name);
                    return Some(st);
                }
            }
        }
        if self.strict {
            return self.extract_state_declaration(&var_name, init);
        }
        None
    }

    fn extract_destructured_declaration(&mut self, decl: P<Node>) -> Option<JsObj> {
        let init = decl.initializer();
        let name = decl.name().unwrap();
        if let Some(call) = awaited_call(init) {
            if is_parallel_group(call) && ast::is_array_binding_pattern(name) {
                let elements = name.elements();
                let all_simple = elements.iter().all(|el| {
                    ast::is_binding_element(*el)
                        && el.name().is_some_and(ast::is_identifier)
                        && el.as_binding_element().dot_dot_dot_token().is_none()
                });
                if all_simple {
                    if let Some(mut step) = self.extract_parallel_group(call) {
                        let n_children = step.steps("children").len();
                        if elements.len() != n_children {
                            self.add_error(format!(
                                "Destructuring binds {} name(s) but Promise.all has {} step(s). They must match so each result can be bound to its step.",
                                elements.len(),
                                n_children
                            ));
                            return None;
                        }
                        for (i, el) in elements.iter().enumerate() {
                            let n = el.name().unwrap();
                            if let Some(Js::Arr(ch)) = step.get_mut("children") {
                                if let Js::Obj(o) = &mut ch[i] {
                                    o.set("outputVar", n.text());
                                }
                            }
                            self.touch_type(n);
                            self.mark_output(n.text().to_string());
                        }
                        return Some(step);
                    }
                }
            }
        }
        let text = utf16_prefix(node_text(decl.parent().unwrap()), 60);
        if ast::is_array_binding_pattern(name) {
            self.refuse_pattern(name);
            self.add_error(format!("The destructuring '{text}' uses an array pattern, which DSL workflows only allow as `const [a, b] = await Promise.all([...])`. Read the elements by index instead, e.g. `const first = data.items[0]`."));
            return None;
        }
        if !is_const_list(decl.parent()) {
            self.refuse_pattern(name);
            self.add_error(format!("The destructuring '{text}' declares its names with let or var. A destructured name is a read-only alias of the field it names: destructure with const, or declare a let per value (`let a = data.a`)."));
            return None;
        }
        let init = init.map(strip);
        let call = awaited_call(init);
        if let Some(i) = init.filter(|i| ast::is_identifier(*i)) {
            if self.is_input_param_node(i) && self.input_reassigned() {
                self.refuse_pattern(name);
                let param = i.text();
                self.add_error(format!("The destructuring '{text}' reads the input parameter '{param}', which this workflow also assigns to. A destructured name reads the field wherever it is used, so it would not follow the new value. Destructure the value you assign instead (`const {{ a }} = await workflow.do(...)`), or stop reassigning '{param}'."));
                return None;
            }
            if self.is_input_param_node(i) {
                self.consumed.insert(i);
                return self.bind_pattern(decl, name, Alias { root: "data", key: String::new(), path: vec![] }, i.text());
            }
        }
        if let Some(call) = call.filter(|c| is_workflow_do_call(*c) || is_scenario_step_call(*c)) {
            if !self.check_pattern(decl, name) {
                self.refuse_pattern(name);
                return None;
            }
            let key = self.fresh_key("result");
            let step = if is_scenario_step_call(call) {
                self.extract_scenario_step(call, Js::from(key.as_str()))
            } else {
                self.extract_rpc_step(call, Js::from(key.as_str()))
            };
            let Some(mut step) = step else {
                self.refuse_pattern(name);
                return None;
            };
            self.touch_type(decl);
            self.bind_step_output(&mut step, &key, false);
            if let Some(guard) = self.bind_pattern(decl, name, Alias { root: "step", key, path: vec![] }, "(intermediate value)") {
                self.trailing.push(guard);
            }
            return Some(step);
        }
        if let Some(call) = call.filter(|c| {
            is_workflow_wait_for_call(*c)
                || is_workflow_approval_call(*c)
                || is_parallel_group(*c)
                || is_parallel_fanout(*c)
                || !is_scenario_expect_step(*c).is_empty()
        }) {
            self.refuse_pattern(name);
            let callee = node_text(call.expression().unwrap());
            self.add_error(format!("Destructuring a step result is not supported for {callee}(...): only an awaited workflow.do result can be destructured. Assign it to a variable first (e.g. `const result = await {callee}(...)`) and read its properties."));
            return None;
        }
        self.refuse_pattern(name);
        let source = init.map(get_source_text).unwrap_or_default();
        self.add_error(format!("The destructuring '{text}' reads from '{}'. A DSL workflow destructures only its input parameter (`const {{ a }} = data`) or an awaited step result (`const {{ a }} = await workflow.do(...)`). Reach a nested field with a nested pattern (`const {{ customer: {{ id }} }} = data`), or bind the value to a const and read its fields.", utf16_prefix(&source, 60)));
        None
    }

    /// `id` is the workflow's input parameter itself, not a name that shadows
    /// it (Go `isInputParamNode`).
    /// The body assigns to the input parameter somewhere, with =, a compound
    /// assignment, ++ or -- (Go `inputReassigned`).
    fn input_reassigned(&mut self) -> bool {
        let params = self.arrow.parameters();
        if params.len() < 2 || !params[1].name().is_some_and(ast::is_identifier) {
            return false;
        }
        let param = params[1];
        fn visit(d: &mut Dsl<'_, '_>, n: P<Node>, param: P<Node>, found: &mut bool) {
            if *found {
                return;
            }
            let mut is_input = |x: P<Node>| {
                let x = strip(x);
                ast::is_identifier(x) && d.decl_of(x) == Some(param)
            };
            let hit = if ast::is_binary_expression(n) {
                let be = n.as_binary_expression();
                ast::is_assignment_operator(be.operator_token().kind()) && is_input(be.left())
            } else if ast::is_prefix_unary_expression(n) {
                let pu = n.as_prefix_unary_expression();
                matches!(pu.operator(), Kind::PlusPlusToken | Kind::MinusMinusToken) && is_input(pu.operand())
            } else if ast::is_postfix_unary_expression(n) {
                let pu = n.as_postfix_unary_expression();
                matches!(pu.operator(), Kind::PlusPlusToken | Kind::MinusMinusToken) && is_input(pu.operand())
            } else {
                false
            };
            if hit {
                *found = true;
                return;
            }
            n.for_each_child(&mut |ch| {
                visit(d, ch, param, found);
                false
            });
        }
        let mut found = false;
        let body = self.arrow.body().unwrap();
        visit(self, body, param, &mut found);
        found
    }

    fn is_input_param_node(&mut self, id: P<Node>) -> bool {
        let params = self.arrow.parameters();
        params.len() >= 2 && self.decl_of(id) == Some(params[1])
    }

    /// Refuses what a destructuring would do that a path read does not: a
    /// default, a rest element, an array pattern or a computed key (Go
    /// `checkPattern`).
    fn check_pattern(&mut self, owner: P<Node>, pattern: P<Node>) -> bool {
        let owner = if ast::is_variable_declaration(owner) { owner.parent().unwrap() } else { owner };
        let text = utf16_prefix(node_text(owner), 60);
        if ast::is_array_binding_pattern(pattern) {
            self.add_error(format!("The destructuring '{text}' nests an array pattern, which DSL workflows do not support. Read the elements by index instead, e.g. `const first = data.items[0]`."));
            return false;
        }
        for el in pattern.elements() {
            let el = *el;
            let b = el.as_binding_element();
            let el_name = el.name().unwrap();
            if b.dot_dot_dot_token().is_some() {
                self.add_error(format!("The destructuring '{text}' collects the remaining fields with '...{}', which the workflow graph cannot express. Destructure the fields you need by name, or read the whole value instead.", node_text(el_name)));
                return false;
            }
            if el.initializer().is_some() {
                self.add_error(format!("The destructuring '{text}' gives '{}' a default value. A default applies only when the field is undefined, which the workflow graph has no exact expression for. Destructure without the default and handle the missing value where it is read (e.g. `a === undefined ? 1 : a`).", node_text(el_name)));
                return false;
            }
            if let Some(prop) = b.property_name() {
                if !ast::is_identifier(prop) && !ast::is_string_literal(prop) {
                    self.add_error(format!("The destructuring '{text}' uses the computed key '{}'. Destructure by a fixed property name, or read the value by index (e.g. `data[key]`).", node_text(prop)));
                    return false;
                }
            }
            let key = pattern_key(el);
            if matches!(key.as_str(), "__proto__" | "constructor" | "prototype") {
                self.add_error(format!("The destructuring '{text}' reads '{key}', which reaches the prototype and is not allowed in DSL workflows. Destructure the value's own fields."));
                return false;
            }
            if is_workflow_wire_identifier(el_name) {
                self.add_error(format!("The destructuring '{text}' binds '{0}', the name a DSL body calls its steps on. Bind the field to another name (`{{ {0}: other }}`).", el_name.text()));
                return false;
            }
            if !ast::is_identifier(el_name) && !self.check_pattern(owner, el_name) {
                return false;
            }
        }
        true
    }

    /// Binds every name of a refused destructuring, so a read of one adds no
    /// second error to the refusal (Go `refusePattern`).
    fn refuse_pattern(&mut self, pattern: P<Node>) {
        for el in pattern.elements() {
            let el = *el;
            if !ast::is_binding_element(el) {
                continue;
            }
            let n = el.name().unwrap();
            if ast::is_identifier(n) {
                self.aliases.insert(el, Alias { root: "data", key: String::new(), path: vec![Js::from(n.text())] });
            } else {
                self.refuse_pattern(n);
            }
        }
    }

    /// Makes every name of an object pattern an alias of the path it names
    /// under `base`, and returns the guard that throws where the destructuring
    /// would; `None` when the pattern is refused. `label` names `base` in the
    /// message (Go `bindPattern`).
    fn bind_pattern(&mut self, owner: P<Node>, pattern: P<Node>, base: Alias, label: &str) -> Option<JsObj> {
        if !self.check_pattern(owner, pattern) {
            self.refuse_pattern(pattern);
            return None;
        }
        fn bind(d: &mut Dsl<'_, '_>, p: P<Node>, path: &[Js], prop: &str, base: &Alias, label: &str, branches: &mut Vec<JsObj>) {
            branches.push(destructure_guard_arm(p, &Alias { root: base.root, key: base.key.clone(), path: path.to_vec() }, label, prop));
            for el in p.elements() {
                let el = *el;
                let b = el.as_binding_element();
                let name = el.name().unwrap();
                let key = b.property_name().unwrap_or(name);
                let mut at = path.to_vec();
                at.push(Js::from(key.text()));
                if ast::is_identifier(name) {
                    d.aliases.insert(el, Alias { root: base.root, key: base.key.clone(), path: at });
                } else {
                    bind(d, name, &at, key.text(), base, label, branches);
                }
            }
        }
        let mut branches = vec![];
        bind(self, pattern, &[], "", &base, label, &mut branches);
        Some(jo!("type" => "branch", "branches" => branches, "elseSteps" => Js::Undef))
    }

    fn extract_expression_statement(&mut self, stmt: P<Node>) -> Option<JsObj> {
        let mut expr = stmt.expression().unwrap();
        while ast::is_parenthesized_expression(expr) {
            expr = expr.expression().unwrap();
        }
        if self.strict && ast::is_binary_expression(expr) && ast::is_assignment_operator(expr.as_binary_expression().operator_token().kind()) {
            let be = expr.as_binary_expression();
            if !ast::is_identifier(strip(be.left())) && (!spec_step_call(be.right()).is_empty() || spec_is_promise_all_shape(be.right())) {
                self.add_error(format!(
                    "The assignment '{}' writes a step result into '{}', which the workflow graph cannot hold: the step would run and the property keep its old value. Bind the result to its own name first (`const result = await workflow.do(...)`) and read that, or assign the name to the property of a let (`cur.x = result`).",
                    utf16_prefix(node_text(stmt), 60),
                    utf16_prefix(node_text(be.left()), 40)
                ));
                return None;
            }
        }
        if let Some(st) = self.extract_scenario_context_write(expr) {
            return Some(st);
        }
        if self.strict {
            if let Some(st) = self.extract_state_update(expr) {
                return Some(st);
            }
        }
        let mut output_var = String::new();
        let mut has_output = false;
        // An assignment to a variable in state writes the step result there.
        let mut state_bound = false;
        if ast::is_binary_expression(expr) && expr.as_binary_expression().operator_token().kind() == Kind::EqualsToken {
            let be = expr.as_binary_expression();
            if self.alias_of(be.left()).is_some() {
                self.add_error(format!(
                    "The assignment '{}' writes to '{}', a destructured name. A destructured name is a read-only alias of the field it names: bind the new value to a new name.",
                    utf16_prefix(node_text(stmt), 60),
                    be.left().text()
                ));
                return None;
            }
            if ast::is_identifier(be.left()) {
                self.consumed.extend([expr, be.left()]);
                output_var = self.key_of(be.left());
                has_output = true;
                state_bound = self.is_state_bound(&output_var);
                if self.context_vars.has(&output_var) {
                    let rhs_call = awaited_call(Some(be.right()));
                    if rhs_call.is_none_or(|c| !(is_workflow_do_call(c) || is_workflow_wait_for_call(c) || is_workflow_approval_call(c))) {
                        if let Some(lit) = extract_literal_value(be.right()) {
                            let e = self.expr_tree(be.right());
                            return Some(jo!("type" => "set", "variable" => output_var, "value" => lit, "expr" => e));
                        }
                        let e = self.expr_tree(be.right());
                        return Some(jo!("type" => "set", "variable" => output_var, "expression" => get_source_text(be.right()), "expr" => e));
                    }
                }
            }
            expr = be.right();
        }
        let Some(call) = awaited_call(Some(expr)) else {
            if self.strict && has_output && self.scope.output_vars.contains(&output_var) {
                self.add_error(format!(
                    "The assignment '{}' reassigns '{}', which holds a step result: later reads of it would still see the step result, not the new value. Declare it with a default (let {} = 0) before the step, or bind the new value to a new name.",
                    utf16_prefix(node_text(stmt), 60),
                    output_var,
                    output_var
                ));
            }
            return None;
        };
        let ov = if has_output && !state_bound { Js::from(output_var.as_str()) } else { Js::Undef };
        if self.scenario && is_scenario_run_scheduled_task(call) {
            return self.extract_run_scheduled_task(call);
        }
        if self.scenario && !is_scenario_expect_step(call).is_empty() {
            let mut step = self.extract_scenario_expect(call, ov);
            if has_output && !output_var.is_empty() {
                if let Some(st) = step.as_mut() {
                    self.touch_type(expr);
                    self.bind_step_output(st, &output_var, state_bound);
                }
            }
            return step;
        }
        if is_workflow_do_call(call) || is_scenario_step_call(call) {
            let mut step = if is_scenario_step_call(call) {
                self.extract_scenario_step(call, ov)
            } else {
                self.extract_rpc_step(call, ov)
            };
            if has_output && !output_var.is_empty() {
                if let Some(st) = step.as_mut() {
                    self.touch_type(expr);
                    self.bind_step_output(st, &output_var, state_bound);
                }
            }
            return step;
        }
        if is_workflow_wait_for_call(call) {
            let mut step = self.extract_wait_for_step(call, ov);
            if has_output && !output_var.is_empty() {
                if let Some(st) = step.as_mut() {
                    self.touch_type(expr);
                    self.bind_step_output(st, &output_var, state_bound);
                }
            }
            return step;
        }
        if is_workflow_sleep_call(call) {
            return self.extract_sleep_step(call);
        }
        if is_workflow_suspend_call(call) {
            return self.extract_suspend_step(call);
        }
        if is_workflow_milestone_call(call) {
            return self.extract_milestone_step(call);
        }
        if is_workflow_approval_call(call) {
            let approval_var = if state_bound { "" } else { output_var.as_str() };
            let mut step = self.extract_approval_step(call, approval_var);
            if !output_var.is_empty() {
                if let Some(st) = step.as_mut() {
                    self.touch_type(expr);
                    self.bind_step_output(st, &output_var, state_bound);
                }
            }
            return step;
        }
        if is_parallel_fanout(call) || is_parallel_group(call) {
            let step = if is_parallel_fanout(call) {
                self.extract_parallel_fanout(call)
            } else {
                self.extract_parallel_group(call)
            };
            return match step {
                Some(mut st) if has_output && !output_var.is_empty() => {
                    self.touch_type(expr);
                    self.bind_step_output(&mut st, &output_var, state_bound);
                    if !state_bound {
                        st.set("outputVar", output_var.as_str());
                    }
                    Some(st)
                }
                other => other,
            };
        }
        None
    }

    fn extract_branch(&mut self, stmt: P<Node>) -> JsObj {
        let mut branches = vec![];
        let mut else_steps = Js::Undef;
        let mut current = Some(stmt);
        while let Some(cur) = current {
            self.consumed.insert(cur);
            let is = cur.as_if_statement();
            let cond = parse_condition(is.expression());
            let cond_expr = self.expr_tree(is.expression());
            let then = is.then_statement();
            let steps = if ast::is_block(then) {
                self.extract_steps(then, true)
            } else {
                self.extract_steps_from_statement(then)
            };
            branches.push(jo!("condition" => cond, "conditionExpr" => cond_expr, "steps" => steps));
            match is.else_statement() {
                None => current = None,
                Some(e) if ast::is_if_statement(e) => current = Some(e),
                Some(e) => {
                    let steps = if ast::is_block(e) {
                        self.extract_steps(e, true)
                    } else {
                        self.extract_steps_from_statement(e)
                    };
                    else_steps = Js::from(steps);
                    current = None;
                }
            }
        }
        jo!("type" => "branch", "branches" => branches, "elseSteps" => else_steps)
    }

    fn extract_steps_from_statement(&mut self, stmt: P<Node>) -> Vec<JsObj> {
        self.scope.depth += 1;
        let steps = self.extract_checked_all(stmt);
        self.scope.depth -= 1;
        steps
    }

    fn extract_switch(&mut self, stmt: P<Node>) -> JsObj {
        let ss = stmt.as_switch_statement();
        let expression = get_source_text(ss.expression());
        let expr_tree = self.expr_tree(ss.expression());
        let mut cases = vec![];
        let mut default_steps = Js::Undef;
        for clause in ss.case_block().as_case_block().clauses().nodes() {
            let cl = clause.as_case_or_default_clause();
            if clause.kind() == Kind::CaseClause {
                let (value, expr) = extract_case_value(cl.expression().unwrap());
                let steps = self.extract_case_steps(cl.statements().nodes());
                let breaks = steps.is_empty() && !cl.statements().nodes().is_empty();
                let mut entry = jo!("value" => value, "expression" => expr, "steps" => steps);
                if breaks {
                    entry.set("breaks", true);
                }
                cases.push(entry);
            } else {
                default_steps = Js::from(self.extract_case_steps(cl.statements().nodes()));
            }
        }
        jo!("type" => "switch", "expression" => expression, "expr" => expr_tree, "cases" => cases, "defaultSteps" => default_steps)
    }

    fn extract_case_steps(&mut self, stmts: &[P<Node>]) -> Vec<JsObj> {
        let mut steps = vec![];
        self.scope.depth += 1;
        for stmt in stmts {
            if stmt.kind() == Kind::BreakStatement {
                break;
            }
            let all = self.extract_checked_all(*stmt);
            steps.extend(all);
        }
        self.scope.depth -= 1;
        steps
    }

    fn extract_array_filter(&mut self, call: P<Node>, output_var: &str) -> Option<JsObj> {
        let (source_var, item_var, cond) = arrow_item_predicate(call)?;
        Some(jo!("type" => "filter", "sourceVar" => source_var, "itemVar" => item_var, "condition" => cond, "outputVar" => output_var, "expr" => self.expr_tree(call)))
    }

    fn extract_array_predicate(&mut self, call: P<Node>, output_var: &str) -> Option<JsObj> {
        let mode = property_call_name(call);
        let (source_var, item_var, cond) = arrow_item_predicate(call)?;
        Some(jo!("type" => "arrayPredicate", "mode" => mode, "sourceVar" => source_var, "itemVar" => item_var, "condition" => cond, "outputVar" => output_var, "expr" => self.expr_tree(call)))
    }

    fn extract_output_binding(&mut self, expr: P<Node>) -> JsObj {
        if let Some(a) = self.alias_of(expr) {
            if let Some(src) = a.input_source() {
                return src;
            }
            return jo!("from" => "expression", "expression" => get_source_text(expr));
        }
        if ast::is_property_access_expression(expr) && self.alias_of(expr.expression().unwrap()).is_some() {
            return jo!("from" => "expression", "expression" => get_source_text(expr));
        }
        if ast::is_property_access_expression(expr) {
            let prop_path = expr.name().unwrap().text();
            let recv = expr.expression().unwrap();
            // TS compares a null objName to a null inputParamName, so a non-identifier
            // receiver in a workflow without an input parameter reads as input.
            if !ast::is_identifier(recv) && self.scope.input_param_name.is_none() {
                return jo!("from" => "input", "path" => prop_path);
            }
            if ast::is_identifier(recv) {
                let obj_name = self.key_of(recv);
                let obj_name = obj_name.as_str();
                if self.scope.output_vars.contains(obj_name) {
                    return jo!("from" => "outputVar", "name" => obj_name, "path" => prop_path);
                }
                if self.is_state_var(obj_name) {
                    return jo!("from" => "stateVar", "name" => obj_name, "path" => prop_path);
                }
                if self.is_input_param(obj_name) {
                    return jo!("from" => "input", "path" => prop_path);
                }
            }
        }
        if ast::is_identifier(expr) {
            let name = self.key_of(expr);
            let name = name.as_str();
            if self.scope.output_vars.contains(name) {
                return jo!("from" => "outputVar", "name" => name);
            }
            if self.is_state_var(name) {
                return jo!("from" => "stateVar", "name" => name);
            }
            if self.is_input_param(name) {
                return jo!("from" => "input", "path" => name);
            }
        }
        if let Some(v) = literal_scalar(expr) {
            return jo!("from" => "literal", "value" => v);
        }
        jo!("from" => "expression", "expression" => get_source_text(expr))
    }

    fn extract_return(&mut self, stmt: P<Node>) -> Option<JsObj> {
        let expr = stmt.expression()?;
        if let Some(call) = call_of(expr) {
            if is_workflow_do_call(call) {
                let mut step = self.extract_rpc_step(call, Js::Undef)?;
                step.set("returns", Js::Bool(true));
                return Some(step);
            }
            if is_workflow_sleep_call(call) {
                return self.extract_sleep_step(call);
            }
        }
        let output_expr = self.expr_tree(expr);
        if ast::is_identifier(expr) {
            let name = self.key_of(expr);
            let name = name.as_str();
            if self.scope.output_vars.contains(name) || self.is_state_var(name) {
                return Some(jo!("type" => "return", "outputs" => JsObj::new(), "spread" => vec![name.to_string()], "outputExpr" => output_expr));
            }
            return Some(jo!("type" => "return", "outputs" => JsObj::new(), "outputExpr" => output_expr));
        }
        if !ast::is_object_literal_expression(expr) {
            return Some(jo!("type" => "return", "outputs" => JsObj::new(), "outputExpr" => output_expr));
        }
        let mut outputs = JsObj::new();
        let mut spread: Vec<String> = vec![];
        for p in expr.properties() {
            if ast::is_property_assignment(*p) || ast::is_shorthand_property_assignment(*p) {
                if !p.name().is_some_and(ast::is_identifier) {
                    continue;
                }
                let prop_name = p.name().unwrap().text();
                let binding = if ast::is_shorthand_property_assignment(*p) && self.alias_of(p.name().unwrap()).is_some() {
                    self.extract_output_binding(p.name().unwrap())
                } else if ast::is_shorthand_property_assignment(*p) {
                    let key = self.key_of(p.name().unwrap());
                    if self.scope.output_vars.contains(&key) {
                        jo!("from" => "outputVar", "name" => key.as_str())
                    } else if self.is_state_var(&key) {
                        jo!("from" => "stateVar", "name" => key.as_str())
                    } else {
                        jo!("from" => "input", "path" => prop_name)
                    }
                } else {
                    self.extract_output_binding(p.initializer().unwrap())
                };
                outputs.set(prop_name, binding);
            } else if ast::is_spread_assignment(*p) && p.expression().is_some_and(ast::is_identifier) {
                spread.push(p.expression().unwrap().text().to_string());
            }
        }
        let mut ret = jo!("type" => "return", "outputs" => outputs, "outputExpr" => output_expr);
        if !spread.is_empty() {
            ret.set("spread", spread);
        }
        Some(ret)
    }

    /// An object of input sources, "passthrough" or undefined.
    pub(super) fn extract_input_sources(&mut self, n: P<Node>) -> Js {
        if ast::is_identifier(n) && (self.is_input_param(n.text()) || { let k = self.key_of(n); self.scope.output_vars.contains(&k) }) {
            return Js::from("passthrough");
        }
        if !ast::is_object_literal_expression(n) {
            return Js::Undef;
        }
        let mut inputs = JsObj::new();
        for p in n.properties() {
            if !ast::is_property_assignment(*p) && !ast::is_shorthand_property_assignment(*p) {
                continue;
            }
            if !p.name().is_some_and(ast::is_identifier) {
                continue;
            }
            let prop_name = p.name().unwrap().text();
            let alias = if ast::is_shorthand_property_assignment(*p) { self.alias_of(p.name().unwrap()) } else { None };
            let source = if let Some(a) = alias {
                a.input_source()
            } else if ast::is_shorthand_property_assignment(*p) {
                let key = self.key_of(p.name().unwrap());
                Some(if self.scope.loop_vars.contains(prop_name) {
                    jo!("from" => "item", "path" => prop_name)
                } else if self.scope.output_vars.contains(&key) {
                    jo!("from" => "outputVar", "name" => key.as_str())
                } else if self.is_state_var(&key) {
                    jo!("from" => "stateVar", "name" => key.as_str())
                } else if let Some(v) = self.resolve_constant_value(p.name().unwrap()) {
                    jo!("from" => "literal", "value" => v)
                } else {
                    jo!("from" => "input", "path" => prop_name)
                })
            } else {
                self.extract_input_source(p.initializer().unwrap())
            };
            if let Some(source) = source {
                inputs.set(prop_name, source);
            }
        }
        if inputs.defined_len() == 0 { Js::Undef } else { Js::Obj(inputs) }
    }

    fn extract_input_source(&mut self, n: P<Node>) -> Option<JsObj> {
        if let Some(a) = self.alias_of(n) {
            return a.input_source();
        }
        if ast::is_property_access_expression(n) && self.alias_of(n.expression().unwrap()).is_some() {
            return None;
        }
        if ast::is_property_access_expression(n) && n.expression().is_some_and(ast::is_identifier) {
            let obj_name = n.expression().unwrap().text();
            let obj_key = self.key_of(n.expression().unwrap());
            let prop_name = n.name().unwrap().text();
            if self.is_input_param(obj_name) {
                return Some(jo!("from" => "input", "path" => prop_name));
            }
            if self.scope.loop_vars.contains(obj_name) {
                return Some(jo!("from" => "item", "path" => prop_name));
            }
            if self.scope.output_vars.contains(&obj_key) {
                return Some(jo!("from" => "outputVar", "name" => obj_key.as_str(), "path" => prop_name));
            }
            if self.is_state_var(&obj_key) {
                return Some(jo!("from" => "stateVar", "name" => obj_key.as_str(), "path" => prop_name));
            }
        }
        if ast::is_identifier(n) {
            let name = n.text();
            let key = self.key_of(n);
            if self.scope.loop_vars.contains(name) {
                return Some(jo!("from" => "item", "path" => name));
            }
            if self.scope.output_vars.contains(&key) {
                return Some(jo!("from" => "outputVar", "name" => key.as_str()));
            }
            if self.is_state_var(&key) {
                return Some(jo!("from" => "stateVar", "name" => key.as_str()));
            }
            if let Some(v) = self.resolve_constant_value(n) {
                return Some(jo!("from" => "literal", "value" => v));
            }
            return Some(jo!("from" => "input", "path" => name));
        }
        if let Some(v) = literal_scalar(n) {
            return Some(jo!("from" => "literal", "value" => v));
        }
        if ast::is_object_literal_expression(n) {
            let mut obj = JsObj::new();
            for p in n.properties() {
                if ast::is_property_assignment(*p) && p.name().is_some_and(ast::is_identifier) {
                    if let Some(src) = self.extract_input_source(p.initializer().unwrap()) {
                        obj.set(p.name().unwrap().text(), input_source_to_inline_value(&src));
                    }
                }
            }
            return Some(jo!("from" => "literal", "value" => obj));
        }
        if ast::is_array_literal_expression(n) {
            let mut arr = vec![];
            for el in n.elements() {
                if let Some(src) = self.extract_input_source(*el) {
                    arr.push(input_source_to_inline_value(&src));
                }
            }
            return Some(jo!("from" => "literal", "value" => Js::Arr(arr)));
        }
        if ast::is_no_substitution_template_literal(n) {
            return Some(jo!("from" => "literal", "value" => n.text()));
        }
        if ast::is_template_expression(n) {
            let te = n.as_template_expression();
            let mut parts = vec![te.head().text().to_string()];
            let mut exprs: Vec<JsObj> = vec![];
            for span in te.template_spans().nodes() {
                let sp = span.as_template_span();
                if let Some(src) = self.extract_input_source(sp.expression()) {
                    exprs.push(src);
                } else {
                    exprs.push(jo!("from" => "literal", "value" => get_source_text(sp.expression())));
                }
                parts.push(sp.literal().text().to_string());
            }
            return Some(jo!("from" => "template", "parts" => parts, "expressions" => exprs));
        }
        None
    }

    /// Resolves an identifier naming a `const` with a fully literal initializer
    /// to that value.
    fn resolve_constant_value(&mut self, id: P<Node>) -> Option<Js> {
        let sym = self.s.symbol_at(id)?;
        let decl = sym.value_declaration().or_else(|| sym.declarations().first().copied())?;
        if !ast::is_variable_declaration(decl) {
            return None;
        }
        let list = decl.parent()?;
        if !ast::is_variable_declaration_list(list) || !list.flags().intersects(NodeFlags::Const) {
            return None;
        }
        extract_literal_value(decl.initializer()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_values_of_input_sources() {
        let lit = jo!("from" => "literal", "value" => 3.0);
        assert_eq!(input_source_to_inline_value(&lit), Js::Num(3.0));
        let item = jo!("from" => "item", "path" => "id");
        assert_eq!(
            input_source_to_inline_value(&item).to_value().unwrap().to_string(),
            r#"{"$ref":"$item","path":"id"}"#
        );
        let tpl = jo!("from" => "template", "parts" => vec!["a".to_string(), "".to_string()], "expressions" => vec![jo!("from" => "input", "path" => "x")]);
        assert_eq!(
            input_source_to_inline_value(&tpl).to_value().unwrap().to_string(),
            r#"{"$template":{"parts":["a",""],"expressions":[{"$ref":"trigger","path":"x"}]}}"#
        );
    }
}
