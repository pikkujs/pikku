//! Port of Go `internal/analyze/workflow_test.go`: the workflow extractors on
//! small projects, with Go's own expected metas.

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request, Response};

const PRELUDE: &str = "declare const pikkuScenario: any; declare const pikkuWorkflowFunc: any
declare const pikkuWorkflowComplexFunc: any
declare const pikkuWorkflowGraph: any
declare class WorkflowCancelledException { constructor(reason: string) }
";

fn run_project(name: &str, src: &str) -> Response {
    let dir = std::env::temp_dir().join(format!("pikku-inspect-rs-wf-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("tsconfig.json"),
        r#"{"compilerOptions":{"strict":true,"module":"nodenext","target":"esnext"},"include":["*.ts"]}"#,
    )
    .unwrap();
    std::fs::write(dir.join("wf.ts"), format!("{PRELUDE}{src}")).unwrap();
    let dir = dir.canonicalize().unwrap();
    let opts = Options {
        tsconfig: dir.join("tsconfig.json").to_string_lossy().to_string(),
        root_dir: dir.to_string_lossy().to_string(),
        ..Default::default()
    };
    let req = Request { route_files: vec![dir.join("wf.ts").to_string_lossy().to_string()], options: opts, changed_files: vec![] };
    let res = analyze::run(&req, None).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    res
}

fn meta_json(res: &Response, name: &str) -> String {
    let state = res.state.as_ref().unwrap();
    match state.workflows.meta.get(name) {
        Some(raw) => pikku_inspect::jsjson::to_string(raw).unwrap(),
        None => panic!("no workflow meta for {name}; diagnostics: {:?}", res.diagnostics),
    }
}

fn diagnostics_text(res: &Response) -> String {
    let mut out = String::new();
    for d in &res.diagnostics {
        out.push_str(d.code.as_deref().unwrap_or(""));
        out.push(' ');
        out.push_str(&d.message);
        out.push('\n');
    }
    out
}

#[test]
fn dsl_workflow_steps() {
    let res = run_project(
        "steps",
        "
const RESOURCE = 'r1'
export const onboard = pikkuWorkflowFunc({
  title: 'Onboard',
  func: async ({}: any, data: any, { workflow }: any) => {
    let attempts = 0
    const user = await workflow.do('create user', 'createUser', { email: data.email, res: RESOURCE })
    if (user.active && data.notify) {
      await workflow.do('notify', 'sendEmail', { to: user.email }, { retries: 3 })
    } else {
      await workflow.sleep('wait', '1h')
    }
    const [a, b] = await Promise.all([
      workflow.do('a', 'stepA', data),
      workflow.do('b', 'stepB', { msg: `hi ${data.name}` }),
    ])
    for (const id of data.ids) {
      await workflow.do('per id', 'handleId', { id })
      await workflow.sleep('gap', 500)
    }
    attempts = 2
    return { user, a }
  },
})
",
    );
    let want = concat!(
        r#"{"pikkuFuncId":"onboard","name":"onboard","steps":["#,
        r#"{"type":"rpc","stepName":"create user","stepNameExpr":"create user","rpcName":"createUser","outputVar":"user","inputs":{"email":{"from":"input","path":"email"},"res":{"from":"literal","value":"r1"}},"inputExpr":["obj",["email",["data","email"]],["res","r1"]]},"#,
        r#"{"type":"branch","branches":[{"condition":{"type":"and","conditions":[{"type":"simple","expression":"user.active"},{"type":"simple","expression":"data.notify"}]},"conditionExpr":["&&",["step","user","active"],["data","notify"]],"steps":[{"type":"rpc","stepName":"notify","stepNameExpr":"notify","rpcName":"sendEmail","inputs":{"to":{"from":"outputVar","name":"user","path":"email"}},"inputExpr":["obj",["to",["step","user","email"]]],"options":{"retries":3}}]}],"elseSteps":[{"type":"sleep","stepName":"wait","duration":"1h","stepNameExpr":"wait"}]},"#,
        r#"{"type":"parallel","children":[{"type":"rpc","stepName":"a","stepNameExpr":"a","rpcName":"stepA","outputVar":"a","inputs":"passthrough","inputExpr":["data"]},{"type":"rpc","stepName":"b","stepNameExpr":"b","rpcName":"stepB","outputVar":"b","inputs":{"msg":{"from":"template","parts":["hi ",""],"expressions":[{"from":"input","path":"name"}]}},"inputExpr":["obj",["msg",["tpl","hi ",["data","name"],""]]]}]},"#,
        r#"{"type":"fanout","sourceVar":"data.ids","itemVar":"id","mode":"sequential","body":[{"type":"rpc","stepName":"per id","stepNameExpr":"per id","rpcName":"handleId","inputs":{"id":{"from":"item","path":"id"}},"inputExpr":["obj",["id",["item","id"]]]},{"type":"sleep","stepName":"gap","duration":500,"stepNameExpr":"gap"}],"timeBetween":"500ms","sourceExpr":["data","ids"]},"#,
        r#"{"type":"set","variable":"attempts","value":2,"expr":2},"#,
        r#"{"type":"return","outputs":{"user":{"from":"outputVar","name":"user"},"a":{"from":"outputVar","name":"a"}},"outputExpr":["obj",["user",["step","user"]],["a",["step","a"]]]}"#,
        r#"],"context":{"attempts":{"type":"number","default":0}},"title":"Onboard","expose":null,"auth":null}"#,
    );
    assert_eq!(meta_json(&res, "onboard"), want);
    let st = res.state.as_ref().unwrap();
    for rpc in ["createUser", "sendEmail", "stepA", "stepB", "handleId"] {
        assert!(st.rpc.invoked_functions.has(rpc), "{rpc} not recorded as invoked");
    }
}

#[test]
fn dsl_workflow_rejections() {
    let res = run_project(
        "reject",
        "
export const loops = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  while (data.x) {}
  workflow.do('x', 'y', data)
})
export const inline = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('x', async () => 1)
})
export const complex = pikkuWorkflowComplexFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('x', 'y', data)
})
",
    );
    let got = diagnostics_text(&res);
    for want in [
        "PKU641 Workflow 'loops' does not conform to DSL workflow rules:\n- Statement type 'WhileStatement' is not allowed in DSL workflows. Allowed: const/let, if/else, switch/case, for..of, return, throw, and workflow calls. If this should be supported, please report the node type: WhileStatement\n",
        "PKU641 Workflow 'inline' does not conform to DSL workflow rules:\n- Inline workflow.do with function argument is not allowed in DSL workflows. Move the function into a pikku function and call it by name.",
        "PKU643 'pikkuWorkflowComplexFunc' has been removed: a workflow runs only from its compiled graph",
    ] {
        assert!(got.contains(want), "missing diagnostic {want:?} in:\n{got}");
    }
    assert!(
        res.state.as_ref().unwrap().rpc.invoked_functions.has("y"),
        "an invalid DSL workflow still records the functions it invokes"
    );
}

