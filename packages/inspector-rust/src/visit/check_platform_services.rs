//! Port of Go `visit/check_platform_services.go`: PKU726. An app's
//! pikkuServices factory may hand on what the host built
//! (`existingServices.<key>`), wrap it, or add services of its own. A key of
//! CoreSingletonServices it constructs, fallbacks included, belongs in the
//! platform layer (pikkuPlatformServices). Addon factories are not checked.

use std::collections::HashSet;

use tsrs_ast::{self as ast, Kind, Node, NodeFlags, OuterExpressionKinds, Symbol};
use tsrs_checker::{Type, TypeFlags};
use tsrs_core::P;

use super::Context;
use super::util_shared::literal_key_name;
use crate::diag::{Level, codes};
use crate::tsutil::{self, first_decl, node_text, param_at};

/// Go `appBuiltCoreServices`: the CoreSingletonServices the app still builds.
/// Every runtime hands the factory a logger, variables, secrets and (with a
/// schema package installed) a schema service, filled in by the generated
/// pikkuServices wrapper when the host passed none, and config is the factory's
/// own first parameter. jwt has no default: its signing keys are the app's.
/// messagingHost serves the app's own messages to whoever the app lets manage
/// them, so no host has one to pass.
const APP_BUILT_CORE_SERVICES: [&str; 2] = ["jwt", "messagingHost"];

/// Go `appServicesFactory`.
#[derive(Clone)]
pub struct AppServicesFactory {
    pub variable: String,
    pub func: P<Node>,
}

/// Go `origin`: where a value comes from. `ok`: nothing in it is built by the
/// app, apart from wrappers. `root`: it is the factory's existingServices
/// object itself. `keys`: the existingServices members it can be. `wraps`: one
/// entry per wrapper it can be, each the keys that wrapper was handed; the
/// value passes for a key only when every wrapper wraps that key's own service.
#[derive(Clone, Default)]
struct Origin {
    ok: bool,
    root: bool,
    keys: Vec<String>,
    wraps: Vec<Vec<String>>,
}

impl Origin {
    fn ok() -> Origin {
        Origin { ok: true, ..Default::default() }
    }

    fn pass_through(&self, key: &str) -> bool {
        self.ok && !self.root && self.wraps.iter().all(|w| w.iter().any(|k| k == key))
    }

    fn merge(a: Origin, b: Origin) -> Origin {
        if !a.ok || !b.ok {
            return Origin::default();
        }
        let mut keys = a.keys;
        keys.extend(b.keys);
        let mut wraps = a.wraps;
        wraps.extend(b.wraps);
        Origin { ok: true, root: a.root && b.root, keys, wraps }
    }
}

fn skip_outer(n: P<Node>) -> P<Node> {
    ast::skip_outer_expressions(n, OuterExpressionKinds::All)
}

pub(super) fn snippet(n: P<Node>) -> String {
    let text = tsutil::collapse_whitespace(node_text(n));
    if text.chars().count() > 100 {
        let cut: String = text.chars().take(97).collect();
        return format!("{cut}...");
    }
    text
}

