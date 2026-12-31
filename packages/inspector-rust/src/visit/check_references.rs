//! Port of Go `internal/visit/check_references.go`.

use std::collections::HashSet;

use tsrs_ast::{self as ast, Kind, Node, SourceFile, Symbol};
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

/// An import of a file some generator writes, which a fresh checkout does not
/// have yet: Pikku's own output, or the translations Paraglide compiles when
/// the app is first built.
fn is_generated_import(from: &str) -> bool {
    from.starts_with("#pikku") || from.contains(".pikku/") || from.contains(".gen") || from.contains("/paraglide/")
}

fn unquoted(specifier: P<Node>) -> &'static str {
    tsutil::node_text(specifier).trim_matches(['\'', '"'])
}

/// Whether an export clause exports `name`, and what it is called in the file
/// the clause reads from. `export * as name` is that whole file, so it has no
/// name there.
fn reexported_name(clause: P<Node>, name: &str) -> Option<Option<String>> {
    if clause.kind() != Kind::NamedExports {
        return clause.name().is_some_and(|n| n.text() == name).then_some(None);
    }
    let element = clause.elements().iter().copied().find(|e| e.name().is_some_and(|n| n.text() == name))?;
    Some(Some(element.property_name().map_or_else(|| name.to_string(), |original| original.text().to_string())))
}

/// Whether a relative import names a file on disk.
fn target_exists(importer: &str, from: &str) -> bool {
    if !from.starts_with('.') {
        return false;
    }
    let Some(dir) = std::path::Path::new(importer).parent() else { return false };
    // A bundler reads `./styles.css?inline` as that file, loaded its own way.
    let base = dir.join(from.split('?').next().unwrap_or(from));
    let base_str = base.to_string_lossy().into_owned();
    let stem = [".js", ".mjs", ".cjs"]
        .iter()
        .find_map(|ext| base_str.strip_suffix(ext))
        .unwrap_or(&base_str);
    base.is_file()
        || [".ts", ".tsx", ".d.ts", ".mts", ".cts", ".js", ".jsx"].iter().any(|ext| {
            std::path::Path::new(&format!("{stem}{ext}")).is_file() || base.join(format!("index{ext}")).is_file()
        })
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

    /// Whether a module takes `name` from a generated file that has not been
    /// written yet, so that it only looks as if nothing exports it.
    fn reexports_unwritten(&mut self, module: P<Symbol>, name: &str, seen: &mut HashSet<P<Symbol>>) -> bool {
        if !seen.insert(module) {
            return false;
        }
        let mut wildcards = Vec::new();
        for declaration in module.declarations() {
            if declaration.kind() != Kind::SourceFile {
                continue;
            }
            for &stmt in declaration.statements() {
                if !ast::is_export_declaration(stmt) {
                    continue;
                }
                let specifier = stmt.module_specifier();
                let Some(clause) = stmt.as_export_declaration().export_clause() else {
                    wildcards.extend(specifier);
                    continue;
                };
                let Some(original) = reexported_name(clause, name) else { continue };
                // A name exported by name is that one, whatever `export *` brings.
                let Some(specifier) = specifier else { return false };
                let Some(target) = self.checker.get_symbol_at_location_exported(specifier) else {
                    return is_generated_import(unquoted(specifier));
                };
                return original.is_some_and(|original| self.reexports_unwritten(target, &original, seen));
            }
        }
        // `export *` leaves the default export behind.
        if name == "default" {
            return false;
        }
        wildcards.into_iter().any(|specifier| match self.checker.get_symbol_at_location_exported(specifier) {
            None => is_generated_import(unquoted(specifier)),
            Some(target) => self.reexports_unwritten(target, name, seen),
        })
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
        let Some(module) = self.checker.get_symbol_at_location_exported(specifier) else {
            // A file that is there but that this tsconfig cannot read, such as
            // `.tsx` without `jsx`, is for the type-check to say.
            // Nor is a file codegen has yet to write, or one that another
            // tsconfig reads, such as a bundled frontend's import without an
            // extension.
            if !resolves(sf, specifier) && !is_generated_import(from) && !target_exists(sf.file_name(), from) {
                self.report_reference(sf, specifier, format!("Cannot resolve the import '{from}'"));
            }
            return;
        };
        let Some(bindings) = clause.as_import_clause().named_bindings else { return };
        if bindings.kind() != Kind::NamedImports {
            return;
        }
        for element in bindings.as_named_imports().elements.nodes().iter() {
            let Some(name) = element.name() else { continue };
            let imported = element.property_name().unwrap_or(name);
            if !self.declared(name) && !self.reexports_unwritten(module, imported.text(), &mut HashSet::new()) {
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
