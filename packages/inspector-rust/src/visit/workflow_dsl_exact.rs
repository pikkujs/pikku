//! Port of Go `visit/workflow_dsl_exact.go`: what a DSL body may not do because
//! its graph would read it differently — an assignment to the input parameter
//! inside a block, and a read of a member a value inherits.

use tsrs_ast::{self as ast, Kind, Node};
use tsrs_checker::{Type, TypeFlags};
use tsrs_core::P;

use super::workflow_dsl::{Dsl, pattern_key};
use super::workflow_dsl_spec::strip;
use super::workflow_jsobj::utf16_prefix;
use crate::tsutil::node_text;

/// The members every value inherits from Object.prototype, other than the
/// three validate_dsl_spec already refuses.
const OBJECT_PROTOTYPE_MEMBERS: &[&str] = &[
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toLocaleString",
    "toString",
    "valueOf",
];

/// The members a function, an array, a string, a number or a boolean inherits from its
/// prototype, except length.
const BUILTIN_PROTOTYPE_MEMBERS: &[&str] = &[
    "apply", "bind", "call", "anchor", "at", "big", "blink", "bold", "charAt", "charCodeAt", "codePointAt", "concat", "copyWithin", "endsWith", "entries",
    "every", "fill", "filter", "find", "findIndex", "findLast", "findLastIndex", "fixed", "flat", "flatMap", "fontcolor", "fontsize",
    "forEach", "includes", "indexOf", "isWellFormed", "italics", "join", "keys", "lastIndexOf", "link", "localeCompare", "map",
    "match", "matchAll", "normalize", "padEnd", "padStart", "pop", "push", "reduce", "reduceRight", "repeat", "replace", "replaceAll",
    "reverse", "search", "shift", "slice", "small", "some", "sort", "splice", "split", "startsWith", "strike", "sub", "substr",
    "substring", "sup", "toExponential", "toFixed", "toLocaleLowerCase", "toLocaleUpperCase", "toLowerCase", "toPrecision",
    "toReversed", "toSorted", "toSpliced", "toUpperCase", "toWellFormed", "trim", "trimEnd", "trimLeft", "trimRight", "trimStart",
    "unshift", "values", "with",
];

/// The interfaces that declare the prototypes of the values a workflow holds.
const BUILTIN_INTERFACES: [&str; 9] = ["Function", "CallableFunction", "NewableFunction", "Object", "Array", "ReadonlyArray", "String", "Number", "Boolean"];

/// The name of an object member written as an identifier, a string or a
/// number; `None` for a computed key, which has no fixed name (Go `memberKey`).
pub(super) fn member_key(name: Option<P<Node>>) -> Option<String> {
    let n = name?;
    if ast::is_identifier(n) || ast::is_string_literal(n) || ast::is_numeric_literal(n) || ast::is_no_substitution_template_literal(n) {
        Some(n.text().to_string())
    } else {
        None
    }
}

/// `name` is the fixed key `want` (Go `isPropKey`).
pub(super) fn is_prop_key(name: Option<P<Node>>, want: &str) -> bool {
    member_key(name).is_some_and(|k| k == want)
}

/// Refuses an option written with a computed key (Go `computedKeyMessage`).
pub(super) fn computed_key_message(what: &str, p: P<Node>, example: &str) -> String {
    format!(
        "The {what} '{}' has a computed key, which the workflow graph cannot read. Write the option's name, as in {example}.",
        utf16_prefix(node_text(p), 60)
    )
}

/// Refuses a default on the input parameter (Go `inputDefaultMessage`).
pub(super) fn input_default_message(param: P<Node>) -> String {
    format!(
        "The input parameter '{}' has a default value. A default applies only when the input is undefined, which the workflow graph has no exact expression for. Remove the default and handle a missing input where it is read (e.g. `data === undefined ? fallback : data.a`).",
        utf16_prefix(node_text(param.name().unwrap()), 60)
    )
}

/// The expression statement an assignment is, through parentheses, or `None`
/// when it is part of a larger expression (Go `assignedStatement`).
fn assigned_statement(assign: P<Node>) -> Option<P<Node>> {
    let mut p = assign.parent();
    while let Some(x) = p.filter(|x| ast::is_parenthesized_expression(*x)) {
        p = x.parent();
    }
    p.filter(|x| ast::is_expression_statement(*x))
}

fn is_inc_dec(k: Kind) -> bool {
    matches!(k, Kind::PlusPlusToken | Kind::MinusMinusToken)
}

