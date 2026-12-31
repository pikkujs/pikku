//! Port of Go `internal/schemas/customtypes.go` (utils/custom-types-generator.ts):
//! the source of the virtual file the schema program is rooted at.

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use regex::Regex;

use super::names::OrderedSet;
use crate::typesmap::TypesMap;

fn undefined_generic() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?-u:\b)(Name|In|Out|Key)(?-u:\b)").unwrap())
}
fn bracketed() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"\[.*\]").unwrap())
}
fn capitalised_ident() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?-u:\b)[A-Z][a-zA-Z0-9]*(?-u:\b)").unwrap())
}
const UTILITY_TYPE_NAMES: [&str; 6] = ["Pick", "Omit", "Partial", "Required", "Record", "Readonly"];
fn is_classification_tag(s: &str) -> bool {
    matches!(s, "Private" | "Pii" | "Secret")
}

/// A type whose text names a placeholder generic (`Name`, `In`, `Out`, `Key`)
/// inside brackets: the type parameter of a generic that was never given an
/// argument, which the schema program cannot resolve. A project type that
/// happens to carry one of those names (an `Out[]` of a declared `Out`) is not
/// a placeholder, and skipping it dropped the schema without a diagnostic, so a
/// word counts only when the typesMap has no declaration under that name.
fn has_undefined_generic(tm: &TypesMap, ty: &str) -> bool {
    if !bracketed().is_match(ty) {
        return false;
    }
    undefined_generic().find_iter(ty).any(|m| {
        !tm.get_type_meta(m.as_str()).is_ok_and(|meta| meta.path.as_deref().is_some_and(|p| !p.is_empty()))
    })
}

/// sanitizeTypeName. The TS regex has no u flag, so a character outside the
/// BMP is two code units and becomes two underscores.
pub fn sanitize_type_name(name: &str) -> String {
    let mut b = String::new();
    for r in name.chars() {
        if r.is_ascii() && is_ident_part(r as u8) {
            b.push(r);
        } else if (r as u32) > 0xFFFF {
            b.push_str("__");
        } else {
            b.push('_');
        }
    }
    if b.as_bytes().first().is_some_and(|c| c.is_ascii_digit()) {
        return format!("_{b}");
    }
    b
}

fn is_ident_start(c: u8) -> bool {
    c == b'_' || c == b'$' || c.is_ascii_alphabetic()
}

fn is_ident_part(c: u8) -> bool {
    is_ident_start(c) || c.is_ascii_digit()
}

fn find_matching_angle_bracket(typ: &[u8], start: usize) -> Option<usize> {
    let mut depth = 0;
    for i in start..typ.len() {
        if typ[i] == b'<' {
            depth += 1;
        } else if typ[i] == b'>' && (i == 0 || typ[i - 1] != b'=') {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
    }
    None
}

fn strip_classification_wrappers(typ: &str) -> String {
    let b = typ.as_bytes();
    let mut out: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if !is_ident_start(b[i]) {
            out.push(b[i]);
            i += 1;
            continue;
        }
        let mut end = i + 1;
        while end < b.len() && is_ident_part(b[end]) {
            end += 1;
        }
        let ident = &typ[i..end];
        if is_classification_tag(ident) && end < b.len() && b[end] == b'<' {
            if let Some(closing) = find_matching_angle_bracket(b, end) {
                out.extend_from_slice(strip_classification_wrappers(&typ[end + 1..closing]).as_bytes());
                i = closing + 1;
                continue;
            }
        }
        out.extend_from_slice(ident.as_bytes());
        i = end;
    }
    String::from_utf8(out).expect("only ASCII bytes are acted on")
}

/// Stands in for String.prototype.localeCompare under Node's default ICU
/// locale. Only declaration order in the virtual file depends on it, never a
/// schema. Approximation: case-insensitive first, lowercase before uppercase on ties.
fn locale_sort(names: &mut [String]) {
    names.sort_by(|a, b| {
        a.to_lowercase().cmp(&b.to_lowercase()).then_with(|| b.cmp(a))
    });
}

