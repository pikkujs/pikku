//! Port of Go `visit/workflow_dsl_expr.go`: compiles a TypeScript expression
//! into the workflow expression tree format the core evaluator runs
//! (packages/core/src/wirings/workflow/expr). A tree is a JSON value: a
//! literal, or an array `[op, ...args]`.

use tsrs_ast::{self as ast, Kind, Node, NodeFlags};
use tsrs_core::P;

use super::workflow_dsl::{Dsl, awaited_call, extract_literal_value};
use super::workflow_dsl_patterns::get_source_text;
use super::workflow_dsl_spec::strip;
use super::workflow_jsobj::{Js, JsObj, jo, js_number, utf16_prefix};
use crate::tsutil::node_text;

const KIND_DATA: &str = "data";
const KIND_STATE: &str = "state";
const KIND_STEP: &str = "step";
const KIND_ITEM: &str = "item";
const KIND_WIRE: &str = "wire";

/// `exprError`: the expression and why it has no tree.
pub(super) struct ExprError {
    expr: String,
    why: String,
}

impl ExprError {
    pub(super) fn message(&self) -> String {
        format!("The expression '{}' cannot be represented in the workflow graph: it {}.", self.expr, self.why)
    }
}

type R = Result<Js, ExprError>;

fn fail<T>(n: P<Node>, why: &str) -> Result<T, ExprError> {
    Err(ExprError { expr: utf16_prefix(&get_source_text(n), 60), why: why.to_string() })
}

fn op(name: &str, args: Vec<Js>) -> Js {
    let mut out = vec![Js::from(name)];
    out.extend(args);
    Js::Arr(out)
}

fn binary_op(k: Kind) -> Option<&'static str> {
    Some(match k {
        Kind::PlusToken => "+",
        Kind::MinusToken => "-",
        Kind::AsteriskToken => "*",
        Kind::SlashToken => "/",
        Kind::PercentToken => "%",
        Kind::EqualsEqualsEqualsToken => "===",
        Kind::ExclamationEqualsEqualsToken => "!==",
        Kind::EqualsEqualsToken => "==",
        Kind::ExclamationEqualsToken => "!=",
        Kind::LessThanToken => "<",
        Kind::LessThanEqualsToken => "<=",
        Kind::GreaterThanToken => ">",
        Kind::GreaterThanEqualsToken => ">=",
        Kind::AmpersandAmpersandToken => "&&",
        Kind::BarBarToken => "||",
        Kind::QuestionQuestionToken => "??",
        _ => return None,
    })
}

const STRING_METHODS: [&str; 10] =
    ["includes", "startsWith", "endsWith", "join", "slice", "split", "trim", "toLowerCase", "toUpperCase", "toFixed"];
const ARRAY_HELPERS: [&str; 5] = ["map", "filter", "some", "every", "find"];
const GLOBAL_FNS: [&str; 10] = [
    "JSON.stringify",
    "Object.keys",
    "Object.values",
    "Object.entries",
    "Math.min",
    "Math.max",
    "Math.round",
    "Math.floor",
    "Math.ceil",
    "Math.abs",
];

/// What a name stands for outside the lambdas of the expression itself.
pub(super) trait ExprEnv {
    fn consume(&mut self, _n: P<Node>) {}
    /// "data", "state", "step", "item" or "" for an unknown name.
    fn name_kind(&self, name: &str) -> &'static str;
    /// The tree of a module-level const with a literal value.
    fn module_const(&mut self, id: P<Node>) -> Option<Js>;
    /// The variable key an identifier names (its text unless the body
    /// declared more than one variable of that name).
    fn key(&mut self, id: P<Node>) -> String;
    /// The tree a destructured name reads.
    fn alias(&mut self, _id: P<Node>) -> Option<Js> {
        None
    }
    /// `obj.prop` reads a value the run's wire carries.
    fn wire_read(&mut self, _obj: P<Node>, _prop: &str) -> bool {
        false
    }
}

/// The values every run's wire carries.
const WIRE_READ_PROPS: &[&str] = &["runId", "name"];

/// Resolves names inside a DSL workflow body, innermost first: loop items,
/// step results, workflow variables, the input parameter.
struct DslEnv<'d, 'c, 'a>(&'d mut Dsl<'c, 'a>);