#[test]
fn dsl_workflow_strict_constructs() {
    let res = run_project(
        "strict",
        "
export const forEachWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  data.items.forEach(async (i: any) => { await workflow.do('a', 'stepA', i) })
})
export const reduceWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const total = await data.items.reduce(async (acc: any, i: any) => { await workflow.do('a', 'stepA', i); return acc }, 0)
})
export const mapWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const ps = data.items.map((i: any) => workflow.do('a', 'stepA', i))
  await Promise.all(ps)
})
export const ternaryWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('a', 'stepA', { to: data.vip ? 'vip' : 'std' })
})
export const fanoutWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.filter((i: any) => i.ok).map((i: any) => workflow.do('a', 'stepA', i)))
})
export const emptyFanoutWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (i: any) => { console.log(i) }))
})
export const okWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const i of data.items) {
    await workflow.do('seq', 'stepA', i)
  }
  await Promise.all(data.items.map((i: any) => workflow.do('par', 'stepB', i)))
  const ids = data.items.map((i: any) => i.id)
})
",
    );
    let got = diagnostics_text(&res);
    for want in [
        "Workflow 'forEachWf' does not conform to DSL workflow rules:\n- The forEach call",
        "Workflow 'reduceWf' does not conform to DSL workflow rules:\n- The reduce call",
        "Workflow 'mapWf' does not conform to DSL workflow rules:\n- The map call",
        "Workflow 'fanoutWf' does not conform to DSL workflow rules:\n- The parallel fanout",
        "not a computed expression",
        "Workflow 'emptyFanoutWf' does not conform to DSL workflow rules:\n- The parallel fanout",
        "contains no 'workflow.do' call",
    ] {
        assert!(got.contains(want), "missing diagnostic {want:?} in:\n{got}");
    }
    assert!(!got.contains("Workflow 'okWf'"), "for-of, Promise.all(map) and a pure map must stay valid:\n{got}");
    assert!(!got.contains("Workflow 'ternaryWf'"), "a ternary is an expression tree, not a refusal:\n{got}");
    let m = meta_json(&res, "ternaryWf");
    assert!(m.contains(r#"["?:",["data","vip"],"vip","std"]"#), "ternary not compiled to a ?: tree: {m}");
}

#[test]
fn dsl_workflow_replay_unsafe_calls() {
    let res = run_project(
        "replay",
        "
declare const crypto: { randomUUID(): string }
declare function helper(): Promise<number>
export const nowWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('a', 'stepA', { id: `x-${Date.now()}` })
})
export const newDateWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('a', 'stepA', { at: new Date().toISOString() })
})
export const randomWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('a', 'stepA', { r: Math.random(), u: crypto.randomUUID() })
})
export const awaitWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await helper()
  await workflow.do('a', 'stepA', data)
})
export const okWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const r = await workflow.do('a', 'stepA', data)
  await workflow.sleep('nap', '1h')
  await Promise.all([workflow.do('b', 'stepB', r), workflow.do('c', 'stepC', r)])
})
",
    );
    let got = diagnostics_text(&res);
    for want in [
        "Workflow 'nowWf' does not conform to DSL workflow rules:\n- Date.now() is not allowed",
        "Workflow 'newDateWf' does not conform to DSL workflow rules:\n- new Date() is not allowed",
        "Math.random() is not allowed",
        "crypto.randomUUID() is not allowed",
        "Workflow 'awaitWf' does not conform to DSL workflow rules:\n- The awaited call 'helper()' is not a workflow step",
        "runs again on every replay",
    ] {
        assert!(got.contains(want), "missing diagnostic {want:?} in:\n{got}");
    }
    for name in ["okWf"] {
        assert!(!got.contains(&format!("Workflow '{name}'")), "{name} must stay valid:\n{got}");
    }
}

/// pikkuWorkflowComplexFunc is gone: a call is refused (PKU643) and registers
/// neither a workflow nor a function.
#[test]
fn removed_complex_workflow_is_refused() {
    let res = run_project(
        "complex",
        "
export const complex = pikkuWorkflowComplexFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('inline', async () => 1, { description: 'compute' })
  await workflow.do('poll', 'pollIt', data)
})
",
    );
    let got = diagnostics_text(&res);
    assert!(got.contains("PKU643 'pikkuWorkflowComplexFunc' has been removed"), "missing PKU643 in:\n{got}");
    let state = res.state.as_ref().unwrap();
    assert!(state.workflows.meta.get("complex").is_none(), "a removed complex workflow must not register workflow meta");
    assert!(!state.rpc.invoked_functions.has("pollIt"), "a removed complex workflow must not record the functions it invokes");
}

#[test]
fn workflow_graph() {
    let res = run_project(
        "graph",
        "
export const review = pikkuWorkflowGraph({
  description: 'Review',
  nodes: { fetch: 'fetchRows', notify: 'sendNote', audit: 'writeAudit' },
  config: {
    fetch: { next: ['notify', 'audit'], retries: 2 },
    notify: {
      input: (ref: any, template: any) => ({ rows: ref('fetch', 'rows'), text: template('n=$0', [ref('fetch', 'count')]), limit: -5 }),
      forEach: (ref: any) => ref('fetch', 'rows'),
    },
  },
})
",
    );
    let st = res.state.as_ref().unwrap();
    let raw = st.workflows.graph_meta.get("review").unwrap_or_else(|| panic!("no graph meta: {}", diagnostics_text(&res)));
    let want = concat!(
        r#"{"name":"review","pikkuFuncId":"review","source":"graph","description":"Review","nodes":{"#,
        r#""fetch":{"nodeId":"fetch","rpcName":"fetchRows","input":{},"next":["notify","audit"],"retries":2},"#,
        r#""notify":{"nodeId":"notify","rpcName":"sendNote","input":{"rows":{"$ref":"fetch","path":"rows"},"text":{"$template":{"parts":["n=",""],"expressions":[{"$ref":"fetch","path":"count"}]}},"limit":-5},"forEach":{"$ref":"fetch","path":"rows"}},"#,
        r#""audit":{"nodeId":"audit","rpcName":"writeAudit","input":{}}},"entryNodeIds":["fetch"]}"#,
    );
    assert_eq!(pikku_inspect::jsjson::to_string(raw).unwrap(), want);
    assert_eq!(st.workflows.graph_files.get("review").unwrap().exported_name, "review");
    assert!(st.rpc.invoked_functions.has("writeAudit"), "graph nodes are invoked functions");
}

