//! Port of Go `visit/util_types.go`: the type-naming half of add-functions.ts.
//! The TypesMap unique-name machinery is not ported: a non-custom type is always
//! recorded under its own symbol name, which is what TypesMap.addType does
//! unless an earlier addUniqueType claimed the name with a different path.

use tsrs_ast::{self as ast, Kind, Symbol, SymbolFlags, INTERNAL_SYMBOL_NAME_OBJECT, INTERNAL_SYMBOL_NAME_TYPE};
use tsrs_checker::{ObjectFlags, Type, TypeFlags, TypeFormatFlags};
use tsrs_core::P;

use super::Context;
use crate::tsutil::{self, file_name_of, first_decl};

/// The state of one `resolve_type_imports` walk.
#[derive(Default)]
pub struct Walk {
    /// Types on the current path: a type that contains itself must not be revisited.
    active: Vec<usize>,
    /// The members of an enum's own union while they are walked: the enum is
    /// recorded for the union, so its members add nothing.
    via_enum: Vec<usize>,
    /// The property declarations whose written type was read.
    scanned: Vec<usize>,
}

/// Go `validVarName`: `^[a-zA-Z_$][a-zA-Z0-9_$]*$`.
pub fn is_valid_var_name(s: &str) -> bool {
    let mut cs = s.chars();
    match cs.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' || c == '$' => {}
        _ => return false,
    }
    cs.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
}

