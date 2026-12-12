//! Port of Go `visit/group_workflow_graph.go`: add/add-workflow-graph.ts.

use std::sync::LazyLock;

use regex::Regex;
use tsrs_ast::{self as ast, Kind, Node};
use tsrs_core::P;

use super::group_workflow::prop_value_to_js;
use super::workflow_dsl::literal_scalar;
use super::workflow_jsobj::{Js, JsObj, jo, js_number};
use super::{Context, Phase, Registry, Visitor, order};
use crate::diag::codes;
use crate::state::FileExport;
use crate::tsutil::{file_name_of, get_property_value};

pub fn register(r: &mut Registry) {
    r.register(Visitor {
        name: "addWorkflowGraph",
        phase: Phase::Routes,
        order: order::ADD_WORKFLOW_GRAPH,
        visit: |c, n| c.add_workflow_graph(n),
    });
}

static TEMPLATE_REF_PATTERN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\$(\d+)").unwrap());

/// The only keys a node's config may carry.
const GRAPH_OPTION_KEYS: &str = "next, recover, compensate, input, forEach, mode, retries, retryDelay, notes";

/// The keys the pikkuWorkflowGraph argument may carry (PikkuWorkflowGraphConfig).
const GRAPH_TOP_LEVEL_KEYS: &str = "name, description, tags, notes, expose, auth, disabled, nodes, config";

const GRAPH_ENTRY_UNREADABLE: &str = "an entry is a spread, shorthand or method and cannot be read; write it as `key: value`";
const GRAPH_KEY_UNREADABLE: &str = "a key is not an identifier, a string literal or a computed string; write it as a plain name";

/// Everything the extractor cannot represent. A graph the compiler cannot
/// convert fails the build (PKU646) rather than losing the part it could not
/// read.
#[derive(Default)]
struct GraphProblems {
    lines: Vec<String>,
    node: String,
    key: String,
}

impl GraphProblems {
    fn at(&mut self, node: &str, key: &str) {
        self.node = node.to_string();
        self.key = key.to_string();
    }

    fn add(&mut self, msg: &str) {
        let mut where_: Vec<String> = vec![];
        if !self.node.is_empty() {
            where_.push(format!("node '{}'", self.node));
        }
        if !self.key.is_empty() {
            where_.push(format!("key '{}'", self.key));
        }
        let prefix = if where_.is_empty() { "graph".to_string() } else { where_.join(", ") };
        self.lines.push(format!("- {prefix}: {msg}"));
    }
}

/// The key of a property assignment, reporting an entry or key it cannot read.
fn graph_entry_key(p: P<Node>, g: &mut GraphProblems) -> Option<&'static str> {
    if !ast::is_property_assignment(p) {
        g.add(GRAPH_ENTRY_UNREADABLE);
        return None;
    }
    match graph_prop_key(p).filter(|k| !k.is_empty()) {
        Some(k) => Some(k),
        None => {
            g.add(GRAPH_KEY_UNREADABLE);
            None
        }
    }
}

fn unwrap_as_paren(mut n: P<Node>) -> P<Node> {
    while crate::tsutil::is_as_expression(n) || ast::is_parenthesized_expression(n) {
        n = n.expression().unwrap();
    }
    n
}

/// An identifier or string-literal property name.
fn graph_prop_key(p: P<Node>) -> Option<&'static str> {
    let name = p.name()?;
    if ast::is_identifier(name) || ast::is_string_literal(name) {
        return Some(name.text());
    }
    // A computed name holding a plain string (`['send welcome']`) is the same
    // key as the quoted form.
    if ast::is_computed_property_name(name) {
        let e = name.expression()?;
        if ast::is_string_literal(e) || ast::is_no_substitution_template_literal(e) {
            return Some(e.text());
        }
    }
    None
}

fn string_arg(args: &[P<Node>], i: usize) -> Js {
    match args.get(i) {
        Some(a) if ast::is_string_literal(*a) => Js::from(a.text()),
        _ => Js::Undef,
    }
}