#[test]
fn workflow_graph_computed_string_keys() {
    let res = run_project(
        "graph-computed",
        "
export const onboard = pikkuWorkflowGraph({
  nodes: { entry: 'userCreate', ['send welcome']: 'emailSend' },
  config: {
    entry: { next: 'send welcome' },
    ['send welcome']: { retries: 2 },
  },
})
",
    );
    let st = res.state.as_ref().unwrap();
    let raw = st.workflows.graph_meta.get("onboard").unwrap_or_else(|| panic!("no graph meta: {}", diagnostics_text(&res)));
    let want = concat!(
        r#"{"name":"onboard","pikkuFuncId":"onboard","source":"graph","nodes":{"#,
        r#""entry":{"nodeId":"entry","rpcName":"userCreate","input":{},"next":"send welcome"},"#,
        r#""send welcome":{"nodeId":"send welcome","rpcName":"emailSend","input":{},"retries":2}},"entryNodeIds":["entry"]}"#,
    );
    assert_eq!(pikku_inspect::jsjson::to_string(raw).unwrap(), want);
}

#[test]
fn workflow_graph_recover_and_compensate() {
    let res = run_project(
        "graph-recover",
        "
export const recovering = pikkuWorkflowGraph({
  nodes: { a: 'ra', b: 'rb', fallback: 'rf', c: 'rc', d: 'rd', x: 'rx', y: 'ry', legacy: 'rl', dead: 'rdead' },
  config: {
    a: { next: 'b', recover: 'fallback' },
    b: { next: 'c', recover: 'ignore' },
    c: { next: 'd', recover: ['x', 'y'], compensate: false },
    d: {},
  },
})
",
    );
    let st = res.state.as_ref().unwrap();
    let raw = st.workflows.graph_meta.get("recovering").unwrap_or_else(|| panic!("no graph meta: {}", diagnostics_text(&res)));
    let got = pikku_inspect::jsjson::to_string(raw).unwrap();
    for want in [
        r#""a":{"nodeId":"a","rpcName":"ra","input":{},"next":"b","recover":"fallback"}"#,
        r#""b":{"nodeId":"b","rpcName":"rb","input":{},"next":"c","recover":"ignore"}"#,
        r#""c":{"nodeId":"c","rpcName":"rc","input":{},"next":"d","recover":["x","y"],"compensate":false}"#,
        r#""d":{"nodeId":"d","rpcName":"rd","input":{}}"#,
        r#""entryNodeIds":["a","legacy","dead"]"#,
    ] {
        assert!(got.contains(want), "missing {want} in:\n{got}");
    }
    assert!(!got.contains("onError"), "onError leaked into meta: {got}");
}