impl ExprEnv for DslEnv<'_, '_, '_> {
    fn consume(&mut self, n: P<Node>) { self.0.consumed.insert(n); }
    fn name_kind(&self, name: &str) -> &'static str {
        let d = &*self.0;
        if d.scenario
            && name == "virtualUsers"
            && !d.scope.loop_vars.contains(name)
            && !d.scope.output_vars.contains(name)
            && !d.is_state_var(name)
        {
            KIND_WIRE
        } else if d.scope.loop_vars.contains(name) {
            KIND_ITEM
        } else if d.scope.output_vars.contains(name) {
            KIND_STEP
        } else if d.is_state_var(name) {
            KIND_STATE
        } else if d.is_input_param(name) {
            KIND_DATA
        } else {
            ""
        }
    }

    fn module_const(&mut self, id: P<Node>) -> Option<Js> {
        self.0.module_const_tree(id, 0)
    }

    fn key(&mut self, id: P<Node>) -> String {
        self.0.key_of(id)
    }

    fn alias(&mut self, id: P<Node>) -> Option<Js> {
        self.0.alias_of(id).map(|a| a.tree())
    }

    fn wire_read(&mut self, obj: P<Node>, prop: &str) -> bool {
        WIRE_READ_PROPS.contains(&prop) && self.0.is_context_wire(obj)
    }
}

/// The initializer of a module-level const may use no names but other literal
/// constants.
struct ModuleConstEnv<'d, 'c, 'a> {
    dsl: &'d mut Dsl<'c, 'a>,
    depth: usize,
}

impl ExprEnv for ModuleConstEnv<'_, '_, '_> {
    fn name_kind(&self, _: &str) -> &'static str {
        ""
    }

    fn module_const(&mut self, id: P<Node>) -> Option<Js> {
        self.dsl.module_const_tree(id, self.depth)
    }

    fn key(&mut self, id: P<Node>) -> String {
        id.text().to_string()
    }
}

pub(super) struct ExprCompiler<'e, E: ExprEnv> {
    env: &'e mut E,
    locals: Vec<String>,
}

/// `compileExpr`: the tree of n, or the reason it has none.
pub(super) fn compile_expr<E: ExprEnv>(env: &mut E, n: P<Node>) -> R {
    ExprCompiler { env, locals: vec![] }.expr(n)
}

fn compile_lambda<E: ExprEnv>(env: &mut E, n: P<Node>) -> R {
    ExprCompiler { env, locals: vec![] }.lambda(n)
}

fn is_ref_node(t: &Js) -> bool {
    let Js::Arr(arr) = t else { return false };
    matches!(arr.first(), Some(Js::Str(s)) if matches!(s.as_str(), KIND_DATA | KIND_STATE | KIND_STEP | KIND_ITEM | KIND_WIRE))
}