impl Context<'_> {
    /// `typeToString` with `NoTruncation` and Strada's union order.
    pub fn type_to_string(&mut self, t: P<Type>) -> String {
        tsutil::unionorder::type_to_string(self.checker, t, TypeFormatFlags::NoTruncation)
    }

    fn is_promise_sym(&mut self, t: P<Type>) -> bool {
        let Some(sym) = t.symbol() else { return false };
        sym.name() == "Promise" && self.checker.get_fully_qualified_name_exported(sym).contains("Promise")
    }

    /// `unwrapPromise`.
    pub fn unwrap_promise(&mut self, t: P<Type>) -> P<Type> {
        if t.symbol().is_none() {
            return t;
        }
        if !self.is_promise_sym(t) {
            return t;
        }
        if let Some(a) = t.alias() {
            if a.type_arguments().len() == 1 {
                return a.type_arguments()[0];
            }
        }
        if t.object_flags().intersects(ObjectFlags::Reference) {
            let args = self.checker.get_type_arguments_exported(t);
            if args.len() == 1 {
                return args[0];
            }
        }
        t
    }

    /// Adds a declared type to the typesMap and the references.
    fn record_type(&mut self, name: &str, path: &str, is_custom: bool, out: &mut Vec<String>) {
        let tm = self.types_map();
        let mut unique = tm.exists(name, path).map(str::to_string).unwrap_or_default();
        if unique.is_empty() {
            if is_custom {
                unique = tm.add_unique_type(name, path);
            } else {
                tm.add_type(name, path);
                unique = name.to_string();
            }
        }
        out.push(unique);
    }

    /// Records the type a property's written annotation takes a `keyof` of.
    /// `{ key: keyof User }` has the type "id" | "age", which no longer names
    /// User, yet the type text the schema program reads still says
    /// `keyof User`, so User has to be imported. A type literal inside the
    /// annotation is left to the walk of its own properties.
    fn scan_written_keyof(&mut self, decl: P<ast::Node>, is_custom: bool, out: &mut Vec<String>, scanned: &mut Vec<usize>) {
        let Some(annotation) = decl.type_node() else { return };
        let id = &*decl as *const ast::Node as usize;
        if scanned.contains(&id) {
            return;
        }
        scanned.push(id);
        let mut targets: Vec<P<ast::Node>> = Vec::new();
        fn scan(n: P<ast::Node>, targets: &mut Vec<P<ast::Node>>) {
            if n.kind() == Kind::TypeLiteral {
                return;
            }
            if n.kind() == Kind::TypeOperator && n.as_type_operator_node().operator == Kind::KeyOfKeyword {
                let operand = n.as_type_operator_node().type_();
                if operand.kind() == Kind::TypeReference {
                    targets.push(operand.as_type_reference_node().type_name());
                }
            }
            n.for_each_child(&mut |c| { scan(c, targets); false });
        }
        scan(annotation, &mut targets);
        for name_node in targets {
            let sym = self.symbol_at(name_node);
            let sym = self.resolve_alias(sym);
            if let Some(target) = first_decl(sym) {
                let path = file_name_of(target);
                if !tsutil::is_lib_file(path) {
                    let name = tsutil::symbol_name(sym.unwrap());
                    self.record_type(&name, path, is_custom, out);
                }
            }
        }
    }

    fn visit_nested(&mut self, cur: P<Type>, is_custom: bool, out: &mut Vec<String>, walk: &mut Walk) {
        if let Some(a) = cur.alias() {
            for ta in a.type_arguments() {
                self.resolve_type_imports_visit(*ta, is_custom, out, walk);
            }
        }
        if cur.flags().intersects(TypeFlags::UnionOrIntersection) {
            let enum_union = cur.symbol().is_some_and(|s| s.flags().intersects(SymbolFlags::RegularEnum.union(SymbolFlags::ConstEnum)));
            for m in cur.types() {
                let mid = &**m as *const Type as usize;
                if enum_union {
                    walk.via_enum.push(mid);
                }
                self.resolve_type_imports_visit(*m, is_custom, out, walk);
                if enum_union {
                    walk.via_enum.retain(|x| *x != mid);
                }
            }
        }
        if cur.flags().intersects(TypeFlags::Object) && cur.object_flags().intersects(ObjectFlags::Reference) {
            for ta in self.checker.get_type_arguments_exported(cur) {
                self.resolve_type_imports_visit(*ta, is_custom, out, walk);
            }
        }
    }

    fn resolve_type_imports_visit(&mut self, cur: P<Type>, is_custom: bool, out: &mut Vec<String>, walk: &mut Walk) {
        // A type that contains itself (`type Tree = { children: Tree[] }`) is on
        // the path while its own members are walked: visiting it again would
        // never end.
        let id = &*cur as *const Type as usize;
        if walk.active.contains(&id) {
            return;
        }
        walk.active.push(id);
        self.resolve_type_imports_members(cur, is_custom, out, walk);
        walk.active.pop();
    }

    fn resolve_type_imports_members(&mut self, cur: P<Type>, is_custom: bool, out: &mut Vec<String>, walk: &mut Walk) {
        let mut sym: Option<P<Symbol>> = cur.alias().and_then(|a| a.symbol());
        if sym.is_none() {
            sym = cur.symbol();
        }
        if let Some(decl) = first_decl(sym) {
            let sym = sym.unwrap();
            let path = file_name_of(decl);
            let name = tsutil::symbol_name(sym);
            if !tsutil::is_lib_file(path) && sym.name() != INTERNAL_SYMBOL_NAME_TYPE && !tsutil::is_primitive(cur) {
                if decl.kind() != Kind::EnumMember {
                    self.record_type(&name, path, is_custom, out);
                } else if let Some(enum_decl) = decl.parent().filter(|_| !walk.via_enum.contains(&(&*cur as *const Type as usize))) {
                    // `Color.Red` on its own (a member's type is written
                    // `Color.Red`): the schema program needs `Color` imported.
                    if let Some(enum_name) = enum_decl.name() {
                        self.record_type(enum_name.text(), path, is_custom, out);
                    }
                }
            }
        }
        // TS walks the nested types twice for a custom alias (once in its
        // isCustom branch, once unconditionally), so references can repeat.
        if is_custom {
            self.visit_nested(cur, is_custom, out, walk);
        }
        self.visit_nested(cur, is_custom, out, walk);
        if cur.flags().intersects(TypeFlags::Object) {
            let ts = cur.symbol();
            // An anonymous object is walked into: `__type` is a type literal,
            // `__object` an object literal, which is what an inferred return
            // type (`return { data: event }`) is made of. Skipping `__object`
            // left a named type reachable only through one out of the
            // custom type's references, so the schema program never imported it.
            if ts.is_none() || ts.is_some_and(|s| s.name() == INTERNAL_SYMBOL_NAME_TYPE || s.name() == INTERNAL_SYMBOL_NAME_OBJECT) {
                for prop in self.checker.get_properties_of_type_exported(cur) {
                    if let Some(vd) = prop.value_declaration() {
                        let mut scanned = std::mem::take(&mut walk.scanned);
                        self.scan_written_keyof(vd, is_custom, out, &mut scanned);
                        walk.scanned = scanned;
                        if let Some(pt) = self.checker.get_type_of_symbol_at_location(*prop, Some(vd)) {
                            self.resolve_type_imports_visit(pt, is_custom, out, walk);
                        }
                    }
                }
            }
        }
    }

    /// `resolveTypeImports`.
    pub fn resolve_type_imports(&mut self, t: P<Type>, is_custom: bool) -> Vec<String> {
        let mut out = Vec::new();
        self.resolve_type_imports_visit(t, is_custom, &mut out, &mut Walk::default());
        out
    }

    /// `getNamesAndTypes`.
    pub fn get_names_and_types(&mut self, direction: &str, func_name: &str, t: Option<P<Type>>) -> (Vec<String>, Vec<P<Type>>) {
        let Some(t) = t else { return (vec![], vec![]) };
        if t.flags().intersects(TypeFlags::VoidLike | TypeFlags::Null) {
            return (vec![], vec![]);
        }
        let mut types: Vec<P<Type>> = Vec::new();
        let mut names: Vec<String> = Vec::new();
        let mut add = |this: &mut Self, m: P<Type>| {
            let s = this.type_to_string(m);
            let n = tsutil::nullify_type(&s);
            if !n.is_empty() {
                types.push(m);
                names.push(n.to_string());
            }
        };
        if t.is_union() && !t.flags().intersects(TypeFlags::Intersection) {
            for m in tsutil::typeorder::union_types_in_id_order(t) {
                add(self, m);
            }
        } else {
            add(self, t);
        }
        if names.len() > 1 || (names.len() == 1 && !is_valid_var_name(&names[0])) {
            let alias_name = format!("{}{}", tsutil::func_id_to_type_name(func_name), direction);
            let mut refs: Vec<String> = Vec::new();
            for rt in &types {
                refs.extend(self.resolve_type_imports(*rt, true));
            }
            self.types_map().add_custom_type(&alias_name, &names.join(" | "), refs);
            return (vec![alias_name], types);
        }
        let mut out = Vec::new();
        for (i, n) in names.iter().enumerate() {
            if tsutil::is_primitive(types[i]) {
                out.push(n.clone());
            } else {
                out.extend(self.resolve_type_imports(types[i], false));
            }
        }
        (out, types)
    }

    // --- ensure-function-metadata.ts flavour of the same helpers ----------

    fn first_type_arg(&mut self, t: P<Type>) -> Option<P<Type>> {
        if let Some(a) = t.alias() {
            if !a.type_arguments().is_empty() {
                return Some(a.type_arguments()[0]);
            }
        }
        if t.object_flags().intersects(ObjectFlags::Reference) {
            let args = self.checker.get_type_arguments_exported(t);
            if !args.is_empty() {
                return Some(args[0]);
            }
        }
        None
    }

    /// `unwrapPromiseOrVoid` also drops `void` / `Promise<void>` members of a union.
    pub fn unwrap_promise_or_void(&mut self, t: P<Type>) -> P<Type> {
        if t.is_union() {
            let mut non_void = Vec::new();
            for m in t.types() {
                if tsutil::is_void_like_type(*m) {
                    continue;
                }
                if self.is_promise_sym(*m) {
                    if let Some(inner) = self.first_type_arg(*m) {
                        if tsutil::is_void_like_type(inner) {
                            continue;
                        }
                    }
                }
                non_void.push(*m);
            }
            if !non_void.is_empty() {
                return self.unwrap_promise_or_void(non_void[0]);
            }
            return t;
        }
        self.unwrap_promise(t)
    }

    /// `resolveTypeName`.
    pub fn resolve_type_name(&mut self, t: P<Type>, func_name: &str, direction: &str) -> String {
        if t.flags().intersects(TypeFlags::VoidLike | TypeFlags::Null) {
            return String::new();
        }
        let s = self.type_to_string(t);
        if s.is_empty() || s == "void" || s == "undefined" || s == "null" {
            return String::new();
        }
        if is_valid_var_name(&s) {
            let sym = t.alias().and_then(|a| a.symbol()).or_else(|| t.symbol());
            if let Some(decl) = first_decl(sym) {
                let path = file_name_of(decl);
                let tm = self.types_map();
                if tm.exists(&s, path).is_none() {
                    tm.add_type(&s, path);
                }
            }
            return s;
        }
        let alias = format!("{}{}", tsutil::func_id_to_type_name(func_name), direction);
        self.types_map().add_custom_type(&alias, &s, Vec::new());
        alias
    }
}

#[allow(dead_code)]
fn _k(_: fn(tsrs_core::P<tsrs_ast::Node>) -> bool) {
    let _ = ast::is_identifier;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn var_names() {
        assert!(is_valid_var_name("Foo"));
        assert!(is_valid_var_name("$a_1"));
        assert!(!is_valid_var_name("1a"));
        assert!(!is_valid_var_name("A | B"));
        assert!(!is_valid_var_name("a.b"));
        assert!(!is_valid_var_name(""));
    }
}