#[test]
fn workflow_graph_refusals() {
    let cases: [(&str, &str, &str); 34] = [
        ("spread node", r##"nodes: { ...others, a: 'ra' }"##, r##"- key 'nodes': an entry is a spread, shorthand or method"##),
        ("shorthand node", r##"nodes: { a }"##, r##"- key 'nodes': an entry is a spread, shorthand or method"##),
        ("computed node key", r##"nodes: { [dyn]: 'ra' }"##, r##"- key 'nodes': a key is not an identifier"##),
        ("non literal function", r##"nodes: { a: fn }"##, r##"- node 'a': the function name is not a string literal"##),
        ("nodes not literal", r##"nodes: shared"##, r##"- key 'nodes': nodes must be an object literal"##),
        ("config not literal", r##"nodes: { a: 'ra' }, config: shared"##, r##"- key 'config': config must be an object literal"##),
        ("unknown config node", r##"nodes: { a: 'ra' }, config: { ghost: { next: 'a' } }"##, r##"- node 'ghost', key 'config': config for a node that is not in nodes"##),
        ("config not object", r##"nodes: { a: 'ra' }, config: { a: opts }"##, r##"- node 'a', key 'config': the config must be an object literal"##),
        ("config key not identifier", r##"nodes: { a: 'ra' }, config: { a: { ['next']: 'a' } }"##, r##"- node 'a': an option key is not a plain identifier"##),
        ("onError", r##"nodes: { a: 'ra', b: 'rb' }, config: { a: { onError: 'b' } }"##, r##"- node 'a', key 'onError': onError was removed; use recover instead"##),
        ("unknown option", r##"nodes: { a: 'ra' }, config: { a: { timeout: 5 } }"##, r##"- node 'a', key 'timeout': unknown option 'timeout'"##),
        ("compensate true", r##"nodes: { a: 'ra' }, config: { a: { compensate: true } }"##, r##"- node 'a', key 'compensate': compensate only accepts the literal false"##),
        ("retries", r##"nodes: { a: 'ra' }, config: { a: { retries: n } }"##, r##"- node 'a', key 'retries': retries must be a number literal"##),
        ("retryDelay", r##"nodes: { a: 'ra' }, config: { a: { retryDelay: d } }"##, r##"- node 'a', key 'retryDelay': retryDelay must be a number or string literal"##),
        ("mode", r##"nodes: { a: 'ra' }, config: { a: { mode: m } }"##, r##"- node 'a', key 'mode': mode must be a string literal"##),
        ("notes", r##"nodes: { a: 'ra' }, config: { a: { notes: m } }"##, r##"- node 'a', key 'notes': notes must be a string literal"##),
        ("next shape", r##"nodes: { a: 'ra' }, config: { a: { next: target } }"##, r##"- node 'a', key 'next': the value must be a node id string"##),
        ("next array entry", r##"nodes: { a: 'ra' }, config: { a: { next: ['a', x] } }"##, r##"- node 'a', key 'next': every entry of a node id list"##),
        ("next branch value", r##"nodes: { a: 'ra' }, config: { a: { next: { ok: x } } }"##, r##"- node 'a', key 'next': the target for 'ok'"##),
        ("recover shape", r##"nodes: { a: 'ra' }, config: { a: { recover: handler } }"##, r##"- node 'a', key 'recover': the value must be a node id string"##),
        ("input not arrow", r##"nodes: { a: 'ra' }, config: { a: { input: mapping } }"##, r##"- node 'a', key 'input': input must be an arrow function"##),
        ("input not object", r##"nodes: { a: 'ra' }, config: { a: { input: (ref: any) => mapping } }"##, r##"- node 'a', key 'input': the input arrow function must return an object literal"##),
        ("input value", r##"nodes: { a: 'ra' }, config: { a: { input: (ref: any) => ({ id: other.id }) } }"##, r##"- node 'a', key 'input.id': the value is not a literal"##),
        ("input spread", r##"nodes: { a: 'ra' }, config: { a: { input: (ref: any) => ({ ...rest }) } }"##, r##"- node 'a', key 'input': an entry is a spread"##),
        ("input nested", r##"nodes: { a: 'ra' }, config: { a: { input: (ref: any) => ({ ids: [1, other] }) } }"##, r##"- node 'a', key 'input.ids[1]': the value is not a literal"##),
        ("next unknown", r##"nodes: { a: 'ra' }, config: { a: { next: 'ghost' } }"##, r##"- node 'a', key 'next': 'ghost' is not a node in this graph"##),
        ("next array unknown", r##"nodes: { a: 'ra' }, config: { a: { next: ['a', 'ghost'] } }"##, r##"- node 'a', key 'next': 'ghost' is not a node in this graph"##),
        ("next branch unknown", r##"nodes: { a: 'ra' }, config: { a: { next: { ok: ['ghost'] } } }"##, r##"- node 'a', key 'next': 'ghost' is not a node in this graph"##),
        ("recover unknown", r##"nodes: { a: 'ra' }, config: { a: { recover: 'ghost' } }"##, r##"- node 'a', key 'recover': 'ghost' is not a node in this graph"##),
        ("template index", r##"nodes: { a: 'ra' }, config: { a: { input: (ref: any, template: any) => ({ t: template('$0-$1', [ref('a', 'x')]) }) } }"##, r##"- node 'a', key 'input.t': the template placeholder $1 has no matching argument"##),
        ("unknown top level key", r##"nodes: { a: 'ra' }, title: 'x'"##, r##"- graph: unknown key 'title'; the keys are name, description, tags, notes, expose, auth, disabled, nodes, config"##),
        ("non literal name", r##"name: fn, nodes: { a: 'ra' }"##, r##"- graph: name must be a string literal"##),
        ("forEach", r##"nodes: { a: 'ra' }, config: { a: { forEach: items } }"##, r##"- node 'a', key 'forEach': forEach must be a node id string or an arrow function"##),
        ("forEach not ref", r##"nodes: { a: 'ra' }, config: { a: { forEach: (ref: any) => [1, 2] } }"##, r##"- node 'a', key 'forEach': forEach must return a ref(...)"##),
    ];
    for (i, (name, graph, want)) in cases.iter().enumerate() {
        let src = format!(
            "declare const others: any, dyn: string, fn: string, shared: any, opts: any, n: number, d: string, m: string, target: string, x: string, mapping: any, other: any, rest: any, items: any, handler: string\nexport const g = pikkuWorkflowGraph({{ {graph} }})\n"
        );
        let res = run_project(&format!("graph-refusal-{i}"), &src);
        let st = res.state.as_ref().unwrap();
        assert!(st.workflows.graph_meta.get("g").is_none(), "{name}: a refused graph must not be compiled");
        let d = res
            .diagnostics
            .iter()
            .find(|d| d.code.as_deref() == Some("PKU646"))
            .unwrap_or_else(|| panic!("{name}: no PKU646 in:\n{}", diagnostics_text(&res)));
        assert!(
            d.message.starts_with("Workflow graph 'g' does not conform to graph rules:\n- ") && d.message.contains(want),
            "{name}: message {:?} lacks {want:?}",
            d.message
        );
        assert!(matches!(d.level, pikku_inspect::diag::Level::Critical), "{name}: level {:?}", d.level);
    }
}

#[test]
fn workflow_graph_without_problems_is_accepted() {
    let res = run_project(
        "graph-ok",
        "
export const ok = pikkuWorkflowGraph({
  nodes: { a: 'ra', b: 'rb', c: 'rc' },
  config: {
    a: { next: { yes: 'b', no: ['c'] }, recover: 'ignore', compensate: false, mode: 'sequential', retries: 2, retryDelay: '1s', notes: 'n',
         input: (ref: any, template: any) => ({ id: ref('a', 'id'), t: template('x$0', [ref('a', 'y')]), n: -1, l: [1, 'a', null, true], o: { k: 'v' } }),
         forEach: (ref: any) => ref('a', 'items') },
    b: { retryDelay: 100, forEach: 'a' },
  },
})
",
    );
    let st = res.state.as_ref().unwrap();
    assert!(st.workflows.graph_meta.get("ok").is_some(), "a valid graph was refused:\n{}", diagnostics_text(&res));
    assert!(!diagnostics_text(&res).contains("PKU646"), "unexpected PKU646");
}

/// A DSL / scenario / graph fixture whose expected output is the Go
/// inspector's own end-to-end output (`inspector-parity/fixtures/<name>/golden.json`,
/// key order included; analysis then finalize, as `--stdin` runs).
fn workflow_fixture_matches_go(name: &str) {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../inspector-parity/fixtures").join(name).canonicalize().unwrap();
    let root = dir.to_string_lossy().to_string();
    let req = Request {
        route_files: vec![dir.join("wf.ts").to_string_lossy().to_string()],
        options: Options {
            tsconfig: dir.join("tsconfig.json").to_string_lossy().to_string(),
            root_dir: root.clone(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let mut res = analyze::run(&req, None).unwrap();
    pikku_inspect::finalize::response(&mut res, &req.options).unwrap();
    let st = res.state.as_ref().unwrap();
    let enc = |v: &dyn erased::Ser| v.to_json().replace(&root, "<root>");
    let golden: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("golden.json")).unwrap()).unwrap();
    let text = |v: &serde_json::Value| pikku_inspect::jsjson::to_string(v).unwrap();
    assert_eq!(enc(&st.workflows), text(&golden["workflows"]), "state.workflows");
    assert_eq!(enc(&st.rpc.invoked_functions), text(&golden["invokedFunctions"]), "rpc.invokedFunctions");
    let diags: Vec<_> = res
        .diagnostics
        .iter()
        .filter(|d| matches!(d.code.as_deref(), Some("PKU124" | "PKU641" | "PKU643" | "PKU646" | "PKU675" | "PKU679")))
        .collect();
    assert_eq!(enc(&diags), text(&golden["diagnostics"]), "diagnostics");
}

#[test]
fn workflow_edge_fixture_matches_go() {
    workflow_fixture_matches_go("workflow_edge");
}

#[test]
fn workflow_recover_fixture_matches_go() {
    workflow_fixture_matches_go("workflow_recover");
}

#[test]
fn workflow_graph_rules_fixture_matches_go() {
    workflow_fixture_matches_go("workflow_graph_rules");
}

/// A scenario body compiled under the DSL rules: every scenario call has a step.
#[test]
fn scenario_compile_fixture_matches_go() {
    workflow_fixture_matches_go("scenario_compile");
}

/// A scenario refused: logging, inline closures, bare virtual user calls and the rest, PKU679.
#[test]
fn scenario_spec_fixture_matches_go() {
    workflow_fixture_matches_go("scenario_spec");
}

/// The closed whitelist: every PKU641 message of the spec validator.
#[test]
fn workflow_spec_fixture_matches_go() {
    workflow_fixture_matches_go("workflow_spec");
}

/// Every step field that carries an expression tree.
#[test]
fn workflow_expr_fixture_matches_go() {
    workflow_fixture_matches_go("workflow_expr");
}

mod erased {
    pub trait Ser {
        fn to_json(&self) -> String;
    }
    impl<T: serde::Serialize> Ser for T {
        fn to_json(&self) -> String {
            pikku_inspect::jsjson::to_string(self).unwrap()
        }
    }
}

/// Go `TestWorkflowApprovalMustDeclareApprovers`.
#[test]
fn workflow_approval_must_declare_approvers() {
    let cases: [(&str, &str, bool); 7] = [
        ("no options", "", true),
        ("options without approvers", ", { schema: Decision }", true),
        ("options that cannot be read", ", gateOptions", true),
        ("a spread", ", { ...gateOptions }", true),
        ("explicit any", ", { approvers: 'any' }", false),
        ("owner", ", { approvers: 'owner' }", false),
        ("shorthand", ", { approvers }", false),
    ];
    for wrapper in ["pikkuWorkflowFunc"] {
        for (i, (name, options, refused_want)) in cases.iter().enumerate() {
            let src = format!(
                "
declare const Decision: any, gateOptions: any, approvers: any
export const gated = {wrapper}({{
  func: async (_s: any, data: any, {{ workflow }}: any) => {{
    await workflow.approval('release'{options})
  }},
}})
"
            );
            let res = run_project(&format!("approval-{wrapper}-{i}"), &src);
            let refused = res.diagnostics.iter().any(|d| d.code.as_deref() == Some("PKU645"));
            assert_eq!(refused, *refused_want, "{wrapper} {name}; diagnostics: {}", diagnostics_text(&res));
        }
    }
}

/// Go `TestWorkflowDeclarationDecidesAuth`.
#[test]
fn workflow_declaration_decides_auth() {
    let res = run_project(
        "decides-auth",
        "
export const opened = pikkuWorkflowFunc({
  expose: true,
  auth: false,
  func: async (_s: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'stepA', data)
    await workflow.do('b', 'stepB', data)
  },
})
export const signedIn = pikkuWorkflowFunc({
  expose: true,
  func: async (_s: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'stepA', data)
    await workflow.do('b', 'stepB', data)
  },
})
",
    );
    let meta = meta_json(&res, "opened");
    assert!(meta.contains(r#""expose":true,"auth":false"#), "workflow meta lost its declaration: {meta}");
    let state = res.state.as_ref().unwrap();
    let opened = state.functions.meta.get("opened").expect("opened function meta");
    assert_eq!(opened.expose, Some(true), "expose on a workflow should reach its function meta, as on any function");
    assert_eq!(opened.sessionless, Some(true), "auth: false on a workflow should be sessionless");
    let signed_in = state.functions.meta.get("signedIn").expect("signedIn function meta");
    assert_ne!(signed_in.sessionless, Some(true), "auth unset on a workflow must need a session, as on any function");
}

/// Go `TestDSLWorkflowSpecAllowed`: everything the closed whitelist lets through.
#[test]
fn dsl_workflow_spec_allowed() {
    let res = run_project(
        "spec-allowed",
        r#"
export const Decision: any = {}
const POLL = 'p'
const LABELS = { a: 'x', b: ['y', 1, null, true] }
export const everything = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let total = 0
  let names: string[] = []
  let cfg = { a: { b: 1 } }
  const first = await workflow.do('first', 'rpcFirst', { id: data.id, label: LABELS.a, poll: POLL })
  total = first.count + 1
  total += 2
  total -= 1
  total++
  names.push(first.name)
  cfg.a.b = total
  const ids = data.items.map((i: any) => i.id)
  const live = data.items.filter((i: any) => i.active && !i.gone)
  const label = `${first.name.trim().toLowerCase()}-${String(total)}-${Number(data.n)}`
  const keys = Object.keys(data.map)
  const rounded = Math.round(Math.min(Math.max(total, 1), 5) / 2)
  const fallback = data.x ?? 'none'
  const merged = { ...first, extra: [...names, 'z'], label }
  if (data.vip && first.ok) {
    await workflow.do('vip', 'rpcVip', { rounded, fallback, merged, keys, ids, live })
  } else {
    await workflow.suspend('wait')
  }
  switch (data.kind) {
    case 'a':
      await workflow.do('sa', 'rpcA', {})
      break
    default:
      await workflow.do('sd', 'rpcD', {})
  }
  for (const item of data.items) {
    await workflow.do('seq', 'rpcSeq', { item, n: item.n + 1 })
  }
  await Promise.all(data.items.map(async (it: any) => { await workflow.do('par', 'rpcPar', { id: it.id }) }))
  const gate = await workflow.approval('ok?', { approvers: 'admin', schema: Decision })
  return { total, gate, undef: undefined }
})
export const caught = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.bad) {
    throw new WorkflowCancelledException('stop')
  }
})
"#,
    );
    let got = diagnostics_text(&res);
    for name in ["everything", "caught"] {
        assert!(!got.contains(&format!("Workflow '{name}'")), "{name} must stay valid:\n{got}");
    }
}

/// Go `TestDSLWorkflowBoundApproval`.
#[test]
fn dsl_workflow_bound_approval() {
    let res = run_project(
        "bound-approval",
        r#"
export const Decision: any = {}
export const gated = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const decision = await workflow.approval('Manager sign-off', { schema: Decision, approvers: 'not-initiator', approverScope: 'tests:approve' })
  if (decision.status === 'expired') {
    return { outcome: 'expired' }
  }
  return { outcome: 'ok' }
})
"#,
    );
    let got = meta_json(&res, "gated");
    for want in [
        r#"{"type":"approval","reason":"Manager sign-off","outputVar":"decision","schemaKey":"wf#Decision","schemaImport":{"file":"wf.ts","name":"Decision"},"approvers":"not-initiator","approverScope":"tests:approve","stepNameExpr":"Manager sign-off","approversExpr":"not-initiator","approverScopeExpr":"tests:approve"}"#,
        r#""type":"branch""#,
        r#""conditionExpr":["===",["step","decision","status"],"expired"]"#,
    ] {
        assert!(got.contains(want), "missing {want} in {got}");
    }
}

/// Go `TestDSLWorkflowApprovalSchema`: the schema is an exported module-level
/// const, resolved through the checker, possibly from another module.
#[test]
fn dsl_workflow_approval_schema() {
    let dir = std::env::temp_dir().join(format!("pikku-inspect-rs-wf-{}-approval-schema", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("tsconfig.json"),
        r#"{"compilerOptions":{"strict":true,"module":"nodenext","target":"esnext"},"include":["*.ts"]}"#,
    )
    .unwrap();
    std::fs::write(
        dir.join("schemas.ts"),
        "export const Decision: any = {}
const Hidden: any = {}
export { Hidden as Renamed }
export let Mutable: any = {}
",
    )
    .unwrap();
    let mut wf = String::from(PRELUDE);
    wf.push_str(
        r#"
import { Decision as Imported, Renamed } from './schemas.js'
export const Local: any = {}
const Private: any = {}
let Loose: any = {}
const gate = (schema: string) => schema
export const okLocal = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Local })
})
export const okImported = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Imported })
})
export const okRenamed = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Renamed })
})
export const notExported = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Private })
})
export const inline = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: { parse: (x: any) => x } })
})
export const letSchema = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Loose })
})
export const unknownOption = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', timeout: 5 })
})
export const policy = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', approverScope: data.scope, schema: Local })
})
export const noSchema = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner' })
})
"#,
    );
    std::fs::write(dir.join("wf.ts"), wf).unwrap();
    let dir = dir.canonicalize().unwrap();
    let req = Request {
        route_files: vec![dir.join("wf.ts").to_string_lossy().to_string()],
        options: Options {
            tsconfig: dir.join("tsconfig.json").to_string_lossy().to_string(),
            root_dir: dir.to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let got = diagnostics_text(&res);
    for (name, want) in [
        ("okLocal", r#""schemaKey":"wf#Local","schemaImport":{"file":"wf.ts","name":"Local"}"#),
        ("okImported", r#""schemaKey":"schemas#Decision","schemaImport":{"file":"schemas.ts","name":"Decision"}"#),
        ("okRenamed", r#""schemaKey":"schemas#Renamed","schemaImport":{"file":"schemas.ts","name":"Renamed"}"#),
        ("policy", r#""approverScopeExpr":["data","scope"]"#),
    ] {
        assert!(!got.contains(&format!("Workflow '{name}' does not conform")), "{name} was refused:\n{got}");
        let m = meta_json(&res, name);
        assert!(m.contains(want), "{name}: want {want} in {m}");
    }
    for (name, schema) in [("notExported", "Private"), ("inline", "{ parse: (x: any) => x }"), ("letSchema", "Loose")] {
        let want = format!(
            "Workflow '{name}' does not conform to DSL workflow rules:\n- The approval schema '{schema}' must be an exported module-level const so the compiled workflow can import it, e.g. `export const Decision = z.object({{...}})`."
        );
        assert!(got.contains(&want), "{name}: want {want:?} in:\n{got}");
    }
    assert!(
        got.contains("Workflow 'noSchema' does not conform to DSL workflow rules:\n- The approval 'a' has no schema."),
        "approval without schema not refused:\n{got}"
    );
    assert!(got.contains("The approval option 'timeout' is not part of the DSL"), "unknown option not refused:\n{got}");
}

#[test]
fn dsl_workflow_duplicate_step_names() {
    let res = run_project(
        "dupsteps",
        "
export const exclusiveArms = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.a) {
    await workflow.do('Leaf entries', 'stepA', {})
  } else {
    await workflow.do('Leaf entries', 'stepB', {})
  }
})
export const sequential = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('Twice', 'stepA', {})
  await workflow.do('Twice', 'stepA', {})
})
export const sleepVsDo = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('Pause', 'stepA', {})
  await workflow.sleep('Pause', '1m')
})
export const loopSite = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const id of data.ids) {
    await workflow.do('Per item', 'stepA', { id })
    await workflow.do(`Item ${id}`, 'stepB', { id })
  }
})
export const parallelMap = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.ids.map(async (id: string) => {
    await workflow.do('Fan out', 'stepA', { id })
  }))
})
",
    );
    let got = diagnostics_text(&res);
    for want in [
        "PKU641 Workflow 'exclusiveArms' does not conform to DSL workflow rules:\n- step name 'Leaf entries' is used by more than one step (line 8 and line 10); step names must be unique",
        "PKU641 Workflow 'sequential' does not conform to DSL workflow rules:\n- step name 'Twice' is used by more than one step (line 14 and line 15); step names must be unique",
        "PKU641 Workflow 'sleepVsDo' does not conform to DSL workflow rules:\n- step name 'Pause' is used by more than one step (line 18 and line 19); step names must be unique",
    ] {
        assert!(got.contains(want), "missing diagnostic {want:?} in:\n{got}");
    }
    for name in ["loopSite", "parallelMap"] {
        assert!(!got.contains(&format!("Workflow '{name}'")), "{name} runs one call site per item and must compile, got:\n{got}");
    }
}