impl<E: ExprEnv> ExprCompiler<'_, E> {
    fn is_local(&self, name: &str) -> bool {
        self.locals.iter().any(|l| l == name)
    }

    fn name_kind(&self, name: &str) -> &'static str {
        self.env.name_kind(name)
    }

    fn module_const(&mut self, id: P<Node>) -> Option<Js> {
        self.env.module_const(id)
    }

    fn expr(&mut self, n: P<Node>) -> R {
        let n = strip(n);
        self.env.consume(n);
        if ast::is_string_literal(n) || ast::is_no_substitution_template_literal(n) {
            return Ok(Js::from(n.text()));
        }
        if ast::is_numeric_literal(n) {
            return Ok(Js::Num(js_number(n.text())));
        }
        match n.kind() {
            Kind::TrueKeyword => return Ok(Js::Bool(true)),
            Kind::FalseKeyword => return Ok(Js::Bool(false)),
            Kind::NullKeyword => return Ok(Js::Null),
            _ => {}
        }
        if ast::is_identifier(n) {
            return self.ident(n);
        }
        if ast::is_property_access_expression(n) || ast::is_element_access_expression(n) {
            return self.member(n);
        }
        if ast::is_prefix_unary_expression(n) {
            return self.prefix_unary(n);
        }
        if ast::is_binary_expression(n) {
            let be = n.as_binary_expression();
            let Some(o) = binary_op(be.operator_token().kind()) else {
                return fail(
                    n,
                    &format!(
                        "uses the operator '{}', which the workflow expression format does not have",
                        node_text(be.operator_token())
                    ),
                );
            };
            let l = self.expr(be.left())?;
            let r = self.expr(be.right())?;
            return Ok(op(o, vec![l, r]));
        }
        if ast::is_conditional_expression(n) {
            let ce = n.as_conditional_expression();
            let c = self.expr(ce.condition())?;
            let t = self.expr(ce.when_true())?;
            let f = self.expr(ce.when_false())?;
            return Ok(op("?:", vec![c, t, f]));
        }
        if ast::is_template_expression(n) {
            let te = n.as_template_expression();
            let mut out = vec![Js::from("tpl"), Js::from(te.head().text())];
            for span in te.template_spans().nodes() {
                let sp = span.as_template_span();
                out.push(self.expr(sp.expression())?);
                out.push(Js::from(sp.literal().text()));
            }
            return Ok(Js::Arr(out));
        }
        if ast::is_array_literal_expression(n) {
            let mut out = vec![Js::from("arr")];
            for el in n.elements() {
                out.push(self.spreadable(*el)?);
            }
            return Ok(Js::Arr(out));
        }
        if ast::is_object_literal_expression(n) {
            return self.object(n);
        }
        if ast::is_call_expression(n) {
            return self.call(n);
        }
        fail(n, "is not an expression the workflow expression format can hold")
    }

    fn spreadable(&mut self, el: P<Node>) -> R {
        if ast::is_spread_element(el) {
            return Ok(op("...", vec![self.expr(el.expression().unwrap())?]));
        }
        if ast::is_omitted_expression(el) {
            return fail(el, "has an empty array element");
        }
        self.expr(el)
    }

    fn ident(&mut self, n: P<Node>) -> R {
        let name = n.text();
        if self.is_local(name) {
            return Ok(op(KIND_ITEM, vec![Js::from(name)]));
        }
        if let Some(t) = self.env.alias(n) {
            return Ok(t);
        }
        let key = self.env.key(n);
        match self.name_kind(&key) {
            // The scenario's `virtualUsers`: the run's wire carries it.
            KIND_WIRE => return Ok(Js::Arr(vec![Js::from(KIND_WIRE), Js::from("virtualUsers")])),
            KIND_DATA => return Ok(Js::Arr(vec![Js::from(KIND_DATA)])),
            "" => {}
            k => return Ok(op(k, vec![Js::from(key.as_str())])),
        }
        if name == "undefined" {
            return Ok(Js::Arr(vec![Js::from("undef")]));
        }
        if let Some(v) = self.module_const(n) {
            return Ok(v);
        }
        fail(n, "is not a workflow variable, step result, loop item, the input parameter or a literal constant")
    }

    fn member(&mut self, n: P<Node>) -> R {
        let obj = n.expression().unwrap();
        let (key, is_static, optional) = if ast::is_property_access_expression(n) {
            let pa = n.as_property_access_expression();
            let optional = pa.question_dot_token().is_some();
            let prop = n.name().unwrap().text();
            let wire = strip(obj);
            if !optional && ast::is_identifier(wire) && !self.is_local(wire.text()) && self.env.wire_read(wire, prop) {
                self.env.consume(wire);
                return Ok(Js::Arr(vec![Js::from(KIND_WIRE), Js::from(prop)]));
            }
            (Js::from(prop), true, optional)
        } else {
            let ea = n.as_element_access_expression();
            let optional = ea.question_dot_token().is_some();
            let key = self.expr(ea.argument_expression())?;
            let is_static = matches!(key, Js::Str(_) | Js::Num(_));
            (key, is_static, optional)
        };
        let base = self.expr(obj)?;
        if !optional && is_static && is_ref_node(&base) {
            let Js::Arr(mut b) = base else { unreachable!() };
            b.push(key);
            return Ok(Js::Arr(b));
        }
        Ok(op(if optional { "get?" } else { "get" }, vec![base, key]))
    }

    fn prefix_unary(&mut self, n: P<Node>) -> R {
        let pu = n.as_prefix_unary_expression();
        match pu.operator() {
            Kind::ExclamationToken => Ok(op("!", vec![self.expr(pu.operand())?])),
            Kind::MinusToken => {
                let operand = strip(pu.operand());
                if ast::is_numeric_literal(operand) {
                    self.env.consume(operand);
                    return Ok(Js::Num(-js_number(operand.text())));
                }
                Ok(op("neg", vec![self.expr(pu.operand())?]))
            }
            Kind::PlusToken => Ok(op("pos", vec![self.expr(pu.operand())?])),
            _ => fail(n, "uses a unary operator the workflow expression format does not have"),
        }
    }

    fn object(&mut self, n: P<Node>) -> R {
        let mut out = vec![Js::from("obj")];
        for p in n.properties() {
            let p = *p;
            if ast::is_spread_assignment(p) {
                out.push(op("...", vec![self.expr(p.expression().unwrap())?]));
            } else if ast::is_shorthand_property_assignment(p) {
                let name = p.name().unwrap();
                out.push(Js::Arr(vec![Js::from(name.text()), self.expr(name)?]));
            } else if ast::is_property_assignment(p) {
                let name = p.name().unwrap();
                let key = if ast::is_identifier(name) || ast::is_string_literal(name) || ast::is_no_substitution_template_literal(name) {
                    name.text().to_string()
                } else if ast::is_numeric_literal(name) {
                    node_text(name).to_string()
                } else {
                    return fail(p, "has a computed object key");
                };
                out.push(Js::Arr(vec![Js::from(key), self.expr(p.initializer().unwrap())?]));
            } else {
                return fail(p, "is an object member other than 'key: value', shorthand or spread");
            }
        }
        Ok(Js::Arr(out))
    }

    fn call(&mut self, n: P<Node>) -> R {
        let ce = n.as_call_expression();
        if ce.question_dot_token().is_some() {
            return fail(n, "is an optional call, which the workflow expression format does not have");
        }
        let callee = strip(n.expression().unwrap());
        let args = n.arguments();
        if ast::is_identifier(callee) {
            let name = callee.text();
            if (name == "String" || name == "Number" || name == "Boolean") && self.name_kind(name).is_empty() && !self.is_local(name) && self.env.alias(callee).is_none() {
                return self.fn_call(n, name, args);
            }
            return fail(n, "calls a function the workflow expression format does not have");
        }
        if !ast::is_property_access_expression(callee) {
            return fail(n, "calls a function the workflow expression format does not have");
        }
        if callee.as_property_access_expression().question_dot_token().is_some() {
            return fail(n, "is an optional method call, which the workflow expression format does not have");
        }
        let method = callee.name().unwrap().text();
        let recv = strip(callee.expression().unwrap());
        if ast::is_identifier(recv)
            && (recv.text() == "Math" || recv.text() == "Object" || recv.text() == "JSON")
            && !self.is_local(recv.text())
            && self.name_kind(recv.text()).is_empty()
            && self.env.alias(recv).is_none()
        {
            let full = format!("{}.{method}", recv.text());
            if !GLOBAL_FNS.contains(&full.as_str()) {
                return fail(n, &format!("calls {full}, which the workflow expression format does not have"));
            }
            if full == "JSON.stringify" && args.len() != 1 {
                return fail(n, "calls JSON.stringify with a replacer or spacing, which the workflow expression format does not have");
            }
            return self.fn_call(n, &full, args);
        }
        if ARRAY_HELPERS.contains(&method) {
            if args.len() != 1 {
                return fail(n, "needs exactly one callback");
            }
            let r = self.expr(recv)?;
            let l = self.lambda(args[0])?;
            return Ok(op("call", vec![Js::from(method), r, l]));
        }
        if method == "reduce" {
            if args.len() != 2 {
                return fail(n, "needs a callback and an initial value");
            }
            let r = self.expr(recv)?;
            let l = self.lambda(args[0])?;
            let init = self.expr(args[1])?;
            return Ok(op("call", vec![Js::from(method), r, l, init]));
        }
        if STRING_METHODS.contains(&method) {
            let mut out = vec![Js::from("call"), Js::from(method), self.expr(recv)?];
            for a in args {
                out.push(self.expr(*a)?);
            }
            return Ok(Js::Arr(out));
        }
        fail(n, &format!("calls '{method}', which the workflow expression format does not have"))
    }

    fn fn_call(&mut self, n: P<Node>, name: &str, args: &[P<Node>]) -> R {
        let mut out = vec![Js::from("fn"), Js::from(name)];
        for a in args {
            if ast::is_spread_element(*a) {
                return fail(n, "spreads call arguments");
            }
            out.push(self.expr(*a)?);
        }
        Ok(Js::Arr(out))
    }

    fn lambda(&mut self, arg: P<Node>) -> R {
        let f = strip(arg);
        self.env.consume(f);
        if !ast::is_arrow_function(f) || ast::is_block(f.body().unwrap()) {
            return fail(arg, "needs an inline arrow function whose body is a single expression");
        }
        let mut params = vec![];
        let mut pushed = 0;
        for p in f.parameters() {
            let name = p.name().unwrap();
            if !ast::is_identifier(name) || p.initializer().is_some() {
                return fail(*p, "is a callback parameter other than a plain name");
            }
            params.push(Js::from(name.text()));
            self.locals.push(name.text().to_string());
            pushed += 1;
        }
        let body = self.expr(f.body().unwrap())?;
        self.locals.truncate(self.locals.len() - pushed);
        Ok(op("lambda", vec![Js::Arr(params), body]))
    }
}

