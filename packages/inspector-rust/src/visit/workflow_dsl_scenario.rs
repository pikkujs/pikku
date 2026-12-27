//! Port of Go `visit/workflow_dsl_scenario.go`: the scenario calls a compiled
//! scenario body adds to the workflow DSL (expectError, expectService,
//! expectScore, runScheduledTask, `scenario.context` writes) and the options
//! `{ virtualUser }` every scenario call takes.

use tsrs_ast::{self as ast, Kind, Node};
use tsrs_core::P;

use super::workflow_dsl_exact::{is_prop_key, member_key};
use super::workflow_dsl::Dsl;
use super::workflow_dsl_expr::assign_target;
use super::workflow_dsl_patterns::*;
use super::workflow_dsl_spec::strip;
use super::workflow_jsobj::{Js, JsObj, jo};
use crate::tsutil::node_text;

pub(super) fn is_const_list(list: Option<P<Node>>) -> bool {
    list.is_some_and(|l| ast::is_variable_declaration_list(l) && l.flags().intersects(tsrs_ast::NodeFlags::Const))
}

/// The wire methods a scenario may call: the scenario API. Nothing else
/// compiles to a wireCall.
const SCENARIO_WIRE_METHODS: [&str; 10] = [
    "do",
    "given",
    "when",
    "then",
    "expectEventually",
    "expectError",
    "expectService",
    "expectScore",
    "runScheduledTask",
    "setContext",
];

/// The `wireCall` of a step: `wire[method](...args, options)`.
pub(super) fn wire_call(method: &str, args: Vec<Js>, options: Js) -> JsObj {
    assert!(SCENARIO_WIRE_METHODS.contains(&method), "wireCall: '{method}' is not a scenario wire method");
    jo!("method" => method, "args" => Js::Arr(args), "options" => options)
}