/// generateCustomTypes: the virtual file's source and the names it imports.
pub fn generate_custom_types(tm: &TypesMap) -> (String, Vec<String>) {
    let mut required = OrderedSet::default();
    let mut names = tm.custom_type_keys();
    locale_sort(&mut names);

    // A contract may name JSONValue without the project importing it, as the
    // type inferred from `z.record(z.string(), Json)` does.
    let mut needs_json_value = false;
    let mut decls: Vec<String> = Vec::new();
    for original_name in &names {
        let ct = tm.custom_type(original_name).expect("key from custom_type_keys");
        if has_undefined_generic(tm, &ct.ty) {
            continue;
        }
        let name = sanitize_type_name(original_name);
        for r in &ct.references {
            if r != "__object" && !r.starts_with("__object_") && !is_classification_tag(r) {
                required.add(r);
            }
        }

        let type_string = strip_classification_wrappers(&ct.ty);
        // Each name once: a large type repeats the same few names thousands of times.
        let mut checked: HashSet<&str> = HashSet::new();
        for m in capitalised_ident().find_iter(&type_string) {
            let type_name = m.as_str();
            if !checked.insert(type_name) {
                continue;
            }
            if type_string.contains(&format!("\"{type_name}\"")) || UTILITY_TYPE_NAMES.contains(&type_name) {
                continue;
            }
            match tm.get_type_meta(type_name) {
                Ok(meta) if meta.path.as_deref().is_some_and(|p| !p.is_empty()) => required.add(&meta.original_name),
                _ => needs_json_value |= type_name == "JSONValue",
            }
        }

        if name == type_string {
            continue;
        }
        decls.push(format!("export type {name} = {type_string}"));
    }

    let mut paths: Vec<String> = Vec::new();
    let mut imports_by_path: HashMap<String, OrderedSet> = HashMap::new();
    for type_name in &required.items {
        if is_classification_tag(type_name) {
            continue;
        }
        let Ok(meta) = tm.get_type_meta(type_name) else { continue };
        let Some(path) = meta.path.filter(|p| !p.is_empty()) else { continue };
        if !imports_by_path.contains_key(&path) {
            paths.push(path.clone());
        }
        imports_by_path.entry(path).or_default().add(&meta.original_name);
    }

    let mut imports: Vec<String> = paths
        .iter()
        .map(|p| format!("import type {{ {} }} from '{}'", imports_by_path[p].items.join(", "), p))
        .collect();
    if needs_json_value {
        imports.push("import type { JSONValue } from '@pikku/core/utils'".to_string());
    }
    (format!("{}\n\n{}", imports.join("\n"), decls.join("\n")), required.items)
}