/// `assignTarget`: splits `x` or `x.a.b` into the variable and its property path.
pub(super) fn assign_target(n: P<Node>) -> Option<(String, Vec<String>)> {
    let n = strip(n);
    if ast::is_identifier(n) {
        return Some((n.text().to_string(), vec![]));
    }
    if ast::is_property_access_expression(n) {
        let (root, mut path) = assign_target(n.expression().unwrap())?;
        path.push(n.name().unwrap().text().to_string());
        return Some((root, path));
    }
    None
}

fn contains_await(n: P<Node>) -> bool {
    fn visit(x: P<Node>, found: &mut bool) {
        if *found {
            return;
        }
        if ast::is_await_expression(x) {
            *found = true;
            return;
        }
        x.for_each_child(&mut |ch| {
            visit(ch, found);
            false
        });
    }
    let mut found = false;
    visit(n, &mut found);
    found
}

pub(super) fn describe_statement(stmt: P<Node>) -> String {
    utf16_prefix(&node_text(stmt), 60).trim().to_string()
}

impl Dsl<'_, '_> {
    pub(super) fn is_state_var(&self, name: &str) -> bool {
        self.state_vars.contains(name)
    }

    /// `exprTree`: compiles n. A failure is an error in a DSL workflow, where
    /// nothing may be left out of the graph, and an absent tree elsewhere.
    pub(super) fn expr_tree(&mut self, n: P<Node>) -> Js {
        match compile_expr(&mut DslEnv(self), n) {
            Ok(t) => t,
            Err(e) => {
                if self.strict {
                    self.add_derived_error(e.message());
                }
                Js::Undef
            }
        }
    }

