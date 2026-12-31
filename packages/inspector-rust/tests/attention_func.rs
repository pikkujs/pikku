//! An attention func is checked like any function and is invoked by name, with a
//! declared contract and no exposure, as Go's `internal/analyze/attention_func_test.go` says.

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request, SchemaConfig};

const SOURCE: &str = r#"import { pikkuAttentionFunc, pikkuFunc } from './core.js'

export const healthAttention = pikkuAttentionFunc({
  widget: 'health.verdict',
  every: '1m',
  func: async ({ logger }, { projectKey }: { projectKey: string }, { rpc }) => {
    logger.info(projectKey)
    await rpc.invoke('ordinary')
    return { score: 0.5 }
  },
})

export const ordinary = pikkuFunc<void, void>({
  func: async () => {},
})
"#;

#[test]
fn attention_func_is_not_an_rpc() {
    let dir = std::env::temp_dir().join(format!("pikku-attention-func-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("src")).unwrap();
    std::fs::write(dir.join("src/attention.ts"), SOURCE).unwrap();
    let root = dir.canonicalize().unwrap();
    let req = Request {
        route_files: vec![root.join("src/attention.ts").to_string_lossy().into_owned()],
        options: Options {
            root_dir: root.to_string_lossy().into_owned(),
            tsconfig: root.join("tsconfig.json").to_string_lossy().into_owned(),
            schema_config: Some(SchemaConfig {
                tsconfig: root.join("tsconfig.json").to_string_lossy().into_owned(),
                ..Default::default()
            }),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap_or_else(|e| panic!("{e}"));
    assert!(
        !res.diagnostics.iter().any(|d| d.code.as_deref() == Some("PKU492")),
        "a score-only attention func passes: {:?}",
        res.diagnostics
    );
    let state = serde_json::to_value(res.state.as_ref().unwrap()).unwrap();

    let meta = &state["functions"]["meta"]["healthAttention"];
    assert!(meta.is_object(), "no meta for healthAttention");
    assert_eq!(meta["inputSchemaName"], "HealthAttentionInput", "{meta}");
    assert_eq!(meta["outputSchemaName"], "HealthAttentionOutput", "{meta}");
    assert_eq!(meta["invokes"][0], "ordinary");
    assert_eq!(state["rpc"]["internalMeta"]["healthAttention"], "healthAttention");
    assert!(state["rpc"]["exposedMeta"]["healthAttention"].is_null());
    assert_eq!(state["rpc"]["remoteMeta"]["healthAttention"], "healthAttention");
    assert_eq!(state["rpc"]["internalMeta"]["ordinary"], "ordinary");
}