/// What generateCustomTypes leaves out: an import line for each name a schema
/// is wanted for that is a declared type rather than a custom one.
///
/// The schema program is rooted at the virtual file alone, so a declared type
/// only gets in when something already imported happens to import its file.
/// That depends on what has been generated so far (an addon's `#pikku/function`
/// resolves to a barrel that imports every function file only once the barrel
/// exists), so a cold build found a declared input or output type on its second
/// pass but not its first, and the first pass reported it missing.
/// `already_imported` is what generate_custom_types imported. A name whose
/// unique name differs from its declared one cannot be imported under it.
pub fn named_type_imports(tm: &TypesMap, names: &[String], already_imported: &[String]) -> String {
    let mut paths: Vec<String> = Vec::new();
    let mut by_path: HashMap<String, OrderedSet> = HashMap::new();
    for name in names {
        if tm.custom_type(name).is_some() || is_classification_tag(name) || already_imported.contains(name) {
            continue;
        }
        let Ok(meta) = tm.get_type_meta(name) else { continue };
        let Some(path) = meta.path.filter(|p| !p.is_empty()) else { continue };
        if meta.original_name != *name || meta.unique_name != *name {
            continue;
        }
        if !by_path.contains_key(&path) {
            paths.push(path.clone());
        }
        by_path.entry(path).or_default().add(name);
    }
    paths
        .iter()
        .map(|p| format!("import type {{ {} }} from '{}'\n", by_path[p].items.join(", "), p))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The expected source is generateCustomTypes' output for the same typesMap,
    /// from packages/inspector/dist/utils/custom-types-generator.js (Go's test).
    #[test]
    fn generate_custom_types_matches_ts() {
        let mut tm = TypesMap::new();
        tm.add_type("User", "/p/user.ts");
        tm.add_type("Order", "/p/order.ts");
        tm.add_type("Item", "/p/user.ts");
        let s = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        tm.add_custom_type(
            "b-input",
            "{ user: User; secret: Secret<string>; o: Pii<Array<Order>>; f: (x: number) => Item }",
            s(&["User", "__object", "__object_1", "Secret"]),
        );
        tm.add_custom_type("alpha", r#"Pick<User, "id">"#, vec![]);
        // Go feeds `string | "Order"` and AddCustomType canonicalizes it; the Rust
        // typesmap canonical_type_string is still the identity, so use its output.
        tm.add_custom_type("Beta", r#""Order" | string"#, vec![]);
        tm.add_custom_type("Same", "Same", s(&["Order"]));
        tm.add_custom_type("GenericThing", "Record<Key, In[number]>", s(&["Item"]));
        tm.add_custom_type("9lives", "Private<{ a: Unknown }>", vec![]);

        let (got, required) = generate_custom_types(&tm);
        let want = "import type { User, Item } from '/p/user.ts'\n\
                    import type { Order } from '/p/order.ts'\n\
                    \n\
                    export type _9lives = { a: Unknown }\n\
                    export type alpha = Pick<User, \"id\">\n\
                    export type b_input = { user: User; secret: string; o: Array<Order>; f: (x: number) => Item }\n\
                    export type Beta = \"Order\" | string";
        assert_eq!(got, want);
        assert_eq!(required, ["User", "Order", "Item"]);
    }

    #[test]
    fn named_type_imports_cover_declared_types_once() {
        let mut tm = TypesMap::new();
        tm.add_type("AttentionInput", "/p/attention.ts");
        tm.add_type("AttentionOutput", "/p/attention.ts");
        tm.add_type("Imported", "/p/other.ts");
        tm.add_custom_type("InlineInput", "{ a: string }", vec![]);
        let names: Vec<String> =
            ["AttentionInput", "InlineInput", "Imported", "AttentionOutput", "Unknown"].iter().map(|s| s.to_string()).collect();
        let got = named_type_imports(&tm, &names, &["Imported".to_string()]);
        assert_eq!(got, "import type { AttentionInput, AttentionOutput } from '/p/attention.ts'\n");
    }

    #[test]
    fn imports_json_value_when_a_contract_names_it() {
        let mut tm = TypesMap::new();
        tm.add_custom_type("BankInput", "Record<string, JSONValue>", vec![]);
        assert!(generate_custom_types(&tm).0.contains("import type { JSONValue } from '@pikku/core/utils'"));
    }

    #[test]
    fn empty() {
        assert_eq!(generate_custom_types(&TypesMap::new()).0, "\n\n");
    }

    #[test]
    fn strips_classification_wrappers() {
        for (i, w) in [
            ("Secret<string>", "string"),
            ("Private<Pii<{ a: Map<string, X> }>>", "{ a: Map<string, X> }"),
            ("{ f: () => Secret<string> }", "{ f: () => string }"),
            ("SecretThing<string>", "SecretThing<string>"),
            ("Secret", "Secret"),
            ("Pii<unclosed", "Pii<unclosed"),
            ("{ é: Private<number>; $x: Secret<1> }", "{ é: number; $x: 1 }"),
        ] {
            assert_eq!(strip_classification_wrappers(i), w, "{i}");
        }
    }

    #[test]
    fn sanitizes_names() {
        for (i, w) in [("a-b.c", "a_b_c"), ("1abc", "_1abc"), ("$ok_1", "$ok_1"), ("naïve", "na_ve"), ("😀", "__")] {
            assert_eq!(sanitize_type_name(i), w);
        }
    }
}
