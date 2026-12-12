//! Port of Go `finalize/workflows.go`: validateWorkflowGraphAddons
//! (post-process.ts), validateSingleStepWorkflows
//! (validate-single-step-workflows.ts) and validateSchemaWiringSeparation
//! (post-process.ts).

use std::collections::HashSet;

use super::jsval::{OrderedSet, V};
use super::jv;
use crate::diag::{codes, Level, Logger};
use crate::state::State;

fn graph_nodes(graph: &V) -> Vec<V> {
    let nodes = graph.get("nodes");
    if !nodes.is_obj() {
        return vec![];
    }
    nodes.keys().iter().map(|k| nodes.get(k)).collect()
}

fn s(v: &V) -> String {
    v.as_str().unwrap_or("").to_string()
}

pub fn validate_workflow_graph_addons(log: &mut Logger, st: &State) {
    let wired = st.rpc.wire_addon_declarations.iter().any(|(_, r)| jv(r).get("package").is_str("@pikku/addon-graph"));
    if wired {
        return;
    }
    for (name, r) in st.workflows.graph_meta.iter() {
        for n in graph_nodes(&jv(r)) {
            let rpc = n.get("rpcName");
            let Some(rpc_name) = rpc.as_str() else { continue };
            if !rpc_name.starts_with("graph:") {
                continue;
            }
            if st.functions.meta.get(rpc_name).is_some() {
                continue;
            }
            log.critical(
                codes::WORKFLOW_GRAPH_ADDON_NOT_WIRED,
                format!(
                    "Workflow graph '{name}' references '{rpc_name}' but @pikku/addon-graph is not wired. Enable \"scaffold\": {{ \"graph\": true }} in pikku.config.json (and install @pikku/addon-graph), or wire it manually with wireAddon({{ name: 'graph', package: '@pikku/addon-graph' }})."
                ),
            );
        }
    }
}

/// Refuses a DSL workflow whose graph would hold two steps under one node id;
/// the later node replaces the earlier and its links are lost.
pub fn validate_dsl_node_ids(log: &mut Logger, st: &State) {
    for (name, r) in st.workflows.meta.iter() {
        let meta = jv(r);
        if !meta.is_obj() {
            continue;
        }
        let scenario = meta.get("scenario").truthy();
        if !scenario && matches!(meta.get("dsl"), V::Bool(false)) {
            continue;
        }
        // Only a scenario has a run extension whose wire methods a graph may call.
        if !scenario && contains_wire_call(&super::convert_dsl_to_graph::steps_of(&meta.get("steps"))) {
            log.critical(
                codes::INVALID_DSL_WORKFLOW,
                format!("Workflow '{name}' does not conform to DSL workflow rules:\n- a workflow cannot call wire methods; only a scenario can"),
            );
        }
        for id in super::convert_dsl_to_graph::duplicate_node_ids(&meta) {
            // A scenario runs from its graph like a DSL workflow, so a second step under one id loses its links too.
            if scenario {
                log.critical(
                    codes::SCENARIO_NOT_EXTRACTABLE,
                    format!("Scenario '{name}' could not be compiled to a graph, so it cannot run:\n- graph node id '{id}' is produced by more than one step; every step needs its own id"),
                );
                continue;
            }
            log.critical(
                codes::INVALID_DSL_WORKFLOW,
                format!("Workflow '{name}' does not conform to DSL workflow rules:\n- graph node id '{id}' is produced by more than one step; every step needs its own id"),
            );
        }
    }
}

fn is_durable_flow(f: &str) -> bool {
    matches!(f, "sleep" | "suspend" | "approval" | "parallel" | "fanout" | "waitFor")
}