/// Go `returnedObjectLiterals`: the object literals the factory returns, with
/// the ones spread into them (`...(cond ? { key: value } : {})`), not
/// descending into nested functions.
fn returned_object_literals(f: P<Node>) -> Vec<P<Node>> {
    let mut out = Vec::new();
    fn collect(e: P<Node>, out: &mut Vec<P<Node>>) {
        let e = skip_outer(e);
        if ast::is_object_literal_expression(e) {
            out.push(e);
            for p in e.properties().to_vec() {
                if ast::is_spread_assignment(p) {
                    if let Some(x) = p.expression() {
                        collect(x, out);
                    }
                }
            }
        } else if ast::is_conditional_expression(e) {
            let c = e.as_conditional_expression();
            let (t, f) = (c.when_true(), c.when_false());
            collect(t, out);
            collect(f, out);
        } else if ast::is_binary_expression(e) {
            let b = e.as_binary_expression();
            if matches!(b.operator_token().kind(), Kind::AmpersandAmpersandToken | Kind::QuestionQuestionToken | Kind::BarBarToken) {
                let (l, r) = (b.left(), b.right());
                collect(l, out);
                collect(r, out);
            }
        }
    }
    let Some(body) = f.body() else { return out };
    if !ast::is_block(body) {
        collect(body, &mut out);
        return out;
    }
    fn visit(n: P<Node>, out: &mut Vec<P<Node>>) {
        if ast::is_function_declaration(n) || ast::is_function_expression(n) || ast::is_arrow_function(n) || ast::is_class_like(n) {
            return;
        }
        if ast::is_return_statement(n) {
            if let Some(e) = n.expression() {
                collect(e, out);
            }
        }
        n.for_each_child(&mut |c| {
            visit(c, out);
            false
        });
    }
    body.for_each_child(&mut |c| {
        visit(c, &mut out);
        false
    });
    out
}

struct Provenance {
    func: P<Node>,
    config: Option<P<Node>>,
    existing: Option<P<Node>>,
    visiting: HashSet<P<Symbol>>,
}