#[test]
fn dsl_workflow_switch_shapes_the_graph_cannot_hold() {
    let res = run_project(
        "switchshapes",
        "
export const fallsThrough = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.k) {
    case 'a':
      await workflow.do('A', 'stepA', {})
    case 'b':
      await workflow.do('B', 'stepB', {})
      break
  }
})
export const defaultInTheMiddle = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.k) {
    case 'a':
    default:
      await workflow.do('D', 'stepA', {})
      break
    case 'b':
      await workflow.do('B', 'stepB', {})
  }
})
export const fine = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.k) {
    case 'a':
    case 'b':
      await workflow.do('AB', 'stepA', {})
      break
    case 'c':
      break
    case 'd':
      return { d: true }
    default:
      await workflow.do('Other', 'stepB', {})
  }
})
export const reserved = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('step_1', 'stepA', {})
})
export const named = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('step_one', 'stepA', {})
  await workflow.do('my step_1', 'stepA', {})
})
",
    );
    let got = diagnostics_text(&res);
    for want in [
        "Workflow 'fallsThrough' does not conform to DSL workflow rules:\n- The switch clause 'case 'a'' falls through into the next clause, which DSL workflows do not run. End it with break, return or throw, or stack the labels with no statements between them.",
        "Workflow 'defaultInTheMiddle' does not conform to DSL workflow rules:\n- The switch default clause must be the last clause of 'switch (data.k) {",
        "Workflow 'reserved' does not conform to DSL workflow rules:\n- step name 'step_1' looks like a node id the compiler generates",
    ] {
        assert!(got.contains(want), "missing diagnostic {want:?} in:\n{got}");
    }
    for ok in ["fine", "named"] {
        assert!(!got.contains(&format!("Workflow '{ok}'")), "{ok} is valid, got:\n{got}");
    }
}