/// add-workflow-graph.ts extractAstValue; `Js::Undef` for anything it cannot read.
fn extract_graph_ast_value(expr: P<Node>, ref_param: &str, template_param: &str, item_param: &str, g: &mut GraphProblems) -> Js {
    let expr = unwrap_as_paren(expr);
    if let Some(v) = literal_scalar(expr) {
        return v;
    }
    if ast::is_call_expression(expr) && expr.expression().is_some_and(ast::is_identifier) {
        let callee = expr.expression().unwrap().text();
        let args = expr.arguments();
        if callee == ref_param {
            let node_id = match args.first() {
                Some(a) if ast::is_string_literal(*a) => a.text(),
                _ => {
                    g.add(&format!("the node id passed to {callee}(...) is not a string literal"));
                    "unknown"
                }
            };
            return Js::Obj(jo!("$ref" => node_id, "path" => string_arg(args, 1)));
        } else if !item_param.is_empty() && callee == item_param {
            return Js::Obj(jo!("$ref" => "$item", "path" => string_arg(args, 0)));
        } else if !template_param.is_empty() && callee == template_param {
            let template_str = match args.first() {
                Some(a) if ast::is_string_literal(*a) => a.text(),
                _ => {
                    g.add(&format!("the template passed to {callee}(...) is not a string literal"));
                    ""
                }
            };
            let mut refs: Vec<JsObj> = vec![];
            if args.len() > 1 && ast::is_array_literal_expression(args[1]) {
                for el in args[1].elements() {
                    let v = extract_graph_ast_value(*el, ref_param, template_param, item_param, g);
                    if let Js::Obj(o) = &v {
                        if o.has("$ref") {
                            refs.push(o.clone());
                            continue;
                        }
                    }
                    if !v.is_undef() {
                        g.add(&format!("a {callee}(...) argument is not a {ref_param}(...) reference"));
                    }
                }
            }
            let mut parts: Vec<String> = vec![];
            let mut exprs: Vec<JsObj> = vec![];
            let mut last = 0;
            for m in TEMPLATE_REF_PATTERN.captures_iter(template_str) {
                let whole = m.get(0).unwrap();
                parts.push(template_str[last..whole.start()].to_string());
                let idx = m[1].parse::<usize>().unwrap_or(usize::MAX);
                if idx < refs.len() {
                    exprs.push(refs[idx].clone());
                } else {
                    g.add(&format!(
                        "the template placeholder ${} has no matching argument; pass one {ref_param}(...) per placeholder",
                        &m[1]
                    ));
                    exprs.push(jo!("$ref" => "unknown"));
                }
                last = whole.end();
            }
            parts.push(template_str[last..].to_string());
            return Js::Obj(jo!("$template" => jo!("parts" => parts, "expressions" => exprs)));
        }
    }
    if ast::is_array_literal_expression(expr) {
        let base = g.key.clone();
        let mut vals = vec![];
        for (i, el) in expr.elements().iter().enumerate() {
            g.key = format!("{base}[{i}]");
            vals.push(extract_graph_ast_value(*el, ref_param, template_param, item_param, g));
        }
        g.key = base;
        return Js::Arr(vals);
    }
    if ast::is_object_literal_expression(expr) {
        let mut obj = JsObj::new();
        let base = g.key.clone();
        for p in expr.properties() {
            let Some(key) = graph_entry_key(*p, g) else { continue };
            g.key = format!("{base}.{key}");
            obj.set(key, extract_graph_ast_value(p.initializer().unwrap(), ref_param, template_param, item_param, g));
        }
        g.key = base;
        return Js::Obj(obj);
    }
    if ast::is_prefix_unary_expression(expr) {
        let pu = expr.as_prefix_unary_expression();
        if pu.operator() == Kind::MinusToken && ast::is_numeric_literal(pu.operand()) {
            return Js::Num(-js_number(pu.operand().text()));
        }
    }
    g.add("the value is not a literal or a ref(...), template(...) or item(...) call, so it cannot be compiled");
    Js::Undef
}

fn param_name(f: P<Node>, i: usize) -> Option<&'static str> {
    let params = f.parameters();
    params.get(i).and_then(|p| p.name()).filter(|n| ast::is_identifier(*n)).map(|n| n.text())
}