    /// `lambdaTree`: an inline single-expression arrow compiled into a lambda tree.
    pub(super) fn lambda_tree(&mut self, n: P<Node>) -> Js {
        match compile_lambda(&mut DslEnv(self), n) {
            Ok(t) => t,
            Err(e) => {
                if self.strict {
                    self.add_derived_error(e.message());
                }
                Js::Undef
            }
        }
    }

    /// `moduleConstTree`: the tree of a module-level const with a literal value.
    pub(super) fn module_const_tree(&mut self, id: P<Node>, depth: usize) -> Option<Js> {
        if depth > 8 {
            return None;
        }
        let sym = self.s.symbol_at(id)?;
        let decl = sym.value_declaration().or_else(|| sym.declarations().first().copied())?;
        if !ast::is_variable_declaration(decl) {
            return None;
        }
        let init = decl.initializer()?;
        let list = decl.parent()?;
        if !ast::is_variable_declaration_list(list) || !list.flags().intersects(NodeFlags::Const) {
            return None;
        }
        let stmt = list.parent()?;
        if !stmt.parent().is_some_and(ast::is_source_file) {
            return None;
        }
        compile_expr(&mut ModuleConstEnv { dsl: self, depth: depth + 1 }, init).ok()
    }

    /// `setStep`: `variable = value`, or an assoc rewrite when the target is a
    /// property path.
    fn set_step(root: &str, path: &[String], value: Js) -> JsObj {
        let expr = if path.is_empty() {
            value
        } else {
            op(
                "assoc",
                vec![
                    op(KIND_STATE, vec![Js::from(root)]),
                    Js::Arr(path.iter().map(|p| Js::from(p.as_str())).collect()),
                    value,
                ],
            )
        };
        jo!("type" => "set", "variable" => root, "expr" => expr)
    }