fn scenario_func(body: &str) -> String {
    format!(
        "pikkuScenario({{ title: 't', func: async (_services: any, data: any, {{ scenario, virtualUsers }}: any) => {{\n{body}\n}} }})"
    )
}

/// Go `TestScenarioCompilesToAGraph`.
#[test]
fn scenario_compiles_to_a_graph() {
    let src = format!(
        "export const ladder = {}\n",
        scenario_func(
            "
  if (!virtualUsers?.shopper) {
    throw new Error('needs shopper')
  }
  const shopper = virtualUsers.shopper
  const { admin } = virtualUsers
  const order = await scenario.do('places an order', 'placeOrder', { sku: data.sku }, { virtualUser: shopper })
  const settled = await scenario.expectEventually('order settles', 'getOrder', { id: order.id }, (o: any) => o.status === 'paid', { virtualUser: admin, within: '5s', interval: 50 })
  const message = await scenario.expectError('refuses a bad sku', 'placeOrder', { sku: '' }, { virtualUser: shopper })
  await scenario.expectService('sends the email', 'email.send', { virtualUser: admin, calledWith: { to: 'a@b.c' }, times: 1 })
  const grade = await scenario.expectScore('answers well', order.runId, 'brevity', { atLeast: 0.8, virtualUser: admin })
  await scenario.runScheduledTask('sweep')
  scenario.context.orderId = order.id
  await scenario.then('order is paid', 'seesOrderPaid', { id: order.id }, { virtualUser: shopper })
  return { id: order.id, status: settled.status, message, score: grade.score }
"
        )
    );
    let res = run_project("scenario-compiles", &src);
    let text = diagnostics_text(&res);
    assert!(!text.contains("PKU"), "scenario must compile:\n{text}");
    let g = meta_json(&res, "ladder");
    for want in [
        r#""scenario":true"#,
        r#""wireMethods":["do","expectError","expectEventually","expectScore","expectService","runScheduledTask","setContext","then"]"#,
        r#""wireCall":{"method":"do","args":["places an order","placeOrder",["obj",["sku",["data","sku"]]]],"options":["obj",["virtualUser","shopper"]]}"#,
        r#""wireCall":{"method":"expectError","args":["refuses a bad sku","placeOrder",["obj",["sku",""]]],"options":["obj",["virtualUser","shopper"]]}"#,
        r#""wireCall":{"method":"expectService","args":["sends the email","email.send"],"options":["obj",["virtualUser","admin"],["calledWith",["obj",["to","a@b.c"]]],["times",1]]}"#,
        r#""wireCall":{"method":"expectScore","args":["answers well",["step","order","runId"],"brevity"],"options":["obj",["atLeast",0.8],["virtualUser","admin"]]}"#,
        r#""wireCall":{"method":"runScheduledTask","args":["sweep"]}"#,
        r#""wireCall":{"method":"setContext","args":[["arr","orderId"],["step","order","id"]]}"#,
        r#""wireCall":{"method":"expectEventually","args":["order settles","getOrder",["obj",["id",["step","order","id"]]],["lambda",["o"],["===",["item","o","status"],"paid"]]],"options":["obj",["virtualUser","admin"],["within","5s"],["interval",50]]}"#,
        r#""wireCall":{"method":"then","args":["order is paid","seesOrderPaid",["obj",["id",["step","order","id"]]]],"options":["obj",["virtualUser","shopper"]]}"#,
        r#"["get?",["wire","virtualUsers"],"shopper"]"#,
    ] {
        assert!(g.contains(want), "steps lack {want}:\n{g}");
    }
}

