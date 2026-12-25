//! Port of Go `internal/visit/check_references.go`.

use tsrs_ast::{Kind, Node, SourceFile};
use tsrs_checker::{Type, TypeFlags};
use tsrs_core::P;

use super::Context;
use crate::diag::codes::SOURCE_REFERENCE_UNRESOLVED;
use crate::tsutil;

/// Tells the `any` TypeScript gives a name it cannot resolve from one the
/// author wrote.
pub(super) fn is_unresolved(t: P<Type>) -> bool {
    if !t.flags().intersects(TypeFlags::Any) || !t.flags().intersects(TypeFlags::Intrinsic) {
        return false;
    }
    matches!(t.as_intrinsic_type().intrinsic_name(), "error" | "unresolved")
}

/// Pikku's own output is not the author's to fix.
fn is_generated(file: &str) -> bool {
    file.contains("/.pikku/") || file.contains(".gen.")
}

impl Context<'_> {
    /// Reports every import of the project's own code that resolves to nothing.
    /// Everything it was meant to bring reads as `any`, so codegen would
    /// otherwise succeed on source it cannot read. A package import is left to
    /// the type-check: without `@types/*`, a module that is only declared
    /// cannot be told from one that is missing.
    pub fn check_references(&mut self, files: &[P<SourceFile>], resolves: &dyn Fn(P<SourceFile>, P<Node>) -> bool) {
        for &sf in files {
            if sf.is_declaration_file() || is_generated(sf.file_name()) {
                continue;
            }
            let mut imports = Vec::new();
            tsutil::walk(sf.as_node(), &mut |n| {
                if n.kind() == Kind::ImportDeclaration {
                    imports.push(n);
                }
            });
            for n in imports {
                self.check_import(sf, n, resolves);
            }
        }
    }

    fn declared(&mut self, name: P<Node>) -> bool {
        let Some(sym) = self.checker.get_symbol_at_location_exported(name) else { return false };
        !self.checker.skip_alias(sym).declarations().is_empty()
    }

    fn report_reference(&mut self, sf: P<SourceFile>, node: P<Node>, message: String) {
        let line = tsrs_scanner::get_ecma_line_of_position(sf.get(), tsutil::node_start(node) as u32) + 1;
        self.critical_once(SOURCE_REFERENCE_UNRESOLVED, format!("{message} ({}:{line})", sf.file_name()));
    }

    fn check_import(&mut self, sf: P<SourceFile>, node: P<Node>, resolves: &dyn Fn(P<SourceFile>, P<Node>) -> bool) {
        let import = node.as_import_declaration();
        // `import './styles.css'` binds nothing, so nothing can become `any`.
        let Some(clause) = import.import_clause else { return };
        let specifier = import.module_specifier;
        let from = tsutil::node_text(specifier).trim_matches(['\'', '"']);
        // `#pikku` files are what codegen writes, and may not be complete yet.
        if !(from.starts_with('.') || from.starts_with('#')) || from.starts_with("#pikku") {
            return;
        }
        if self.checker.get_symbol_at_location_exported(specifier).is_none() {
            // A file that is there but that this tsconfig cannot read, such as
            // `.tsx` without `jsx`, is for the type-check to say.
            if !resolves(sf, specifier) {
                self.report_reference(sf, specifier, format!("Cannot resolve the import '{from}'"));
            }
            return;
        }
        let Some(bindings) = clause.as_import_clause().named_bindings else { return };
        if bindings.kind() != Kind::NamedImports {
            return;
        }
        for element in bindings.as_named_imports().elements.nodes().iter() {
            let Some(name) = element.name() else { continue };
            if !self.declared(name) {
                self.report_reference(sf, name, format!("'{from}' has no export '{}'", tsutil::node_text(name)));
            }
        }
    }

    /// Says a thing once, however many sweeps come across it.
    pub(super) fn critical_once(&mut self, code: crate::diag::Code, message: String) {
        if self.reported.insert(message.clone()) {
            self.log.critical(code, message);
        }
    }
}