    fn state_target(&mut self, target: P<Node>) -> Option<(String, Vec<String>)> {
        let (root, path) = assign_target(target)?;
        let mut n = strip(target);
        while !ast::is_identifier(n) {
            n = strip(n.expression().unwrap());
        }
        let key = self.key_of(n);
        if !self.is_state_var(&key) || self.scope.output_vars.contains(&key) || self.scope.loop_vars.contains(&root) {
            return None;
        }
        self.consume_path(target);
        Some((key, path))
    }

    /// `extractStateUpdate` handles `x = e`, `x += e`, `x -= e`, `x++`, `x--` and
    /// `arr.push(...)` on a workflow variable.
    pub(super) fn extract_state_update(&mut self, expr: P<Node>) -> Option<JsObj> {
        let expr = strip(expr);
        if matches!(expr.kind(), Kind::BinaryExpression | Kind::PrefixUnaryExpression | Kind::PostfixUnaryExpression) {
            self.consumed.insert(expr);
        }
        if ast::is_binary_expression(expr) {
            let be = expr.as_binary_expression();
            let o = match be.operator_token().kind() {
                Kind::EqualsToken => "",
                Kind::PlusEqualsToken => "+",
                Kind::MinusEqualsToken => "-",
                _ => return None,
            };
            let (root, path) = self.state_target(be.left())?;
            if awaited_call(Some(strip(be.right()))).is_some() {
                return None;
            }
            let rhs = self.expr_tree(be.right());
            if rhs.is_undef() {
                return Some(jo!("type" => "set", "variable" => root));
            }
            let value = if o.is_empty() {
                rhs
            } else {
                let read = self.expr_tree(be.left());
                op(o, vec![read, rhs])
            };
            if o.is_empty() && path.is_empty() {
                return Some(match extract_literal_value(be.right()) {
                    Some(lit) => jo!("type" => "set", "variable" => root, "value" => lit, "expr" => value),
                    None => jo!("type" => "set", "variable" => root, "expression" => get_source_text(be.right()), "expr" => value),
                });
            }
            return Some(Self::set_step(&root, &path, value));
        }
        if ast::is_prefix_unary_expression(expr) || ast::is_postfix_unary_expression(expr) {
            let (operand, tok) = if ast::is_prefix_unary_expression(expr) {
                let p = expr.as_prefix_unary_expression();
                (p.operand(), p.operator())
            } else {
                let p = expr.as_postfix_unary_expression();
                (p.operand(), p.operator())
            };
            if tok != Kind::PlusPlusToken && tok != Kind::MinusMinusToken {
                return None;
            }
            let (root, path) = self.state_target(operand)?;
            let o = if tok == Kind::MinusMinusToken { "-" } else { "+" };
            let read = self.expr_tree(operand);
            if read.is_undef() {
                return Some(jo!("type" => "set", "variable" => root));
            }
            return Some(Self::set_step(&root, &path, op(o, vec![read, Js::Num(1.0)])));
        }
        if ast::is_call_expression(expr) {
            let callee = strip(expr.expression().unwrap());
            if !ast::is_property_access_expression(callee) || callee.name().unwrap().text() != "push" {
                return None;
            }
            let (root, path) = self.state_target(callee.expression().unwrap())?;
            self.consumed.insert(expr);
            let read = self.expr_tree(callee.expression().unwrap());
            let mut value = vec![Js::from("arr"), op("...", vec![read.clone()])];
            for a in expr.arguments() {
                if ast::is_spread_element(*a) {
                    let t = self.expr_tree(a.expression().unwrap());
                    value.push(op("...", vec![t]));
                } else {
                    value.push(self.expr_tree(*a));
                }
            }
            if read.is_undef() {
                return Some(jo!("type" => "set", "variable" => root));
            }
            return Some(Self::set_step(&root, &path, Js::Arr(value)));
        }
        None
    }