/// Go `TestScenarioRefusals`.
#[test]
fn scenario_refusals() {
    let cases: [(&str, &str, &str); 10] = [
        ("logger", "logger.debug('starting')", "logs from a scenario body"),
        ("inlineClosure", "await scenario.do('probe', async () => ({ status: 1 }))", "An inline scenario.do closure is not allowed in a scenario. Move it into a pikkuScenarioStep"),
        ("bareInvoke", "await virtualUsers.shopper.invoke('getJob', { id: data.id })", "Move it into a pikkuScenarioStep and call it with scenario.given/when/then."),
        ("converse", "await virtualUsers.shopper.converse({ task: 'x' })", "Move it into a pikkuScenarioStep"),
        ("dateNow", "const stamp = Date.now()", "Date.now() is not allowed"),
        ("jsonParse", "const parsed = JSON.parse(data.text)", "'JSON.parse(data.text)' is not allowed in DSL workflows"),
        ("unknownOption", "await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers.shopper, timeout: 5 })", "The option 'timeout: 5' of 'do' is not part of the scenario DSL"),
        (
            "unnamedVirtualUser",
            "const [first] = Object.values(virtualUsers)\n  await scenario.do('a', 'rpcA', {}, { virtualUser: first })",
            "The virtualUser 'first' is not a virtual user the graph can name",
        ),
        (
            "expectEventuallyBlock",
            "await scenario.expectEventually('a', 'rpcA', {}, (o: any) => { return o.ok }, { virtualUser: virtualUsers.shopper })",
            "The expectEventually predicate",
        ),
        ("expectErrorRegex", "await scenario.expectError('a', 'rpcA', {}, { matches: /bad/ })", "regular expression"),
    ];
    let mut src = String::new();
    for (name, body, _) in &cases {
        src.push_str(&format!("export const {name}Sc = {}\n", scenario_func(body)));
    }
    src.push_str("export const servicesSc = pikkuScenario({ title: 't', func: async ({ logger }: any, data: any, { scenario, virtualUsers }: any) => {\n  await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers.shopper })\n} })\n");
    let res = run_project("scenario-refusals", &src);
    let got = diagnostics_text(&res);
    for (name, _, want) in cases {
        let header = format!("Scenario '{name}Sc' could not be compiled to a graph, so it cannot run:\n");
        let Some(i) = got.find(&header) else { panic!("{name}: no PKU679 diagnostic in:\n{got}") };
        let block = &got[i..];
        let block = match block[header.len()..].find("\nPKU") {
            Some(end) => &block[..header.len() + end],
            None => block,
        };
        assert!(block.contains(want), "{name}: want {want:?} in:\n{block}");
    }
    let want = "The services parameter '{ logger }' cannot be used in a scenario body: a scenario takes no services.";
    assert!(got.contains(want), "services: want {want:?} in:\n{got}");
}