impl Context<'_> {
    pub fn record_app_services_factory(&mut self, variable: &str, func: P<Node>) {
        self.app_services_factories.push(AppServicesFactory { variable: variable.to_string(), func });
    }

    /// Go `coreSingletonServiceKeys`: the members of CoreSingletonServices,
    /// read off the base of the project's own SingletonServices.
    fn core_singleton_service_keys(&mut self) -> Option<HashSet<String>> {
        let import_map = self.state.singleton_services_type_import_map.clone();
        let singleton = self.resolve_core_type(&import_map)?;
        fn find(c: &mut Context<'_>, t: P<Type>, depth: usize) -> Option<P<Type>> {
            if depth > 8 || !t.flags().intersects(TypeFlags::Object) {
                return None;
            }
            for base in c.checker.get_base_types_exported(t).to_vec() {
                if base.symbol().is_some_and(|s| s.name() == "CoreSingletonServices") {
                    return Some(base);
                }
                if let Some(found) = find(c, base, depth + 1) {
                    return Some(found);
                }
            }
            None
        }
        let core = find(self, singleton, 0)?;
        Some(self.checker.get_properties_of_type_exported(core).iter().map(|p| p.name().to_string()).collect())
    }

    /// Go `CheckPlatformServices`: reports PKU726 for every app factory the
    /// setup sweep recorded, once the core types are known.
    pub fn check_platform_services(&mut self) {
        if self.options.is_addon || self.app_services_factories.is_empty() {
            return;
        }
        let Some(keys) = self.core_singleton_service_keys() else { return };
        for f in self.app_services_factories.clone() {
            self.check_app_services_factory(&f, &keys);
        }
    }

    fn check_app_services_factory(&mut self, f: &AppServicesFactory, keys: &HashSet<String>) {
        let mut pv = Provenance {
            func: f.func,
            config: param_at(f.func, 0),
            existing: param_at(f.func, 1),
            visiting: HashSet::new(),
        };
        for obj in returned_object_literals(f.func) {
            for p in obj.properties().to_vec() {
                if ast::is_spread_assignment(p) {
                    continue;
                }
                let Some(name) = p.name() else { continue };
                if !(ast::is_identifier(name) || ast::is_string_literal(name)) {
                    continue;
                }
                let key = name.text().to_string();
                if !keys.contains(&key) || APP_BUILT_CORE_SERVICES.contains(&key.as_str()) {
                    continue;
                }
                let (value, r) = if ast::is_property_assignment(p) {
                    let init = p.initializer().unwrap();
                    (init, self.classify(&mut pv, Some(init)))
                } else if ast::is_shorthand_property_assignment(p) {
                    let sym = self.checker.get_shorthand_assignment_value_symbol(Some(p));
                    let shown = first_decl(sym)
                        .filter(|d| ast::is_variable_declaration(*d))
                        .and_then(|d| d.initializer())
                        .unwrap_or(name);
                    (shown, self.symbol_origin(&mut pv, sym))
                } else {
                    (p, Origin::default())
                };
                if r.pass_through(&key) {
                    continue;
                }
                let pos = self.node_position(p);
                if key == "config" {
                    self.log.diagnostic(
                        Level::Error,
                        codes::CORE_SERVICE_NOT_FROM_PLATFORM,
                        format!(
                            "'{}' at {} returns 'config' as `{}`, which the app builds. The runtime built the config with createConfig and passes it as the factory's first parameter: return that parameter (`config`), and put anything else in createConfig.",
                            f.variable,
                            pos,
                            snippet(value),
                        ),
                    );
                    continue;
                }
                self.log.diagnostic(
                    Level::Error,
                    codes::CORE_SERVICE_NOT_FROM_PLATFORM,
                    format!(
                        "'{}' at {} returns '{key}' as `{}`, which the app builds. '{key}' is a CoreSingletonServices interface, so it comes from the platform layer (a pikkuPlatformServices module the host passes), never from pikkuServices, and that holds for a fallback (`existingServices.{key} ?? new ...`) too. Return the host's own (`{key}: existingServices.{key}`), or {}, and move the construction into a platform services module.",
                        f.variable,
                        pos,
                        snippet(value),
                        keep_hint(&key),
                    ),
                );
            }
        }
    }

    fn classify(&mut self, pv: &mut Provenance, e: Option<P<Node>>) -> Origin {
        let Some(e) = e else { return Origin::ok() };
        let e = skip_outer(e);
        if e.kind() == Kind::NullKeyword || ast::is_void_expression(e) {
            return Origin::ok();
        }
        if ast::is_identifier(e) {
            if e.text() == "undefined" {
                return Origin::ok();
            }
            let sym = self.symbol_at(e);
            return self.symbol_origin(pv, sym);
        }
        if ast::is_property_access_expression(e) {
            let obj = self.classify(pv, e.expression());
            if !obj.ok {
                return Origin::default();
            }
            if obj.root {
                return Origin { ok: true, keys: vec![e.name().unwrap().text().to_string()], ..Default::default() };
            }
            return Origin { ok: true, wraps: obj.wraps, ..Default::default() };
        }
        if ast::is_element_access_expression(e) {
            let obj = self.classify(pv, e.expression());
            if !obj.ok {
                return Origin::default();
            }
            let arg = e.as_element_access_expression().argument_expression();
            if obj.root && ast::is_string_literal_like(arg) {
                return Origin { ok: true, keys: vec![arg.text().to_string()], ..Default::default() };
            }
            return Origin { ok: true, wraps: obj.wraps, ..Default::default() };
        }
        if ast::is_binary_expression(e) {
            let b = e.as_binary_expression();
            let (left, right) = (b.left(), b.right());
            return match b.operator_token().kind() {
                Kind::QuestionQuestionToken | Kind::BarBarToken => {
                    let l = self.classify(pv, Some(left));
                    // `existingServices ?? {}` is still the host's object.
                    if l.ok && l.root {
                        let r = skip_outer(right);
                        if ast::is_object_literal_expression(r) && r.properties().is_empty() {
                            return l;
                        }
                    }
                    let r = self.classify(pv, Some(right));
                    Origin::merge(l, r)
                }
                Kind::AmpersandAmpersandToken => self.classify(pv, Some(right)),
                _ => Origin::default(),
            };
        }
        if ast::is_conditional_expression(e) {
            let c = e.as_conditional_expression();
            let (t, f) = (c.when_true(), c.when_false());
            let a = self.classify(pv, Some(t));
            let b = self.classify(pv, Some(f));
            return Origin::merge(a, b);
        }
        if ast::is_new_expression(e) || ast::is_call_expression(e) {
            return self.decorator(pv, e);
        }
        if ast::is_await_expression(e) {
            return self.classify(pv, e.expression());
        }
        if ast::is_object_literal_expression(e) {
            return self.extension(pv, e);
        }
        Origin::default()
    }

    /// Go `extension`: an object literal that spreads the host's own messaging
    /// (`{ ...existingServices.messaging, ...registry }`) adds to it. Only
    /// messaging: it is a plain record of providers, where the other services
    /// can be classes, whose methods a spread drops.
    fn extension(&mut self, pv: &mut Provenance, e: P<Node>) -> Origin {
        let key = "messaging".to_string();
        for prop in e.properties().to_vec() {
            if !ast::is_spread_assignment(prop) {
                continue;
            }
            let r = self.classify(pv, prop.expression().map(without_empty_object));
            if r.pass_through(&key) && r.keys.contains(&key) {
                return Origin { ok: true, root: false, keys: vec![key.clone()], wraps: vec![vec![key]] };
            }
        }
        Origin::default()
    }

    /// Go `decorator`: a call or `new` that takes the host's own service for a
    /// key (directly, or as a property of an object argument) wraps that
    /// service.
    fn decorator(&mut self, pv: &mut Provenance, e: P<Node>) -> Origin {
        let mut keys: Vec<String> = Vec::new();
        fn consider(r: Origin, keys: &mut Vec<String>) {
            if r.ok && !r.root {
                keys.extend(r.keys);
            }
        }
        for arg in e.arguments().to_vec() {
            let inner = skip_outer(arg);
            if ast::is_object_literal_expression(inner) {
                for prop in inner.properties().to_vec() {
                    if ast::is_property_assignment(prop) {
                        let r = self.classify(pv, prop.initializer());
                        consider(r, &mut keys);
                    } else if ast::is_shorthand_property_assignment(prop) {
                        let sym = self.checker.get_shorthand_assignment_value_symbol(Some(prop));
                        let r = self.symbol_origin(pv, sym);
                        consider(r, &mut keys);
                    }
                }
                continue;
            }
            let r = self.classify(pv, Some(arg));
            consider(r, &mut keys);
        }
        if keys.is_empty() {
            return Origin::default();
        }
        Origin { ok: true, root: false, keys: keys.clone(), wraps: vec![keys] }
    }

    /// Go `symbolOrigin`: follows a name to where it is bound: the factory's
    /// own parameters, a destructuring of existingServices, or a variable
    /// declared in the factory (with every later assignment to it). Anything
    /// bound outside the factory, an import included, is the app's own.
    fn symbol_origin(&mut self, pv: &mut Provenance, sym: Option<P<Symbol>>) -> Origin {
        let Some(decl) = first_decl(sym) else { return Origin::default() };
        let sym = sym.unwrap();
        if pv.visiting.contains(&sym) {
            return Origin::ok();
        }
        pv.visiting.insert(sym);
        let r = self.declaration_origin(pv, sym, decl);
        pv.visiting.remove(&sym);
        r
    }

    fn declaration_origin(&mut self, pv: &mut Provenance, sym: P<Symbol>, decl: P<Node>) -> Origin {
        if decl.kind() == Kind::Parameter {
            if Some(decl) == pv.existing {
                return Origin { ok: true, root: true, ..Default::default() };
            }
            if Some(decl) == pv.config {
                return Origin::ok();
            }
            return Origin::default();
        }
        if ast::is_binding_element(decl) {
            return self.binding_origin(pv, decl);
        }
        if ast::is_variable_declaration(decl) && within(pv.func, decl) {
            let mut r = self.classify(pv, decl.initializer());
            if !ast::get_combined_node_flags(decl).intersects(NodeFlags::Const) {
                for assigned in self.assignments_to(pv.func, sym) {
                    let a = self.classify(pv, Some(assigned));
                    r = Origin::merge(r, a);
                }
            }
            return r;
        }
        Origin::default()
    }

    /// Go `bindingOrigin`: a name destructured from existingServices (in the
    /// parameter list or from a local holding it) is that member of it.
    fn binding_origin(&mut self, pv: &mut Provenance, element: P<Node>) -> Origin {
        let mut top = element;
        while let Some(parent) = top.parent() {
            if ast::is_binding_element(parent) || ast::is_object_binding_pattern(parent) || ast::is_array_binding_pattern(parent) {
                top = parent;
            } else {
                break;
            }
        }
        let Some(owner) = top.parent() else { return Origin::default() };
        let source = if Some(owner) == pv.existing {
            Origin { ok: true, root: true, ..Default::default() }
        } else if ast::is_variable_declaration(owner) && within(pv.func, owner) {
            self.classify(pv, owner.initializer())
        } else {
            return Origin::default();
        };
        if !source.ok {
            return Origin::default();
        }
        let pattern = element.parent();
        if source.root
            && pattern.is_some_and(|pt| ast::is_object_binding_pattern(pt) && pt.parent() == Some(owner))
        {
            let key = element.property_name().or_else(|| element.name());
            if let Some(name) = literal_key_name(key) {
                return Origin { ok: true, keys: vec![name], ..Default::default() };
            }
        }
        Origin { ok: true, wraps: source.wraps, ..Default::default() }
    }

    /// Go `assignmentsTo`: the right-hand sides of every assignment to `sym`
    /// inside the factory, compound `??=` and `||=` included.
    fn assignments_to(&mut self, func: P<Node>, sym: P<Symbol>) -> Vec<P<Node>> {
        let mut found: Vec<(P<Node>, P<Node>)> = Vec::new();
        fn visit(n: P<Node>, found: &mut Vec<(P<Node>, P<Node>)>) {
            if ast::is_binary_expression(n) {
                let b = n.as_binary_expression();
                if ast::is_assignment_operator(b.operator_token().kind()) && ast::is_identifier(b.left()) {
                    found.push((b.left(), b.right()));
                }
            }
            n.for_each_child(&mut |c| {
                visit(c, found);
                false
            });
        }
        if let Some(body) = func.body() {
            body.for_each_child(&mut |c| {
                visit(c, &mut found);
                false
            });
        }
        let mut out = Vec::new();
        for (left, right) in found {
            if self.symbol_at(left) == Some(sym) {
                out.push(right);
            }
        }
        out
    }
}

