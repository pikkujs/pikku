//! Port of Go `visit/group_harness.go`. pikkuHarness and pikkuHarnessGateAgent
//! have no body and are read here. pikkuHarnessGate has one, so addFunctions
//! reads it as a function and `read_harness_gate` adds its harness fields.

use std::collections::{BTreeMap, HashSet};

use tsrs_ast::{self as ast, Node, NodeFlags};
use tsrs_core::P;

use super::group_agent::truthy_string;
use super::{Context, Phase, Registry, Visitor, order};
use crate::diag::codes;
use crate::state::{Harness, HarnessAssets, HarnessAgentMeta, HarnessGateAgentMeta, HarnessGateEntry, HarnessMcpMeta, HarnessMeta, HarnessTalkMeta};
use crate::tsutil::{self, file_name_of, node_text, unwrap_as};

pub fn register(r: &mut Registry) {
    r.register(Visitor { name: "addHarness", phase: Phase::Routes, order: order::ADD_HARNESS, visit: |c, n| c.add_harness(n) });
}

pub const HARNESS_WRAPPER: &str = "pikkuHarness";
pub const HARNESS_GATE_WRAPPER: &str = "pikkuHarnessGate";
pub const HARNESS_GATE_AGENT_WRAPPER: &str = "pikkuHarnessGateAgent";

fn is_severity(s: &str) -> bool {
    matches!(s, "low" | "medium" | "high")
}

/// What a gate may change when it declares no `writes`.
const DEFAULT_HARNESS_WRITES: [&str; 1] = [".pikku/**"];

pub struct HarnessGateConfig {
    pub fail_on: String,
    pub writes: Vec<String>,
}

/// The elements of an inline array of string literals.
fn literal_strings(n: P<Node>) -> Option<Vec<String>> {
    let n = unwrap_as(n);
    if !ast::is_array_literal_expression(n) {
        return None;
    }
    let mut out = Vec::new();
    for e in n.elements() {
        if !ast::is_string_literal(*e) {
            return None;
        }
        out.push(e.text().to_string());
    }
    Some(out)
}

/// The inline object literal assigned to `name`.
fn object_property(obj: P<Node>, name: &str) -> Option<P<Node>> {
    let p = tsutil::find_property_assignment(obj, name)?;
    let init = unwrap_as(p.initializer()?);
    ast::is_object_literal_expression(init).then_some(init)
}

/// A spread or a computed key.
fn is_unreadable(property: P<Node>) -> bool {
    ast::is_spread_assignment(property) || property.name().is_some_and(ast::is_computed_property_name)
}

/// The value and name of a `name: value` property.
fn named_property(property: P<Node>) -> Option<(P<Node>, String)> {
    if !ast::is_property_assignment(property) {
        return None;
    }
    let name = property.name()?;
    if !ast::is_identifier(name) && !ast::is_string_literal(name) {
        return None;
    }
    Some((unwrap_as(property.initializer()?), name.text().to_string()))
}

