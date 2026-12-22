use serde_json::Value;
use tsrs_ast::{self as ast, Node};
use tsrs_core::P;

use super::Context;
use crate::diag::codes;
use crate::tsutil::{self, file_name_of, node_text};

fn atomic_tree(n: P<Node>) -> Value {
    let mut node = serde_json::json!({"kind": format!("{:?}", n.kind())});
    if ast::is_identifier(n) || ast::is_string_literal(n) {
        node["text"] = Value::from(n.text());
    } else if ast::is_numeric_literal(n) {
        node["text"] = Value::from(node_text(n));
    } else if ast::is_variable_declaration_list(n) && !n.flags().intersects(ast::NodeFlags::Const) {
        node["kind"] = Value::from("MutableDeclaration");
    }
    let mut children = vec![];
    n.for_each_child(&mut |ch| {
        children.push(atomic_tree(ch));
        false
    });
    if !children.is_empty() {
        node["children"] = Value::Array(children);
    }
    node
}

impl Context<'_> {
    pub(super) fn visit_atomic(&mut self, n: P<Node>) {
        let declaration = || {
            let obj = *n
                .arguments()
                .first()
                .filter(|obj| ast::is_object_literal_expression(**obj))?;
            let decl = n.parent().filter(|d| ast::is_variable_declaration(*d))?;
            let name = decl.name().filter(|id| ast::is_identifier(*id))?;
            let list = decl.parent().filter(|l| {
                ast::is_variable_declaration_list(*l) && l.flags().intersects(ast::NodeFlags::Const)
            })?;
            if !tsutil::has_export_modifier(list.parent()?) || n.arguments().len() != 1 {
                return None;
            }
            Some((name, obj))
        };
        let Some((name, obj)) = declaration() else {
            self.log.critical(
                codes::INVALID_VALUE,
                "Declare an atomic function as export const name = pikkuAtomicFunc({ ... })."
                    .to_string(),
            );
            return;
        };
        self.state
            .atomic_functions
            .push(crate::state::Raw::of(serde_json::json!({
                "name": name.text(), "sourceFile": file_name_of(n), "config": atomic_tree(obj)
            })));
    }
}