fn extract_graph_input_mapping(n: P<Node>, g: &mut GraphProblems) -> JsObj {
    let mut input = JsObj::new();
    if !ast::is_arrow_function(n) {
        g.add("input must be an arrow function returning an object, e.g. (ref) => ({ id: ref('a', 'id') })");
        return input;
    }
    let mut body_obj: Option<P<Node>> = None;
    let body = n.body().unwrap();
    if ast::is_object_literal_expression(body) {
        body_obj = Some(body);
    } else if ast::is_parenthesized_expression(body) {
        if ast::is_object_literal_expression(body.expression().unwrap()) {
            body_obj = body.expression();
        }
    } else if ast::is_block(body) {
        for st in body.statements() {
            if ast::is_return_statement(*st) {
                if let Some(e) = st.expression().filter(|e| ast::is_object_literal_expression(*e)) {
                    body_obj = Some(e);
                }
            }
        }
    }
    let Some(body_obj) = body_obj else {
        g.add("the input arrow function must return an object literal");
        return input;
    };
    let ref_param = param_name(n, 0).unwrap_or("ref");
    let template_param = param_name(n, 1).unwrap_or("template");
    let item_param = param_name(n, 2).unwrap_or("");
    for p in body_obj.properties() {
        let Some(key) = graph_entry_key(*p, g) else { continue };
        g.key = format!("input.{key}");
        let v = extract_graph_ast_value(p.initializer().unwrap(), ref_param, template_param, item_param, g);
        if !v.is_undef() {
            input.set(key, v);
        }
    }
    g.key = "input".to_string();
    input
}

fn extract_for_each_config(n: P<Node>, g: &mut GraphProblems) -> Js {
    let n = unwrap_as_paren(n);
    if ast::is_string_literal(n) {
        return Js::Obj(jo!("$ref" => n.text()));
    }
    if ast::is_arrow_function(n) {
        let ref_param = param_name(n, 0).unwrap_or("ref");
        let mut body = n.body().unwrap();
        if ast::is_block(body) {
            for st in body.statements() {
                if ast::is_return_statement(*st) {
                    if let Some(e) = st.expression() {
                        body = e;
                    }
                }
            }
        }
        if !ast::is_expression(body) {
            g.add("forEach must return a ref(...) to an array");
            return Js::Undef;
        }
        let before = g.lines.len();
        if let Js::Obj(o) = extract_graph_ast_value(body, ref_param, "", "", g) {
            if o.get("$ref").as_str().is_some() {
                return Js::Obj(o);
            }
        }
        if g.lines.len() == before {
            g.add("forEach must return a ref(...) to an array");
        }
        return Js::Undef;
    }
    g.add("forEach must be a node id string or an arrow function returning a ref(...), e.g. (ref) => ref('a', 'items')");
    Js::Undef
}

fn string_literals(arr: P<Node>) -> Vec<String> {
    arr.elements().iter().filter(|e| ast::is_string_literal(**e)).map(|e| e.text().to_string()).collect()
}

/// `string_literals` for a node-id list: an entry that is not a string literal
/// is a problem rather than dropped.
fn checked_string_literals(arr: P<Node>, g: &mut GraphProblems) -> Vec<String> {
    if arr.elements().iter().any(|e| !ast::is_string_literal(*e)) {
        g.add("every entry of a node id list must be a string literal");
    }
    string_literals(arr)
}

fn extract_next_config(n: P<Node>, g: &mut GraphProblems) -> Js {
    let n = unwrap_as_paren(n);
    if ast::is_string_literal(n) {
        return Js::from(n.text());
    }
    if ast::is_array_literal_expression(n) {
        return Js::from(checked_string_literals(n, g));
    }
    if ast::is_object_literal_expression(n) {
        let mut res = JsObj::new();
        for p in n.properties() {
            let Some(key) = graph_entry_key(*p, g) else { continue };
            let init = p.initializer().unwrap();
            if ast::is_string_literal(init) {
                res.set(key, init.text());
            } else if ast::is_array_literal_expression(init) {
                res.set(key, checked_string_literals(init, g));
            } else {
                g.add(&format!("the target for '{key}' must be a node id string or an array of node id strings"));
            }
        }
        return Js::Obj(res);
    }
    g.add("the value must be a node id string, an array of node id strings, or an object of branch to node ids");
    Js::Undef
}