/// An argument keeps its place when a later one is given: an absent input is `undefined`.
pub(super) fn positional(tree: Js) -> Js {
    if tree.is_undef() { Js::Arr(vec![Js::from("undef")]) } else { tree }
}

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
        self.consumed.insert(opt);
        let allowed = option_keys(method);
        for p in opt.properties() {
            let p = *p;
            let shorthand_virtual_user = ast::is_shorthand_property_assignment(p) && p.name().unwrap().text() == "virtualUser";
            let ok = shorthand_virtual_user
                || (ast::is_property_assignment(p)
                    && p.name().is_some_and(|n| ast::is_identifier(n) || ast::is_string_literal(n))
                    && allowed.contains(&p.name().unwrap().text()));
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

    /// The options of a scenario call as one expression tree: `virtualUser` as
    /// the literal name of the virtual user it resolved to, every other option
    /// as the tree of its value. Undefined when the call has none.
    pub(super) fn scenario_options_tree(&mut self, opt: Option<P<Node>>, vu: &Js) -> Js {
        let Some(opt) = opt else { return Js::Undef };
        if opt.properties().is_empty() {
            return Js::Undef;
        }
        let mut out = vec![Js::from("obj")];
        for p in opt.properties() {
            let p = *p;
            if ast::is_shorthand_property_assignment(p) || (ast::is_property_assignment(p) && is_prop_key(p.name(), "virtualUser")) {
                if !vu.is_undef() {
                    out.push(Js::Arr(vec![Js::from("virtualUser"), vu.clone()]));
                }
            } else if ast::is_property_assignment(p) {
                if let Some(key) = member_key(p.name()) {
                    let tree = self.expr_tree(p.initializer().unwrap());
                    out.push(Js::Arr(vec![Js::from(key), tree]));
                }
            }
        }
        Js::Arr(out)
    }

    /// The name of the virtual user a call runs as. In a scenario a
    /// `virtualUser` that is not `virtualUsers.x` (the scenario's own binding)
    /// or a name taken from it is an error: the call would otherwise run as
    /// nobody, or as whoever a lookalike names.
    pub(super) fn virtual_user_option(&mut self, opt: Option<P<Node>>) -> Js {
        if !self.scenario {
            if let Some(opt) = opt.filter(|o| ast::is_object_literal_expression(*o)) {
                for p in opt.properties() {
                    let p = *p;
                    if (ast::is_property_assignment(p) || ast::is_shorthand_property_assignment(p))
                        && is_prop_key(p.name(), "virtualUser")
                    {
                        self.add_error("The step option 'virtualUser' can't be expressed in a DSL workflow: virtual users belong to pikkuScenario, and a graph step would run without it. Move the call into a pikkuScenario.");
                        break;
                    }
                }
            }
            return Js::Undef;
        }
        let Some(opt) = opt else { return Js::Undef };
        for p in opt.properties() {
            let p = *p;
            let (found, shown) = if ast::is_property_assignment(p) && is_prop_key(p.name(), "virtualUser") {
                let init = p.initializer().unwrap();
                self.consume_path(init);
                (self.virtual_user_name_of(init), spec_text(init))
            } else if ast::is_shorthand_property_assignment(p) && p.name().unwrap().text() == "virtualUser" {
                self.consumed.insert(p.name().unwrap());
                let sym = self.s.checker.get_shorthand_assignment_value_symbol(Some(p));
                (self.virtual_user_name_of_symbol(sym), "virtualUser".to_string())
            } else {
                continue;
            };
            match found {
                Some(name) => return Js::from(name),
                None => self.add_error(format!(
                    "The virtualUser '{shown}' is not a virtual user the graph can name. Write virtualUsers.<name>, or a name destructured from virtualUsers."
                )),
            }
        }
        Js::Undef
    }

    /// `n` is the `virtualUsers` the scenario's third parameter binds
    /// (`{ scenario, virtualUsers }`), not a lookalike.
    fn is_context_virtual_users(&mut self, n: P<Node>) -> bool {
        self.context_binding(n).as_deref() == Some("virtualUsers")
    }

    /// `n` is the run's wire the third parameter binds, `workflow` (or a
    /// scenario's `scenario`), under its own name (Go `isContextWire`).
    pub(super) fn is_context_wire(&mut self, n: P<Node>) -> bool {
        let named = |want: &str| {
            let s = strip(n);
            ast::is_identifier(s) && s.text() == want
        };
        match self.context_binding(n).as_deref() {
            Some("workflow") => named("workflow"),
            Some("scenario") => self.scenario && named("scenario"),
            _ => false,
        }
    }

    /// The property of the third parameter (`{ workflow }`, `{ scenario,
    /// virtualUsers }`) that the identifier `n` binds (Go `contextBinding`).
    fn context_binding(&mut self, n: P<Node>) -> Option<String> {
        let n = strip(n);
        if !ast::is_identifier(n) {
            return None;
        }
        let decl = self.binding_declaration(n)?;
        if !ast::is_binding_element(decl) || decl.as_binding_element().dot_dot_dot_token().is_some() || decl.initializer().is_some() {
            return None;
        }
        let pattern = decl.parent()?;
        if !ast::is_object_binding_pattern(pattern) {
            return None;
        }
        let param = pattern.parent()?;
        let params = self.arrow.parameters();
        if param.kind() != Kind::Parameter || param.parent() != Some(self.arrow) || params.len() < 3 || params[2] != param {
            return None;
        }
        let key = decl.as_binding_element().property_name().or_else(|| decl.name()).unwrap();
        if !ast::is_identifier(key) && !ast::is_string_literal(key) {
            return None;
        }
        Some(key.text().to_string())
    }

    fn binding_declaration(&mut self, n: P<Node>) -> Option<P<Node>> {
        let sym = self.s.symbol_at(n);
        Self::declaration_of(sym)
    }

    fn declaration_of(sym: Option<P<tsrs_ast::Symbol>>) -> Option<P<Node>> {
        let sym = sym?;
        sym.value_declaration().or_else(|| sym.declarations().first().copied())
    }

    /// Resolves a `virtualUser` value to the virtual user's id: `virtualUsers.x`,
    /// `virtualUsers['x']`, or a const name taken from them.
    fn virtual_user_name_of(&mut self, init: P<Node>) -> Option<String> {
        let init = strip(init);
        if ast::is_property_access_expression(init) {
            if self.is_context_virtual_users(init.expression().unwrap()) {
                return Some(init.name().unwrap().text().to_string());
            }
        } else if ast::is_element_access_expression(init) {
            let arg = init.as_element_access_expression().argument_expression();
            if ast::is_string_literal(arg) && self.is_context_virtual_users(init.expression().unwrap()) {
                return Some(arg.text().to_string());
            }
        } else if ast::is_identifier(init) {
            let sym = self.s.symbol_at(init);
            return self.virtual_user_name_of_symbol(sym);
        }
        None
    }

    fn virtual_user_name_of_symbol(&mut self, sym: Option<P<tsrs_ast::Symbol>>) -> Option<String> {
        let decl = Self::declaration_of(sym)?;
        if ast::is_variable_declaration(decl) && decl.name().is_some_and(ast::is_identifier) && is_const_list(decl.parent()) {
            let init = strip(decl.initializer()?);
            if ast::is_property_access_expression(init) || ast::is_element_access_expression(init) {
                return self.virtual_user_name_of(init);
            }
        } else if ast::is_binding_element(decl)
            && decl.name().is_some_and(ast::is_identifier)
            && decl.initializer().is_none()
            && decl.as_binding_element().dot_dot_dot_token().is_none()
        {
            let pattern = decl.parent()?;
            if !ast::is_object_binding_pattern(pattern) {
                return None;
            }
            let vd = pattern.parent()?;
            if !ast::is_variable_declaration(vd) || !is_const_list(vd.parent()) || !self.is_context_virtual_users(vd.initializer()?) {
                return None;
            }
            let key = decl.as_binding_element().property_name().or_else(|| decl.name()).unwrap();
            if ast::is_identifier(key) || ast::is_string_literal(key) {
                return Some(key.text().to_string());
            }
        }
        None
    }

    /// A declaration that only names virtual users, so it is not a step and not
    /// a workflow variable. A destructuring of virtualUsers that carries a
    /// default, a rest, a nested pattern or a computed key is an error.
    pub(super) fn is_virtual_user_name(&mut self, decl: P<Node>) -> bool {
        let name = decl.name().unwrap();
        if ast::is_object_binding_pattern(name) && decl.initializer().is_some_and(|i| self.is_context_virtual_users(i)) {
            for el in name.elements() {
                let el = *el;
                let prop = if ast::is_binding_element(el) { el.as_binding_element().property_name() } else { None };
                let bad = !ast::is_binding_element(el)
                    || el.as_binding_element().dot_dot_dot_token().is_some()
                    || el.initializer().is_some()
                    || !el.name().is_some_and(ast::is_identifier)
                    || prop.is_some_and(|p| !ast::is_identifier(p) && !ast::is_string_literal(p));
                if bad {
                    self.add_error(format!(
                        "The destructuring '{}' of virtualUsers may only name virtual users: no defaults, rest, nested patterns or computed keys.",
                        spec_text(decl)
                    ));
                    break;
                }
            }
            return true;
        }
        if ast::is_identifier(name) && is_const_list(decl.parent()) {
            if let Some(init) = decl.initializer().map(strip) {
                if ast::is_property_access_expression(init) || ast::is_element_access_expression(init) {
                    return self.virtual_user_name_of(init).is_some();
                }
            }
        }
        false
    }

    fn scenario_string_arg(&mut self, call: P<Node>, i: usize, what: &str) -> Option<String> {
        let args = call.arguments();
        if args.len() <= i {
            return None;
        }
        match self.exact_string(args[i]) {
            Some(v) => Some(v),
            None => {
                self.add_error(format!("The {what} of '{}' must be a string literal.", spec_text(call)));
                None
            }
        }
    }

    /// Compiles expectError, expectService and expectScore.
    pub(super) fn extract_scenario_expect(&mut self, call: P<Node>, output_var: Js) -> Option<JsObj> {
        self.consumed.insert(call);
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
        self.claim_step_name(call, &step_name);
        let name_expr = self.expr_tree(args[0]);
        let mut step = jo!("type" => method, "stepName" => step_name, "virtualUser" => vu.clone());
        let wire_args: Vec<Js> = match method {
            "expectError" => {
                let rpc = self.scenario_string_arg(call, 1, "RPC name")?;
                step.set("rpcName", Js::from(rpc.as_str()));
                vec![name_expr, Js::from(rpc), self.expr_tree(args[2])]
            }
            "expectService" => {
                let sm = self.scenario_string_arg(call, 1, "service method")?;
                vec![name_expr, Js::from(sm)]
            }
            _ => {
                let scorer = self.scenario_string_arg(call, 2, "scorer name")?;
                vec![name_expr, self.expr_tree(args[1]), Js::from(scorer)]
            }
        };
        if method != "expectService" {
            step.set("outputVar", output_var);
        }
        let tree = self.scenario_options_tree(opt, &vu);
        step.set("wireCall", wire_call(method, wire_args, tree));
        Some(step)
    }

    pub(super) fn extract_run_scheduled_task(&mut self, call: P<Node>) -> Option<JsObj> {
        self.consumed.insert(call);
        let args = call.arguments();
        if args.len() != 1 {
            self.add_error("scenario.runScheduledTask takes the name of the scheduled task.");
            return None;
        }
        let task = self.expr_tree(args[0]);
        Some(jo!("type" => "runScheduledTask", "wireCall" => wire_call("runScheduledTask", vec![task], Js::Undef)))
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
        let rest: Vec<String> = path[1..].to_vec();
        self.consumed.insert(expr);
        self.consume_path(be.left());
        let mut tree = vec![Js::from("arr")];
        tree.extend(rest.iter().map(|p| Js::from(p.as_str())));
        let value = self.expr_tree(be.right());
        Some(jo!("type" => "scenarioContext", "wireCall" => wire_call("setContext", vec![Js::Arr(tree), value], Js::Undef)))
    }
}