    /// `extractStateDeclaration` turns a top-level `const x = <expr>` or
    /// `let x = <expr>` that is neither a literal nor a step into a set step and
    /// registers x as a workflow variable.
    pub(super) fn extract_state_declaration(&mut self, name: &str, init: P<Node>) -> Option<JsObj> {
        if contains_await(init) {
            return None;
        }
        let rhs = self.expr_tree(init);
        self.state_vars.insert(name.to_string());
        if rhs.is_undef() {
            return Some(jo!("type" => "set", "variable" => name));
        }
        Some(jo!("type" => "set", "variable" => name, "expression" => get_source_text(init), "expr" => rhs))
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;
    use tsrs_core::ScriptKind;

    struct MapEnv(HashMap<String, &'static str>);

    impl ExprEnv for MapEnv {
        fn name_kind(&self, name: &str) -> &'static str {
            self.0.get(name).copied().unwrap_or("")
        }
        fn module_const(&mut self, _: P<Node>) -> Option<Js> {
            None
        }
        fn key(&mut self, id: P<Node>) -> String {
            id.text().to_string()
        }
    }

    fn parse_expression(src: &str) -> P<Node> {
        let sf = crate::sourcescan::parse("expr.ts", &format!("const __v = {src}\n"), ScriptKind::TS);
        let decl = sf.statements().nodes()[0].as_variable_statement().declaration_list().as_variable_declaration_list().declarations().nodes()[0];
        decl.initializer().unwrap()
    }

    fn env(doc: &serde_json::Value) -> MapEnv {
        let mut m = HashMap::new();
        for (kind, k) in [("state", KIND_STATE), ("step", KIND_STEP), ("item", KIND_ITEM)] {
            for n in doc["kinds"][kind].as_array().unwrap() {
                m.insert(n.as_str().unwrap().to_string(), k);
            }
        }
        m.insert("data".to_string(), KIND_DATA);
        MapEnv(m)
    }

    /// Go `TestExprCases`: the shared cases of inspector-parity/fixtures/workflow_expr.
    #[test]
    fn expr_cases_match_go() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../inspector-parity/fixtures/workflow_expr/cases.json");
        let doc: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        let mut e = env(&doc);
        let cases = doc["cases"].as_array().unwrap();
        assert!(!cases.is_empty());
        for c in cases {
            let src = c["source"].as_str().unwrap();
            let tree = compile_expr(&mut e, parse_expression(src)).unwrap_or_else(|err| panic!("{src}: {}", err.message()));
            let got: serde_json::Value = serde_json::from_str(&crate::jsjson::to_string(&tree.to_value().unwrap()).unwrap()).unwrap();
            assert_eq!(got, c["tree"], "{src}");
        }
    }

    /// Go `TestExprRejections`.
    #[test]
    fn expr_rejections() {
        let mut e = MapEnv(HashMap::from([("data".to_string(), KIND_DATA), ("total".to_string(), KIND_STATE)]));
        for (src, want) in [
            ("unknown + 1", "is not a workflow variable"),
            ("total ** 2", "'**'"),
            ("typeof total", "is not an expression"),
            ("data.items.flatMap(x => x)", "'flatMap'"),
            ("data.x?.trim()", "optional method call"),
            ("[1,,2]", "empty array element"),
            ("{ [total]: 1 }", "computed object key"),
            ("data.items.map(x => { return x })", "single expression"),
            ("Math.random()", "Math.random"),
        ] {
            match compile_expr(&mut e, parse_expression(src)) {
                Ok(_) => panic!("{src}: expected an error containing {want:?}"),
                Err(err) => assert!(err.message().contains(want), "{src}: got {}, want {want:?}", err.message()),
            }
        }
    }
}
