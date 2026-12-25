//! Port of Go `internal/schemas/unknowns.go`: the generated-schema check.

use std::collections::{HashMap, HashSet};

use serde_json::{Map, Value};

use super::vendor::VendorFindings;
use crate::diag::codes::{CONTRACT_TYPE_IS_LOOSE, GENERATED_SCHEMA_HAS_UNKNOWN, SCHEMA_DATE_NOT_SUPPORTED, SCHEMA_OBJECT_NOT_STRICT};
use crate::diag::{Level, Logger};
use crate::state::State;
use crate::state::raw::Raw;

/// A place in a schema that admits anything ("unknown") or nothing ("never").
/// `path` names properties with `.name`, array items with `[]` and open-map
/// values with `[*]`; anyOf/allOf/$ref hops add nothing, so the same path is
/// reachable from the TypeScript type or the Zod schema it came from.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Hole {
    pub path: String,
    pub kind: &'static str,
}

/// The holes of one JSON Schema, without repeats.
pub fn find_schema_holes(schema: &Raw) -> Vec<Hole> {
    let Some(Value::Object(obj)) = schema.value() else { return Vec::new() };
    let mut definitions: HashMap<String, &Value> = HashMap::new();
    for key in ["definitions", "$defs"] {
        if let Some(Value::Object(group)) = obj.get(key) {
            for (name, target) in group {
                definitions.insert(name.clone(), target);
            }
        }
    }
    let mut body = Map::new();
    for (k, v) in obj {
        if k != "definitions" && k != "$defs" {
            body.insert(k.clone(), v.clone());
        }
    }
    let mut walker = Walker { definitions, holes: Vec::new(), seen: HashSet::new() };
    walker.visit(&Value::Object(body), "", &[]);
    walker.holes
}

struct Walker<'a> {
    definitions: HashMap<String, &'a Value>,
    holes: Vec<Hole>,
    seen: HashSet<String>,
}

impl Walker<'_> {
    fn add(&mut self, path: &str, kind: &'static str) {
        let path = if path.is_empty() { "$" } else { path };
        if self.seen.insert(format!("{kind}:{path}")) {
            self.holes.push(Hole { path: path.to_string(), kind });
        }
    }

    fn visit(&mut self, node: &Value, path: &str, refs: &[String]) {
        let Value::Object(n) = node else { return };
        if n.is_empty() {
            self.add(path, "unknown");
            return;
        }
        if let Some(Value::Object(not)) = n.get("not") {
            if not.is_empty() {
                self.add(path, "never");
                return;
            }
        }
        if let Some(Value::String(r)) = n.get("$ref") {
            let trimmed = r.strip_prefix("#/definitions/").unwrap_or(r);
            let trimmed = trimmed.strip_prefix("#/$defs/").unwrap_or(trimmed);
            let name = path_unescape(trimmed).unwrap_or_else(|| r.clone());
            if refs.iter().any(|x| *x == name) {
                return;
            }
            if let Some(target) = self.definitions.get(&name).copied() {
                let mut next = refs.to_vec();
                next.push(name);
                self.visit(target, path, &next);
            }
        }
        if let Some(Value::Object(props)) = n.get("properties") {
            let mut names: Vec<&String> = props.keys().collect();
            names.sort();
            let required: Vec<&str> = match n.get("required") {
                Some(Value::Array(list)) => list.iter().filter_map(Value::as_str).collect(),
                _ => Vec::new(),
            };
            for name in names {
                // An optional property that admits nothing is one that must be
                // absent: `reason?: undefined`, which TypeScript adds to each
                // member of a union of object literals (`cond ? { a } : { b }`
                // is `{ a; b?: undefined } | { b; a?: undefined }`). That is the
                // type saying what it means, not a type the generator lost.
                if !required.contains(&name.as_str())
                    && let Value::Object(child) = &props[name]
                    && child.len() == 1
                    && matches!(child.get("not"), Some(Value::Object(not)) if not.is_empty())
                {
                    continue;
                }
                self.visit(&props[name], &format!("{path}.{name}"), refs);
            }
        }
        if let Some(Value::Array(prefix)) = n.get("prefixItems") {
            for child in prefix {
                self.visit(child, &format!("{path}[]"), refs);
            }
        }
        match n.get("items") {
            Some(items @ Value::Object(_)) => self.visit(items, &format!("{path}[]"), refs),
            Some(Value::Array(items)) => {
                for child in items {
                    self.visit(child, &format!("{path}[]"), refs);
                }
            }
            _ => {}
        }
        if let Some(ap @ Value::Object(_)) = n.get("additionalProperties") {
            self.visit(ap, &format!("{path}[*]"), refs);
        }
        for key in ["anyOf", "oneOf", "allOf"] {
            if let Some(Value::Array(members)) = n.get(key) {
                // One option of several that admits nothing changes nothing:
                // `undefined` in a union such as `JSONValue`. With no other
                // option left, the union itself admits nothing.
                let skip_never = key != "allOf" && !members.iter().all(is_never);
                for m in members {
                    if skip_never && is_never(m) {
                        continue;
                    }
                    self.visit(m, path, refs);
                }
            }
        }
    }
}