impl Dsl<'_, '_> {
    /// Refuses an assignment to the input parameter that is not a statement of
    /// its own at the top of the body (Go `validateInputAssignments`).
    pub(super) fn validate_input_assignments(&mut self, body: P<Node>) {
        let params = self.arrow.parameters();
        if params.len() < 2 || !params[1].name().is_some_and(ast::is_identifier) {
            return;
        }
        let param = params[1];
        let name = param.name().unwrap().text().to_string();
        fn visit(d: &mut Dsl<'_, '_>, n: P<Node>, body: P<Node>, param: P<Node>, name: &str) {
            let mut is_input = |x: P<Node>| {
                let x = strip(x);
                ast::is_identifier(x) && d.decl_of(x) == Some(param)
            };
            let hit = if ast::is_binary_expression(n) {
                let be = n.as_binary_expression();
                ast::is_assignment_operator(be.operator_token().kind()) && is_input(be.left())
            } else if ast::is_prefix_unary_expression(n) {
                let pu = n.as_prefix_unary_expression();
                is_inc_dec(pu.operator()) && is_input(pu.operand())
            } else if ast::is_postfix_unary_expression(n) {
                let pu = n.as_postfix_unary_expression();
                is_inc_dec(pu.operator()) && is_input(pu.operand())
            } else {
                false
            };
            if hit {
                let stmt = assigned_statement(n);
                let top = stmt.is_some_and(|s| s.parent() == Some(body));
                if !top {
                    let text = stmt.unwrap_or(n);
                    d.add_error(format!(
                        "The assignment '{}' reassigns the input parameter '{name}' inside an if, a loop, a try or a callback. Whether a later read of '{name}' means the input or the new value is fixed when the workflow compiles, so the graph would read the new value even when this assignment did not run. Bind the new value to its own name (`const result = await workflow.do(...)`), or copy the input into a let first (`let current = {name}`) and reassign that.",
                        utf16_prefix(node_text(text), 60)
                    ));
                }
            }
            n.for_each_child(&mut |ch| {
                visit(d, ch, body, param, name);
                false
            });
        }
        visit(self, body, body, param, &name);
    }

    /// Refuses a read, not a call, of a member a value inherits from its
    /// prototype (Go `validateBuiltinMemberReads`).
    pub(super) fn validate_builtin_member_reads(&mut self, body: P<Node>) {
        fn is_callee(n: P<Node>) -> bool {
            n.parent().is_some_and(|p| ast::is_call_expression(p) && p.expression() == Some(n))
        }
        fn refuse(d: &mut Dsl<'_, '_>, n: P<Node>, name: &str) {
            d.add_error(format!(
                "The read '{}' reaches '{name}', a member the value inherits rather than one of its own fields, which the workflow graph does not read. Call a supported method (`s.toUpperCase()`), or read a field the value's type declares.",
                utf16_prefix(node_text(n), 60)
            ));
        }
        fn visit(d: &mut Dsl<'_, '_>, n: P<Node>) {
            if ast::is_property_access_expression(n) && !is_callee(n) {
                let name = n.name().unwrap().text().to_string();
                let t = d.s.checker.get_type_at_location(n.expression().unwrap());
                if d.reads_inherited_member(t, &name) {
                    refuse(d, n, &name);
                }
            } else if ast::is_element_access_expression(n) && !is_callee(n) {
                if let Some(name) = d.resolve_string(n.as_element_access_expression().argument_expression()) {
                    let t = d.s.checker.get_type_at_location(n.expression().unwrap());
                    if d.reads_inherited_member(t, &name) {
                        refuse(d, n, &name);
                    }
                }
            } else if ast::is_binding_element(n) && n.parent().is_some_and(ast::is_object_binding_pattern) {
                let key = pattern_key(n);
                let pattern = n.parent().unwrap();
                if !key.is_empty() {
                    let t = d.s.checker.get_type_at_location(pattern);
                    if d.reads_inherited_member(t, &key) {
                        let mut owner = pattern;
                        while let Some(p) = owner.parent() {
                            if ast::is_binding_element(p) || ast::is_object_binding_pattern(p) {
                                owner = p;
                            } else {
                                break;
                            }
                        }
                        if let Some(decl) = owner.parent().filter(|p| ast::is_variable_declaration(*p)) {
                            if let Some(list) = decl.parent() {
                                owner = list;
                            }
                        }
                        d.add_error(format!(
                            "The destructuring '{}' reads '{key}', a member the value inherits rather than one of its own fields, which the workflow graph does not read. Destructure fields the value's type declares, and call a supported method where it is needed (`s.toUpperCase()`).",
                            utf16_prefix(node_text(owner), 60)
                        ));
                    }
                }
            }
            n.for_each_child(&mut |ch| {
                visit(d, ch);
                false
            });
        }
        let params = self.arrow.parameters();
        if params.len() >= 2 {
            if let Some(pattern) = params[1].name().filter(|p| ast::is_object_binding_pattern(*p)) {
                visit(self, pattern);
            }
        }
        visit(self, body);
    }

    /// Reading `name` off a value of type `t` may reach a member of a built-in
    /// prototype (Go `readsInheritedMember`).
    fn reads_inherited_member(&mut self, t: P<Type>, name: &str) -> bool {
        if OBJECT_PROTOTYPE_MEMBERS.contains(&name) {
            return true;
        }
        if !BUILTIN_PROTOTYPE_MEMBERS.contains(&name) {
            return false;
        }
        let members: Vec<P<Type>> = if t.flags().intersects(TypeFlags::Union) { t.types().to_vec() } else { vec![t] };
        for m in members {
            if m.flags().intersects(TypeFlags::Any | TypeFlags::Unknown) {
                continue;
            }
            let Some(prop) = self.s.checker.get_property_of_type_exported(m, name) else { continue };
            for d in prop.declarations() {
                let Some(p) = d.parent() else { continue };
                if ast::is_interface_declaration(p)
                    && p.name().is_some_and(|n| BUILTIN_INTERFACES.contains(&n.text()))
                    && ast::get_source_file_of_node(p).is_some_and(|sf| sf.is_declaration_file())
                {
                    return true;
                }
            }
        }
        false
    }
}