/// Refuses a next or recover target that names no node.
fn check_graph_targets(v: &Js, allow_ignore: bool, nodes: &JsObj, refused: &std::collections::HashSet<String>, g: &mut GraphProblems) {
    let mut check = |t: &str, g: &mut GraphProblems| {
        if matches!(nodes.get(t), Js::Obj(_)) || refused.contains(t) || (allow_ignore && t == "ignore") {
            return;
        }
        g.add(&format!("'{t}' is not a node in this graph"));
    };
    match v {
        Js::Str(t) => check(t, g),
        Js::Arr(a) => {
            for x in a {
                if let Js::Str(t) = x {
                    check(t, g);
                }
            }
        }
        Js::Obj(o) => {
            let keys: Vec<String> = o.keys().map(String::from).collect();
            for k in &keys {
                match o.get(k) {
                    Js::Str(t) => check(t, g),
                    Js::Arr(a) => {
                        for x in a {
                            if let Js::Str(t) = x {
                                check(t, g);
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }
}

fn compute_entry_node_ids(nodes: &JsObj) -> Vec<String> {
    let mut incoming: std::collections::HashSet<String> = std::collections::HashSet::new();
    fn add_targets(incoming: &mut std::collections::HashSet<String>, v: &Js) {
        match v {
            Js::Str(s) => {
                incoming.insert(s.clone());
            }
            Js::Arr(a) => {
                for x in a {
                    if let Js::Str(s) = x {
                        incoming.insert(s.clone());
                    }
                }
            }
            _ => {}
        }
    }
    let keys: Vec<&str> = nodes.keys().collect();
    for k in &keys {
        let Js::Obj(node) = nodes.get(k) else { continue };
        match node.get("next") {
            Js::Str(t) => {
                if !t.is_empty() {
                    incoming.insert(t.clone());
                }
            }
            v @ Js::Arr(_) => add_targets(&mut incoming, v),
            Js::Obj(o) => {
                for nk in o.keys() {
                    add_targets(&mut incoming, o.get(nk));
                }
            }
            _ => {}
        }
        // A recover target runs because another node failed: it is reached
        // by recovery, never an entry. 'ignore' names no node.
        match node.get("recover") {
            Js::Str(t) => {
                if !t.is_empty() && t != "ignore" {
                    incoming.insert(t.clone());
                }
            }
            v @ Js::Arr(_) => add_targets(&mut incoming, v),
            _ => {}
        }
    }
    keys.iter().filter(|k| !incoming.contains(**k)).map(|k| k.to_string()).collect()
}

impl Context<'_> {
    pub fn add_workflow_graph(&mut self, node: P<Node>) {
        if !ast::is_call_expression(node)
            || !node.expression().is_some_and(ast::is_identifier)
            || node.expression().unwrap().text() != "pikkuWorkflowGraph"
        {
            return;
        }
        let args = node.arguments();
        if args.is_empty() {
            self.log.critical(codes::MISSING_FUNC, "pikkuWorkflowGraph requires an argument");
            return;
        }
        let first_arg = args[0];
        if !ast::is_object_literal_expression(first_arg) {
            self.log.critical(codes::MISSING_FUNC, "pikkuWorkflowGraph requires an object argument");
            return;
        }

        let mut name = String::new();
        let mut exported_name = String::new();
        let (mut description, mut tags, mut notes, mut expose, mut auth) = (Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef);
        let mut disabled = false;
        let (mut nodes_node, mut config_node): (Option<P<Node>>, Option<P<Node>>) = (None, None);
        let mut g = GraphProblems::default();
        for p in first_arg.properties() {
            if !ast::is_property_assignment(*p) || !p.name().is_some_and(ast::is_identifier) {
                g.add("a property of the pikkuWorkflowGraph argument is a spread, shorthand, method or non-identifier key and cannot be read; write it as `name: value`");
                continue;
            }
            let init = p.initializer().unwrap();
            match p.name().unwrap().text() {
                "name" => match self.extract_string_literal(init) {
                    Some(v) => name = v,
                    None => {
                        g.add("name must be a string literal");
                        name = String::new();
                    }
                },
                "description" => {
                    if let Some(v) = self.extract_string_literal(init) {
                        description = Js::Str(v);
                    }
                }
                "disabled" => {
                    if init.kind() == Kind::TrueKeyword {
                        disabled = true;
                    }
                }
                "expose" => expose = prop_value_to_js(&get_property_value(first_arg, "expose")),
                "auth" => auth = prop_value_to_js(&get_property_value(first_arg, "auth")),
                "tags" => {
                    if ast::is_array_literal_expression(init) {
                        tags = Js::from(string_literals(init));
                    }
                }
                "notes" => {
                    if ast::is_array_literal_expression(init) {
                        notes = Js::from(string_literals(init));
                    }
                }
                "nodes" => {
                    if ast::is_object_literal_expression(init) {
                        nodes_node = Some(init);
                    } else {
                        g.at("", "nodes");
                        g.add("nodes must be an object literal of node id to function name");
                        g.at("", "");
                    }
                }
                "config" => {
                    if ast::is_object_literal_expression(init) {
                        config_node = Some(init);
                    } else {
                        g.at("", "config");
                        g.add("config must be an object literal of node id to node options");
                        g.at("", "");
                    }
                }
                other => g.add(&format!("unknown key '{other}'; the keys are {GRAPH_TOP_LEVEL_KEYS}")),
                _ => {}
            }
        }
        if let Some(parent) = node.parent() {
            if ast::is_variable_declaration(parent) && parent.name().is_some_and(ast::is_identifier) {
                exported_name = parent.name().unwrap().text().to_string();
            }
        }
        let mut workflow_name = name;
        if workflow_name.is_empty() {
            workflow_name = exported_name.clone();
        }
        if workflow_name.is_empty() {
            self.log.critical(codes::MISSING_NAME, "pikkuWorkflowGraph requires a name property or exported variable name");
            return;
        }

        let mut nodes = JsObj::new();
        if let Some(nn) = nodes_node {
            self.extract_graph_nodes(nn, config_node, &mut nodes, &mut g);
        }
        if !g.lines.is_empty() {
            self.log.critical(
                codes::INVALID_GRAPH_WORKFLOW,
                format!("Workflow graph '{workflow_name}' does not conform to graph rules:\n{}", g.lines.join("\n")),
            );
            return;
        }

        let entry = compute_entry_node_ids(&nodes);
        let serialized = jo!(
            "name" => workflow_name.as_str(),
            "pikkuFuncId" => workflow_name.as_str(),
            "source" => "graph",
            "description" => description,
            "tags" => tags,
            "expose" => expose,
            "auth" => auth,
            "notes" => notes,
            "nodes" => nodes,
            "entryNodeIds" => entry,
        );
        if disabled {
            return;
        }
        if exported_name.is_empty() {
            exported_name = workflow_name.clone();
        }
        self.state.workflows.graph_meta.set(workflow_name.as_str(), serialized.raw());
        self.state
            .workflows
            .graph_files
            .set(workflow_name, FileExport { path: file_name_of(node).to_string(), exported_name });
    }

    fn extract_graph_nodes(&mut self, nodes_node: P<Node>, config_node: Option<P<Node>>, nodes: &mut JsObj, g: &mut GraphProblems) {
        let mut rpc_by_node = JsObj::new();
        let mut refused: std::collections::HashSet<String> = std::collections::HashSet::new();
        for p in nodes_node.properties() {
            g.at("", "nodes");
            let Some(node_id) = graph_entry_key(*p, g) else { continue };
            g.at(node_id, "");
            let Some(rpc_name) = self.extract_string_literal(p.initializer().unwrap()).filter(|r| !r.is_empty()) else {
                g.add(&format!("the function name is not a string literal; write it as `{node_id}: 'functionName'`"));
                refused.insert(node_id.to_string());
                continue;
            };
            rpc_by_node.set(node_id, rpc_name.as_str());
            self.state.rpc.invoked_functions.add(rpc_name.as_str());
            if let Some(f) = self.state.functions.files.get(&rpc_name).cloned() {
                if !self.state.rpc.internal_files.has(&rpc_name) {
                    self.state.rpc.internal_files.set(rpc_name, f);
                }
            }
        }
        let ids: Vec<String> = rpc_by_node.keys().map(String::from).collect();
        for node_id in &ids {
            nodes.set(
                node_id,
                jo!(
                    "nodeId" => node_id.as_str(),
                    "rpcName" => rpc_by_node.get(node_id).clone(),
                    "input" => JsObj::new(),
                    "forEach" => Js::Undef,
                    "mode" => Js::Undef,
                    "next" => Js::Undef,
                    "recover" => Js::Undef,
                    "compensate" => Js::Undef,
                    "retries" => Js::Undef,
                    "retryDelay" => Js::Undef,
                    "notes" => Js::Undef,
                ),
            );
        }
        let Some(config_node) = config_node else { return };
        for p in config_node.properties() {
            g.at("", "config");
            let Some(node_id) = graph_entry_key(*p, g) else { continue };
            g.at(node_id, "config");
            if !matches!(nodes.get(node_id), Js::Obj(_)) {
                // A node whose function name was refused is already reported.
                if !refused.contains(node_id) {
                    g.add("config for a node that is not in nodes; add it to nodes or remove this entry");
                }
                continue;
            }
            if !ast::is_object_literal_expression(p.initializer().unwrap()) {
                g.add("the config must be an object literal, e.g. `{ next: 'other' }`");
                continue;
            }
            let (mut next, mut recover, mut compensate, mut for_each, mut mode, mut retries, mut retry_delay, mut notes) =
                (Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef, Js::Undef);
            let mut input = JsObj::new();
            for cp in p.initializer().unwrap().properties() {
                g.at(node_id, "");
                if !ast::is_property_assignment(*cp) || !cp.name().is_some_and(ast::is_identifier) {
                    g.add(&format!("an option key is not a plain identifier; the options are {GRAPH_OPTION_KEYS}"));
                    continue;
                }
                let key = cp.name().unwrap().text();
                g.at(node_id, key);
                let init = cp.initializer().unwrap();
                match key {
                    "next" => {
                        next = extract_next_config(init, g);
                        check_graph_targets(&next, false, nodes, &refused, g);
                    }
                    "recover" => {
                        recover = extract_next_config(init, g);
                        check_graph_targets(&recover, true, nodes, &refused, g);
                    }
                    "compensate" => {
                        if init.kind() == Kind::FalseKeyword {
                            compensate = Js::Bool(false);
                        } else {
                            g.add("compensate only accepts the literal false (opt this node out of compensation); remove it otherwise");
                        }
                    }
                    "input" => input = extract_graph_input_mapping(init, g),
                    "forEach" => for_each = extract_for_each_config(init, g),
                    "mode" => match self.extract_string_literal(init) {
                        Some(v) => mode = Js::Str(v),
                        None => g.add("mode must be a string literal"),
                    },
                    "retries" => {
                        if ast::is_numeric_literal(init) {
                            retries = Js::Num(js_number(init.text()));
                        } else {
                            g.add("retries must be a number literal");
                        }
                    }
                    "retryDelay" => {
                        if ast::is_numeric_literal(init) {
                            retry_delay = Js::Num(js_number(init.text()));
                        } else if ast::is_string_literal(init) {
                            retry_delay = Js::from(init.text());
                        } else {
                            g.add("retryDelay must be a number or string literal");
                        }
                    }
                    "notes" => match self.extract_string_literal(init) {
                        Some(v) => notes = Js::Str(v),
                        None => g.add("notes must be a string literal"),
                    },
                    "onError" => g.add("onError was removed; use recover instead, e.g. `recover: 'handlerNode'`"),
                    _ => g.add(&format!("unknown option '{key}'; the options are {GRAPH_OPTION_KEYS}")),
                }
            }
            if let Some(Js::Obj(target)) = nodes.get_mut(node_id) {
                target.set("next", next);
                target.set("recover", recover);
                target.set("compensate", compensate);
                target.set("input", input);
                target.set("forEach", for_each);
                target.set("mode", mode);
                target.set("retries", retries);
                target.set("retryDelay", retry_delay);
                target.set("notes", notes);
            }
        }
    }
}
