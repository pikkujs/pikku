//! Port of Go `visit/function_throws.go`: the PikkuError subclasses a handler
//! body constructs with `new X(...)`.

use std::collections::HashSet;

use tsrs_ast::{self as ast, Node, SourceFile};
use tsrs_core::P;

use super::Context;
use crate::state::ThrownError;
use crate::tsutil;

impl Context<'_> {
    /// Every `new X(...)` of a PikkuError subclass in `handler`, wherever it
    /// sits: under `throw`, or in a factory handed to something that throws it.
    /// Status and message come from the `addError` beside the class when its
    /// source file is part of the program.
    pub(super) fn thrown_errors(&mut self, handler: P<Node>) -> Vec<ThrownError> {
        let mut news: Vec<P<Node>> = Vec::new();
        tsutil::walk(handler, &mut |n| {
            if ast::is_new_expression(n) && n.expression().is_some_and(ast::is_identifier) {
                news.push(n);
            }
        });
        let mut out: Vec<ThrownError> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for n in news {
            let t = self.checker.get_type_at_location(n);
            if !self.type_extends_core(Some(t), &mut HashSet::new(), "PikkuError") {
                continue;
            }
            let name = n.expression().unwrap().text().to_string();
            if !seen.insert(name.clone()) {
                continue;
            }
            let mut thrown = ThrownError { name: name.clone(), ..Default::default() };
            if let Some(decl) = t.symbol().and_then(|s| s.declarations().first().copied())
                && let Some(sf) = ast::get_source_file_of_node(decl)
            {
                read_registered_error(sf, &name, &mut thrown);
            }
            out.push(thrown);
        }
        out
    }
}

/// Fills status and message from a top-level `addError(name, { status, message })` in `sf`.
fn read_registered_error(sf: P<SourceFile>, name: &str, into: &mut ThrownError) {
    if sf.is_declaration_file() {
        return;
    }
    for st in sf.statements().nodes() {
        let st = *st;
        if !ast::is_expression_statement(st) {
            continue;
        }
        let call = st.expression().unwrap();
        if !ast::is_call_expression(call) {
            continue;
        }
        let callee = call.expression().unwrap();
        if !ast::is_identifier(callee) || callee.text() != "addError" {
            continue;
        }
        let args = call.arguments();
        if args.len() < 2 || !ast::is_identifier(args[0]) || args[0].text() != name || !ast::is_object_literal_expression(args[1]) {
            continue;
        }
        if let Some(status) = tsutil::get_property_value(args[1], "status").num {
            into.status = Some(status);
        }
        into.message = tsutil::get_property_value(args[1], "message").as_string();
        return;
    }
}
