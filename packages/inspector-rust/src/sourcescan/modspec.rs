use serde::Serialize;
use tsrs_ast::{
    is_export_declaration, is_import_declaration, is_named_exports, is_named_imports,
    is_string_literal,
};
use tsrs_core::ScriptKind;

use super::NodeLit;
use super::parse;

/// `utils/read-module-specifiers.ts`: the module specifiers a file imports from
/// or re-exports from, in statement order.
pub fn read_module_specifiers(file_name: &str, content: &str) -> Vec<String> {
    read_module_bindings(file_name, content)
        .into_iter()
        .map(|b| b.module)
        .collect()
}

#[derive(Serialize)]
pub struct ModuleBinding {
    module: String,
    names: Vec<String>,
}

/// Keep original names per declaration, before local aliases.
pub fn read_module_bindings(file_name: &str, content: &str) -> Vec<ModuleBinding> {
    let sf = parse(file_name, content, ScriptKind::Unknown);
    let mut found = Vec::new();
    for statement in sf.statements().nodes() {
        if !is_import_declaration(*statement) && !is_export_declaration(*statement) {
            continue;
        }
        let Some(spec) = statement.module_specifier() else {
            continue;
        };
        if !is_string_literal(spec) {
            continue;
        }
        let mut names = Vec::new();
        let elements = if is_import_declaration(*statement) {
            statement
                .as_import_declaration()
                .import_clause
                .and_then(|clause| {
                    if clause.name().is_some() {
                        names.push("default".into());
                    }
                    clause
                        .as_import_clause()
                        .named_bindings
                        .filter(|b| is_named_imports(*b))
                        .map(|b| b.as_named_imports().elements.nodes())
                })
        } else {
            statement
                .as_export_declaration()
                .export_clause
                .filter(|c| is_named_exports(*c))
                .map(|c| c.as_named_exports().elements.nodes())
        };
        if let Some(elements) = elements {
            for el in elements {
                if let Some(name) = el.property_name().or_else(|| el.name()) {
                    names.push(name.text().to_string());
                }
            }
        }
        found.push(ModuleBinding {
            module: spec.lit().to_string(),
            names,
        });
    }
    found
}