impl Context<'_> {
    /// Go `readHarnessGate`: a pikkuHarnessGate's name, failOn and writes, or
    /// `None` (reported) when one of them is not readable from source.
    pub fn read_harness_gate(&mut self, obj: P<Node>, name: &str) -> Option<HarnessGateConfig> {
        if !ast::is_object_literal_expression(obj) {
            self.log.critical(
                codes::INVALID_VALUE,
                format!(
                    "A harness gate is declared with a config that is not an inline object: `{}`. Its name, failOn and writes have to be readable from source.",
                    node_text(obj)
                ),
            );
            return None;
        }
        let label = if name.is_empty() { "Harness gate".to_string() } else { format!("Harness gate '{name}'") };
        if !self.whole_object(obj, &label) {
            return None;
        }
        if name.is_empty() {
            self.log.critical(codes::MISSING_NAME, "Harness gate is missing the required 'name' property.");
            return None;
        }
        if !tsutil::get_property_value(obj, "description").truthy() {
            self.log.critical(codes::MISSING_DESCRIPTION, format!("Harness gate '{name}' is missing the required 'description' property."));
            return None;
        }
        let fail_on = self.harness_fail_on(obj, &format!("Harness gate '{name}'"))?;
        let mut writes: Vec<String> = DEFAULT_HARNESS_WRITES.iter().map(|s| s.to_string()).collect();
        if let Some(init) = self.harness_property(obj, "writes", &label).ok()? {
            match literal_strings(init) {
                Some(w) => writes = w,
                None => {
                    self.log.critical(
                        codes::INVALID_VALUE,
                        format!(
                            "Harness gate '{name}' has a writes that is not an inline array of path patterns: `{}`. The engine checks every change the gate makes against it, so it has to be readable from source.",
                            node_text(init)
                        ),
                    );
                    return None;
                }
            }
        }
        Some(HarnessGateConfig { fail_on, writes })
    }

    fn harness_fail_on(&mut self, obj: P<Node>, label: &str) -> Option<String> {
        let fail_on = tsutil::get_property_value(obj, "failOn").as_string();
        if !is_severity(&fail_on) {
            self.log.critical(
                codes::INVALID_VALUE,
                format!("{label} has no failOn of 'low', 'medium' or 'high' readable from source. It is the lowest finding severity that fails the gate."),
            );
            return None;
        }
        Some(fail_on)
    }

    fn harness_state(&mut self) -> &mut Harness {
        self.state.harness.get_or_insert_with(Harness::default)
    }

    pub fn add_harness(&mut self, node: P<Node>) {
        if !ast::is_call_expression(node) || !node.expression().is_some_and(ast::is_identifier) {
            return;
        }
        let callee = node.expression().unwrap().text();
        if callee != HARNESS_WRAPPER && callee != HARNESS_GATE_AGENT_WRAPPER {
            return;
        }
        let args = node.arguments();
        if args.is_empty() || !ast::is_object_literal_expression(args[0]) {
            return;
        }
        let obj = args[0];
        let label = if callee == HARNESS_GATE_AGENT_WRAPPER { "Harness gate agent" } else { "Harness" };
        if !self.whole_object(obj, label) {
            return;
        }
        let name = tsutil::get_property_value(obj, "name").as_string();
        if name.is_empty() {
            self.log.critical(codes::MISSING_NAME, format!("{label} is missing the required 'name' property."));
            return;
        }
        let description = tsutil::get_property_value(obj, "description");
        if !description.truthy() {
            self.log.critical(codes::MISSING_DESCRIPTION, format!("{label} '{name}' is missing the required 'description' property."));
            return;
        }
        let exported_name = self.extract_function_name(node).exported_name;
        let source_file = file_name_of(node).to_string();

        if callee == HARNESS_GATE_AGENT_WRAPPER {
            self.add_harness_gate_agent(obj, name, truthy_string(&description), source_file, exported_name);
            return;
        }

        let Some(agent) = self.harness_agent(object_property(obj, "agent"), &name) else { return };
        let Ok(writes) = self.harness_strings(obj, "writes", &format!("Harness '{name}'")) else { return };
        let Some(gates) = self.resolve_harness_gates(obj, &name) else { return };
        let Ok(declaration) = self.harness_object(obj, "assets", &format!("Harness '{name}'")) else { return };
        let assets = if let Some(decl) = declaration {
            let at = format!("Harness '{name}' assets");
            if !self.whole_object(decl, &at) { return; }
            let Ok(accepts) = self.harness_strings(decl, "accepts", &at) else { return };
            let Ok(produces) = self.harness_strings(decl, "produces", &at) else { return };
            Some(HarnessAssets { accepts, produces })
        } else {
            None
        };
        let meta = HarnessMeta {
            assets,
            name: name.clone(),
            description: truthy_string(&description),
            harness: true,
            agent,
            gates,
            writes,
            source_file,
            exported_name,
        };
        self.harness_state().harnesses_meta.set(name, meta);
    }

    fn add_harness_gate_agent(&mut self, obj: P<Node>, name: String, description: String, source_file: String, exported_name: String) {
        let label = format!("Harness gate agent '{name}'");
        if let Some(gate) = self.state.functions.meta.get(&name) {
            if gate.harness.is_some() {
                let gate_file = gate.source_file.clone();
                self.log.critical(
                    codes::DUPLICATE_FUNCTION_NAME,
                    format!("{label} has the name of the harness gate in '{gate_file}'. A harness names its gates, so the two must differ."),
                );
                return;
            }
        }
        let Some(model) = self.harness_model(Some(obj), &format!("{label} has no model")) else { return };
        let goal = tsutil::get_property_value(obj, "goal").as_string();
        if goal.is_empty() {
            self.log.critical(codes::INVALID_VALUE, format!("{label} has no goal readable from source. The goal is what the reviewer is asked to check."));
            return;
        }
        let Some(fail_on) = self.harness_fail_on(obj, &label) else { return };
        let meta = HarnessGateAgentMeta { name: name.clone(), description, harness: true, model, goal, fail_on, source_file, exported_name };
        self.harness_state().gate_agents_meta.set(name, meta);
    }

    /// Go `harnessAgent`: a harness's model and whatever else of the profile
    /// it declares, each of which has to be readable from source.
    fn harness_agent(&mut self, obj: Option<P<Node>>, harness_name: &str) -> Option<HarnessAgentMeta> {
        let model = self.harness_model(obj, &format!("Harness '{harness_name}' has no agent model"))?;
        let obj = obj?;
        let label = format!("Harness '{harness_name}' agent");
        if !self.whole_object(obj, &label) {
            return None;
        }
        let mut agent = HarnessAgentMeta { model, ..Default::default() };
        agent.prompt = self.harness_string(obj, "prompt", &label).ok()?;
        agent.tools = self.harness_string(obj, "tools", &label).ok()?;
        agent.skills = self.harness_strings(obj, "skills", &label).ok()?;
        agent.extensions = self.harness_strings(obj, "extensions", &label).ok()?;
        agent.env = self.harness_string_map(obj, "env", &label).ok()?;
        if let Some(talk) = self.harness_object(obj, "talk", &label).ok()? {
            let at = format!("{label} talk");
            if !self.whole_object(talk, &at) {
                return None;
            }
            agent.talk = Some(HarnessTalkMeta {
                prompt: self.harness_string(talk, "prompt", &at).ok()?,
                tools: self.harness_string(talk, "tools", &at).ok()?,
            });
        }
        if let Some(servers) = self.harness_object(obj, "mcp", &label).ok()? {
            for property in servers.properties() {
                let Some((server, name)) = named_property(*property).filter(|(value, _)| ast::is_object_literal_expression(*value)) else {
                    self.not_static(&format!("{label} mcp"), *property);
                    return None;
                };
                let at = format!("{label} mcp server '{name}'");
                if !self.whole_object(server, &at) {
                    return None;
                }
                let meta = HarnessMcpMeta {
                    command: self.harness_string(server, "command", &at).ok()?,
                    url: self.harness_string(server, "url", &at).ok()?,
                    description: self.harness_string(server, "description", &at).ok()?,
                    args: self.harness_strings(server, "args", &at).ok()?,
                    env: self.harness_string_map(server, "env", &at).ok()?,
                };
                if meta.command.is_empty() == meta.url.is_empty() {
                    self.log.critical(codes::INVALID_VALUE, format!("{at} needs either a command or a url."));
                    return None;
                }
                agent.mcp.insert(name, meta);
            }
        }
        Some(agent)
    }

    /// Go `wholeObject`: refuses an object literal with a spread or a computed
    /// key, which would otherwise be left out of the meta (a `writes` among them).
    fn whole_object(&mut self, obj: P<Node>, label: &str) -> bool {
        for property in obj.properties() {
            if is_unreadable(*property) {
                self.not_static(label, *property);
                return false;
            }
        }
        true
    }

    fn not_static(&mut self, label: &str, n: P<Node>) {
        self.log.critical(
            codes::INVALID_VALUE,
            format!("{label} is not readable from source: `{}`. Write it as a literal: whoever runs the harness reads it from the meta.", node_text(n)),
        );
    }

    /// The value assigned to `name`: `None` when the property is absent, and an
    /// error (reported) when it is written in a way that cannot be read.
    fn harness_property(&mut self, obj: P<Node>, name: &str, label: &str) -> Result<Option<P<Node>>, ()> {
        for property in obj.properties() {
            let matches = property.name().is_some_and(|n| (ast::is_identifier(n) || ast::is_string_literal(n)) && n.text() == name);
            if !matches {
                continue;
            }
            return match named_property(*property) {
                Some((value, _)) => Ok(Some(value)),
                None => {
                    self.not_static(&format!("{label} {name}"), *property);
                    Err(())
                }
            };
        }
        Ok(None)
    }

    fn harness_string(&mut self, obj: P<Node>, name: &str, label: &str) -> Result<String, ()> {
        let Some(value) = self.harness_property(obj, name, label)? else { return Ok(String::new()) };
        if !ast::is_string_literal(value) && !ast::is_no_substitution_template_literal(value) {
            self.not_static(&format!("{label} {name}"), value);
            return Err(());
        }
        Ok(value.text().to_string())
    }

    fn harness_strings(&mut self, obj: P<Node>, name: &str, label: &str) -> Result<Option<Vec<String>>, ()> {
        let Some(value) = self.harness_property(obj, name, label)? else { return Ok(None) };
        match literal_strings(value) {
            Some(list) => Ok(Some(list)),
            None => {
                self.not_static(&format!("{label} {name}"), value);
                Err(())
            }
        }
    }

    fn harness_object(&mut self, obj: P<Node>, name: &str, label: &str) -> Result<Option<P<Node>>, ()> {
        let Some(value) = self.harness_property(obj, name, label)? else { return Ok(None) };
        if !ast::is_object_literal_expression(value) {
            self.not_static(&format!("{label} {name}"), value);
            return Err(());
        }
        Ok(Some(value))
    }

    fn harness_string_map(&mut self, obj: P<Node>, name: &str, label: &str) -> Result<BTreeMap<String, String>, ()> {
        let mut out = BTreeMap::new();
        let Some(value) = self.harness_object(obj, name, label)? else { return Ok(out) };
        for property in value.properties() {
            match named_property(*property).filter(|(entry, _)| ast::is_string_literal(*entry)) {
                Some((entry, key)) => {
                    out.insert(key, entry.text().to_string());
                }
                None => {
                    self.not_static(&format!("{label} {name}"), *property);
                    return Err(());
                }
            }
        }
        Ok(out)
    }

    /// The string literal `model` of obj.
    fn harness_model(&mut self, obj: Option<P<Node>>, missing: &str) -> Option<String> {
        let model = obj.map(|o| tsutil::get_property_value(o, "model").as_string()).unwrap_or_default();
        if model.is_empty() {
            self.log.critical(codes::MISSING_MODEL, format!("{missing} readable from source. Give `model` as a string literal."));
            return None;
        }
        Some(model)
    }

    /// Go `resolveHarnessGates`: gate names, references to declared gates and
    /// gate agents, `.with({ failOn })` on such a reference, and spreads of
    /// const arrays of these, followed to their declarations.
    fn resolve_harness_gates(&mut self, obj: P<Node>, harness_name: &str) -> Option<Vec<HarnessGateEntry>> {
        let Some(p) = tsutil::find_property_assignment(obj, "gates") else {
            self.log.critical(codes::INVALID_VALUE, format!("Harness '{harness_name}' has no gates. List the gates that must pass, by name or by reference."));
            return None;
        };
        let mut gates = Vec::new();
        let mut active = HashSet::new();
        self.collect_harness_gates(p.initializer().unwrap(), harness_name, &mut gates, &mut active).then_some(gates)
    }

    /// `active` holds the arrays being read, so a list that spreads itself is
    /// refused while one spread twice is not.
    fn collect_harness_gates(&mut self, list: P<Node>, harness_name: &str, out: &mut Vec<HarnessGateEntry>, active: &mut HashSet<P<Node>>) -> bool {
        let Some(arr) = self.const_array_literal(list).filter(|arr| active.insert(*arr)) else {
            self.not_static_gates(harness_name, list);
            return false;
        };
        for el in arr.elements() {
            let el = *el;
            if ast::is_spread_element(el) {
                if !self.collect_harness_gates(el.expression().unwrap(), harness_name, out, active) {
                    return false;
                }
                continue;
            }
            let Some(entry) = self.harness_gate_entry(el) else {
                self.not_static_gates(harness_name, el);
                return false;
            };
            out.push(entry);
        }
        active.remove(&arr);
        true
    }

    fn not_static_gates(&mut self, harness_name: &str, n: P<Node>) {
        self.log.critical(
            codes::INVALID_VALUE,
            format!(
                "Harness '{harness_name}' lists gates that are not readable from source: `{}`. Use a gate name, a declared gate or gate agent (optionally `.with({{ failOn }})`), or a spread of a const array of these.",
                node_text(n)
            ),
        );
    }

    /// n when it is an inline array, or the array a const identifier is
    /// initialised with.
    pub(super) fn const_array_literal(&mut self, n: P<Node>) -> Option<P<Node>> {
        let n = unwrap_as(tsutil::unwrap_non_null_parens(n));
        if ast::is_array_literal_expression(n) {
            return Some(n);
        }
        let init = unwrap_as(self.const_initializer(n)?);
        ast::is_array_literal_expression(init).then_some(init)
    }

    /// The initializer of the const an identifier refers to.
    pub(super) fn const_initializer(&mut self, n: P<Node>) -> Option<P<Node>> {
        if !ast::is_identifier(n) {
            return None;
        }
        let sym = self.symbol_at(n);
        let decls = self.resolve_alias(sym).map(|s| s.declarations().to_vec()).unwrap_or_default();
        decls.into_iter().find_map(|decl| {
            let list = decl.parent()?;
            (ast::is_variable_declaration(decl) && ast::is_variable_declaration_list(list) && list.flags().intersects(NodeFlags::Const))
                .then(|| decl.initializer())
                .flatten()
        })
    }

    fn harness_gate_entry(&mut self, el: P<Node>) -> Option<HarnessGateEntry> {
        let el = unwrap_as(el);
        if ast::is_string_literal(el) {
            return Some(HarnessGateEntry { name: el.text().to_string(), fail_on: String::new() });
        }
        if ast::is_call_expression(el) {
            let callee = el.expression()?;
            if ast::is_property_access_expression(callee) && callee.name().is_some_and(|n| n.text() == "with") {
                let name = self.harness_gate_reference(callee.expression()?)?;
                let args = el.arguments();
                if args.len() != 1 || !ast::is_object_literal_expression(args[0]) || args[0].properties().iter().any(|p| ast::is_spread_assignment(*p)) {
                    return None;
                }
                let fail_on = tsutil::get_property_value(args[0], "failOn").as_string();
                return is_severity(&fail_on).then_some(HarnessGateEntry { name, fail_on });
            }
        }
        let name = self.harness_gate_reference(el)?;
        Some(HarnessGateEntry { name, fail_on: String::new() })
    }

    /// The name of the gate or gate agent an identifier refers to.
    fn harness_gate_reference(&mut self, n: P<Node>) -> Option<String> {
        let init = self.const_initializer(n)?;
        if !ast::is_call_expression(init) || !init.expression().is_some_and(ast::is_identifier) {
            return None;
        }
        let callee = init.expression().unwrap().text();
        if callee != HARNESS_GATE_WRAPPER && callee != HARNESS_GATE_AGENT_WRAPPER {
            return None;
        }
        let args = init.arguments();
        if args.is_empty() || !ast::is_object_literal_expression(args[0]) {
            return None;
        }
        let name = tsutil::get_property_value(args[0], "name").as_string();
        (!name.is_empty()).then_some(name)
    }
}