/// Go `withoutEmptyObject`: `x` for `x ?? {}`, `x || {}` and `c ? x : {}`.
/// Spreading an empty object adds nothing.
fn without_empty_object(e: P<Node>) -> P<Node> {
    let empty = |n: P<Node>| {
        let n = skip_outer(n);
        ast::is_object_literal_expression(n) && n.properties().is_empty()
    };
    let e = skip_outer(e);
    if ast::is_binary_expression(e) {
        let b = e.as_binary_expression();
        if matches!(b.operator_token().kind(), Kind::QuestionQuestionToken | Kind::BarBarToken) && empty(b.right()) {
            return b.left();
        }
    } else if ast::is_conditional_expression(e) {
        let c = e.as_conditional_expression();
        if empty(c.when_false()) {
            return c.when_true();
        }
        if empty(c.when_true()) {
            return c.when_false();
        }
    }
    e
}

/// Go `keepHint`.
fn keep_hint(key: &str) -> String {
    if key == "messaging" {
        return "add to it (`{ ...existingServices.messaging, ...registry }`)".to_string();
    }
    format!("wrap it (`new Wrapper(existingServices.{key})`)")
}

fn within(func: P<Node>, n: P<Node>) -> bool {
    let mut c = Some(n);
    while let Some(x) = c {
        if x == func {
            return true;
        }
        c = x.parent();
    }
    false
}
