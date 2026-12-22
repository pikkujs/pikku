//! Read the standalone deck declaration without loading any of its modules.
use super::{NodeLit, get_text, line_of, parse, start};
use crate::tsutil::has_export_modifier;
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use tsrs_ast::{self as ast, Kind, Node, NodeFlags, SourceFile};
use tsrs_core::{P, ScriptKind};

pub fn read_slides(file: &str, content: &str) -> Result<Value, String> {
    let sf = parse(file, content, ScriptKind::TS);
    if let Some(d) = sf.diagnostics().first() {
        return Err(format!(
            "{}:{}: Invalid TypeScript",
            file,
            line_of(sf, d.pos().unwrap_or(0) as usize)
        ));
    }
    let mut reader = SlideReader {
        sf,
        file,
        components: HashMap::new(),
        id: Regex::new(r"^[a-z][a-z0-9-]{0,63}$").unwrap(),
    };
    let valid_module = Regex::new(r"^\./[a-zA-Z0-9][a-zA-Z0-9_-]*(\.(js|tsx))?$").unwrap();
    let mut config = None;
    let mut has_import = false;
    for &stmt in sf.statements().nodes() {
        if ast::is_import_declaration(stmt) {
            let decl = stmt.as_import_declaration();
            let clause = decl
                .import_clause
                .ok_or_else(|| reader.problem(stmt, "Use value imports"))?;
            if !ast::is_string_literal(decl.module_specifier)
                || get_text(clause, sf).starts_with("type ")
            {
                return Err(reader.problem(stmt, "Use value imports"));
            }
            let path = decl.module_specifier.lit().to_string();
            let bindings = clause.as_import_clause().named_bindings;
            if path == "@pikku/slides" && !has_import && clause.name().is_none() {
                if let Some(names) = bindings.filter(|n| ast::is_named_imports(*n)) {
                    let items = names.as_named_imports().elements.nodes();
                    if items.len() == 1 && get_text(items[0], sf) == "pikkuSlides" {
                        has_import = true;
                        continue;
                    }
                }
            }
            if !valid_module.is_match(&path) || bindings.is_some() || clause.name().is_none() {
                return Err(
                    reader.problem(stmt, "Use a default import for each local slide component")
                );
            }
            let name = clause.name().unwrap().text().to_string();
            if reader.components.contains_key(&name) || name == "pikkuSlides" || name == "deck" {
                return Err(reader.problem(stmt, "Duplicate component binding"));
            }
            reader.components.insert(name, path);
            continue;
        }
        if config.is_some() || !ast::is_variable_statement(stmt) || !has_export_modifier(stmt) {
            return Err(reader.problem(stmt, "Expected one exported deck declaration"));
        }
        let list = stmt.as_variable_statement().declaration_list;
        let decls = list.as_variable_declaration_list().declarations.nodes();
        if !list.flags().intersects(NodeFlags::Const)
            || decls.len() != 1
            || !decls[0]
                .name()
                .is_some_and(|n| ast::is_identifier(n) && n.text() == "deck")
        {
            return Err(reader.problem(stmt, "Use export const deck = pikkuSlides(...)"));
        }
        let call = decls[0]
            .initializer()
            .filter(|n| {
                ast::is_call_expression(*n)
                    && n.expression()
                        .is_some_and(|id| ast::is_identifier(id) && id.text() == "pikkuSlides")
                    && n.arguments().len() == 1
            })
            .ok_or_else(|| reader.problem(stmt, "Expected a pikkuSlides call with one argument"))?;
        config = Some(call.arguments()[0]);
    }
    let config = config.filter(|_| has_import).ok_or_else(|| {
        format!("{file}:1: Import pikkuSlides from @pikku/slides and export one deck")
    })?;
    reader.object(config, true)
}

struct SlideReader<'a> {
    sf: P<SourceFile>,
    file: &'a str,
    components: HashMap<String, String>,
    id: Regex,
}
impl SlideReader<'_> {
    fn problem(&self, n: P<Node>, reason: &str) -> String {
        format!(
            "{}:{}: {}",
            self.file,
            line_of(self.sf, start(n, self.sf)),
            reason
        )
    }
    fn object(&self, n: P<Node>, deck: bool) -> Result<Value, String> {
        if !ast::is_object_literal_expression(n) {
            return Err(self.problem(n, "Use a literal object"));
        }
        let mut out = Map::new();
        for &p in n.properties() {
            if !ast::is_property_assignment(p) || !p.name().is_some_and(ast::is_identifier) {
                return Err(self.problem(
                    p,
                    "Expected a named property without spreads or computed keys",
                ));
            }
            let key = p.name().unwrap().text().to_string();
            if out.contains_key(&key) {
                return Err(self.problem(p, &format!("Duplicate property {key}")));
            }
            let v = p
                .initializer()
                .ok_or_else(|| self.problem(p, "Expected a value"))?;
            let value = match (deck, key.as_str()) {
                (true, "slides") => {
                    if !ast::is_array_literal_expression(v) || v.elements().is_empty() {
                        return Err(self.problem(v, "Use a nonempty literal slides array"));
                    }
                    let mut seen = HashSet::new();
                    let mut slides = Vec::new();
                    for &el in v.elements() {
                        let slide = self.object(el, false)?;
                        let id = slide["id"].as_str().unwrap();
                        if !seen.insert(id.to_string()) {
                            return Err(self.problem(el, &format!("Duplicate slide id {id}")));
                        }
                        slides.push(slide);
                    }
                    Value::Array(slides)
                }
                (false, "component") if ast::is_identifier(v) => {
                    let name = v.text().to_string();
                    let path = self
                        .components
                        .get(&name)
                        .ok_or_else(|| self.problem(v, "Import the slide component"))?;
                    out.insert("source".into(), Value::String(path.clone()));
                    Value::String(name)
                }
                (false, "hidden") if matches!(v.kind(), Kind::TrueKeyword | Kind::FalseKeyword) => {
                    Value::Bool(v.kind() == Kind::TrueKeyword)
                }
                (true, "title" | "theme") | (false, "id" | "notes" | "transition")
                    if ast::is_string_literal(v) =>
                {
                    let s = v.lit().to_string();
                    if key == "id" && !self.id.is_match(&s) {
                        return Err(self.problem(v, "Invalid slide id"));
                    }
                    Value::String(s)
                }
                _ => return Err(self.problem(p, &format!("Invalid or nonliteral field {key}"))),
            };
            out.insert(key, value);
        }
        if deck {
            if !out.contains_key("title") || out["title"] == "" || !out.contains_key("slides") {
                return Err(self.problem(n, "Expected title and slides"));
            }
        } else {
            if !out.contains_key("id") || !out.contains_key("component") {
                return Err(self.problem(n, "Expected id and component"));
            }
            out.insert(
                "line".into(),
                Value::from(line_of(self.sf, start(n, self.sf))),
            );
        }
        Ok(Value::Object(out))
    }
}