/// The schema nothing satisfies: `{"not": {}}`.
fn is_never(node: &Value) -> bool {
    matches!(node.get("not"), Some(Value::Object(not)) if not.is_empty())
}

/// Go `url.PathUnescape`: None when a `%` is not followed by two hex digits.
fn path_unescape(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Fails a function whose generated input or output schema admits anything or
/// nothing at a place its source did not say `unknown`: that is a type the
/// generator could not follow, and the schema validating the wire is looser
/// than the TypeScript the caller sees. `declared` maps a schema name to the
/// paths its source wrote as unknown/any.
pub fn check_generated(
    log: &mut Logger,
    st: &mut State,
    declared: &HashMap<String, HashSet<String>>,
    findings: &HashMap<String, VendorFindings>,
    strict_objects: bool,
) {
    let mut open: Vec<(String, String, Vec<String>)> = Vec::new();
    let tm = &st.functions.types_map;
    for (_, fm) in st.functions.meta.iter() {
        for (label, names) in [("input", &fm.inputs), ("output", &fm.outputs)] {
            for type_name in names {
                let Ok(schema_name) = tm.get_unique_name(type_name) else { continue };
                if schema_name.is_empty() {
                    continue;
                }
                let Some(schema) = st.schemas.get(&schema_name) else { continue };
                if label == "input" {
                    if let Some(f) = findings.get(&schema_name) {
                        check_input_findings(log, &fm.pikku_func_id, &schema_name, f, strict_objects);
                        open.push((type_name.clone(), schema_name.clone(), f.open_objects.clone()));
                    }
                }
                for hole in find_schema_holes(schema) {
                    if hole.kind == "unknown" && declared.get(&schema_name).is_some_and(|p| p.contains(&hole.path)) {
                        log.diagnostic(
                            Level::Error,
                            CONTRACT_TYPE_IS_LOOSE,
                            format!(
                                "'{}' {label} schema '{schema_name}' is `any` or `unknown` at '{}'. Describe the shape, or use `JSONValue` from '@pikku/core/utils' if it really is arbitrary.",
                                fm.pikku_func_id, hole.path
                            ),
                        );
                        continue;
                    }
                    let what = if hole.kind == "never" { "admits nothing (never)" } else { "admits anything (unknown)" };
                    log.diagnostic(
                        Level::Error,
                        GENERATED_SCHEMA_HAS_UNKNOWN,
                        format!(
                            "'{}' {label} schema '{schema_name}' {what} at '{}', which its source does not declare as unknown. \
                             The generator could not follow a type there, so the schema is looser than the TypeScript type. \
                             Declare the type fully, or write `unknown` explicitly if that is the intent.",
                            fm.pikku_func_id, hole.path
                        ),
                    );
                }
            }
        }
    }
    for (type_name, schema_name, paths) in open {
        for key in [&type_name, &schema_name] {
            if let Some(r) = st.schema_lookup.get_mut(key) {
                r.open_objects = paths;
                break;
            }
        }
    }
}

/// A z.date() can only be fed text over JSON, which it refuses. An object that is
/// not z.strictObject lets a malformed request through, when the project asks for
/// strict objects.
fn check_input_findings(log: &mut Logger, func_id: &str, schema_name: &str, f: &VendorFindings, strict_objects: bool) {
    let at = |path: &String| if path.is_empty() { "the schema itself".to_string() } else { path.clone() };
    for path in &f.dates {
        log.diagnostic(
            Level::Error,
            SCHEMA_DATE_NOT_SUPPORTED,
            format!(
                "'{func_id}' input schema '{schema_name}' contains a z.date() at {}. \
                 An input arrives as JSON, text or argv, none of which carry a Date, so a z.date() can only be fed a string, which it refuses. \
                 Use z.coerce.date(), which reads an ISO string and hands the function a Date.",
                at(path)
            ),
        );
    }
    if !strict_objects {
        return;
    }
    for path in &f.open_objects {
        log.diagnostic(
            Level::Error,
            SCHEMA_OBJECT_NOT_STRICT,
            format!(
                "'{func_id}' input schema '{schema_name}' has an object at {} that is not z.strictObject. \
                 strictObjects is on, so an input must refuse keys it does not declare. \
                 Use z.strictObject(...), or run `pikku update --update` to rewrite them.",
                at(path)
            ),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_union_admits_nothing_only_when_every_option_does() {
        let holes = |union: Value| {
            let schema = json!({"type": "object", "properties": {"a": {"anyOf": union}}, "required": ["a"]});
            find_schema_holes(&Raw::of(schema)).len()
        };
        assert_eq!(holes(json!([{"not": {}}, {"type": "string"}])), 0);
        assert_eq!(holes(json!([{"not": {}}, {"not": {}}])), 1);
    }
}