pub fn validate_single_step_workflows(log: &mut Logger, st: &State) {
    for (name, r) in st.workflows.graph_meta.iter() {
        let g = jv(r);
        // A complex workflow's inline steps are not in its graph (a harness run records every gate
        // and agent turn as one), so its nodes say nothing about what it buys.
        if g.get("source").is_str("scenario") || g.get("source").is_str("complex") {
            continue;
        }
        let mut file = String::new();
        if let Some(f) = st.workflows.files.get(&s(&g.get("pikkuFuncId"))) {
            file = f.path.clone();
        }
        if file.is_empty() {
            if let Some(f) = st.workflows.graph_files.get(name) {
                file = f.path.clone();
            }
        }
        if file.is_empty() {
            continue;
        }
        let mut rpc_steps = 0;
        let mut durable = false;
        for n in graph_nodes(&g) {
            if n.get("rpcName").truthy() {
                rpc_steps += 1;
            }
            if let Some(flow) = n.get("flow").as_str() {
                if is_durable_flow(flow) {
                    durable = true;
                }
            }
        }
        if rpc_steps > 1 || durable {
            continue;
        }
        let runs = if rpc_steps == 0 { "no RPC step" } else { "a single RPC step" };
        log.diagnostic(
            Level::Warn,
            codes::SINGLE_STEP_WORKFLOW,
            format!(
                "Workflow '{name}' ({file}) runs {runs} and never sleeps, suspends or fans out, so it buys nothing a workflow is for. Call the function directly, or enqueue it on a queue worker if it must survive a restart."
            ),
        );
    }
}

pub fn validate_schema_wiring_separation(log: &mut Logger, st: &State) {
    let mut schema_files = OrderedSet::default();
    for (_, r) in st.schema_lookup.iter() {
        schema_files.add(r.source_file.clone());
    }
    let mut wiring_files: HashSet<String> = st.http.files.values().map(String::from).collect();
    let groups = st.http.route_middleware.iter().chain(st.middleware.tag_middleware.iter());
    for (_, g) in groups {
        wiring_files.insert(g.source_file.clone());
        for reg in &g.additional_registrations {
            wiring_files.insert(reg.source_file.clone());
        }
    }
    for file in &schema_files.items {
        if !wiring_files.contains(file) {
            continue;
        }
        let schemas: Vec<&str> = st.schema_lookup.iter().filter(|(_, r)| &r.source_file == file).map(|(n, _)| n).collect();
        log.critical(
            codes::SCHEMA_AND_WIRING_COLOCATED,
            format!(
                "File '{file}' contains both Zod schemas ({}) and wiring calls (wireHTTPRoutes, addPermission, etc.). These must be in separate files because the CLI imports schema files at runtime, which triggers wiring side-effects that crash without server context. Move the route/wiring definitions to a dedicated wiring file.",
                schemas.join(", ")
            ),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::{FileExport, Raw};

    /// A DSL workflow of one RPC step is told it buys nothing; a complex workflow, whose inline
    /// steps (a harness run's gates and agent turns) are not in its graph, is not.
    #[test]
    fn single_step_skips_complex_workflows() {
        let mut st = State::new("/r");
        for (name, source) in [("oneStep", "dsl"), ("harnessRun", "complex")] {
            let graph = serde_json::json!({
                "name": name, "pikkuFuncId": name, "source": source,
                "nodes": { "a": { "rpcName": "doIt" } }
            });
            st.workflows.graph_meta.set(name, Raw::of(graph));
            st.workflows.files.set(name, FileExport { path: format!("src/{name}.ts"), exported_name: name.into() });
        }
        let mut log = Logger::new();
        validate_single_step_workflows(&mut log, &st);
        let flagged: Vec<String> = log
            .entries()
            .into_iter()
            .filter(|d| d.code.as_deref() == Some(codes::SINGLE_STEP_WORKFLOW))
            .map(|d| d.message)
            .collect();
        assert_eq!(flagged.len(), 1, "{flagged:?}");
        assert!(flagged[0].starts_with("Workflow 'oneStep'"), "{flagged:?}");
    }
}

/// A step, at any depth, carries a wireCall.
fn contains_wire_call(steps: &[V]) -> bool {
    use super::convert_dsl_to_graph::steps_of;
    steps.iter().any(|s| {
        s.get("wireCall").truthy()
            || ["branches", "cases"].iter().any(|k| steps_of(&s.get(k)).iter().any(|b| contains_wire_call(&steps_of(&b.get("steps")))))
            || ["elseSteps", "defaultSteps", "trySteps", "catchSteps", "body", "children"].iter().any(|k| contains_wire_call(&steps_of(&s.get(k))))
    })
}