/// Go `TestDSLCatchBindingReadsStatus`.
#[test]
fn dsl_catch_binding_reads_status() {
    let res = run_project(
        "catch-status",
        "
export const refused = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let status = 0
  try {
    await workflow.do('call', 'rpcCall', {})
  } catch (e) {
    status = e.status ?? 0
  }
  return { status }
})
",
    );
    let text = diagnostics_text(&res);
    assert!(!text.contains("PKU"), "a catch binding's status must read:\n{text}");
    let raw = meta_json(&res, "refused");
    assert!(raw.contains(r#"["??",["item","e","status"],0]"#), "{raw}");
}

#[test]
fn dsl_const_literal_context_type() {
    let res = run_project(
        "constlit",
        "
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const previousRole = 'member'
  const limit = 5
  const on = true
  let n = 5
  await workflow.do('a', 'a', { previousRole, limit, on, n })
})
",
    );
    let got = meta_json(&res, "wf");
    for want in [
        r#""previousRole":{"type":"string","default":"member"}"#,
        r#""limit":{"type":"number","default":5}"#,
        r#""on":{"type":"boolean","default":true}"#,
        r#""n":{"type":"number","default":5}"#,
    ] {
        assert!(got.contains(want), "missing {want} in:\n{got}");
    }
}

#[test]
fn dsl_virtual_user_on_plain_step_is_refused() {
    let res = run_project(
        "vuplain",
        "
declare const virtualUsers: any
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('x', 'rpc', {}, { virtualUser: virtualUsers.bob })
})
",
    );
    let got = diagnostics_text(&res);
    let want = "PKU641 Workflow 'wf' does not conform to DSL workflow rules:\n- The step option 'virtualUser' can't be expressed in a DSL workflow";
    assert!(got.contains(want), "missing {want:?} in:\n{got}");
}

#[test]
fn dsl_step_result_in_a_let_is_a_workflow_variable() {
    let res = run_project(
        "letstate",
        "
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let x: any = 0
  if (data.go) {
    x = await workflow.do('a', 'a', {})
  }
  x = x + 1
  let n = await workflow.do('c', 'c', {})
  n += 1
  await workflow.do('b', 'b', { x, n })
})
",
    );
    let got = meta_json(&res, "wf");
    for want in [
        r#""rpcName":"a","inputExpr":["obj"],"outputState":"x""#,
        r#""rpcName":"c","inputExpr":["obj"],"outputState":"n""#,
        r#"{"type":"set","variable":"x","expression":"x + 1","expr":["+",["state","x"],1]}"#,
        r#""inputExpr":["obj",["x",["state","x"]],["n",["state","n"]]]"#,
    ] {
        assert!(got.contains(want), "missing {want} in:\n{got}");
    }
    assert!(!got.contains(r#""outputVar""#) && !got.contains(r#"["step","#), "a let holds its step result in state:\n{got}");
}

#[test]
fn dsl_reassigning_a_step_output_is_refused() {
    let res = run_project(
        "reassign",
        "
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let kept = data.items.filter((i: any) => i.on)
  kept = data.items
  await workflow.do('b', 'b', { kept })
})
",
    );
    let got = diagnostics_text(&res);
    let want = "PKU641 Workflow 'wf' does not conform to DSL workflow rules:\n- The assignment 'kept = data.items' reassigns 'kept', which holds a step result";
    assert!(got.contains(want), "missing {want:?} in:\n{got}");
}

#[test]
fn dsl_same_name_declarations_get_their_own_keys() {
    let res = run_project(
        "keys",
        "
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.go) {
    const y = await workflow.do('a', 'a', {})
    await workflow.do('b', 'b', { to: y })
  }
  let y: any = 0
  await workflow.do('c', 'c', { to: y })
})
",
    );
    assert!(!diagnostics_text(&res).contains("PKU641"), "{}", diagnostics_text(&res));
    let got = meta_json(&res, "wf");
    for want in [
        r#""outputVar":"y""#,
        r#""context":{"y_2":{"type":"object","default":0}}"#,
        r#""inputExpr":["obj",["to",["state","y_2"]]]"#,
        r#""inputExpr":["obj",["to",["step","y"]]]"#,
    ] {
        assert!(got.contains(want), "missing {want} in:\n{got}");
    }
}

/// Go `TestHarnessWorkflowCompilesToOneRunHarnessCall`: a harness workflow has no
/// body, so it compiles to one wireCall to runHarness that names the harness.
#[test]
fn harness_workflow_compiles_to_one_run_harness_call() {
    let res = run_project(
        "harness-workflow",
        "
declare const pikkuHarnessWorkflowFunc: any
export const buildRun = pikkuHarnessWorkflowFunc({ harness: 'build', title: 'Build', auth: false })
export const unnamed = pikkuHarnessWorkflowFunc({ title: 'Build' })
",
    );
    let want = r#"{"pikkuFuncId":"buildRun","name":"buildRun","steps":[{"type":"harnessRun","stepName":"Run the harness","returns":true,"wireCall":{"method":"runHarness","args":["build",["data"]]}}],"title":"Build","expose":null,"auth":false,"wireMethods":["runHarness"]}"#;
    assert_eq!(meta_json(&res, "buildRun"), want);
    let state = res.state.as_ref().unwrap();
    assert_eq!(state.functions.meta.get("buildRun").expect("function meta").sessionless, Some(true));
    assert!(state.workflows.meta.get("unnamed").is_none(), "a harness workflow that names no harness must not register");
    let got = diagnostics_text(&res);
    assert!(got.contains("Harness workflow 'unnamed' does not say which harness it runs"), "missing refusal in:\n{got}");
    assert!(!got.contains("PKU641"), "a harness workflow is not held to the DSL rules:\n{got}");
}
